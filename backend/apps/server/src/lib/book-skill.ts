import { and, eq, sql } from "drizzle-orm"
import type { BatchItem } from "drizzle-orm/batch"
import { z } from "zod"
import { db } from "../db"
import { aiSkill } from "../db/schema"
import { storedSkillManifest } from "./agent-context"
import { type AgentLibrary, ToolProblem } from "./agent-library"
import type { BookChange } from "./book-change"
import { BAD_NAME, manualOnlyLocked, readSkillManifest, skillTriggers } from "./skill-package"

const label = z.string().trim().min(1).max(80)
const schema = z.strictObject({
  skill: z
    .string()
    .trim()
    .min(1)
    .max(240)
    .optional()
    .describe("修改时填本书已有技能的精确名称或 ID。新建时省略"),
  name: label.optional().describe("新建必填。修改时省略则不改名"),
  description: z.string().trim().min(1).max(1024).optional().describe("简述技能用途和适用场景"),
  instructions: z
    .string()
    .trim()
    .min(1)
    .max(12_000)
    .describe("完整、可复用的 Markdown 指令，含步骤和验收方式"),
  triggers: z.array(label).max(20).optional().describe("用于自动选用的短语"),
  manualOnly: z.boolean().optional().describe("仅手动调用。更新时不会放宽已有的手动限制"),
})

export const skillTool = {
  access: "write",
  title: "编写技能",
  description:
    "按作者要求新建或修改本书技能库里的技能。新建传 name 和 instructions，修改先用 skill_view 核对，再传 skill 和完整 instructions。只能保存文本，不能执行脚本或改动其他作品。",
  schema,
} as const

type Skill = typeof aiSkill.$inferSelect
type Value = Pick<Skill, "name" | "instructions" | "description" | "manifest">
interface Snapshot extends Value {
  enabled: boolean
  time: number
}
interface Edit extends Record<string, unknown> {
  id: string
  next: Snapshot
  original: Snapshot | null
  projectId: string
  userId: string
}
function snapshot(skill: Skill): Snapshot {
  return {
    name: skill.name,
    description: skill.description,
    instructions: skill.instructions,
    manifest: skill.manifest,
    time: skill.updatedAt.getTime(),
    enabled: skill.isEnabled,
  }
}
function preview(value: Snapshot) {
  const manifest = readSkillManifest(value.manifest)
  const triggers = skillTriggers(manifest)
  const manual = !!manifest.manualOnly || manualOnlyLocked(manifest)
  const policy = manual ? "仅手动调用" : "可自动选用"
  return [
    `${value.name} · ${value.enabled ? policy : "已停用"}`,
    value.description,
    triggers.length ? `触发词 · ${triggers.join("、")}` : "",
    value.instructions,
  ]
    .filter((v) => !!v)
    .join("\n\n")
}
function normalized(name: string) {
  return name.normalize("NFKC").trim().toLowerCase()
}
function owner(library: AgentLibrary) {
  if (!library.userId) {
    throw new ToolProblem("请在当前作品中使用技能库。")
  }
  return library.userId
}
function matching(library: AgentLibrary) {
  return and(eq(aiSkill.userId, owner(library)), eq(aiSkill.projectId, library.projectId))
}
async function named(library: AgentLibrary) {
  return await db
    .select({ id: aiSkill.id, name: aiSkill.name })
    .from(aiSkill)
    .where(matching(library))
}
function duplicate() {
  return new ToolProblem(
    "本书已有同名技能。请先用 skill_view 核对，更新时传 skill 指定原名称或 ID。"
  )
}
async function resolve(library: AgentLibrary, key: string, rows: { name: string; id: string }[]) {
  const matches = rows.filter(
    (item) => item.id === key || normalized(item.name) === normalized(key)
  )
  if (matches.length !== 1) {
    throw new ToolProblem(
      "请指定本书唯一的自定义技能名称或 ID。内置、全局或其他作品的技能只能参考，不能修改。"
    )
  }
  const row = await db
    .select()
    .from(aiSkill)
    .where(and(matching(library), eq(aiSkill.id, matches[0].id)))
    .get()
  if (!row) {
    throw stale()
  }
  return row
}
function stale() {
  return new ToolProblem("技能状态已改变或与本书不符，原内容已保留。请重新核对技能库。")
}
async function updateManifest(current: Skill | undefined, args: z.infer<typeof schema>) {
  const info = current ? await storedSkillManifest(current) : {}
  const locked = manualOnlyLocked(info) || info.manualOnly === true
  if (locked && args.manualOnly === false) {
    throw new ToolProblem("原技能限制为手动调用。请保留原设置，只更新技能文本。")
  }
  if (current && args.triggers === undefined && args.manualOnly === undefined) {
    return current.manifest
  }
  return JSON.stringify({
    ...info,
    ...(args.triggers ? { triggers: [...new Set(args.triggers)] } : {}),
    manualOnly: locked || args.manualOnly === true,
  })
}

