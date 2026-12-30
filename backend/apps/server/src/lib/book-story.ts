import {
  and,
  eq,
  exists,
  getTableColumns,
  inArray,
  isNull,
  ne,
  notExists,
  or,
  type SQL,
  sql,
} from "drizzle-orm"
import type { BatchItem } from "drizzle-orm/batch"
import type { SQLiteColumn } from "drizzle-orm/sqlite-core"
import { z } from "zod"
import { db } from "../db"
import {
  chapter,
  character,
  connectionTypeEnum,
  graphConnection,
  graphNode,
  graphNodeTypeEnum,
  location,
  lore,
  plotPoint,
  plotPointStatusEnum,
  plotPointTypeEnum,
  project,
  storyElementTypeEnum,
  storyFact,
  storyFactCategoryEnum,
  storyFactStatusEnum,
  work,
} from "../db/schema"
import { type AgentLibrary, fold, requireEntry, ToolProblem } from "./agent-library"
import type { BookChange } from "./book-change"
import { entityAliases } from "./entity-aliases"
import { storyFactFingerprint } from "./story-analysis"

const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((s) => s.isWellFormed())
const titleSchema = text(120)
const pathSchema = text(240).optional()
const mode = z.enum(["create", "update"]).optional().describe("默认新增，修改须传 update")
const rename = {
  title: titleSchema.describe("新增时为新名称，修改时为原名称"),
  newTitle: titleSchema.optional(),
  description: text(12_000).optional(),
}
const plotStatus = z.enum(plotPointStatusEnum).optional()
const coordinate = z.number().int().min(-1_000_000).max(1_000_000).optional()
export const storyTools = {
  story_edit: {
    title: "修改设定或细纲",
    description:
      "按原名修改本书人物、地点、世界观或章节细纲。beat 必填章节 path，只有 beat 可设 status。aliases 是完整新别名列表。",
    access: "write",
    schema: z.strictObject({
      kind: z.enum(["character", "location", "lore", "beat"]),
      ...rename,
      path: pathSchema,
      status: plotStatus,
      aliases: z.array(text(60)).max(20).optional(),
    }),
  },
  memory_save: {
    title: "记录或更新故事记忆",
    description:
      "按类别和主题保存伏笔、人物状态、关系、时间线、世界规则或一致性问题。新增须传 content，path 指来源章节。修改同名记忆可用原文 originalContent 区分。",
    access: "write",
    schema: z.strictObject({
      mode,
      category: z.enum(storyFactCategoryEnum),
      subject: text(160),
      content: text(1600).optional(),
      status: z.enum(storyFactStatusEnum).optional(),
      severity: z.number().int().min(1).max(3).optional(),
      evidence: text(300).optional(),
      path: pathSchema,
      originalContent: text(1600).optional(),
    }),
  },
  plot_save: {
    title: "新增或修改全书情节点",
    description: "按标题新增或修改全书情节点及进度。章节细纲请用 story_add 或 story_edit。",
    access: "write",
    schema: z.strictObject({
      mode,
      ...rename,
      status: plotStatus,
      type: z.enum(plotPointTypeEnum).optional(),
    }),
  },
  canvas_edit: {
    title: "新增或修改画布节点",
    description:
      "按标题新增、重命名、移动构思画布节点或更新描述。nodeType 和 subType 只在创建时使用。",
    access: "write",
    schema: z.strictObject({
      mode,
      ...rename,
      nodeType: z.enum(graphNodeTypeEnum).optional(),
      subType: z.enum(storyElementTypeEnum).optional(),
      positionX: coordinate,
      positionY: coordinate,
    }),
  },
  canvas_link: {
    title: "新增或修改画布连线",
    description:
      "按起点 source 和终点 target 的画布节点标题新增有向连线，或修改现有连线类型和强度。",
    access: "write",
    schema: z.strictObject({
      mode,
      source: titleSchema,
      target: titleSchema,
      connectionType: z.enum(connectionTypeEnum),
      connectionStrength: z.number().int().min(1).max(5).optional(),
    }),
  },
} as const

