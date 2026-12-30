import { and, asc, desc, eq, lt } from "drizzle-orm"
import { type Context, Hono } from "hono"
import { db } from "../db"
import { chapter, project, storyFact, work } from "../db/schema"
import { chapterMetadataTimestamp } from "../lib/content-revisions"
import {
  buildChapterAnalysisPrompt,
  parseChapterStoryAnalysis,
  storyFactFingerprint,
} from "../lib/story-analysis"
import { requireAuth, verifyProjectAccess } from "../middleware/auth"
import { isCompletionFailure, runCompletionForUser } from "./ai"

interface Env {
  BETTER_AUTH_SECRET: string
  BETTER_AUTH_URL: string
  CORS_ORIGIN: string
  ENCRYPTION_KEY: string
}

interface Variables {
  activeOrganization: { id: string; name: string; slug: string } | null
  session: { id: string; userId: string }
  user: { id: string; email: string; name: string }
}

type AppContext = Context<{ Bindings: Env; Variables: Variables }>

const router = new Hono<{ Bindings: Env; Variables: Variables }>()

function serializeFact(item: typeof storyFact.$inferSelect) {
  return {
    ...item,
    createdAt: item.createdAt.toISOString(),
    updatedAt: item.updatedAt.toISOString(),
  }
}

router.get(
  "/projects/:projectId/story-facts",
  requireAuth,
  verifyProjectAccess,
  async (c: AppContext) => {
    const projectId = c.req.param("projectId") ?? ""
    const facts = await db
      .select()
      .from(storyFact)
      .where(eq(storyFact.projectId, projectId))
      .orderBy(desc(storyFact.severity), desc(storyFact.updatedAt))
    return c.json({ facts: facts.map(serializeFact) })
  }
)

router.patch(
  "/projects/:projectId/story-facts/:factId",
  requireAuth,
  verifyProjectAccess,
  async (c: AppContext) => {
    const projectId = c.req.param("projectId") ?? ""
    const factId = c.req.param("factId") ?? ""
    const body = (await c.req.json()) as { status?: unknown }
    const validStatuses = new Set(["active", "resolved", "superseded", "warning"])
    if (typeof body.status !== "string" || !validStatuses.has(body.status)) {
      return c.json({ error: "Invalid story fact status" }, 400)
    }
    await db
      .update(storyFact)
      .set({
        status: body.status as "active" | "resolved" | "superseded" | "warning",
        updatedAt: new Date(),
      })
      .where(and(eq(storyFact.id, factId), eq(storyFact.projectId, projectId)))
    return c.json({ success: true })
  }
)

router.delete(
  "/projects/:projectId/story-facts/:factId",
  requireAuth,
  verifyProjectAccess,
  async (c: AppContext) => {
    const projectId = c.req.param("projectId") ?? ""
    const factId = c.req.param("factId") ?? ""
    await db
      .delete(storyFact)
      .where(and(eq(storyFact.id, factId), eq(storyFact.projectId, projectId)))
    return c.json({ success: true })
  }
)

router.post(
  "/projects/:projectId/story-facts/analyze",
  requireAuth,
  verifyProjectAccess,
  async (c: AppContext) => {
    const projectId = c.req.param("projectId") ?? ""
    let body: { chapterId?: unknown; model?: unknown }
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400)
    }
    const chapterId = typeof body.chapterId === "string" ? body.chapterId : ""
    if (!chapterId) {
      return c.json({ error: "chapterId is required" }, 400)
    }

    const chapterData = await db
      .select({
        id: chapter.id,
        title: chapter.title,
        content: chapter.content,
        order: chapter.order,
      })
      .from(chapter)
      .innerJoin(work, eq(chapter.workId, work.id))
      .where(and(eq(chapter.id, chapterId), eq(work.projectId, projectId)))
      .get()
    const projectData = await db
      .select({ title: project.title })
      .from(project)
      .where(eq(project.id, projectId))
      .get()
    if (!(chapterData && projectData)) {
      return c.json({ error: "Project or chapter not found" }, 404)
    }
    if (!chapterData.content?.trim()) {
      return c.json({ error: "本章还没有正文，无法分析" }, 400)
    }

    const [knownFacts, previousSummaries] = await Promise.all([
      db
        .select({
          category: storyFact.category,
          subject: storyFact.subject,
          content: storyFact.content,
          status: storyFact.status,
        })
        .from(storyFact)
        .where(eq(storyFact.projectId, projectId))
        .orderBy(desc(storyFact.updatedAt)),
      db
        .select({ title: chapter.title, summary: chapter.summary })
        .from(chapter)
        .innerJoin(work, eq(chapter.workId, work.id))
        .where(and(eq(work.projectId, projectId), lt(chapter.order, chapterData.order)))
        .orderBy(asc(chapter.order)),
    ])

    const prompt = buildChapterAnalysisPrompt({
      chapterContent: chapterData.content,
      chapterOrder: chapterData.order,
      chapterTitle: chapterData.title,
      knownFacts,
      previousSummaries: previousSummaries
        .filter((item): item is { title: string; summary: string } => Boolean(item.summary))
        .map((item) => ({ title: item.title, summary: item.summary })),
      projectTitle: projectData.title,
    })
    const result = await runCompletionForUser({
      userId: c.get("user").id,
      env: c.env,
      system: "你是严谨的中文小说连续性编辑。只依据给出的正文和既有事实工作，输出严格 JSON。",
      messages: [{ role: "user", content: prompt }],
      model: typeof body.model === "string" ? body.model : undefined,
      maxOutputTokens: 4096,
      temperature: 0.1,
    })
    if (isCompletionFailure(result)) {
      return c.json(
        { error: result.error, ...(result.code ? { code: result.code } : {}) },
        result.status
      )
    }

    const analysis = parseChapterStoryAnalysis(result.message)
    if (!analysis) {
      return c.json({ error: "AI 返回的故事记忆格式无法解析，请换一个模型重试" }, 502)
    }

    const now = new Date()
    for (const fact of analysis.facts) {
      const fingerprint = storyFactFingerprint(fact)
      await db
        .insert(storyFact)
        .values({
          id: crypto.randomUUID(),
          projectId,
          sourceChapterId: chapterData.id,
          category: fact.category,
          subject: fact.subject,
          content: fact.content,
          status: fact.status,
          severity: fact.severity,
          evidence: fact.evidence || null,
          fingerprint,
          firstSeenOrder: chapterData.order,
          lastSeenOrder: chapterData.order,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [storyFact.projectId, storyFact.fingerprint],
          set: {
            sourceChapterId: chapterData.id,
            status: fact.status,
            severity: fact.severity,
            evidence: fact.evidence || null,
            lastSeenOrder: chapterData.order,
            updatedAt: now,
          },
        })
    }
    if (analysis.summary) {
      await db
        .update(chapter)
        .set({ summary: analysis.summary, updatedAt: chapterMetadataTimestamp(now) })
        .where(eq(chapter.id, chapterData.id))
    }

    const storedFacts = await db
      .select()
      .from(storyFact)
      .where(eq(storyFact.projectId, projectId))
      .orderBy(desc(storyFact.severity), desc(storyFact.updatedAt))
    return c.json({
      analysis: {
        chapterId,
        extractedCount: analysis.facts.length,
        summary: analysis.summary,
        provider: result.provider,
        model: result.model,
      },
      facts: storedFacts.map(serializeFact),
    })
  }
)

export { router as storyIntelligenceRouter }