export async function planSkill(library: AgentLibrary, raw: unknown): Promise<BookChange> {
  if (!library.skillOnly) {
    throw new ToolProblem("只有作者明确要求编写或更新本书技能时才能使用此工具。")
  }
  const parsed = schema.safeParse(raw)
  if (!parsed.success) {
    throw new ToolProblem("请给出技能名称及完整指令。")
  }
  const args = parsed.data
  const rows = await named(library)
  const existing = args.skill ? await resolve(library, args.skill, rows) : undefined
  const name = args.name ?? existing?.name
  if (!name || BAD_NAME.test(name)) {
    throw new ToolProblem("请给新技能提供一个不含控制字符的名称。")
  }
  if (rows.some((r) => r.id !== existing?.id && normalized(r.name) === normalized(name))) {
    throw duplicate()
  }
  const original = existing ? snapshot(existing) : null
  const next: Snapshot = {
    name,
    instructions: args.instructions,
    description: args.description ?? original?.description ?? null,
    manifest: await updateManifest(existing, args),
    time: Math.max(Math.floor(Date.now() / 1000) * 1000, (original?.time ?? 0) + 1000),
    enabled: original?.enabled ?? true,
  }
  const id = existing?.id ?? crypto.randomUUID()
  const data: Edit = { id, projectId: library.projectId, userId: owner(library), original, next }
  return {
    tool: "skill_save",
    id,
    data,
    label: (existing ? "修改本书技能 · " : "新建本书技能 · ") + name,
    before: original ? preview(original) : "",
    after: preview(next),
    canUndo: !!existing,
    saved: false,
  }
}

function values(value: Snapshot) {
  return {
    name: value.name,
    description: value.description,
    instructions: value.instructions,
    manifest: value.manifest,
    updatedAt: new Date(value.time),
  }
}

// Guard the entire snapshot, including settings: manual edits can share a SQLite second.
// changes() covers the optional receipt as well, since it requires exactly one changed row.
export async function commitSkill(
  library: AgentLibrary,
  change: BookChange,
  undo: boolean,
  receipt?: BatchItem<"sqlite">
) {
  const edit = change.data as Edit
  if (
    edit.userId !== owner(library) ||
    edit.projectId !== library.projectId ||
    change.id !== edit.id ||
    (undo && !(change.canUndo && edit.original))
  ) {
    throw stale()
  }
  const from = undo ? edit.next : edit.original
  const to =
    undo && edit.original
      ? { ...edit.original, time: Math.max(edit.next.time + 1000, Date.now()) }
      : edit.next
  if (
    (await named(library)).some(
      (r) => r.id !== edit.id && normalized(r.name) === normalized(to.name)
    )
  ) {
    throw duplicate()
  }
  const unique = db
    .select({
      ok: sql`CASE WHEN NOT EXISTS (
    SELECT 1 FROM ai_skill WHERE user_id=${edit.userId} AND project_id=${edit.projectId}
    AND id != ${edit.id} AND name=${to.name} COLLATE NOCASE
  ) THEN 1 ELSE json('duplicate_skill') END`,
    })
    .from(sql`(SELECT 1)`)
  const action = from
    ? db
        .update(aiSkill)
        .set(values(to))
        .where(
          and(
            matching(library),
            eq(aiSkill.id, edit.id),
            eq(aiSkill.updatedAt, new Date(from.time)),
            eq(aiSkill.name, from.name),
            eq(aiSkill.instructions, from.instructions),
            eq(aiSkill.isEnabled, from.enabled),
            sql`${aiSkill.description} IS ${from.description} AND ${aiSkill.manifest} IS ${from.manifest}`
          )
        )
    : db.insert(aiSkill).values({
        id: edit.id,
        userId: edit.userId,
        projectId: edit.projectId,
        ...values(to),
        createdAt: new Date(to.time),
        isEnabled: to.enabled,
      })
  const changed = db
    .select({ ok: sql`CASE WHEN changes() = 1 THEN 1 ELSE json('stale_skill') END` })
    .from(sql`(SELECT 1)`)
  library.signal?.throwIfAborted()
  try {
    await db.batch([unique, action, ...(receipt ? [receipt] : []), changed])
  } catch (error) {
    if (
      [error, error instanceof Error && error.cause].some(
        (e) =>
          e instanceof Error &&
          (e.message.includes("malformed JSON") || e.message.includes("UNIQUE constraint"))
      )
    ) {
      throw stale()
    }
    throw new ToolProblem("本书技能保存失败，请刷新后重新检查。")
  }
}