type Input<K extends keyof typeof storyTools> = z.infer<(typeof storyTools)[K]["schema"]>
const settings = { character, location, lore }
const names = { character: "人物", location: "地点", lore: "世界观" }
type Setting = keyof typeof settings
const nullable = z.string().nullable()
const endpoint = z.strictObject({ id: z.string(), title: z.string() })
const chapterSchema = endpoint.extend({ order: z.int(), workId: z.string() }).nullable()
type Source = z.infer<typeof chapterSchema>
const settingFields = z.strictObject({
  name: z.string(),
  description: nullable,
  aliases: z.array(z.string()).nullable(),
})
const plotFields = z.strictObject({
  title: z.string(),
  description: nullable,
  status: z.enum(plotPointStatusEnum),
  type: z.enum(plotPointTypeEnum).nullable(),
})
const factFields = z.strictObject({
  content: z.string(),
  status: z.enum(storyFactStatusEnum),
  severity: z.int(),
  evidence: nullable,
  fingerprint: z.string(),
})
const nodeFields = z.strictObject({
  title: z.string(),
  description: nullable,
  positionX: z.number().nullable(),
  positionY: z.number().nullable(),
})
const linkFields = z.strictObject({
  connectionType: z.enum(connectionTypeEnum),
  connectionStrength: z.int().nullable(),
})

// Persist only editable fields plus the identities needed to recheck ownership.
// Do not accept arbitrary column names from a stored proposal, even for undo.
const record = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.enum(["character", "location", "lore"]),
    workId: nullable,
    metadata: nullable,
    original: settingFields,
    proposed: settingFields,
  }),
  z.strictObject({
    kind: z.literal("plot"),
    workId: nullable,
    source: chapterSchema,
    original: plotFields.nullable(),
    proposed: plotFields,
  }),
  z.strictObject({
    kind: z.literal("memory"),
    category: z.enum(storyFactCategoryEnum),
    subject: z.string(),
    source: chapterSchema,
    original: factFields.nullable(),
    proposed: factFields,
  }),
  z.strictObject({
    kind: z.literal("node"),
    nodeType: z.enum(graphNodeTypeEnum),
    subType: nullable,
    original: nodeFields.nullable(),
    proposed: nodeFields,
  }),
  z.strictObject({
    kind: z.literal("link"),
    source: endpoint,
    target: endpoint,
    original: linkFields.nullable(),
    proposed: linkFields,
  }),
])
type RecordData = z.infer<typeof record>
const stored = z.strictObject({
  projectId: z.string(),
  id: z.string(),
  base: z.int().nullable(),
  stamp: z.int(),
  record,
})
type Stored = z.infer<typeof stored>

// Review cards are for the author. Lookup still returns the enum keys used by the tools.
const terms = {
  ...names,
  foreshadowing: "伏笔",
  character_state: "人物状态",
  relationship: "人物关系",
  timeline: "时间线",
  world_rule: "世界规则",
  continuity_issue: "前后矛盾",
  active: "有效",
  resolved: "已解决",
  superseded: "已替代",
  warning: "待核对",
  planned: "计划中",
  in_progress: "进行中",
  completed: "已完成",
  inciting_incident: "诱发事件",
  plot_point_1: "第一情节点",
  midpoint: "中点",
  plot_point_2: "第二情节点",
  climax: "高潮",
  resolution: "结局",
  custom: "自定义",
  story_element: "故事元素",
  plot_thread: "情节线",
  premise: "故事前提",
  act: "幕",
  chapter: "章节",
  scene: "场景",
  beat: "节拍",
  plot_point: "情节点",
  story_flow: "故事流向",
  character_arc: "角色关系",
  setting: "地点关联",
  thematic: "主题关联",
  reference: "引用",
}

function describe(item: RecordData, after: boolean) {
  const field = after ? item.proposed : item.original
  if (!field) {
    return ""
  }
  if ("name" in field) {
    const aliases = entityAliases({
      aliases: field.aliases,
      metadata: "metadata" in item ? item.metadata : null,
    })
    return [field.name, aliases.length ? `别名　${aliases.join("、")}` : "", field.description]
      .filter(Boolean)
      .join("\n")
  }
  if ("content" in field) {
    return [
      field.content,
      `状态　${terms[field.status]}　级别　${field.severity}`,
      field.evidence && `依据　${field.evidence}`,
    ]
      .filter(Boolean)
      .join("\n")
  }
  if ("connectionType" in field) {
    return `${terms[field.connectionType]}　强度　${field.connectionStrength ?? 1}`
  }
  const details =
    "positionX" in field
      ? `位置　(${field.positionX ?? 0}, ${field.positionY ?? 0})`
      : `${terms[field.type ?? "custom"]}　${terms[field.status]}`
  return [field.title, field.description, details].filter(Boolean).join("\n")
}

