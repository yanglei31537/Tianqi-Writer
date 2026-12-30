import { and, asc, eq } from "drizzle-orm"
import { Hono } from "hono"
import { db } from "../db"
import { chapter, work } from "../db/schema"
import { entries, type Kind, matchWork } from "../lib/book-check"
import { editorText } from "../lib/editor-text"
import { requireAuth, verifyProjectAccess } from "../middleware/auth"
import type { AiEnv } from "./ai"

const byKind = new Map<string, Kind>([
  ["character", "character"],
  ["characters", "character"],
  ["location", "location"],
  ["locations", "location"],
  ["lore", "lore"],
])
const missing = { error: "找不到本项目中的设定。", code: "entity_not_found" }
export const mentionsRouter = new Hono<AiEnv>()
mentionsRouter.onError((_e, c) =>
  c.json({ error: "读取设定关联失败。", code: "mentions_failed" }, 500)
)
mentionsRouter.get(
  "/projects/:projectId/chapters/:chapterId/mentions",
  requireAuth,
  verifyProjectAccess,
  async (c) => {
    const { projectId, chapterId } = c.req.param()
    const row = await db
      .select({ content: chapter.content, workId: work.id })
      .from(chapter)
      .innerJoin(work, eq(work.id, chapter.workId))
      .where(and(eq(work.projectId, projectId), eq(chapter.id, chapterId)))
      .get()
    if (!row) {
      return c.json({ error: "找不到本项目中的章节。", code: "chapter_not_found" }, 404)
    }
    const match = matchWork(await entries(projectId), row.workId)
    const mentions = [...match(editorText(row.content ?? "").text)].map(
      ({ start, end, matched, data }) => ({
        start,
        end,
        matched,
        entityType: data.entityType,
        entityId: data.entityId,
        name: data.name,
      })
    )
    return c.json({ mentions })
  }
)

mentionsRouter.get(
  "/projects/:projectId/entities/:type/:id/appearances",
  requireAuth,
  verifyProjectAccess,
  async (c) => {
    const { projectId, type, id } = c.req.param()
    const all = await entries(projectId)
    const target = all.find((t) => t.entityType === byKind.get(type) && t.entityId === id)
    if (!target) {
      return c.json(missing, 404)
    }
    const rows = await db
      .select({
        chapterId: chapter.id,
        title: chapter.title,
        order: chapter.order,
        content: chapter.content,
        workId: work.id,
      })
      .from(chapter)
      .innerJoin(work, eq(work.id, chapter.workId))
      .where(
        and(eq(work.projectId, projectId), target.workId ? eq(work.id, target.workId) : undefined)
      )
      .orderBy(asc(work.order), asc(work.id), asc(chapter.order), asc(chapter.id))
    const chapters: { chapterId: string; title: string; order: number; count: number }[] = []
    let current: string | undefined
    let match: ReturnType<typeof matchWork> | undefined
    for (const row of rows) {
      if (!match || current !== row.workId) {
        current = row.workId
        match = matchWork(all, current)
      }
      let count = 0
      for (const { data } of match(editorText(row.content ?? "").text)) {
        if (data === target) {
          count++
        }
      }
      if (count > 0) {
        chapters.push({ chapterId: row.chapterId, title: row.title, order: row.order, count })
      }
    }
    return c.json({ chapters })
  }
)
