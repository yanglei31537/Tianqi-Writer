import { and, asc, desc, eq, inArray } from "drizzle-orm"
import { db } from "../db"
import { chapter, contentRevision, projectDocument, work } from "../db/schema"
import type { ToolArgument } from "./agent-catalog"
import type { SaveReceipt } from "./agent-commit"
import { literalQuery } from "./editor-search"
import { editorText } from "./editor-text"
import { documentText } from "./material-content"

export class ToolProblem extends Error {}
export interface Entry {
  id: string
  kind: "chapter" | "document"
  material?: boolean
  materialSource?: string | null
  materialTags?: string[]
  order: number
  path: string
  title: string
  updatedAt: Date
  words?: number
  workId?: string
}
export type CurrentEntry = Entry & { content: string | null }
export interface AgentLibrary {
  active?: string
  autoSkills?: boolean
  blockedSkillTitles?: Set<string>
  // Only successful changes enter this journal. It contains no text or provider data.
  committed: Set<string>
  files: Entry[]
  projectId: string
  refreshed: Set<string>
  saveReceipt?: SaveReceipt
  scope?: "append" | "patch" | "supplement"
  signal?: AbortSignal
  skillDocumentBlocked?: boolean
  skillDocumentExport?: boolean
  skillIds?: string[]
  skillOnly?: boolean
  targetOrder?: number
  userId?: string
}
const extension = /\.md$/iu
const currentDir = /^\.\//u
const current = /^(?:当前(?:章节|章|文件|文档|正文|内容|资料)?|这里|本章|这章|current|active)$/iu
const chapterNumber = /^第([零〇一二两三四五六七八九十百千万0-9]+)章(?:[-_：:·.]?(.*))?$/u
const chapterOrder = /^(\d+)[-_.：:](.+)$/u
const leadingOrder = /^\d{3,}-/u
const forbidden = /[\\:*?"<>|]|[\p{Cc}]/u
const spaces = /\s+/gu
const digits = /^\d+$/u
const wrappers = /^['"`]+|['"`]+$/gu
const textNumbers = "零一二三四五六七八九"
const powers: Record<string, number> = { 十: 10, 百: 100, 千: 1000, 万: 10_000 }
export function chapterPath(item: { order: number; title: string }) {
  return `章节内容/${String(item.order).padStart(3, "0")}-${item.title}.md`
}
export function fold(value: string) {
  return value
    .normalize("NFKC")
    .replace(spaces, "")
    .replace(extension, "")
    .toLocaleLowerCase("zh-CN")
}
export function chapterOrdinal(text: string) {
  if (digits.test(text)) {
    return Number(text)
  }
  let group = 0
  let digit = 0
  let total = 0
  let last = 10_000
  for (const char of text.replaceAll("〇", "零").replaceAll("两", "二")) {
    const num = textNumbers.indexOf(char)
    if (num >= 0) {
      digit = digit * 10 + num
      continue
    }
    const unit = powers[char]
    if (!unit) {
      return Number.NaN
    }
    if (unit === 10_000) {
      total += (group + digit || 1) * unit
      group = 0
      last = 10_000
    } else {
      if (unit >= last) {
        return Number.NaN
      }
      group += (digit || 1) * unit
      last = unit
    }
    digit = 0
  }
  return total + group + digit
}
export function virtualPath(library: AgentLibrary, raw: string) {
  const input = raw.trim().replace(wrappers, "")
  const source = current.test(input) ? library.active : input
  if (!source) {
    throw new ToolProblem("当前没有打开文件，请用 file_list 找到书内路径。")
  }
  const path = source.trim().replaceAll("\\", "/").replace(currentDir, "")
  const segments = path.split("/")
  // Book entries are virtual. Punctuation valid in an imported title does
  // not authorize a drive path, a relative step, or a new unlisted name.
  const known =
    segments.length <= 2 && library.files.some((e) => e.path === path || e.title === path)
  if (
    !path ||
    path.length > 240 ||
    segments.some(
      (s) => !s.trim() || s.trim() === "." || s.trim() === ".." || (!known && forbidden.test(s))
    )
  ) {
    throw new ToolProblem("路径不安全。请使用 file_list 返回的书内相对路径。")
  }
  return path
}
export async function openLibrary(
  projectId: string,
  active?: string,
  signal?: AbortSignal
): Promise<AgentLibrary> {
  const [chapters, documents] = await Promise.all([
    db
      .select({
        id: chapter.id,
        title: chapter.title,
        order: chapter.order,
        workId: chapter.workId,
        words: chapter.wordCount,
        updatedAt: chapter.updatedAt,
      })
      .from(chapter)
      .innerJoin(work, eq(work.id, chapter.workId))
      .where(eq(work.projectId, projectId))
      .orderBy(asc(chapter.order), asc(chapter.id)),
    db
      .select({
        id: projectDocument.id,
        title: projectDocument.title,
        order: projectDocument.sortOrder,
        path: projectDocument.path,
        kind: projectDocument.kind,
        materialTags: projectDocument.materialTags,
        materialSource: projectDocument.materialSource,
        updatedAt: projectDocument.updatedAt,
      })
      .from(projectDocument)
      .where(eq(projectDocument.projectId, projectId))
      .orderBy(asc(projectDocument.sortOrder), asc(projectDocument.title)),
  ])
  return {
    projectId,
    active,
    committed: new Set(),
    refreshed: new Set(),
    signal,
    files: [
      ...chapters.map((row) => ({
        ...row,
        kind: "chapter" as const,
        words: row.words ?? 0,
        path: chapterPath(row),
      })),
      ...documents.map((row) => ({
        ...row,
        material: row.kind === "material",
        kind: "document" as const,
      })),
    ],
  }
}
function choose(entries: Entry[]) {
  if (entries.length > 1) {
    throw new ToolProblem(
      "有多个同名目标。请用完整路径或对应 id 再试。\n" +
        entries
          .slice(0, 6)
          .map((e) => `${e.path}  ${e.id}`)
          .join("\n")
    )
  }
  return entries[0] as Entry | undefined
}
function byNumber(files: Entry[], basename: string) {
  const match = chapterNumber.exec(basename) ?? chapterOrder.exec(basename)
  if (!(match || digits.test(basename))) {
    return
  }
  const order = chapterOrdinal(match?.[1] ?? basename)
  const numbered = files.filter((e) => e.kind === "chapter" && e.order === order)
  const title = match?.[2]
  if (!title) {
    return choose(numbered)
  }
  const matching = numbered.filter((e) => fold(e.title) === title || fold(e.title) === basename)
  if (!matching.length && numbered.length) {
    throw new ToolProblem(
      "章号和章名不一致。请先核对 " +
        numbered
          .map((e) => e.path)
          .slice(0, 5)
          .join("、")
    )
  }
  return choose(matching)
}
export function resolveEntry(library: AgentLibrary, raw: string) {
  const path = virtualPath(library, raw)
  const exact = choose(library.files.filter((e) => e.id === path || e.path === path))
  if (exact) {
    return exact
  }
  const same = choose(library.files.filter((e) => fold(e.path) === fold(path)))
  if (same) {
    return same
  }
  const parts = path.split("/")
  if (parts.length > 2) {
    return
  }
  const root = parts.length === 2 ? parts[0] : ""
  const name = fold(parts.at(-1) ?? "")
  const files = library.files.filter((e) => !root || root === e.path.split("/")[0])
  const title = choose(
    files.filter((e) => fold(e.title) === name || fold(e.path.split("/").at(-1) ?? "") === name)
  )
  if (title) {
    return title
  }
  if (!root || root === "章节内容") {
    return byNumber(files, name)
  }
}
export function requireEntry(library: AgentLibrary, raw: string) {
  const entry = resolveEntry(library, raw)
  if (entry) {
    return entry
  }
  const sample = library.files
    .slice(0, 5)
    .map((e) => e.path)
    .join("、")
  throw new ToolProblem(
    `未找到目标。先用 file_list 确认文件名。${sample ? `本书有 ${sample}` : "本书暂时为空。"}`
  )
}
export function newEntry(library: AgentLibrary, raw: string) {
  const path = virtualPath(library, raw)
  const parts = path.split("/")
  const base = (parts.at(-1) ?? "").replace(extension, "").trim()
  const isChapter =
    parts[0] === "章节内容" || (!path.includes("/") && chapterNumber.test(fold(base)))
  const root = isChapter ? "章节内容" : "小说资料"
  if (parts.length > 2 || (parts.length === 2 && parts[0] !== root) || !base || base.length > 120) {
    throw new ToolProblem(
      "请指定 1–120 字的标题，路径为 章节内容/标题.md 或 小说资料/标题.md。素材请用 material_save。"
    )
  }
  const order =
    library.files.reduce(
      (last, e) =>
        e.kind === (isChapter ? "chapter" : "document") ? Math.max(last, e.order) : last,
      0
    ) + (isChapter ? 1 : 10)
  const number = chapterNumber.exec(fold(base)) ?? chapterOrder.exec(fold(base))
  if (isChapter && number && chapterOrdinal(number[1]) !== order) {
    throw new ToolProblem(`下一章应为第 ${order} 章。请先用 file_list 核对目录，不得创建重复章号。`)
  }
  const title = isChapter ? base.replace(leadingOrder, "") : `${base}.md`
  return {
    kind: isChapter ? ("chapter" as const) : ("document" as const),
    order,
    title,
    path: isChapter ? `章节内容/${title}.md` : `小说资料/${title}`,
  }
}
export async function readCurrent(
  library: AgentLibrary,
  entry: Entry,
  refresh = false
): Promise<CurrentEntry> {
  const row =
    entry.kind === "chapter"
      ? await db
          .select({
            content: chapter.content,
            updatedAt: chapter.updatedAt,
            title: chapter.title,
            order: chapter.order,
          })
          .from(chapter)
          .innerJoin(work, eq(work.id, chapter.workId))
          .where(and(eq(chapter.id, entry.id), eq(work.projectId, library.projectId)))
          .get()
      : await db
          .select({
            content: projectDocument.content,
            updatedAt: projectDocument.updatedAt,
            title: projectDocument.title,
            order: projectDocument.sortOrder,
            path: projectDocument.path,
            kind: projectDocument.kind,
          })
          .from(projectDocument)
          .where(
            and(eq(projectDocument.id, entry.id), eq(projectDocument.projectId, library.projectId))
          )
          .get()
  if (
    !row ||
    row.title !== entry.title ||
    row.order !== entry.order ||
    ("path" in row &&
      (row.path !== entry.path || ("kind" in row && row.kind === "material") !== !!entry.material))
  ) {
    throw new ToolProblem("文件已移动或重命名。请停止修改并告诉作者重新选择目标。")
  }
  if (refresh && entry.updatedAt.getTime() !== row.updatedAt.getTime()) {
    library.refreshed.add(entry.id)
    entry.updatedAt = row.updatedAt
  }
  if (row.updatedAt.getTime() !== entry.updatedAt.getTime()) {
    throw new ToolProblem("作者已更新此处。原稿受保护，请重新 file_read，再根据最新内容调整。")
  }
  return { ...entry, content: row.content }
}
export function plain(entry: Entry, content: string | null) {
  if (entry.material) {
    return documentText({
      title: entry.title,
      kind: "material",
      materialTags: entry.materialTags ?? [],
      materialSource: entry.materialSource ?? null,
      content: content ?? "",
    })
  }
  return entry.kind === "chapter" ? editorText(content ?? "").text : (content ?? "")
}
export function portion(text: string, options: { offset?: number; limit?: number }) {
  const offset = options.offset ?? 0
  const limit = Math.min(options.limit ?? 12_000, 60_000)
  if (offset > text.length) {
    throw new ToolProblem(`超出正文长度 ${text.length}。请减小 offset。`)
  }
  let end = Math.min(offset + limit, text.length)
  if (end < text.length && (text.codePointAt(end - 1) ?? 0) > 0xff_ff) {
    end++
  }
  return {
    content: text.slice(offset, end).toWellFormed(),
    nextOffset: end < text.length ? end : undefined,
  }
}
export function pageOf(lines: string[], options: { offset?: number; limit?: number }, max = 40) {
  const from = options.offset ?? 0
  const end = from + Math.min(options.limit ?? max, 100)
  const body = lines.slice(from, end).join("\n")
  return {
    content: body || "没有符合条件的记录。",
    nextOffset: end < lines.length ? end : undefined,
  }
}
function scoped(library: AgentLibrary, scope?: string) {
  return library.files.filter((e) => {
    if (scope === "materials") {
      return e.material
    }
    if (scope === "documents") {
      return e.kind === "document" && !e.material
    }
    return scope !== "chapters" || e.kind === "chapter"
  })
}
export function listFiles(library: AgentLibrary, args: ToolArgument<"file_list">) {
  const q = fold(args.query ?? "")
  const files = scoped(library, args.scope).filter((e) => fold(e.path).includes(q))
  return {
    label: `浏览目录（${files.length} 项）`,
    ...pageOf(
      files.map((e) => e.path + (e.material ? "  [只读]" : "")),
      args
    ),
  }
}
async function loadBatch(projectId: string, files: Entry[]) {
  const ids = (kind: Entry["kind"]) => files.filter((e) => e.kind === kind).map((e) => e.id)
  const [chapters, docs] = await Promise.all([
    db
      .select({ id: chapter.id, content: chapter.content })
      .from(chapter)
      .innerJoin(work, eq(work.id, chapter.workId))
      .where(and(eq(work.projectId, projectId), inArray(chapter.id, ids("chapter")))),
    db
      .select({ id: projectDocument.id, content: projectDocument.content })
      .from(projectDocument)
      .where(
        and(eq(projectDocument.projectId, projectId), inArray(projectDocument.id, ids("document")))
      ),
  ])
  return new Map<string, string | null>([
    ...chapters.map((row) => [`chapter${row.id}`, row.content] as const),
    ...docs.map((row) => [`document${row.id}`, row.content] as const),
  ])
}
// Match long verbatim snippets even when the model wraps the passage in other words.
const separators = /[\p{Z}\p{P}\s]/gu
function comparable(text: string) {
  return text.normalize("NFKC").replace(separators, "").toLowerCase()
}
export async function includesBookText(library: AgentLibrary, query: string) {
  const needle = Array.from(comparable(query))
  const width = 14
  if (needle.length < width) {
    return false
  }
  const chunks = new Set<string>()
  for (let start = 0; start + width <= needle.length; start++) {
    chunks.add(needle.slice(start, start + width).join(""))
  }
  for (let i = 0; i < library.files.length; i += 16) {
    library.signal?.throwIfAborted()
    const batch = library.files.slice(i, i + 16)
    const values = await loadBatch(library.projectId, batch)
    for (const file of batch) {
      const text = comparable(plain(file, values.get(file.kind + file.id) ?? null))
      for (const chunk of chunks) {
        if (text.includes(chunk)) {
          return true
        }
      }
    }
  }
  return false
}
function* occurrences(name: string, text: string, query: RegExp) {
  let found = false
  for (const match of text.matchAll(query)) {
    found = true
    yield { at: match.index, size: match[0].length }
  }
  if (!found && name.search(query) >= 0) {
    yield { at: 0, size: 0 }
  }
}
export async function searchBook(library: AgentLibrary, args: ToolArgument<"story_search">) {
  const files = scoped(library, args.scope)
  const needle = literalQuery(args.query, false)
  const hits: string[] = []
  const skip = args.offset ?? 0
  const limit = args.limit ?? 18
  let matched = 0
  for (let i = 0; i < files.length; i += 16) {
    library.signal?.throwIfAborted()
    const batch = files.slice(i, i + 16)
    const texts = await loadBatch(library.projectId, batch)
    for (const file of batch) {
      const text = plain(file, texts.get(file.kind + file.id) ?? null)
      for (const { at, size } of occurrences(file.path, text, needle)) {
        if (matched++ < skip) {
          continue
        }
        if (hits.length >= limit) {
          return { label: "搜索全书", content: hits.join("\n"), nextOffset: skip + limit }
        }
        const start = Math.max(at - 60, 0)
        hits.push(
          `${file.path}（offset=${start}）　${text.slice(start, at + size + 90).toWellFormed()}`
        )
      }
    }
  }
  return { label: `搜索全书（${matched} 项）`, content: hits.join("\n") || "没有匹配的内容。" }
}
export async function history(library: AgentLibrary, args: ToolArgument<"version_read">) {
  const file = requireEntry(library, args.path)
  const r = contentRevision
  const filter = and(
    eq(r.projectId, library.projectId),
    eq(r.targetType, file.kind),
    eq(r.targetId, file.id)
  )
  const label = `历史版本 · ${file.path}`
  if (args.revisionId) {
    const version = await db
      .select({ content: r.content })
      .from(r)
      .where(and(filter, eq(r.id, args.revisionId)))
      .get()
    if (!version) {
      throw new ToolProblem("该版本不属于这个文件或已不可用，请先列出版本。")
    }
    return { label, ...portion(plain(file, version.content), args) }
  }
  const take = Math.min(args.limit ?? 12, 50)
  const versions = await db
    .select({ id: r.id, reason: r.reason, words: r.wordCount, title: r.label, at: r.createdAt })
    .from(r)
    .where(filter)
    .orderBy(desc(r.createdAt))
    .limit(take + 1)
    .offset(args.offset ?? 0)
  const lines = versions
    .slice(0, take)
    .map((v) => `${v.at.toISOString()}　${v.title || v.reason}　${v.words} 字　revisionId=${v.id}`)
  const nextOffset = versions.length > take ? (args.offset ?? 0) + take : undefined
  return { label, nextOffset, content: lines.join("\n") || "该文件暂无历史版本。" }
}