function plan(
  library: AgentLibrary,
  tool: keyof typeof storyTools,
  label: string,
  row: { id: string; updatedAt: Date } | undefined,
  item: RecordData
): BookChange {
  const base = row ? Math.floor(row.updatedAt.getTime() / 1000) : null
  const stamp = Math.max(Math.floor(Date.now() / 1000), (base ?? 0) + 1)
  if (JSON.stringify(item.original) === JSON.stringify(item.proposed)) {
    throw new ToolProblem("内容没有变化，无需重复保存。")
  }
  return {
    id: crypto.randomUUID(),
    tool,
    label: (row ? "修改" : "新增") + label,
    saved: false,
    canUndo: !!row,
    before: describe(item, false),
    after: describe(item, true),
    data: {
      projectId: library.projectId,
      id: row?.id ?? crypto.randomUUID(),
      base,
      stamp,
      record: item,
    },
  }
}

function unique<T>(rows: T[], label: string): T {
  if (rows.length !== 1) {
    throw new ToolProblem(
      `${rows.length ? "匹配到多个" : "未找到"}${label}，请用 story_lookup 核对本书内容。`
    )
  }
  return rows[0]
}
function chapterRef(library: AgentLibrary, pathOrId: string) {
  const { id, title, order, kind, workId } = requireEntry(library, pathOrId)
  if (kind !== "chapter" || !workId) {
    throw new ToolProblem("请指定本书中的章节。")
  }
  return { id, title, order, workId }
}
function scope(table: (typeof settings)[Setting] | typeof plotPoint, projectId: string) {
  return or(
    and(eq(table.projectId, projectId), isNull(table.workId)),
    and(
      isNull(table.projectId),
      inArray(
        table.workId,
        db.select({ id: work.id }).from(work).where(eq(work.projectId, projectId))
      )
    )
  )
}
function same(a: string, b: string) {
  return a === b || (!!fold(a) && fold(a) === fold(b))
}
function settingRows(projectId: string, kind: Setting) {
  const t = settings[kind]
  return db
    .select({
      id: t.id,
      workId: t.workId,
      updatedAt: t.updatedAt,
      name: t.name,
      description: t.description,
      aliases: t.aliases,
      metadata: t.metadata,
    })
    .from(t)
    .where(scope(t, projectId))
}
function checkNames(
  rows: Awaited<ReturnType<typeof settingRows>>,
  id: string,
  values: z.infer<typeof settingFields>,
  metadata: string | null
) {
  const entries = [values.name, ...entityAliases({ ...values, metadata })].map(fold)
  const reserved = new Set(entries)
  if (
    !entries.every(Boolean) ||
    entries.length !== reserved.size ||
    rows.some(
      (row) => row.id !== id && [row.name, ...entityAliases(row)].some((v) => reserved.has(fold(v)))
    )
  ) {
    throw new ToolProblem("名称或别名重复，请用 story_lookup 核对。")
  }
}
async function editSetting(library: AgentLibrary, input: Input<"story_edit">) {
  const { kind, path, title, aliases, status } = input
  if (kind === "beat") {
    if (!path || aliases) {
      throw new ToolProblem("修改细纲须提供章节 path，不能带别名。")
    }
    return savePlot(library, { ...input, mode: "update" }, chapterRef(library, path))
  }
  if (path || status) {
    throw new ToolProblem("只有细纲可指定章节或进度。")
  }
  const rows = await settingRows(library.projectId, kind)
  const row = unique(
    rows.filter((r) => [r.name, ...entityAliases(r)].some((v) => same(v, title))),
    names[kind]
  )
  const original = { name: row.name, description: row.description, aliases: row.aliases }
  const proposed = {
    name: input.newTitle ?? row.name,
    description: input.description ?? row.description,
    aliases: aliases ?? row.aliases,
  }
  if (input.newTitle || aliases) {
    checkNames(rows, row.id, proposed, row.metadata)
  }
  return plan(library, "story_edit", `${names[kind]} · ${row.name}`, row, {
    kind,
    original,
    proposed,
    workId: row.workId,
    metadata: row.aliases === null ? row.metadata : null,
  })
}
async function savePlot(library: AgentLibrary, input: Input<"plot_save">, source: Source) {
  const rows = await db
    .select()
    .from(plotPoint)
    .where(
      and(
        scope(plotPoint, library.projectId),
        source ? eq(plotPoint.chapterId, source.id) : isNull(plotPoint.chapterId)
      )
    )
  const label = source ? `第${source.order}章细纲` : "全书情节点"
  const row =
    input.mode === "update"
      ? unique(
          rows.filter((r) => same(r.title, input.title)),
          label
        )
      : undefined
  if (source && row?.workId && row.workId !== source.workId) {
    throw new ToolProblem("细纲所属章节不一致，请重新核对。")
  }
  const title = newName(input, row, rows)
  const original = row
    ? { title: row.title, description: row.description, status: row.status, type: row.type }
    : null
  const proposed = {
    title,
    description: input.description ?? row?.description ?? null,
    status: input.status ?? row?.status ?? "planned",
    type: input.type ?? (row ? row.type : "custom"),
  }
  return plan(
    library,
    source ? "story_edit" : "plot_save",
    `${label} · ${row?.title ?? title}`,
    row,
    {
      kind: "plot",
      original,
      proposed,
      source,
      workId: row?.workId ?? null,
    }
  )
}
type Named = z.infer<typeof endpoint>
function newName(
  input: { title: string; newTitle?: string },
  row: Named | undefined,
  rows: Named[]
) {
  if (!row && input.newTitle) {
    throw new ToolProblem("新增只需 title。改名须传 mode=update。")
  }
  const name = input.newTitle ?? row?.title ?? input.title
  if (rows.some((r) => r.id !== row?.id && same(r.title, name))) {
    throw new ToolProblem("已存在同名条目，请用 story_lookup 核对。修改请传 mode=update。")
  }
  return name
}

