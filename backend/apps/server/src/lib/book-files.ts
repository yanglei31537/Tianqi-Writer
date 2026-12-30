import { and, asc, between, eq, inArray, ne, type SQL, sql } from "drizzle-orm"
import type { BatchItem } from "drizzle-orm/batch"
import { z } from "zod"
import { db } from "../db"
import {
  chapter,
  contentRevision,
  projectDocument as doc,
  project,
  storyChunk,
  work,
} from "../db/schema"
import {
  type AgentLibrary,
  chapterPath,
  type Entry,
  fold,
  readCurrent,
  requireEntry,
  ToolProblem,
} from "./agent-library"
import type { BookChange } from "./book-change"
import { documentText } from "./material-content"
import { secondResolutionNow } from "./optimistic-concurrency"
import { guardSkillDocument } from "./skill-write-guard"
import { storyChunkStatements } from "./story-chunks"
import { countWordsInHtml } from "./word-count"

const controls = /[\p{Cc}]/u
const separators = /[\\/]/gu
const extension = /\.md$/iu
const bookName = /^(?:本书|当前书籍|当前作品|书名|book|project)$/iu
const safe = (value: string) => value.isWellFormed() && !value.includes("\0")
const oneLine = (length: number) =>
  z
    .string()
    .trim()
    .max(length)
    .refine((s) => safe(s) && !controls.test(s))
const title = oneLine(120).min(1)
const path = oneLine(240).min(1).describe("本书目录中的路径、标题、章号或 id")
const tracking = /^(utm_.+|gclid|fbclid)$/iu
const webAddress = /https?:\/\/[^\s]+/giu
const statuses = {
  draft: "草稿",
  in_progress: "连载中",
  completed: "已完成",
  published: "已发布",
  archived: "已归档",
}

function publicLink(value: string) {
  const link = URL.parse(value)
  return !!link && ["https:", "http:"].includes(link.protocol) && !link.username && !link.password
}

export const fileTools = {
  workspace_rename: {
    access: "write",
    title: "修改名称",
    description:
      "给当前书、章节、资料或素材改名。改书名用 path=本书，其他用书内路径。title 仅填新名称。",
    schema: z.strictObject({ path, title }),
  },
  book_update: {
    access: "write",
    title: "修改作品信息",
    description: "修改当前书的书名、简介、题材、目标字数或写作进度。只提交需要改动的字段。",
    schema: z.strictObject({
      title: title.optional(),
      description: z.string().trim().max(20_000).refine(safe).optional(),
      genre: oneLine(120).optional(),
      targetWordCount: z.number().int().min(0).max(1_000_000_000).optional(),
      status: z.enum(["draft", "in_progress", "completed"]).optional(),
    }),
  },
  material_save: {
    access: "write",
    title: "保存素材",
    description:
      "把素材保存到本书素材库。新建需 title 和 content，修改已有素材须给 path。可附标签、来源和原始网址。先查重，勿编造出处。",
    schema: z.strictObject({
      path: path.optional(),
      title: title.optional(),
      content: z.string().max(500_000).refine(safe).optional(),
      tags: z.array(oneLine(80).min(1)).max(100).optional(),
      source: oneLine(2048).optional(),
      url: oneLine(2048).refine(publicLink).optional(),
    }),
  },
  chapter_reorder: {
    access: "write",
    title: "调整章节顺序",
    description: "将一章移到指定位置，其他章节顺移。order 从 1 开始，不改章节标题和正文。",
    schema: z.strictObject({ path, order: z.number().int().positive() }),
  },
} as const

type BookFields = Pick<
  typeof project.$inferSelect,
  "title" | "description" | "genre" | "targetWordCount" | "status"
>
type Material = Pick<
  typeof doc.$inferSelect,
  "title" | "content" | "path" | "materialTags" | "materialSource"
>
type MaterialInput = z.infer<typeof fileTools.material_save.schema>
interface FileName {
  path: string
  title: string
}
interface ChapterSlot {
  id: string
  order: number
  stamp: number
  title: string
}
type Edit = { id: string; stamp: number; next: number; projectId: string } & (
  | { type: "book"; old: BookFields; value: BookFields; ownerId: string }
  | { type: "chapter" | "document"; old: FileName; value: FileName; order: number; workId?: string }
  | { type: "material"; old: Material | null; value: Material; order: number }
  | { type: "move"; old: ChapterSlot[]; value: ChapterSlot[]; workId: string }
)

