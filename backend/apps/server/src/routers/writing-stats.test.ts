import { Hono } from "hono"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { chapter, organization, project, user, work, writingSession } from "../db/schema"
import { getLocalIdentity } from "../lib/local-user"
import { applyMigrations, testDb } from "../test/test-db"
import { apiRouter } from "./index"

vi.mock("../db", async () => ({ db: (await import("../test/test-db")).testDb }))
const app = new Hono().route("/api", apiRouter)

function call(path: string, body?: unknown, method = "POST") {
  return app.request(`/api${path}`, {
    method: body === undefined ? "GET" : method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
}
async function request<T>(path: string, body?: unknown, method = "POST") {
  const res = await call(path, body, method)
  const payload = await res.text()
  expect(res.ok, payload).toBe(true)
  return JSON.parse(payload) as T
}
async function create(title: string) {
  const p = await request<{ id: string }>("/projects", {
    title,
    description: "原有简介",
    genre: "短篇",
  })
  return p.id
}
async function newChapter(pid: string, title: string) {
  const c = await request<{ id: string }>(`/projects/${pid}/chapters`, { title })
  return c.id
}
const now = new Date(2027, 0, 1, 0, 15)
beforeAll(applyMigrations)
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(now)
})
afterEach(() => {
  vi.useRealTimers()
})

describe("writing stats", () => {
  it("splits time at local New Year midnight and counts net additions separately", async () => {
    vi.setSystemTime(new Date(2026, 11, 31, 23, 56))
    const p = await create("跨午夜")
    const c = await newChapter(p, "序")
    const path = `/projects/${p}/chapters/${c}/content`
    await request(path, { content: "月夜" }, "PUT")
    vi.setSystemTime(new Date(2027, 0, 1, 0, 4))
    await request(path, { content: "月夜听潮声" }, "PUT")
    vi.setSystemTime(new Date(2027, 0, 1, 0, 7))
    await request(path, { content: "月夜听潮" }, "PUT")
    const stats = await request(`/stats/writing?days=3&projectId=${p}`)
    expect(stats).toMatchObject({
      today: { words: 3, minutes: 7 },
      streakDays: 2,
      days: [
        { date: "2026-12-30", words: 0 },
        { date: "2026-12-31", words: 2 },
        { date: "2027-01-01", words: 3 },
      ],
    })
    const rows = await testDb.select().from(writingSession)
    expect(
      rows
        .filter((r) => r.projectId === p)
        .map((r) => r.timeSpent)
        .sort()
    ).toEqual([4, 7])
    vi.setSystemTime(new Date(2027, 0, 2, 10))
    expect(await request(`/stats/writing?days=1&projectId=${p}`)).toMatchObject({
      today: { words: 0, minutes: 0 },
      streakDays: 2,
      days: [{ date: "2027-01-02", words: 0 }],
    })
    vi.setSystemTime(new Date(2027, 0, 3, 0, 1))
    expect(await request(`/stats/writing?projectId=${p}`)).toMatchObject({ streakDays: 0 })
  })

  it("persists one goal per author and rejects invalid ranges", async () => {
    const url = "/stats/writing"
    const original = await request<{ days: unknown[]; dailyGoalWords: number }>(url)
    expect(original.days).toHaveLength(30)
    expect(original.dailyGoalWords).toBe(2000)
    for (const value of [-1, 3.5, "100", null]) {
      expect((await call(`${url}/goal`, { dailyGoalWords: value }, "PUT")).status).toBe(400)
    }
    for (const value of ["0", "1.2", "abc", "3661"]) {
      expect((await call(`${url}?days=${value}`)).status).toBe(400)
    }
    for (const dailyGoalWords of [0, 1350]) {
      expect(await request(`${url}/goal`, { dailyGoalWords }, "PUT")).toEqual({ dailyGoalWords })
      expect(await request(`${url}?projectId=&days=1`)).toMatchObject({ dailyGoalWords })
    }
  })

  it("limits counters to the current author and organization and assigns legacy sessions to their start date", async () => {
    const identity = await getLocalIdentity()
    const uid = identity.user.id
    const p = await create("旧数据")
    const other = await create("其他书")
    const outsider = crypto.randomUUID()
    const org = crypto.randomUUID()
    const foreign = crypto.randomUUID()
    await testDb.insert(user).values({
      id: outsider,
      name: "另一位作者",
      email: "other@example.invalid",
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    })
    await testDb
      .insert(organization)
      .values({ id: org, name: "其他组", slug: "another", createdAt: now })
    await testDb.insert(project).values({
      id: foreign,
      title: "不可见",
      ownerId: outsider,
      organizationId: org,
      createdAt: now,
      updatedAt: now,
    })
    const session = (userId: string, projectId: string, wordsWritten: number, startTime: Date) => ({
      id: crypto.randomUUID(),
      userId,
      projectId,
      wordsWritten,
      startTime,
      endTime: now,
      timeSpent: 15,
      createdAt: startTime,
    })
    await testDb
      .insert(writingSession)
      .values([
        session(uid, p, 8, new Date(2026, 11, 31, 23, 59)),
        session(uid, other, 12, now),
        session(outsider, p, 100_000, now),
        session(uid, foreign, 100_000, now),
      ])
    expect(await request(`/stats/writing?days=2&projectId=${p}`)).toMatchObject({
      today: { words: 0, minutes: 0 },
      days: [
        { date: "2026-12-31", words: 8 },
        { date: "2027-01-01", words: 0 },
      ],
    })
    const all = await request<{ today: { words: number } }>("/stats/writing?days=2")
    expect(all.today.words).toBeGreaterThanOrEqual(12)
    expect(all.today.words).toBeLessThan(100_000)
    expect((await call(`/stats/writing?projectId=${foreign}`)).status).toBe(404)
    const library = await request<{ projects: { id: string }[] }>("/projects")
    expect(library.projects.some((entry) => entry.id === foreign)).toBe(false)
  })
})

it("retains old shelf fields and finds the most recently edited chapter across volumes", async () => {
  const p = await create("多卷")
  const row = async () =>
    (await request<{ projects: { id: string }[] }>("/projects")).projects.find(
      (entry) => entry.id === p
    )
  expect(await row()).toMatchObject({
    title: "多卷",
    description: "原有简介",
    genre: "短篇",
    currentWordCount: 0,
    chapterCount: 0,
    lastChapterId: null,
    lastChapterTitle: null,
    lastChapterOrder: null,
  })
  const first = await newChapter(p, "第一章")
  await newChapter(p, "第二章")
  const w = crypto.randomUUID()
  await testDb.insert(work).values({
    id: w,
    projectId: p,
    title: "第二卷",
    order: 2,
    workType: "novel",
    createdAt: now,
    updatedAt: now,
  })
  const third = crypto.randomUUID()
  await testDb
    .insert(chapter)
    .values({ id: third, title: "卷二之首", workId: w, order: 1, createdAt: now, updatedAt: now })
  expect(await row()).toMatchObject({ chapterCount: 3, lastChapterId: third, lastChapterOrder: 1 })
  vi.setSystemTime(new Date(2027, 0, 1, 0, 23))
  await request(`/projects/${p}/chapters/${first}/content`, { content: "枯木逢春" }, "PUT")
  expect(await row()).toMatchObject({
    lastChapterId: first,
    lastChapterTitle: "第一章",
    lastChapterOrder: 1,
    chapterCount: 3,
    currentWordCount: 4,
  })
})