async function saveMemory(library: AgentLibrary, input: Input<"memory_save">) {
  const { category, subject, originalContent } = input
  const from = input.path ? chapterRef(library, input.path) : null
  const rows = await db
    .select()
    .from(storyFact)
    .where(and(eq(storyFact.projectId, library.projectId), eq(storyFact.category, category)))
  const row =
    input.mode === "update"
      ? unique(
          rows.filter(
            (r) =>
              same(r.subject, subject) &&
              (!from || from.id === r.sourceChapterId) &&
              (!originalContent || r.content === originalContent)
          ),
          "故事记忆"
        )
      : undefined
  const content = input.content ?? row?.content
  if (!content || (!row && originalContent)) {
    throw new ToolProblem("新增记忆请填写 content，只有修改时可指定 originalContent。")
  }
  const source = row?.sourceChapterId ? chapterRef(library, row.sourceChapterId) : from
  const original = row
    ? {
        content: row.content,
        status: row.status,
        severity: row.severity,
        evidence: row.evidence,
        fingerprint: row.fingerprint,
      }
    : null
  const fields = {
    content,
    status: input.status ?? row?.status ?? (category === "continuity_issue" ? "warning" : "active"),
    severity: input.severity ?? row?.severity ?? 1,
    evidence: input.evidence ?? row?.evidence ?? null,
  }
  const fingerprint =
    row && content === row.content
      ? row.fingerprint
      : storyFactFingerprint({
          ...fields,
          subject: row?.subject ?? subject,
          category,
          evidence: fields.evidence ?? "",
        })
  if (rows.some((r) => r.id !== row?.id && r.fingerprint === fingerprint)) {
    throw new ToolProblem("这条记忆已存在，请核对原文。")
  }
  const label = `记忆 · ${terms[category]} · ${row?.subject ?? subject}${source ? `（第${source.order}章）` : ""}`
  return plan(library, "memory_save", label, row, {
    kind: "memory",
    category,
    subject: row?.subject ?? subject,
    source,
    original,
    proposed: { ...fields, fingerprint },
  })
}
function nodes(projectId: string) {
  const t = graphNode
  return db
    .select({
      id: t.id,
      title: t.title,
      description: t.description,
      nodeType: t.nodeType,
      subType: t.subType,
      positionX: t.positionX,
      positionY: t.positionY,
      updatedAt: t.updatedAt,
    })
    .from(t)
    .where(eq(t.projectId, projectId))
}
async function saveNode(library: AgentLibrary, input: Input<"canvas_edit">) {
  const rows = await nodes(library.projectId)
  const row =
    input.mode === "update"
      ? unique(
          rows.filter((r) => same(r.title, input.title)),
          "画布节点"
        )
      : undefined
  const nodeType = row?.nodeType ?? input.nodeType ?? "story_element"
  if (
    (row && (input.nodeType || input.subType)) ||
    (input.subType && nodeType !== "story_element")
  ) {
    throw new ToolProblem("节点类型仅在创建时指定，只有 story_element 可指定 subType。")
  }
  const title = newName(input, row, rows)
  const original = row
    ? {
        title: row.title,
        description: row.description,
        positionX: row.positionX,
        positionY: row.positionY,
      }
    : null
  const proposed = {
    title,
    description: input.description ?? row?.description ?? null,
    positionX: input.positionX ?? (row ? row.positionX : (rows.length % 4) * 320),
    positionY: input.positionY ?? (row ? row.positionY : Math.floor(rows.length / 4) * 240),
  }
  const subType = row ? row.subType : (input.subType ?? null)
  const subtypeLabel = z.enum(storyElementTypeEnum).safeParse(subType)
  const typeLabel = subtypeLabel.success ? terms[subtypeLabel.data] : terms[nodeType]
  return plan(library, "canvas_edit", `画布 · ${row?.title ?? title}（${typeLabel}）`, row, {
    kind: "node",
    nodeType,
    subType,
    original,
    proposed,
  })
}
async function saveLink(library: AgentLibrary, input: Input<"canvas_link">) {
  const rows = await nodes(library.projectId)
  function resolve(title: string) {
    const row = unique(
      rows.filter((r) => same(r.title, title)),
      "画布节点"
    )
    return { id: row.id, title: row.title }
  }
  const source = resolve(input.source)
  const target = resolve(input.target)
  if (source.id === target.id) {
    throw new ToolProblem("连线的起点和终点不能相同。")
  }
  const links = await db
    .select()
    .from(graphConnection)
    .where(
      and(
        eq(graphConnection.projectId, library.projectId),
        eq(graphConnection.sourceNodeId, source.id),
        eq(graphConnection.targetNodeId, target.id)
      )
    )
  const row = input.mode === "update" ? unique(links, "画布连线") : undefined
  if (!row && links.length) {
    throw new ToolProblem("已有这条连线，请传 mode=update 修改。")
  }
  const original = row
    ? { connectionType: row.connectionType, connectionStrength: row.connectionStrength }
    : null
  const proposed = {
    connectionType: input.connectionType,
    connectionStrength: input.connectionStrength ?? (row ? row.connectionStrength : 1),
  }
  return plan(library, "canvas_link", `连线 · ${source.title} → ${target.title}`, row, {
    kind: "link",
    source,
    target,
    original,
    proposed,
  })
}