function stale(): never {
  throw new ToolProblem("作品或文件已有更新，请重新核对后再操作。")
}
function target(projectId: string, id: string, stamp: number) {
  return { projectId, id, stamp, next: Math.max(secondResolutionNow().getTime(), stamp + 1000) }
}
function plan(
  tool: keyof typeof fileTools,
  label: string,
  data: Edit,
  before: string,
  after: string
): BookChange {
  if (before === after) {
    throw new ToolProblem("内容没有变化，无需重复保存。")
  }
  const file = data.type === "move" ? "chapter" : data.type
  return {
    id: crypto.randomUUID(),
    tool,
    label,
    before,
    after,
    saved: false,
    ...(file === "chapter" || file === "document" ? { target: { kind: file, id: data.id } } : {}),
    ...(data.type === "move" ? { affectedChapterIds: data.old.map((item) => item.id) } : {}),
    canUndo: data.old !== null,
    data,
  }
}
function bookText(item: BookFields) {
  return [
    `《${item.title}》`,
    `题材　${item.genre || "未填"}`,
    `目标　${item.targetWordCount ? `${item.targetWordCount} 字` : "未设定"}`,
    `进度　${statuses[item.status]}`,
    `简介　${item.description || "未填"}`,
  ].join("\n")
}
async function planBook(
  library: AgentLibrary,
  tool: "book_update" | "workspace_rename",
  args: z.infer<typeof fileTools.book_update.schema>
) {
  const row = await db
    .select({
      title: project.title,
      description: project.description,
      genre: project.genre,
      targetWordCount: project.targetWordCount,
      status: project.status,
      ownerId: project.ownerId,
      updatedAt: project.updatedAt,
    })
    .from(project)
    .where(eq(project.id, library.projectId))
    .get()
  if (!row || (library.userId && library.userId !== row.ownerId)) {
    throw new ToolProblem("无法修改当前书的信息。")
  }
  const { ownerId, updatedAt, ...old } = row
  const value = {
    title: args.title ?? old.title,
    status: args.status ?? old.status,
    description: args.description === undefined ? old.description : args.description || null,
    genre: args.genre === undefined ? old.genre : args.genre || null,
    targetWordCount:
      args.targetWordCount === undefined ? old.targetWordCount : args.targetWordCount || null,
  }
  const ref = target(library.projectId, library.projectId, updatedAt.getTime())
  const rename = old.title !== value.title
  return plan(
    tool,
    rename ? `改书名 · ${value.title}` : `修改作品信息 · ${old.title}`,
    { ...ref, type: "book", ownerId, old, value },
    bookText(old),
    bookText(value)
  )
}

