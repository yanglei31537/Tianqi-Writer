import { and, desc, eq, ne, sql } from "drizzle-orm"
import { Hono } from "hono"
import { z } from "zod"
import { db } from "../db"
import { contentRevision, projectDocument } from "../db/schema"
import { createManualRevision, staleContent, writeWithRevision } from "../lib/content-revisions"
import { syncStoryChunks } from "../lib/story-chunks"
import { requireAuth, verifyProjectAccess } from "../middleware/auth"
import { getChapterInProject, syncProjectWordCount } from "./content"

const targetSchema = z.object({
  targetType: z.enum(["chapter", "document"]),
  targetId: z.string().trim().min(1),
})
const manualSchema = targetSchema.extend({ label: z.string().trim().nullish() })
const restoreSchema = z.object({ baseUpdatedAt: z.string().trim().min(1) })
const missingTarget = { error: "找不到对应的章节或资料。", code: "target_not_found" }
const missingRevision = { error: "找不到这个历史版本。", code: "revision_not_found" }
const path = "/projects/:projectId/revisions"
const metadata = {
  id: contentRevision.id,
  reason: contentRevision.reason,
  label: contentRevision.label,
  wordCount: contentRevision.wordCount,
  createdAt: contentRevision.createdAt,
}

function findRevision(projectId: string, id: string) {
  return db
    .select()
    .from(contentRevision)
    .where(and(eq(contentRevision.projectId, projectId), eq(contentRevision.id, id)))
    .get()
}

function findCurrent(projectId: string, target: z.infer<typeof targetSchema>) {
  if (target.targetType === "chapter") {
    return getChapterInProject(projectId, target.targetId)
  }
  return db
    .select({
      id: projectDocument.id,
      title: projectDocument.title,
      order: projectDocument.sortOrder,
      content: projectDocument.content,
      updatedAt: projectDocument.updatedAt,
    })
    .from(projectDocument)
    .where(
      and(
        eq(projectDocument.projectId, projectId),
        eq(projectDocument.id, target.targetId),
        ne(projectDocument.kind, "material")
      )
    )
    .get()
}

export const revisionsRouter = new Hono()

revisionsRouter.onError((_error, c) =>
  c.json({ error: "历史版本暂时不可用，请稍后重试。", code: "revision_failed" }, 500)
)

revisionsRouter.get(path, requireAuth, verifyProjectAccess, async (c) => {
  const projectId = c.req.param("projectId") ?? ""
  const parsed = targetSchema.safeParse(c.req.query())
  if (!parsed.success) {
    return c.json({ error: "请指定章节或资料及其编号。", code: "invalid_target" }, 400)
  }
  const { targetType, targetId } = parsed.data
  const revisions = await db
    .select(metadata)
    .from(contentRevision)
    .where(
      and(
        eq(contentRevision.projectId, projectId),
        eq(contentRevision.targetType, targetType),
        eq(contentRevision.targetId, targetId)
      )
    )
    .orderBy(desc(contentRevision.createdAt), desc(sql`rowid`))
  return c.json({ revisions })
})

revisionsRouter.get(`${path}/:revisionId`, requireAuth, verifyProjectAccess, async (c) => {
  const revision = await findRevision(
    c.req.param("projectId") ?? "",
    c.req.param("revisionId") ?? ""
  )
  if (!revision) {
    return c.json(missingRevision, 404)
  }
  return c.json({ revision })
})

revisionsRouter.post(path, requireAuth, verifyProjectAccess, async (c) => {
  const projectId = c.req.param("projectId") ?? ""
  const parsed = manualSchema.safeParse(await c.req.json().catch(() => null))
  if (!parsed.success) {
    return c.json({ error: "请检查章节、资料编号和版本名称。", code: "invalid_revision" }, 400)
  }
  const current = await findCurrent(projectId, parsed.data)
  if (!current) {
    return c.json(missingTarget, 404)
  }
  const revision = await createManualRevision(
    { projectId, targetType: parsed.data.targetType, current },
    parsed.data.label || null
  )
  if (!revision) {
    return c.json(staleContent, 409)
  }
  return c.json({ revision }, 201)
})

revisionsRouter.post(`${path}/:revisionId/restore`, requireAuth, verifyProjectAccess, async (c) => {
  const projectId = c.req.param("projectId") ?? ""
  const parsed = restoreSchema.safeParse(await c.req.json().catch(() => null))
  if (!parsed.success) {
    return c.json({ error: "请提供当前版本的更新时间。", code: "base_updated_at_required" }, 400)
  }
  const revision = await findRevision(projectId, c.req.param("revisionId") ?? "")
  if (!revision) {
    return c.json(missingRevision, 404)
  }
  const current = await findCurrent(projectId, revision)
  if (!current) {
    return c.json(missingTarget, 404)
  }
  if (parsed.data.baseUpdatedAt !== current.updatedAt.toISOString()) {
    return c.json({ ...staleContent, currentUpdatedAt: current.updatedAt.toISOString() }, 409)
  }
  const { targetType, content } = revision
  const saved = await writeWithRevision({
    projectId,
    targetType,
    current,
    content,
    reason: "restore",
  })
  if (!saved.ok) {
    return c.json(saved.problem, saved.status)
  }
  if (targetType === "chapter") {
    await syncProjectWordCount(projectId, true).catch(() => undefined)
  }
  try {
    await syncStoryChunks({
      projectId,
      sourceType: targetType,
      sourceId: current.id,
      sourceTitle: current.title,
      sourceOrder: current.order,
      content,
    })
  } catch {
    // The source and its recovery snapshot have committed. The index is rebuildable.
  }
  return c.json({ content, updatedAt: saved.updatedAt.toISOString(), wordCount: saved.wordCount })
})