export async function planStory(
  library: AgentLibrary,
  name: string,
  args: unknown
): Promise<BookChange> {
  library.signal?.throwIfAborted()
  switch (name) {
    case "story_edit":
      return await editSetting(library, storyTools.story_edit.schema.parse(args))
    case "plot_save":
      return await savePlot(library, storyTools.plot_save.schema.parse(args), null)
    case "memory_save":
      return await saveMemory(library, storyTools.memory_save.schema.parse(args))
    case "canvas_edit":
      return await saveNode(library, storyTools.canvas_edit.schema.parse(args))
    case "canvas_link":
      return await saveLink(library, storyTools.canvas_link.schema.parse(args))
    default:
      throw new ToolProblem("无法识别的设定工具。")
  }
}

function conflict(): never {
  throw new ToolProblem("本书中的目标、关联或内容已有变化，未写入。请重新查阅后再试。")
}

function validChapter(projectId: string, ref: Source) {
  if (!ref) {
    return
  }
  return exists(
    db
      .select({ id: chapter.id })
      .from(chapter)
      .innerJoin(work, eq(work.id, chapter.workId))
      .where(
        and(
          eq(work.projectId, projectId),
          eq(chapter.id, ref.id),
          eq(chapter.workId, ref.workId),
          eq(chapter.title, ref.title),
          eq(chapter.order, ref.order)
        )
      )
  )
}
function validNode(projectId: string, node: Named) {
  return exists(
    db
      .select({ id: graphNode.id })
      .from(graphNode)
      .where(
        and(
          eq(graphNode.projectId, projectId),
          eq(graphNode.id, node.id),
          eq(graphNode.title, node.title)
        )
      )
  )
}
type Table =
  | (typeof settings)[Setting]
  | typeof plotPoint
  | typeof storyFact
  | typeof graphNode
  | typeof graphConnection