function linksOf(source: string | null) {
  return (source?.match(webAddress) ?? []).flatMap((raw) => {
    const link = URL.parse(raw)
    if (!link) {
      return []
    }
    link.hash = ""
    for (const key of [...link.searchParams.keys()]) {
      if (tracking.test(key)) {
        link.searchParams.delete(key)
      }
    }
    link.searchParams.sort()
    return [link.href]
  })
}
function sourceFor(args: MaterialInput, old: Material | null) {
  if (args.source === undefined && !args.url) {
    return old?.materialSource ?? null
  }
  const name = args.source ?? old?.materialSource?.replace(webAddress, "").trim()
  const fields = [name, args.url].filter(Boolean)
  const source = [...new Set(fields)].join(" ")
  if (source.length > 2048) {
    throw new ToolProblem("来源和网址合计不能超过 2048 字。")
  }
  return source || null
}
function materialText(data: Material) {
  return documentText({ ...data, kind: "material" })
}
async function currentMaterial(library: AgentLibrary, entry: Entry): Promise<Material> {
  if (!entry.material) {
    throw new ToolProblem("只能用素材库中的路径修改已有素材。")
  }
  const item = await readCurrent(library, entry)
  return {
    title: item.title,
    path: item.path,
    materialSource: item.materialSource ?? null,
    materialTags: item.materialTags ?? [],
    content: item.content ?? "",
  }
}
async function checkDuplicate(
  projectId: string,
  id: string,
  value: Material,
  old: Material | null
) {
  const links = new Set(linksOf(value.materialSource))
  for (const url of linksOf(old?.materialSource ?? null)) {
    links.delete(url)
  }
  const rows = await db
    .select({
      id: doc.id,
      updatedAt: doc.updatedAt,
      path: doc.path,
      title: doc.title,
      source: doc.materialSource,
      sameContent: sql<number>`trim(${doc.content}) = ${value.content.trim()}`,
    })
    .from(doc)
    .where(and(eq(doc.projectId, projectId), eq(doc.kind, "material"), ne(doc.id, id)))
    .orderBy(asc(doc.id))
  const other = rows.find(
    (item) =>
      (old?.title !== value.title && fold(item.title) === fold(value.title)) ||
      (old?.content !== value.content && value.content.trim() && item.sameContent) ||
      linksOf(item.source).some((url) => links.has(url))
  )
  if (other) {
    throw new ToolProblem(
      `已存在同名、同内容或同网址的素材，请先核对 ${other.path}，修改时传 path。`
    )
  }
  // Compare the inventory again inside the transaction. Two simultaneous creates
  // with different ids must not both accept the same normalized source URL.
  const versions = rows.map((row) => [row.id, row.updatedAt.getTime() / 1000])
  return sql`(SELECT json_group_array(json_array(id, updated_at))
    FROM (SELECT id, updated_at FROM project_document
          WHERE project_id = ${projectId} AND kind = 'material' AND id <> ${id}
          ORDER BY id)) = ${JSON.stringify(versions)}`
}
async function planMaterial(
  library: AgentLibrary,
  tool: "material_save" | "workspace_rename",
  args: MaterialInput
) {
  const entry = args.path ? requireEntry(library, args.path) : undefined
  const old = entry ? await currentMaterial(library, entry) : null
  const name = args.title ?? old?.title
  const content = args.content ?? old?.content
  if (!name || content === undefined || ((!old || args.content !== undefined) && !content.trim())) {
    throw new ToolProblem("新建素材需要标题 title 和内容 content。修改已有素材请提供 path。")
  }
  if (tool === "material_save" && args.content !== undefined) {
    guardSkillDocument(library, name, content)
  }
  const id = entry?.id ?? crypto.randomUUID()
  const value: Material = {
    title: name,
    content,
    materialSource: sourceFor(args, old),
    materialTags: args.tags ? [...new Set(args.tags)] : (old?.materialTags ?? []),
    path: `素材库/${name.replace(separators, "／")}（${id}）.md`,
  }
  await checkDuplicate(library.projectId, id, value, old)
  const ref = target(library.projectId, id, entry?.updatedAt.getTime() ?? 0)
  const preview = (item: Material) =>
    materialText(old?.content === value.content ? { ...item, content: "" } : item)
  return plan(
    tool,
    `${old ? "修改" : "新增"}素材 · ${name}`,
    { ...ref, type: "material", order: entry?.order ?? 0, old, value },
    old ? preview(old) : "",
    preview(value)
  )
}

async function planRename(
  library: AgentLibrary,
  args: z.infer<typeof fileTools.workspace_rename.schema>
) {
  if (bookName.test(args.path)) {
    return await planBook(library, "workspace_rename", { title: args.title })
  }
  const entry = requireEntry(library, args.path)
  if (entry.material) {
    return await planMaterial(library, "workspace_rename", args)
  }
  const base = args.title.replace(extension, "").trim()
  if (!base || base === "." || base === ".." || base.includes("/") || base.includes("\\")) {
    throw new ToolProblem("请填新标题，不要带路径。")
  }
  await readCurrent(library, entry)
  const { id, kind, order, workId, updatedAt } = entry
  const old = { title: entry.title, path: entry.path }
  const value =
    kind === "chapter"
      ? { title: base, path: chapterPath({ order, title: base }) }
      : { title: `${base}.md`, path: `小说资料/${base}.md` }
  if (library.files.some((item) => item.id !== id && fold(item.path) === fold(value.path))) {
    throw new ToolProblem("当前书中已有同名文件，请换一个名字。")
  }
  const ref = target(library.projectId, id, updatedAt.getTime())
  return plan(
    "workspace_rename",
    `改名 · ${value.title}`,
    { ...ref, type: kind, order, workId, old, value },
    old.path,
    value.path
  )
}

