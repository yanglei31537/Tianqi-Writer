import { and, asc, eq, sql } from "drizzle-orm"
import type { BatchItem } from "drizzle-orm/batch"
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core"
import { Hono } from "hono"
import { z } from "zod"
import { db } from "../db"
import { chapter, project, work } from "../db/schema"
import { staleContent } from "../lib/content-revisions"
import {
  InvalidMarkupError,
  literalQuery,
  ReplaceSizeError,
  replaceEditor,
  searchEditor,
} from "../lib/editor-search"
import { storyChunkStatements } from "../lib/story-chunks"
import { countWordsInHtml } from "../lib/word-count"
import { requireAuth, verifyProjectAccess } from "../middleware/auth"
import type { AiEnv } from "./ai"

// Migration 0018 exposes a write-only view whose trigger checks both row counts
// before the transaction can commit, including when another trigger uses IGNORE.
const replacementView = sqliteTable("chapter_replacement", {
  projectId: text("project_id"),
  chapterId: text("chapter_id"),
  oldContent: text("old_content"),
  oldCount: integer("old_count"),
  oldTime: integer("old_time", { mode: "timestamp" }),
  revisionId: text("revision_id"),
  savedMs: integer("saved_ms"),
  newContent: text("new_content"),
  newCount: integer("new_count"),
  newTime: integer("new_time", { mode: "timestamp" }),
})
const validText = (s: string) => s.isWellFormed() && !s.includes("\u0000")
const fields = {
  query: z.string().min(1).max(10_000).refine(validText),
  matchCase: z.boolean().default(false),
  chapterId: z.string().trim().min(1).optional(),
  scope: z.enum(["chapter", "project"]),
}
interface Scope {
  chapterId?: string
  scope: "chapter" | "project"
}
const validScope = (s: Scope) => s.scope === "project" || !!s.chapterId
const find = z.object(fields).refine(validScope)
const replace = z
  .object({ ...fields, replacement: z.string().max(1_000_000).refine(validText) })
  .refine(validScope)
const invalid = { error: "请检查查找内容、替换文字与章节范围。", code: "invalid_request" }
const missing = { error: "找不到本项目中的章节。", code: "chapter_not_found" }
function targets(projectId: string, input: Scope) {
  return db
    .select({
      chapterId: chapter.id,
      order: chapter.order,
      title: chapter.title,
      content: chapter.content,
      updatedAt: chapter.updatedAt,
    })
    .from(chapter)
    .innerJoin(work, eq(chapter.workId, work.id))
    .where(
      and(
        eq(work.projectId, projectId),
        input.scope === "chapter" ? eq(chapter.id, input.chapterId ?? "") : undefined
      )
    )
    .orderBy(asc(work.order), asc(work.id), asc(chapter.order), asc(chapter.id))
}
type Target = Awaited<ReturnType<typeof targets>>[number]
export const searchReplaceRouter = new Hono<AiEnv>()
searchReplaceRouter.onError((err, c) => {
  if (err instanceof ReplaceSizeError) {
    return c.json({ error: "替换后的章节过长，请缩小替换范围。", code: "content_too_large" }, 413)
  }
  if (err instanceof InvalidMarkupError) {
    return c.json({ error: "章节格式异常，未替换正文。", code: "invalid_markup" }, 422)
  }
  if ([err, err.cause].some((e) => e instanceof Error && e.message.includes("stale_content"))) {
    return c.json(staleContent, 409)
  }
  return c.json({ error: "操作失败，请重新读取章节后重试。", code: "search_replace_failed" }, 500)
})
searchReplaceRouter.post(
  "/projects/:projectId/search",
  requireAuth,
  verifyProjectAccess,
  async (c) => {
    const input = find.safeParse(await c.req.json().catch(() => null))
    if (!input.success) {
      return c.json(invalid, 400)
    }
    const rows = await targets(c.req.param("projectId") ?? "", input.data)
    if (input.data.scope === "chapter" && !rows.length) {
      return c.json(missing, 404)
    }
    const pattern = literalQuery(input.data.query, input.data.matchCase)
    const chapters = rows
      .map(({ chapterId, order, title, content }) => ({
        chapterId,
        order,
        title,
        ...searchEditor(content ?? "", pattern),
      }))
      .filter((item) => item.count > 0)
    return c.json({ total: chapters.reduce((n, ch) => n + ch.count, 0), chapters })
  }
)
function planWrite(projectId: string, row: Target, content: string, now: Date) {
  const revisionId = crypto.randomUUID()
  const updatedAt = new Date(
    Math.max(Math.floor(now.getTime() / 1000) * 1000, row.updatedAt.getTime() + 1000)
  )
  const write = db.insert(replacementView).values({
    projectId,
    chapterId: row.chapterId,
    revisionId,
    oldContent: row.content,
    oldCount: countWordsInHtml(row.content ?? ""),
    oldTime: row.updatedAt,
    savedMs: now.getTime(),
    newContent: content,
    newCount: countWordsInHtml(content),
    newTime: updatedAt,
  })
  const index = storyChunkStatements({
    projectId,
    sourceType: "chapter",
    sourceId: row.chapterId,
    sourceTitle: row.title,
    sourceOrder: row.order,
    content,
  })
  return { result: { chapterId: row.chapterId, revisionId, updatedAt }, write, index }
}
searchReplaceRouter.post(
  "/projects/:projectId/replace",
  requireAuth,
  verifyProjectAccess,
  async (c) => {
    const input = replace.safeParse(await c.req.json().catch(() => null))
    if (!input.success) {
      return c.json(invalid, 400)
    }
    const projectId = c.req.param("projectId") ?? ""
    const rows = await targets(projectId, input.data)
    if (input.data.scope === "chapter" && !rows.length) {
      return c.json(missing, 404)
    }
    const pattern = literalQuery(input.data.query, input.data.matchCase)
    const now = new Date()
    let replaced = 0
    const chapters: ReturnType<typeof planWrite>["result"][] = []
    const statements: BatchItem<"sqlite">[] = []
    for (const row of rows) {
      const { count, content } = replaceEditor(row.content ?? "", pattern, input.data.replacement)
      if (!count) {
        continue
      }
      const { result, write, index } = planWrite(projectId, row, content, now)
      replaced += count
      chapters.push(result)
      statements.push(write, ...index)
    }
    const [first, ...rest] = statements
    if (first) {
      const totals = db
        .update(project)
        .set({
          currentWordCount: sql`(select coalesce(sum(c.word_count),0) from chapter c join work w on w.id=c.work_id where w.project_id=${projectId})`,
          lastWrittenAt: now,
          updatedAt: now,
        })
        .where(eq(project.id, projectId))
      await db.batch([first, ...rest, totals])
    }
    return c.json({ replaced, chapters })
  }
)
