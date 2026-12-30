import { and, desc, eq } from "drizzle-orm"
import { type Context, Hono } from "hono"
import { streamSSE } from "hono/streaming"
import { db } from "../db"
import { writingWorkflowRun } from "../db/schema"
import { requireAuth, verifyProjectAccess } from "../middleware/auth"
import { buildSystemPrompt, isCompletionFailure, runCompletionForUser } from "./ai"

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
type Stage = "planning" | "drafting" | "reviewing" | "revising"

const router = new Hono<{ Bindings: Env; Variables: Variables }>()

const STAGE_LABELS: Record<Stage, string> = {
  planning: "规划",
  drafting: "写作",
  reviewing: "审稿",
  revising: "修订",
}

router.get(
  "/projects/:projectId/writing-workflows",
  requireAuth,
  verifyProjectAccess,
  async (c: AppContext) => {
    const projectId = c.req.param("projectId") ?? ""
    const runs = await db
      .select()
      .from(writingWorkflowRun)
      .where(
        and(
          eq(writingWorkflowRun.projectId, projectId),
          eq(writingWorkflowRun.userId, c.get("user").id)
        )
      )
      .orderBy(desc(writingWorkflowRun.createdAt))
      .limit(20)
    return c.json({
      runs: runs.map((run) => ({
        ...run,
        createdAt: run.createdAt.toISOString(),
        updatedAt: run.updatedAt.toISOString(),
      })),
    })
  }
)

router.post(
  "/projects/:projectId/writing-workflows/stream",
  requireAuth,
  verifyProjectAccess,
  async (c: AppContext) => {
    const projectId = c.req.param("projectId") ?? ""
    let body: { editorContext?: unknown; model?: unknown; request?: unknown }
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400)
    }
    const request = typeof body.request === "string" ? body.request.trim().slice(0, 8000) : ""
    if (!request) {
      return c.json({ error: "request is required" }, 400)
    }
    const editorContext =
      typeof body.editorContext === "string"
        ? body.editorContext.trim().slice(0, 12_000)
        : undefined
    const runId = crypto.randomUUID()
    const now = new Date()
    await db.insert(writingWorkflowRun).values({
      id: runId,
      userId: c.get("user").id,
      projectId,
      request,
      status: "running",
      currentStage: "planning",
      createdAt: now,
      updatedAt: now,
    })

    const projectContext = await buildSystemPrompt(
      projectId,
      c.get("activeOrganization")?.id ?? "",
      editorContext,
      request
    )
    const model = typeof body.model === "string" ? body.model : undefined

    return streamSSE(c, async (stream) => {
      const runStage = async (
        stage: Stage,
        prompt: string,
        maxOutputTokens: number
      ): Promise<{ content: string; model: string | null; provider: string } | null> => {
        await stream.writeSSE({
          event: "stage",
          data: JSON.stringify({ runId, stage, label: STAGE_LABELS[stage], status: "running" }),
        })
        const result = await runCompletionForUser({
          userId: c.get("user").id,
          env: c.env,
          system: `${projectContext}\n\n你现在处于“${STAGE_LABELS[stage]}”节点。严格完成本节点职责，不要提前代替其他节点。`,
          messages: [{ role: "user", content: prompt }],
          model,
          maxOutputTokens,
          temperature: stage === "reviewing" ? 0.15 : 0.65,
        })
        if (isCompletionFailure(result)) {
          await db
            .update(writingWorkflowRun)
            .set({ status: "failed", error: result.error, updatedAt: new Date() })
            .where(eq(writingWorkflowRun.id, runId))
          await stream.writeSSE({
            event: "error",
            data: JSON.stringify({ error: result.error, code: result.code, runId, stage }),
          })
          return null
        }
        await stream.writeSSE({
          event: "stage",
          data: JSON.stringify({
            runId,
            stage,
            label: STAGE_LABELS[stage],
            status: "completed",
            content: result.message,
          }),
        })
        return { content: result.message, provider: result.provider, model: result.model }
      }

      const plan = await runStage(
        "planning",
        `写作任务：${request}\n\n请先制定可执行的场景/章节计划，包括目标、冲突、人物动机、信息释放、伏笔处理、节奏和结尾钩子。不要写正文。`,
        1800
      )
      if (!plan) {
        return
      }
      await db
        .update(writingWorkflowRun)
        .set({ plan: plan.content, currentStage: "drafting", updatedAt: new Date() })
        .where(eq(writingWorkflowRun.id, runId))

      const draft = await runStage(
        "drafting",
        `原始任务：${request}\n\n已确认的写作计划：\n${plan.content}\n\n请严格按计划写出完整中文正文。直接给正文，不要解释。`,
        5000
      )
      if (!draft) {
        return
      }
      await db
        .update(writingWorkflowRun)
        .set({ draft: draft.content, currentStage: "reviewing", updatedAt: new Date() })
        .where(eq(writingWorkflowRun.id, runId))

      const review = await runStage(
        "reviewing",
        `写作任务：${request}\n\n计划：\n${plan.content}\n\n初稿：\n${draft.content}\n\n请像严厉但具体的中文小说编辑一样审稿。逐项核对计划完成度、人物状态、前后设定、伏笔、视角、节奏、对白和文字重复；列出必须修改项和可选优化项，不要重写正文。`,
        2200
      )
      if (!review) {
        return
      }
      await db
        .update(writingWorkflowRun)
        .set({ review: review.content, currentStage: "revising", updatedAt: new Date() })
        .where(eq(writingWorkflowRun.id, runId))

      const revision = await runStage(
        "revising",
        `写作任务：${request}\n\n初稿：\n${draft.content}\n\n审稿意见：\n${review.content}\n\n请完成最终修订。解决所有必须修改项，保留初稿有效内容和既定文风。只输出可直接放入小说的最终正文，不要附说明。`,
        5000
      )
      if (!revision) {
        return
      }
      const completedAt = new Date()
      await db
        .update(writingWorkflowRun)
        .set({
          revision: revision.content,
          status: "completed",
          currentStage: "completed",
          provider: revision.provider,
          model: revision.model,
          updatedAt: completedAt,
        })
        .where(eq(writingWorkflowRun.id, runId))
      await stream.writeSSE({
        event: "done",
        data: JSON.stringify({
          runId,
          plan: plan.content,
          draft: draft.content,
          review: review.content,
          revision: revision.content,
          provider: revision.provider,
          model: revision.model,
        }),
      })
    })
  }
)

export { router as writingWorkflowRouter }