function planMove(library: AgentLibrary, args: z.infer<typeof fileTools.chapter_reorder.schema>) {
  const entry = requireEntry(library, args.path)
  const chapters = library.files.filter((item) => item.kind === "chapter")
  if (entry.kind !== "chapter" || !entry.workId || args.order > chapters.length) {
    throw new ToolProblem("请选择已有章节和目录范围内的目标章号。")
  }
  if (chapters.some((item, i) => item.order !== i + 1 || item.workId !== entry.workId)) {
    throw new ToolProblem("当前目录有多个分卷或章号不连续，请先在写作页整理。")
  }
  const start = Math.min(entry.order, args.order)
  const end = Math.max(entry.order, args.order)
  const old = chapters.slice(start - 1, end).map((item) => ({
    id: item.id,
    order: item.order,
    title: item.title,
    stamp: item.updatedAt.getTime(),
  }))
  const ref = target(
    library.projectId,
    entry.id,
    old.reduce((last, item) => Math.max(last, item.stamp), 0)
  )
  const value = old.slice()
  const [moving] = value.splice(entry.order - start, 1)
  value.splice(args.order - start, 0, moving)
  const ordered = value.map((item, i) => ({ ...item, order: start + i, stamp: ref.next }))
  return plan(
    "chapter_reorder",
    `把《${entry.title}》移到第 ${args.order} 章`,
    { ...ref, type: "move", old, value: ordered, workId: entry.workId },
    old.map(chapterPath).join("\n"),
    ordered.map(chapterPath).join("\n")
  )
}

export async function planFile(
  library: AgentLibrary,
  name: string,
  args: unknown
): Promise<BookChange> {
  switch (name) {
    case "book_update":
      return await planBook(library, name, fileTools[name].schema.parse(args))
    case "workspace_rename":
      return await planRename(library, fileTools[name].schema.parse(args))
    case "material_save":
      return await planMaterial(library, name, fileTools[name].schema.parse(args))
    case "chapter_reorder":
      return planMove(library, fileTools[name].schema.parse(args))
    default:
      throw new ToolProblem("请检查书内操作名称。")
  }
}

type Statement = BatchItem<"sqlite">
interface Write {
  after?: Statement[]
  before?: Statement[]
  mutation: Statement
  updatedAt: Date
}

// SQLite only allows RAISE() in a trigger. A failed JSON parse in the false
// branch aborts db.batch, including any index writes and the assistant receipt.
function demand(condition: SQL) {
  return db
    .select({ ok: sql`CASE WHEN ${condition} THEN 1 ELSE json('stale_content') END` })
    .from(sql`(SELECT 1)`)
}
function affected(count = 1) {
  return demand(sql`changes() = ${count}`)
}
function chapterInBook(projectId: string) {
  return inArray(
    chapter.workId,
    db.select({ id: work.id }).from(work).where(eq(work.projectId, projectId))
  )
}
function editTimes(edit: Edit, undo: boolean) {
  const original = new Date(undo ? edit.next : edit.stamp)
  const updatedAt = new Date(
    undo ? Math.max(secondResolutionNow().getTime(), edit.next + 1000) : edit.next
  )
  return { original, updatedAt }
}
function bookWrite(
  library: AgentLibrary,
  edit: Extract<Edit, { type: "book" }>,
  undo: boolean
): Write {
  if (library.projectId !== edit.id || (library.userId && library.userId !== edit.ownerId)) {
    stale()
  }
  const { original, updatedAt } = editTimes(edit, undo)
  const from = undo ? edit.value : edit.old
  const to = undo ? edit.old : edit.value
  return {
    updatedAt,
    mutation: db
      .update(project)
      .set({
        title: to.title,
        description: to.description,
        genre: to.genre,
        targetWordCount: to.targetWordCount,
        status: to.status,
        updatedAt,
      })
      .where(
        and(
          eq(project.id, library.projectId),
          eq(project.ownerId, edit.ownerId),
          eq(project.updatedAt, original),
          eq(project.title, from.title),
          eq(project.status, from.status),
          sql`${project.genre} IS ${from.genre} AND ${project.description} IS ${from.description}
          AND ${project.targetWordCount} IS ${from.targetWordCount}`
        )
      ),
  }
}

