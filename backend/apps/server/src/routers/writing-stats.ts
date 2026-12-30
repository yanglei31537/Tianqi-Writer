import { and, eq, isNull, lte } from "drizzle-orm"
import { Hono } from "hono"
import { z } from "zod"
import { db } from "../db"
import { project, user, writingSession } from "../db/schema"
import { requireAuth } from "../middleware/auth"

const querySchema = z.object({
  days: z.coerce.number().int().min(1).max(3660).default(30),
  projectId: z.string().trim().optional(),
})
const goalSchema = z.object({ dailyGoalWords: z.number().int().nonnegative() })

function localDate(date: Date) {
  const month = String(date.getMonth() + 1).padStart(2, "0")
  const day = String(date.getDate()).padStart(2, "0")
  return `${date.getFullYear()}-${month}-${day}`
}

// Use calendar days, including in time zones with 23- or 25-hour days.
function summary(
  sessions: { startTime: Date; words: number | null; minutes: number | null }[],
  now: Date,
  count: number
) {
  const key = (ago: number) =>
    localDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - ago))
  const totals = new Map<string, number>()
  const today = key(0)
  let minutes = 0
  for (const row of sessions) {
    const date = localDate(row.startTime)
    totals.set(date, (totals.get(date) ?? 0) + Math.max(0, row.words ?? 0))
    if (date === today) {
      minutes += Math.max(0, row.minutes ?? 0)
    }
  }
  const words = (ago: number) => totals.get(key(ago)) ?? 0
  // An unfinished day does not break yesterday's streak until it ends.
  const offset = words(0) > 0 ? 0 : 1
  let streakDays = 0
  while (words(offset + streakDays) > 0) {
    streakDays++
  }
  const days = Array.from({ length: count }, (_, i) => {
    const date = key(count - 1 - i)
    return { date, words: totals.get(date) ?? 0 }
  })
  return { today: { words: words(0), minutes }, streakDays, days }
}

export const writingStatsRouter = new Hono()
writingStatsRouter.onError((_error, c) =>
  c.json({ error: "写作统计暂时不可用，请稍后重试。", code: "stats_unavailable" }, 500)
)

writingStatsRouter.get("/stats/writing", requireAuth, async (c) => {
  const parsed = querySchema.safeParse(c.req.query())
  if (!parsed.success) {
    return c.json({ error: "请输入 1 到 3660 之间的整数天数。", code: "invalid_days" }, 400)
  }
  const { days, projectId } = parsed.data
  const userId = c.get("user").id
  const organization = c.get("activeOrganization")
  if (!organization) {
    return c.json({ error: "找不到当前工作区。", code: "workspace_not_found" }, 400)
  }
  const scope = and(
    eq(project.organizationId, organization.id),
    isNull(project.trashedAt),
    projectId ? eq(project.id, projectId) : undefined
  )
  if (projectId && !(await db.select({ id: project.id }).from(project).where(scope).get())) {
    return c.json({ error: "找不到这部作品。", code: "project_not_found" }, 404)
  }
  const now = new Date()
  // Streaks can extend past the chart range. Only fetch counters, never chapter content.
  const [settings, sessions] = await Promise.all([
    db.select({ dailyGoalWords: user.dailyGoalWords }).from(user).where(eq(user.id, userId)).get(),
    db
      .select({
        startTime: writingSession.startTime,
        words: writingSession.wordsWritten,
        minutes: writingSession.timeSpent,
      })
      .from(writingSession)
      .innerJoin(project, eq(writingSession.projectId, project.id))
      .where(and(scope, eq(writingSession.userId, userId), lte(writingSession.startTime, now))),
  ])
  if (!settings) {
    return c.json({ error: "未找到当前作者。", code: "user_not_found" }, 404)
  }
  return c.json({ ...summary(sessions, now, days), dailyGoalWords: settings.dailyGoalWords })
})

writingStatsRouter.put("/stats/writing/goal", requireAuth, async (c) => {
  const parsed = goalSchema.safeParse(await c.req.json().catch(() => null))
  if (!parsed.success) {
    return c.json({ error: "每日字数目标应为非负整数。", code: "invalid_goal" }, 400)
  }
  const { dailyGoalWords } = parsed.data
  await db
    .update(user)
    .set({ dailyGoalWords, updatedAt: new Date() })
    .where(eq(user.id, c.get("user").id))
  return c.json({ dailyGoalWords })
})
