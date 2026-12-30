import { asc, eq } from "drizzle-orm"
import { db } from "../db"
import { chapter, project, work } from "../db/schema"
import type { ToolArgument } from "./agent-catalog"
import { BUILT_IN_SKILLS } from "./agent-context"
import {
  type AgentLibrary,
  fold,
  pageOf,
  plain,
  portion,
  readCurrent,
  requireEntry,
  resolveEntry,
  ToolProblem,
  virtualPath,
} from "./agent-library"
import { lookup } from "./agent-story"
import { entries, matchWork, wordMatcher } from "./book-check"
import { outlineTemplates } from "./outline-templates"

export function writingGuide(args: ToolArgument<"writing_guide">) {
  const all: { title: string; body: string; search: string }[] = []
  if (args.kind !== "outline") {
    for (const skill of BUILT_IN_SKILLS) {
      all.push({
        title: skill.name,
        body: skill.instructions ?? skill.description,
        search: [skill.id, skill.name, skill.description].join(" "),
      })
    }
  }
  if (args.kind !== "skill") {
    for (const template of outlineTemplates) {
      const stages = template.stages
        .map((stage, i) => `${i + 1}. ${stage.name}　${stage.description}`)
        .join("\n")
      all.push({
        title: template.name,
        body: `${template.description}\n${stages}`,
        search: [template.id, template.name, template.description].join(" "),
      })
    }
  }
  const list = all.filter((item) => fold(item.search).includes(fold(args.query ?? "")))
  const content = list
    .map((item) => (args.query ? `【${item.title}】\n${item.body}` : item.title))
    .join("\n\n")
  return {
    label: "写作技能与大纲模板",
    content: content || "未找到对应的内置技能或模板。不填关键词可列出全部名称。",
  }
}
const lines = /\r?\n/u
function duplicateParagraphs(text: string) {
  const found = new Map<string, number>()
  const issues: string[] = []
  for (const [index, line] of text.split(lines).entries()) {
    const key = line.trim()
    if (key.length < 5) {
      continue
    }
    const previous = found.get(key)
    if (previous === undefined) {
      found.set(key, index + 1)
    } else {
      issues.push(`第 ${index + 1} 段与第 ${previous} 段重复　${key.slice(0, 90)}`)
    }
    if (issues.length === 100) {
      break
    }
  }
  return issues
}
const types = { character: "人物", location: "地点", lore: "设定" }
async function linked(library: AgentLibrary, workId: string, text: string) {
  const scan = matchWork(await entries(library.projectId), workId)
  const records = new Map<string, { count: number; description: string }>()
  for (const { data, matched } of scan(text)) {
    const key = data.entityType + data.entityId
    const alias = matched === data.name ? "" : `（文中为“${matched}”）`
    const current = records.get(key) ?? {
      count: 0,
      description: `${types[data.entityType]} · ${data.name}${alias}`,
    }
    current.count++
    records.set(key, current)
  }
  return [...records.values()].map((v) => `${v.description}　${v.count} 处`)
}
async function matchedWords(library: AgentLibrary, text: string) {
  if (!library.userId) {
    return []
  }
  const scan = await wordMatcher(library.userId)
  const result: string[] = []
  for (const match of scan(text)) {
    result.push(
      `词库命中“${match.matched}”　${text.slice(Math.max(0, match.start - 22), match.end + 22)}`
    )
    if (result.length === 100) {
      break
    }
  }
  return result
}
export async function chapterCheck(library: AgentLibrary, args: ToolArgument<"chapter_check">) {
  const entry = requireEntry(library, args.path)
  if (entry.kind !== "chapter" || !entry.workId) {
    throw new ToolProblem("检查需要指定本书的章节。")
  }
  const current = await readCurrent(library, entry)
  const text = plain(entry, current.content)
  const kind = args.kind ?? "all"
  const list: string[] = []
  if (kind === "all" || kind === "duplicates") {
    list.push(...duplicateParagraphs(text))
  }
  if (kind === "all" || kind === "words") {
    list.push(...(await matchedWords(library, text)))
  }
  if (kind === "all" || kind === "mentions") {
    list.push(...(await linked(library, entry.workId, text)))
  }
  return {
    label: `本地检查 · ${entry.path}`,
    ...(list.length
      ? pageOf(list, args, 24)
      : { content: "未找到匹配项。这里只核对重复段落、词库和已登记的设定。" }),
  }
}
const docsPrefix = /^小说资料\//u
const summaryNames = ["项目简介", "人物库", "世界观", "章节摘要"]
async function summary(library: AgentLibrary, path: string) {
  const key = fold(virtualPath(library, path)).replace(docsPrefix, "")
  if (key === "项目简介") {
    const row = await db
      .select({
        title: project.title,
        type: project.type,
        genre: project.genre,
        description: project.description,
      })
      .from(project)
      .where(eq(project.id, library.projectId))
      .get()
    if (!row) {
      throw new ToolProblem("书籍不可用。")
    }
    return [row.title, row.genre, row.description].filter(Boolean).join("\n")
  }
  if (
    !summaryNames.includes(key) ||
    library.files.some((e) => e.kind === "document" && !e.material)
  ) {
    return
  }
  if (key === "章节摘要") {
    const chapters = await db
      .select({ title: chapter.title, order: chapter.order, summary: chapter.summary })
      .from(chapter)
      .innerJoin(work, eq(chapter.workId, work.id))
      .where(eq(work.projectId, library.projectId))
      .orderBy(asc(chapter.order))
    return (
      chapters.map((e) => `第${e.order}章 ${e.title}\n${e.summary || "暂无摘要"}`).join("\n\n") ||
      "暂无章节"
    )
  }
  return (await lookup(library, { category: key === "人物库" ? "characters" : "lore" })).content
}
export async function readFile(library: AgentLibrary, args: ToolArgument<"file_read">) {
  const found = resolveEntry(library, args.path)
  if (!found) {
    const fallback = await summary(library, args.path)
    if (fallback !== undefined) {
      return { label: `查看 · ${args.path}`, ...portion(fallback, args) }
    }
  }
  const file = found ?? requireEntry(library, args.path)
  const row = await readCurrent(library, file, true)
  return { label: `读取 · ${file.path}`, ...portion(plain(file, row.content), args) }
}