async function nameWrite(
  library: AgentLibrary,
  edit: Extract<Edit, { type: "chapter" | "document" }>,
  undo: boolean
): Promise<Write> {
  const { original, updatedAt } = editTimes(edit, undo)
  const from = undo ? edit.value : edit.old
  const to = undo ? edit.old : edit.value
  const { id, type, projectId, order } = edit
  const entry = requireEntry(library, id)
  if (
    entry.id !== id ||
    entry.kind !== type ||
    entry.material ||
    entry.path !== from.path ||
    entry.title !== from.title ||
    entry.updatedAt.getTime() !== original.getTime()
  ) {
    stale()
  }
  const { content } = await readCurrent(library, entry)
  const mutation =
    type === "chapter"
      ? db
          .update(chapter)
          .set({ title: to.title, updatedAt })
          .where(
            and(
              chapterInBook(projectId),
              eq(chapter.workId, edit.workId ?? ""),
              eq(chapter.id, id),
              eq(chapter.order, order),
              eq(chapter.updatedAt, original),
              eq(chapter.title, from.title),
              sql`${chapter.content} IS ${content}`
            )
          )
      : db
          .update(doc)
          .set({ title: to.title, path: to.path, updatedAt })
          .where(
            and(
              eq(doc.projectId, projectId),
              eq(doc.id, id),
              ne(doc.kind, "material"),
              eq(doc.updatedAt, original),
              eq(doc.title, from.title),
              eq(doc.path, from.path),
              eq(doc.sortOrder, order),
              eq(doc.content, content ?? "")
            )
          )
  return {
    updatedAt,
    mutation,
    after: storyChunkStatements({
      projectId,
      sourceType: type,
      sourceId: id,
      sourceOrder: order,
      sourceTitle: to.title,
      content: content ?? "",
    }),
  }
}

async function materialWrite(
  edit: Extract<Edit, { type: "material" }>,
  undo: boolean
): Promise<Write> {
  const { id, projectId, order } = edit
  const { original, updatedAt } = editTimes(edit, undo)
  const from = undo ? edit.value : edit.old
  const to = undo ? edit.old : edit.value
  if (!to) {
    throw new ToolProblem("新建素材不能通过撤销删除。")
  }
  const fields = {
    title: to.title,
    path: to.path,
    content: to.content,
    materialTags: to.materialTags,
    materialSource: to.materialSource,
    updatedAt,
  }
  const before: Statement[] = [demand(await checkDuplicate(projectId, id, to, from))]
  if (from && from.content !== to.content) {
    before.push(
      db.insert(contentRevision).values({
        id: crypto.randomUUID(),
        projectId,
        targetId: id,
        targetType: "document",
        reason: undo ? "restore" : "before_ai",
        createdAt: new Date(),
        label: from.title,
        content: from.content,
        wordCount: countWordsInHtml(from.content),
      }),
      affected()
    )
  }
  const mutation = from
    ? db
        .update(doc)
        .set(fields)
        .where(
          and(
            eq(doc.projectId, projectId),
            eq(doc.id, id),
            eq(doc.kind, "material"),
            eq(doc.sortOrder, order),
            eq(doc.updatedAt, original),
            eq(doc.title, from.title),
            eq(doc.path, from.path),
            eq(doc.content, from.content),
            eq(doc.materialTags, from.materialTags),
            sql`${doc.materialSource} IS ${from.materialSource}`
          )
        )
    : db.insert(doc).values({
        ...fields,
        projectId,
        id,
        kind: "material",
        sortOrder: order,
        createdAt: updatedAt,
      })
  return {
    updatedAt,
    before,
    mutation,
    after: storyChunkStatements({
      projectId,
      sourceType: "document",
      sourceId: id,
      sourceOrder: order,
      sourceTitle: to.title,
      content: materialText(to),
    }),
  }
}

function moveWrite(edit: Extract<Edit, { type: "move" }>, undo: boolean): Write {
  const { id, projectId, workId } = edit
  const from = undo ? edit.value : edit.old
  const to = undo ? edit.old : edit.value
  const { updatedAt } = editTimes(edit, undo)
  const moving = from.find((item) => item.id === id)
  const destination = to.find((item) => item.id === id)
  if (!(moving && destination) || moving.order === destination.order) {
    stale()
  }
  const start = Math.min(moving.order, destination.order)
  const end = Math.max(moving.order, destination.order)
  const versions = from.map((item) => [item.id, item.title, item.order, item.stamp / 1000])
  // Check the entire affected interval before shifting any rows. Finish with
  // the requested chapter alone so receiptUpdate always sees exactly one row.
  const unchanged = demand(sql`(SELECT json_group_array(json_array(id, title, "order", updated_at))
    FROM (SELECT id, title, "order", updated_at FROM chapter
          WHERE work_id = ${workId} AND "order" BETWEEN ${start} AND ${end}
          ORDER BY "order", id)) = ${JSON.stringify(versions)}`)
  const scope = and(chapterInBook(projectId), eq(chapter.workId, workId))
  const delta = moving.order < destination.order ? -1 : 1
  const shift = db
    .update(chapter)
    .set({ order: sql`${chapter.order} + ${delta}`, updatedAt })
    .where(and(scope, ne(chapter.id, id), between(chapter.order, start, end)))
  const mutation = db
    .update(chapter)
    .set({ order: destination.order, updatedAt })
    .where(and(scope, eq(chapter.id, id), eq(chapter.order, moving.order)))
  const renumber = db
    .update(storyChunk)
    .set({
      sourceOrder: sql`(SELECT "order" FROM chapter WHERE id = ${storyChunk.sourceId} AND work_id = ${workId})`,
    })
    .where(
      and(
        eq(storyChunk.projectId, projectId),
        eq(storyChunk.sourceType, "chapter"),
        inArray(
          storyChunk.sourceId,
          db
            .select({ id: chapter.id })
            .from(chapter)
            .where(and(scope, between(chapter.order, start, end)))
        )
      )
    )
  return {
    before: [unchanged, shift, affected(from.length - 1)],
    mutation,
    after: [renumber],
    updatedAt,
  }
}