type Fields = Record<string, string | number | string[] | null | SQL>

// Guarded INSERT ... SELECT checks the source and target identities atomically.
// Drizzle emits the INSERT columns in schema order, including nullable columns.
function insertRow(table: Table, values: Fields, guard: SQL | undefined) {
  const fields = Object.keys(getTableColumns(table)).map((key) => sql`${values[key] ?? null}`)
  return db
    .insert(table)
    .select(sql`select ${sql.join(fields, sql`, `)} where ${guard}`)
    .onConflictDoNothing()
    .returning({ id: table.id })
}
function mutation(
  data: Stored,
  undo: boolean,
  table: Table,
  guard: SQL | undefined,
  extra: Fields = {}
) {
  const { projectId, id, base, stamp, record: item } = data
  const original = undo ? item.proposed : item.original
  const proposed = undo ? item.original : item.proposed
  if (!proposed || (!original && (undo || base !== null))) {
    conflict()
  }
  if (!original) {
    return insertRow(
      table,
      { id, projectId, ...proposed, ...extra, createdAt: stamp, updatedAt: stamp },
      and(
        guard,
        exists(db.select({ id: project.id }).from(project).where(eq(project.id, projectId)))
      )
    )
  }
  if (base === null || stamp <= base) {
    conflict()
  }
  const columns: Record<string, SQLiteColumn> = getTableColumns(table)
  const matches = Object.entries(original).map(
    ([key, value]) =>
      sql`${columns[key]} is ${Array.isArray(value) ? JSON.stringify(value) : value}`
  )
  const updatedAt = new Date(
    (undo ? Math.max(stamp + 1, Math.floor(Date.now() / 1000)) : stamp) * 1000
  )
  return db
    .update(table)
    .set({ ...proposed, updatedAt })
    .where(
      and(
        eq(table.id, id),
        eq(table.updatedAt, new Date((undo ? stamp : base) * 1000)),
        guard,
        ...matches
      )
    )
    .returning({ id: table.id })
}

