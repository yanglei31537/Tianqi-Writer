import { and, asc, desc, eq } from "drizzle-orm"
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core"
import { Hono } from "hono"
import { z } from "zod"
import { db } from "../db"
import { projectDocument } from "../db/schema"
import { staleContent } from "../lib/content-revisions"
import { documentText } from "../lib/material-content"
import { secondResolutionNow } from "../lib/optimistic-concurrency"
import { storyChunkStatements } from "../lib/story-chunks"
import { requireAuth, verifyProjectAccess } from "../middleware/auth"
import type { AiEnv } from "./ai"

const safe = (v: string) => v.isWellFormed() && !v.includes("\0")
const oneLine = /[\r\n\t]/
const label = (n: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(n)
    .refine((s) => safe(s) && !oneLine.test(s))
const schema = z.strictObject({
  title: label(120),
  content: z.string().max(2_000_000).refine(safe).optional(),
  tags: z
    .array(label(80))
    .max(100)
    .transform((values) => [...new Set(values)])
    .optional(),
  source: z.string().trim().max(2048).refine(safe).nullable().optional(),
})
const change = schema
  .partial()
  .extend({ baseUpdatedAt: z.string().optional() })
  .refine((s) => Object.keys(s).some((key) => key !== "baseUpdatedAt"))
const root = "/projects/:projectId/materials"
const path = `${root}/:materialId`
const invalid = { error: "请检查素材标题、内容、标签与来源。", code: "invalid_material" }
const missing = { error: "找不到本项目中的素材。", code: "material_not_found" }
const versionCheck = sqliteTable("material_version_check", {
  id: text("id"),
  projectId: text("project_id"),
  updatedAt: integer("updated_at", { mode: "timestamp" }),
})
type Row = typeof projectDocument.$inferSelect
const separators = /[\\/]/g
function materialPath(title: string, id: string) {
  return `素材库/${title.replace(separators, "／")}（${id}）.md`
}
function present(row: Row) {
  return {
    id: row.id,
    title: row.title,
    content: row.content,
    tags: row.materialTags,
    source: row.materialSource,
    updatedAt: row.updatedAt,
  }
}
function where(projectId: string, id?: string) {
  return and(
    eq(projectDocument.projectId, projectId),
    eq(projectDocument.kind, "material"),
    id === undefined ? undefined : eq(projectDocument.id, id)
  )
}
function load(projectId: string, id: string) {
  return db.select().from(projectDocument).where(where(projectId, id)).get()
}
function guard({ id, projectId, updatedAt }: Row) {
  return db.insert(versionCheck).values({ id, projectId, updatedAt })
}
function index(row: Row, remove = false) {
  return storyChunkStatements({
    projectId: row.projectId,
    sourceType: "document",
    sourceId: row.id,
    sourceOrder: row.sortOrder,
    sourceTitle: row.title,
    content: remove ? "" : documentText(row),
  })
}
export const materialsRouter = new Hono<AiEnv>()
materialsRouter.onError((error, c) => {
  if ([error, error.cause].some((e) => e instanceof Error && e.message.includes("stale_content"))) {
    return c.json(staleContent, 409)
  }
  return c.json({ code: "materials_failed", error: "素材操作失败，请稍后重试。" }, 500)
})
materialsRouter.use(`${root}/*`, requireAuth, verifyProjectAccess)
materialsRouter.get(root, async (c) => {
  const rows = await db
    .select()
    .from(projectDocument)
    .where(where(c.req.param("projectId") ?? ""))
    .orderBy(desc(projectDocument.updatedAt), asc(projectDocument.id))
  return c.json({ materials: rows.map(present) })
})
materialsRouter.get(path, async (c) => {
  const row = await load(c.req.param("projectId") ?? "", c.req.param("materialId") ?? "")
  return row ? c.json({ material: present(row) }) : c.json(missing, 404)
})
materialsRouter.post(root, async (c) => {
  const body = schema.safeParse(await c.req.json().catch(() => null))
  if (!body.success) {
    return c.json(invalid, 400)
  }
  const { title, content, tags, source } = body.data
  const id = crypto.randomUUID()
  const now = secondResolutionNow()
  const row: Row = {
    id,
    projectId: c.req.param("projectId") ?? "",
    title,
    content: content ?? "",
    materialTags: tags ?? [],
    materialSource: source || null,
    kind: "material",
    sortOrder: 0,
    path: materialPath(title, id),
    createdAt: now,
    updatedAt: now,
  }
  await db.batch([db.insert(projectDocument).values(row), guard(row), ...index(row)])
  return c.json({ material: present(row) }, 201)
})
materialsRouter.put(path, async (c) => {
  const body = change.safeParse(await c.req.json().catch(() => null))
  if (!body.success) {
    return c.json(invalid, 400)
  }
  const old = await load(c.req.param("projectId") ?? "", c.req.param("materialId") ?? "")
  if (!old) {
    return c.json(missing, 404)
  }
  const { baseUpdatedAt, content, tags, source } = body.data
  if (baseUpdatedAt !== undefined && baseUpdatedAt !== old.updatedAt.toISOString()) {
    return c.json(staleContent, 409)
  }
  const title = body.data.title ?? old.title
  const patch = {
    title,
    content: content ?? old.content,
    materialTags: tags ?? old.materialTags,
    materialSource: source === undefined ? old.materialSource : source || null,
    updatedAt: new Date(Math.max(secondResolutionNow().getTime(), old.updatedAt.getTime() + 1000)),
    path: materialPath(title, old.id),
  }
  const row = { ...old, ...patch }
  await db.batch([
    guard(old),
    db.update(projectDocument).set(patch).where(where(old.projectId, old.id)),
    guard(row),
    ...index(row),
  ])
  return c.json({ material: present(row) })
})
materialsRouter.delete(path, async (c) => {
  const old = await load(c.req.param("projectId") ?? "", c.req.param("materialId") ?? "")
  if (!old) {
    return c.json(missing, 404)
  }
  await db.batch([
    guard(old),
    ...index(old, true),
    db.delete(projectDocument).where(where(old.projectId, old.id)),
    db.insert(versionCheck).values({ id: old.id, projectId: old.projectId, updatedAt: null }),
  ])
  return c.json({ success: true })
})