async function prepare(library: AgentLibrary, edit: Edit, undo: boolean) {
  switch (edit.type) {
    case "book":
      return bookWrite(library, edit, undo)
    case "material":
      return await materialWrite(edit, undo)
    case "move":
      return moveWrite(edit, undo)
    case "chapter":
    case "document":
      return await nameWrite(library, edit, undo)
    default:
      return stale()
  }
}

function reorderEntries(library: AgentLibrary, changes: ChapterSlot[], updatedAt: Date) {
  const slots = new Map(changes.map((slot) => [slot.id, slot.order]))
  const chapters = library.files.filter((item) => item.kind === "chapter")
  for (const item of chapters) {
    const order = slots.get(item.id)
    if (order !== undefined) {
      item.order = order
      item.path = chapterPath(item)
      item.updatedAt = updatedAt
    }
  }
  library.files = [
    ...chapters.sort((a, b) => a.order - b.order),
    ...library.files.filter((item) => item.kind === "document"),
  ]
}

// Only advance the tokens that this transaction wrote. Reloading the entire
// library here would silently accept edits to unrelated chapters by the author.
function applyToLibrary(library: AgentLibrary, edit: Edit, undo: boolean, updatedAt: Date) {
  if (edit.type === "book") {
    return
  }
  const active = library.files.find((file) => file.path === library.active)
  if (active) {
    library.active = active.id
  }
  if (edit.type === "move") {
    reorderEntries(library, undo ? edit.old : edit.value, updatedAt)
    return
  }
  const kind = edit.type === "material" ? "document" : edit.type
  const item = library.files.find((entry) => entry.id === edit.id && entry.kind === kind)
  if (edit.type === "material") {
    const value = undo && edit.old ? edit.old : edit.value
    const entry: Entry = {
      id: edit.id,
      kind: "document",
      material: true,
      updatedAt,
      order: edit.order,
      title: value.title,
      path: value.path,
      materialSource: value.materialSource,
      materialTags: value.materialTags,
    }
    if (item) {
      Object.assign(item, entry)
    } else {
      library.files.push(entry)
    }
  } else if (item) {
    Object.assign(item, undo ? edit.old : edit.value, { updatedAt })
  }
}

export async function commitFile(
  library: AgentLibrary,
  change: BookChange,
  undo: boolean,
  receipt?: Statement
): Promise<void> {
  const edit = change.data as Edit
  if (edit.projectId !== library.projectId || (undo && !change.canUndo)) {
    stale()
  }
  const { before = [], mutation, after = [], updatedAt } = await prepare(library, edit, undo)
  library.signal?.throwIfAborted()
  const exists = demand(sql`EXISTS(SELECT 1 FROM project WHERE id = ${library.projectId})`)
  try {
    await db.batch([
      exists,
      ...before,
      mutation,
      ...(receipt ? [receipt] : []),
      affected(),
      ...after,
    ])
  } catch (error) {
    if (
      [error, error instanceof Error && error.cause].some(
        (e) =>
          e instanceof Error &&
          (e.message.includes("malformed JSON") || e.message.includes("UNIQUE constraint failed"))
      )
    ) {
      stale()
    }
    throw new ToolProblem("保存失败，未更改原稿。请稍后重试。")
  }
  applyToLibrary(library, edit, undo, updatedAt)
}
