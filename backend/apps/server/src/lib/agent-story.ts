import { asc, desc, eq, inArray, or, sql } from "drizzle-orm"
import { db } from "../db"
import {
  character,
  graphConnection,
  graphNode,
  location,
  lore,
  plotPoint,
  storyFact,
  work,
} from "../db/schema"
import type { AgentAdditionInput, ToolArgument } from "./agent-catalog"
import { createWithReceipt } from "./agent-commit"
import { type AgentLibrary, fold, pageOf, requireEntry, ToolProblem } from "./agent-library"
import { entityAliases } from "./entity-aliases"
import { secondResolutionNow } from "./optimistic-concurrency"

const types = { character, location, lore }
const labels = { character: "人物", location: "地点", lore: "世界观", beat: "细纲" }
const categories = { character: "characters", location: "locations", lore: "lore" } as const
type CodexKind = keyof typeof types
const kinds = Object.keys(types) as CodexKind[]
function scopedTo(
  table: typeof character | typeof location | typeof lore | typeof plotPoint,
  projectId: string
) {
  return or(
    eq(table.projectId, projectId),
    inArray(
      table.workId,
      db.select({ id: work.id }).from(work).where(eq(work.projectId, projectId))
    )
  )
}
async function items(projectId: string, kind: CodexKind) {
  const table = types[kind]
  const rows = await db
    .select({
      name: table.name,
      aliases: table.aliases,
      metadata: table.metadata,
      description: table.description,
    })
    .from(table)
    .where(scopedTo(table, projectId))
    .orderBy(asc(table.name))
  return rows.map((row) => ({
    name: row.name,
    description: row.description,
    aliases: entityAliases(row),
  }))
}
async function codex(projectId: string, kind: CodexKind) {
  return (await items(projectId, kind)).map((entry) => {
    const aka = entry.aliases?.length ? `（又名 ${entry.aliases.join("、")}）` : ""
    return `[${labels[kind]}] ${entry.name}${aka}　${entry.description ?? ""}`
  })
}
async function memories(projectId: string) {
  const rows = await db
    .select({
      category: storyFact.category,
      subject: storyFact.subject,
      content: storyFact.content,
      status: storyFact.status,
    })
    .from(storyFact)
    .where(eq(storyFact.projectId, projectId))
    .orderBy(desc(storyFact.updatedAt))
  return rows.map(
    (row) => `[记忆 · ${row.category} · ${row.status}] ${row.subject}　${row.content}`
  )
}
async function canvas(projectId: string) {
  const rows = await db
    .select({
      id: graphNode.id,
      title: graphNode.title,
      description: graphNode.description,
      type: graphNode.nodeType,
      subType: graphNode.subType,
      x: graphNode.positionX,
      y: graphNode.positionY,
    })
    .from(graphNode)
    .where(eq(graphNode.projectId, projectId))
    .orderBy(desc(graphNode.updatedAt), asc(graphNode.id))
  const links = await db
    .select({
      source: graphConnection.sourceNodeId,
      target: graphConnection.targetNodeId,
      type: graphConnection.connectionType,
      strength: graphConnection.connectionStrength,
    })
    .from(graphConnection)
    .where(eq(graphConnection.projectId, projectId))
    .orderBy(desc(graphConnection.updatedAt), asc(graphConnection.id))
  // Resolve both endpoint names only from the nodes in this book.
  const titles = new Map(rows.map((row) => [row.id, row.title]))
  return [
    ...rows.map(
      (row) =>
        `[构思 · ${row.type}${row.subType ? ` · ${row.subType}` : ""} · (${row.x ?? 0}, ${row.y ?? 0})] ${row.title}　${row.description ?? ""}`
    ),
    ...links.flatMap((link) => {
      const from = titles.get(link.source)
      const to = titles.get(link.target)
      return from && to
        ? [`[连线 · ${link.type} · 强度 ${link.strength ?? 1}] ${from} → ${to}`]
        : []
    }),
  ]
}
async function beats(library: AgentLibrary, path?: string) {
  const chapter = path ? requireEntry(library, path) : undefined
  if (chapter && chapter.kind !== "chapter") {
    throw new ToolProblem("查询细纲请传章节名或章号。")
  }
  const chapters = new Map(library.files.filter((e) => e.kind === "chapter").map((e) => [e.id, e]))
  const rows = await db
    .select({
      title: plotPoint.title,
      description: plotPoint.description,
      chapterId: plotPoint.chapterId,
      status: plotPoint.status,
      workId: plotPoint.workId,
    })
    .from(plotPoint)
    .where(scopedTo(plotPoint, library.projectId))
    .orderBy(asc(plotPoint.order))
  return rows.flatMap((row) => {
    if (chapter && row.chapterId !== chapter.id) {
      return []
    }
    const entry = row.chapterId ? chapters.get(row.chapterId) : undefined
    if (row.chapterId && (!entry || (row.workId && entry.workId !== row.workId))) {
      return []
    }
    return [`[${entry?.path ?? "全书大纲"} · ${row.status}] ${row.title}　${row.description ?? ""}`]
  })
}
function stats(library: AgentLibrary) {
  const chapters = library.files.filter((f) => f.kind === "chapter")
  const words = chapters.reduce((sum, c) => sum + (c.words ?? 0), 0)
  return [
    `共 ${chapters.length} 章，正文 ${words} 字，资料及素材 ${library.files.length - chapters.length} 份。`,
    ...chapters.map((c) => `${c.path}　${c.words ?? 0} 字`),
  ]
}
export async function lookup(library: AgentLibrary, args: ToolArgument<"story_lookup">) {
  const kind = args.category ?? (args.path ? "beats" : "all")
  if (args.path && kind !== "beats") {
    throw new ToolProblem("path 只适用于 beats。查设定请改用 query。")
  }
  const tasks: Promise<string[]>[] = []
  const want = (s: string) => kind === "all" || kind === s
  for (const key of kinds) {
    if (want(categories[key])) {
      tasks.push(codex(library.projectId, key))
    }
  }
  if (want("memory")) {
    tasks.push(memories(library.projectId))
  }
  if (want("beats")) {
    tasks.push(beats(library, args.path))
  }
  if (want("canvas")) {
    tasks.push(canvas(library.projectId))
  }
  if (kind === "stats") {
    tasks.push(Promise.resolve(stats(library)))
  }
  const wanted = fold(args.query ?? "")
  const rows = (await Promise.all(tasks))
    .flat()
    .filter((line) => fold(line).includes(wanted))
    .map((line) => (line.length > 2400 ? `${line.slice(0, 2400).toWellFormed()}…` : line))
  return {
    label: kind === "stats" ? "字数统计" : `查阅设定和剧情（${rows.length} 项）`,
    ...pageOf(rows, args, 16),
  }
}