function plotMutation(data: Stored, undo: boolean, item: Extract<RecordData, { kind: "plot" }>) {
  const { projectId, id } = data
  const { workId, source } = item
  const next = undo ? item.original : item.proposed
  if (
    !next ||
    (source && workId && source.workId !== workId) ||
    (!item.original && (workId || source))
  ) {
    conflict()
  }
  const inBook = scope(plotPoint, projectId)
  const inChapter = sql`${plotPoint.chapterId} is ${source?.id ?? null}`
  const available = notExists(
    db
      .select({ id: plotPoint.id })
      .from(plotPoint)
      .where(and(inBook, inChapter, ne(plotPoint.id, id), eq(plotPoint.title, next.title)))
  )
  const owner = item.original
    ? and(inBook, inChapter, sql`${plotPoint.workId} is ${workId}`)
    : undefined
  const order = sql`(select max(0,coalesce(max(${plotPoint.order}),0))+1 from ${plotPoint} where ${inBook})`
  return mutation(data, undo, plotPoint, and(owner, validChapter(projectId, source), available), {
    order,
  })
}
function makeMutation(data: Stored, undo: boolean) {
  const { record: item, projectId, id } = data
  switch (item.kind) {
    case "plot":
      return plotMutation(data, undo, item)
    case "memory": {
      const { source, subject, category } = item
      const sourceChapterId = source?.id ?? null
      const fingerprint = undo ? item.original?.fingerprint : item.proposed.fingerprint
      if (!fingerprint) {
        conflict()
      }
      const owned = eq(storyFact.projectId, projectId)
      const owner = item.original
        ? and(
            owned,
            eq(storyFact.category, category),
            eq(storyFact.subject, subject),
            sql`${storyFact.sourceChapterId} is ${sourceChapterId}`
          )
        : undefined
      const available = notExists(
        db
          .select({ id: storyFact.id })
          .from(storyFact)
          .where(and(owned, ne(storyFact.id, id), eq(storyFact.fingerprint, fingerprint)))
      )
      return mutation(
        data,
        undo,
        storyFact,
        and(owner, validChapter(projectId, source), available),
        {
          sourceChapterId,
          subject,
          category,
          firstSeenOrder: source?.order ?? null,
          lastSeenOrder: source?.order ?? null,
        }
      )
    }
    case "node": {
      const { nodeType, subType } = item
      const next = undo ? item.original : item.proposed
      if (!next) {
        conflict()
      }
      const owned = eq(graphNode.projectId, projectId)
      const owner = item.original
        ? and(owned, eq(graphNode.nodeType, nodeType), sql`${graphNode.subType} is ${subType}`)
        : undefined
      const available = notExists(
        db
          .select({ id: graphNode.id })
          .from(graphNode)
          .where(and(owned, ne(graphNode.id, id), eq(graphNode.title, next.title)))
      )
      return mutation(data, undo, graphNode, and(owner, available), {
        nodeType,
        subType,
        wordCount: 0,
      })
    }
    case "link": {
      const { source, target } = item
      const endpoints = and(
        eq(graphConnection.projectId, projectId),
        eq(graphConnection.sourceNodeId, source.id),
        eq(graphConnection.targetNodeId, target.id)
      )
      const owner = item.original
        ? endpoints
        : notExists(db.select({ id: graphConnection.id }).from(graphConnection).where(endpoints))
      return mutation(
        data,
        undo,
        graphConnection,
        and(owner, validNode(projectId, source), validNode(projectId, target)),
        {
          sourceNodeId: source.id,
          targetNodeId: target.id,
        }
      )
    }
    default: {
      const t = settings[item.kind]
      const legacy =
        item.original.aliases === null ? sql`${t.metadata} is ${item.metadata}` : undefined
      return mutation(
        data,
        undo,
        t,
        and(scope(t, projectId), sql`${t.workId} is ${item.workId}`, legacy)
      )
    }
  }
}

export async function commitStory(
  library: AgentLibrary,
  change: BookChange,
  undo: boolean,
  receipt?: BatchItem<"sqlite">
): Promise<void> {
  const data = stored.parse(change.data)
  const item = data.record
  if (data.projectId !== library.projectId || (undo && !(change.canUndo && item.original))) {
    conflict()
  }
  if (
    "metadata" in item &&
    (item.proposed.name !== item.original.name ||
      JSON.stringify(item.proposed.aliases) !== JSON.stringify(item.original.aliases))
  ) {
    checkNames(
      await settingRows(data.projectId, item.kind),
      data.id,
      undo ? item.original : item.proposed,
      item.metadata
    )
  }
  library.signal?.throwIfAborted()
  const query = makeMutation(data, undo)
  if (receipt) {
    // Keep the receipt directly after the guarded write. A missing message or
    // a skipped receipt must also roll back the story change in this batch.
    const acknowledged = db
      .select({ ok: sql`case when changes() = 1 then 1 else json('missing_receipt') end` })
      .from(sql`(select 1)`)
    try {
      await db.batch([query, receipt, acknowledged])
    } catch {
      conflict()
    }
    return
  }
  const [saved] = await db.batch([query])
  if (saved.length !== 1 || saved[0].id !== data.id) {
    conflict()
  }
}