export interface StoryAddition extends AgentAdditionInput {
  chapterId?: string
  id?: string
}
async function prepareBeat(
  library: AgentLibrary,
  input: AgentAdditionInput
): Promise<StoryAddition> {
  if (!input.path || input.aliases?.length) {
    throw new ToolProblem("细纲必须指明所属章节 path，不需要别名。")
  }
  const target = requireEntry(library, input.path)
  if (target.kind !== "chapter") {
    throw new ToolProblem("细纲只能添加到章节中。")
  }
  const rows = await db
    .select({ title: plotPoint.title, chapterId: plotPoint.chapterId })
    .from(plotPoint)
    .where(scopedTo(plotPoint, library.projectId))
  if (rows.some((r) => r.chapterId === target.id && fold(r.title) === fold(input.title))) {
    throw new ToolProblem("本章已有同名细纲，不会重复创建。请用 story_lookup 查看。")
  }
  return { ...input, path: target.path, chapterId: target.id }
}
async function prepareSetting(
  library: AgentLibrary,
  input: AgentAdditionInput
): Promise<StoryAddition> {
  if (input.kind === "beat" || input.path) {
    throw new ToolProblem("新增设定无需指定文件路径。")
  }
  const entries = await items(library.projectId, input.kind)
  const names = new Set([input.title, ...(input.aliases ?? [])].map(fold))
  const existing = entries.find((e) =>
    [e.name, ...(e.aliases ?? [])].some((n) => names.has(fold(n)))
  )
  if (existing) {
    throw new ToolProblem(
      `已有同名或同别名的${labels[input.kind]}「${existing.name}」。请查阅现有设定。`
    )
  }
  return input
}
export async function addStoryItem(
  library: AgentLibrary,
  input: AgentAdditionInput,
  review: boolean,
  key: string
) {
  const item = await (input.kind === "beat"
    ? prepareBeat(library, input)
    : prepareSetting(library, input))
  const detail = `${labels[input.kind]} · ${input.title}`
  if (review) {
    return {
      addition: item,
      label: `待采用的${detail}`,
      content: "已生成草稿，尚未写入。请等作者采用。",
    }
  }
  const id = crypto.randomUUID()
  const now = secondResolutionNow()
  const common = {
    projectId: library.projectId,
    id,
    description: item.description,
    updatedAt: now,
    createdAt: now,
  }
  library.signal?.throwIfAborted()
  const receipt = library.saveReceipt?.({ addition: { ...item, id }, label: `已添加${detail}` }, [
    key,
  ])
  if (item.kind === "beat") {
    const order = sql<number>`(select max(0,coalesce(max(${plotPoint.order}),0))+1 from ${plotPoint} where ${scopedTo(plotPoint, library.projectId)})`
    await createWithReceipt(
      db
        .insert(plotPoint)
        .values({ ...common, title: item.title, chapterId: item.chapterId, type: "custom", order }),
      receipt
    )
  } else {
    const fields = { ...common, name: item.title, aliases: item.aliases ?? [] }
    if (item.kind === "character") {
      await createWithReceipt(db.insert(character).values(fields), receipt)
    }
    if (item.kind === "location") {
      await createWithReceipt(db.insert(location).values(fields), receipt)
    }
    if (item.kind === "lore") {
      await createWithReceipt(db.insert(lore).values(fields), receipt)
    }
  }
  return {
    addition: { ...item, id },
    label: `已添加${detail}`,
    content: "已保存到本书。没有覆盖现有记录。",
  }
}
