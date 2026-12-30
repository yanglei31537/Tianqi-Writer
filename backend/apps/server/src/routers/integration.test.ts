import { Hono } from "hono"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

// Run the real routers and local-workspace middleware against an in-memory
// database. Route handlers, access checks, and Drizzle queries are production code.

vi.mock("../db", async () => {
  const mod = await import("../test/test-db")
  return { db: mod.testDb }
})

import { and, eq } from "drizzle-orm"
import { aiProvider, member, organization, project, user, work, writingSession } from "../db/schema"
import { applyMigrations, testDb } from "../test/test-db"
import { apiRouter } from "./index"

const USER_ID = "test-user"
const ORG_ID = "test-org"
const PROJECT_ID = "test-project"

const app = new Hono()
app.route("/api", apiRouter)

const ENV = {
  BETTER_AUTH_SECRET: "test",
  BETTER_AUTH_URL: "http://localhost",
  CORS_ORIGIN: "http://localhost",
}

function request(path: string, init?: RequestInit) {
  return app.request(
    `http://localhost${path}`,
    {
      ...init,
      headers: { "Content-Type": "application/json", ...init?.headers },
    },
    ENV
  )
}

beforeAll(async () => {
  await applyMigrations()

  const now = new Date()
  await testDb.insert(user).values({
    id: USER_ID,
    name: "Writer",
    email: "writer@example.com",
    emailVerified: true,
    createdAt: now,
    updatedAt: now,
  })
  await testDb.insert(organization).values({
    id: ORG_ID,
    name: "Test Org",
    slug: "test-org",
    createdAt: now,
    updatedAt: now,
  })
  await testDb.insert(member).values({
    id: "test-member",
    userId: USER_ID,
    organizationId: ORG_ID,
    role: "owner",
    createdAt: now,
  })
  await testDb.insert(project).values({
    id: PROJECT_ID,
    title: "Test Project",
    type: "novel",
    status: "draft",
    visibility: "private",
    ownerId: USER_ID,
    organizationId: ORG_ID,
    createdAt: now,
    updatedAt: now,
  })
})

describe("character CRUD endpoints", () => {
  let characterId = ""

  it("rejects access to a project outside the user's organization", async () => {
    const res = await request("/api/projects/someone-elses-project/characters")
    expect(res.status).toBe(404)
  })

  it("creates a character", async () => {
    const res = await request(`/api/projects/${PROJECT_ID}/characters`, {
      method: "POST",
      body: JSON.stringify({ name: "Frodo", description: "A reluctant hero" }),
    })
    expect(res.status).toBe(200)
    const body = (await res.json()) as { success: boolean; id: string }
    expect(body.success).toBe(true)
    characterId = body.id
  })

  it("rejects a character with no name", async () => {
    const res = await request(`/api/projects/${PROJECT_ID}/characters`, {
      method: "POST",
      body: JSON.stringify({ description: "nameless" }),
    })
    expect(res.status).toBe(400)
  })

  it("lists the created character", async () => {
    const res = await request(`/api/projects/${PROJECT_ID}/characters`)
    expect(res.status).toBe(200)
    const body = (await res.json()) as { characters: Array<{ id: string; name: string }> }
    expect(body.characters).toHaveLength(1)
    expect(body.characters[0]).toMatchObject({ id: characterId, name: "Frodo" })
  })

  it("updates the character", async () => {
    const res = await request(`/api/projects/${PROJECT_ID}/characters/${characterId}`, {
      method: "PUT",
      body: JSON.stringify({ name: "Samwise" }),
    })
    expect(res.status).toBe(200)

    const getRes = await request(`/api/projects/${PROJECT_ID}/characters/${characterId}`)
    const body = (await getRes.json()) as { character: { name: string } }
    expect(body.character.name).toBe("Samwise")
  })

  it("deletes the character", async () => {
    const res = await request(`/api/projects/${PROJECT_ID}/characters/${characterId}`, {
      method: "DELETE",
    })
    expect(res.status).toBe(200)

    const listRes = await request(`/api/projects/${PROJECT_ID}/characters`)
    const body = (await listRes.json()) as { characters: unknown[] }
    expect(body.characters).toHaveLength(0)
  })
})

describe("chapter content optimistic-concurrency guard", () => {
  let chapterId = ""
  let token0 = ""

  beforeAll(() => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-06-15T10:00:00.000Z"))
  })

  afterAll(() => {
    vi.useRealTimers()
  })

  it("creates a chapter and reads its initial content token", async () => {
    const createRes = await request(`/api/projects/${PROJECT_ID}/chapters`, {
      method: "POST",
      body: JSON.stringify({ title: "Chapter 1" }),
    })
    expect(createRes.status).toBe(201)
    chapterId = ((await createRes.json()) as { id: string }).id

    const getRes = await request(`/api/projects/${PROJECT_ID}/chapters/${chapterId}/content`)
    const body = (await getRes.json()) as { content: string; updatedAt: string }
    expect(body.content).toBe("")
    token0 = body.updatedAt
  })

  it("saves content when the token is current and bumps word count", async () => {
    vi.setSystemTime(new Date("2026-06-15T10:00:05.000Z"))
    const res = await request(`/api/projects/${PROJECT_ID}/chapters/${chapterId}/content`, {
      method: "PUT",
      body: JSON.stringify({ content: "<p>Hello brave world</p>", baseUpdatedAt: token0 }),
    })
    expect(res.status).toBe(200)
    const body = (await res.json()) as { wordCount: number; savedAt: string }
    expect(body.wordCount).toBe(3)
    expect(body.savedAt).not.toBe(token0)
  })

  it("rejects a stale write that would clobber the newer version", async () => {
    vi.setSystemTime(new Date("2026-06-15T10:00:09.000Z"))
    const res = await request(`/api/projects/${PROJECT_ID}/chapters/${chapterId}/content`, {
      method: "PUT",
      body: JSON.stringify({ content: "<p>stale overwrite</p>", baseUpdatedAt: token0 }),
    })
    expect(res.status).toBe(409)
    const body = (await res.json()) as { code: string }
    expect(body.code).toBe("stale_content")
  })

  it("still allows a blind write when no token is supplied", async () => {
    const res = await request(`/api/projects/${PROJECT_ID}/chapters/${chapterId}/content`, {
      method: "PUT",
      body: JSON.stringify({ content: "<p>forced</p>" }),
    })
    expect(res.status).toBe(200)
  })
})

describe("writing session instrumentation", () => {
  let chapterId = ""

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"] })

    const createRes = await request(`/api/projects/${PROJECT_ID}/chapters`, {
      method: "POST",
      body: JSON.stringify({ title: "Instrumented Chapter" }),
    })
    chapterId = ((await createRes.json()) as { id: string }).id
  })

  afterAll(() => {
    vi.useRealTimers()
  })

  function saveContent(content: string) {
    return request(`/api/projects/${PROJECT_ID}/chapters/${chapterId}/content`, {
      method: "PUT",
      body: JSON.stringify({ content }),
    })
  }

  function sessionsForChapter() {
    return testDb
      .select()
      .from(writingSession)
      .where(and(eq(writingSession.chapterId, chapterId), eq(writingSession.userId, USER_ID)))
      .orderBy(writingSession.startTime)
  }

  it("opens a session on the first save and stamps the work", async () => {
    vi.setSystemTime(new Date("2026-07-01T09:00:00.000Z"))
    const res = await saveContent("<p>Hello brave world</p>")
    expect(res.status).toBe(200)

    const sessions = await sessionsForChapter()
    expect(sessions).toHaveLength(1)
    expect(sessions[0].wordsWritten).toBe(3)
    expect(sessions[0].timeSpent).toBe(0)

    const works = await testDb.select().from(work).where(eq(work.projectId, PROJECT_ID))
    expect(works[0].lastWrittenAt?.toISOString()).toBe("2026-07-01T09:00:00.000Z")
  })

  it("rolls a save within the gap into the same session", async () => {
    vi.setSystemTime(new Date("2026-07-01T09:10:00.000Z"))
    const res = await saveContent("<p>Hello brave world of many more words</p>")
    expect(res.status).toBe(200)

    const sessions = await sessionsForChapter()
    expect(sessions).toHaveLength(1)
    expect(sessions[0].wordsWritten).toBe(7) // 3 + (7 - 3) added words
    expect(sessions[0].timeSpent).toBe(10)
    expect(sessions[0].endTime?.toISOString()).toBe("2026-07-01T09:10:00.000Z")
  })

  it("does not count deletions as words written", async () => {
    vi.setSystemTime(new Date("2026-07-01T09:15:00.000Z"))
    const res = await saveContent("<p>Hello world</p>")
    expect(res.status).toBe(200)

    const sessions = await sessionsForChapter()
    expect(sessions).toHaveLength(1)
    expect(sessions[0].wordsWritten).toBe(7)
  })

  it("opens a new session after the idle gap", async () => {
    vi.setSystemTime(new Date("2026-07-01T10:30:00.000Z"))
    const res = await saveContent("<p>Hello world again</p>")
    expect(res.status).toBe(200)

    const sessions = await sessionsForChapter()
    expect(sessions).toHaveLength(2)
    expect(sessions[1].wordsWritten).toBe(1) // 3 - 2 words added
    expect(sessions[1].timeSpent).toBe(0)
  })
})

describe("persistent AI chat sessions", () => {
  let chatSessionId = ""

  it("creates and lists a project chat session", async () => {
    const createRes = await request("/api/ai/sessions", {
      method: "POST",
      body: JSON.stringify({ projectId: PROJECT_ID }),
    })
    expect(createRes.status).toBe(200)
    chatSessionId = ((await createRes.json()) as { session: { id: string } }).session.id

    const listRes = await request(`/api/ai/sessions?projectId=${PROJECT_ID}`)
    expect(listRes.status).toBe(200)
    const body = (await listRes.json()) as { sessions: Array<{ id: string; title: string }> }
    expect(body.sessions).toContainEqual(
      expect.objectContaining({ id: chatSessionId, title: "新对话" })
    )
  })

  it("returns the stored message list for the owner", async () => {
    const res = await request(`/api/ai/sessions/${chatSessionId}/messages`)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ messages: [] })
  })

  it("renames a project chat session", async () => {
    const renameRes = await request(`/api/ai/sessions/${chatSessionId}`, {
      method: "PATCH",
      body: JSON.stringify({ title: "伏笔梳理" }),
    })
    expect(renameRes.status).toBe(200)
    expect(await renameRes.json()).toEqual({
      session: expect.objectContaining({ id: chatSessionId, title: "伏笔梳理" }),
    })

    const listRes = await request(`/api/ai/sessions?projectId=${PROJECT_ID}`)
    const body = (await listRes.json()) as { sessions: Array<{ id: string; title: string }> }
    expect(body.sessions).toContainEqual(
      expect.objectContaining({ id: chatSessionId, title: "伏笔梳理" })
    )
  })

  it("deletes the session and its history", async () => {
    const deleteRes = await request(`/api/ai/sessions/${chatSessionId}`, { method: "DELETE" })
    expect(deleteRes.status).toBe(200)
    const getRes = await request(`/api/ai/sessions/${chatSessionId}/messages`)
    expect(getRes.status).toBe(404)
  })
})

describe("Agent skills, project files, and model discovery", () => {
  it("lists built-in skills and creates a reusable custom skill", async () => {
    const initial = await request(`/api/agent/skills?projectId=${PROJECT_ID}`)
    expect(initial.status).toBe(200)
    const initialBody = (await initial.json()) as {
      skills: Array<{ id: string; name: string }>
    }
    expect(initialBody.skills).toContainEqual(
      expect.objectContaining({ id: "builtin:continue", name: "剧情续写" })
    )
    expect(initialBody.skills).toContainEqual(
      expect.objectContaining({ id: "builtin:humanize", name: "去 AI 味", builtIn: true })
    )

    const create = await request("/api/agent/skills", {
      method: "POST",
      body: JSON.stringify({
        projectId: PROJECT_ID,
        name: "雨夜悬疑",
        description: "保持克制和压迫感",
        instructions: "使用短句，只写可观察到的细节，不提前解释谜底。",
      }),
    })
    expect(create.status).toBe(200)
    const created = (await create.json()) as { id: string }

    const list = await request(`/api/agent/skills?projectId=${PROJECT_ID}`)
    const body = (await list.json()) as { skills: Array<{ id: string; name: string }> }
    expect(body.skills).toContainEqual(
      expect.objectContaining({ id: created.id, name: "雨夜悬疑" })
    )
  })

  it("exposes the structured novel data as selectable world-book files", async () => {
    const res = await request(`/api/projects/${PROJECT_ID}/context-files`)
    expect(res.status).toBe(200)
    const body = (await res.json()) as { files: Array<{ ref: string; name: string }> }
    expect(body.files).toContainEqual(
      expect.objectContaining({ ref: "world:lore", name: "小说资料/世界观.md" })
    )
    expect(body.files).toContainEqual(
      expect.objectContaining({ ref: "characters:all", name: "小说资料/人物库.md" })
    )
  })

  it("always exposes a configured or fallback model for an active provider", async () => {
    const now = new Date()
    await testDb.insert(aiProvider).values({
      id: "test-provider",
      userId: USER_ID,
      provider: "opencode",
      apiKey: "unused-in-this-test",
      isActive: true,
      isDefault: true,
      currentUsage: 0,
      providerConfig: JSON.stringify({ defaultModel: "big-pickle" }),
      createdAt: now,
      updatedAt: now,
    })

    const res = await request("/api/ai-providers/models")
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      models: Array<{
        id: string
        isDefault: boolean
        isFree: boolean
        provider: string
        providerId: string
        providerLabel: string
      }>
    }
    expect(body.models).toContainEqual({
      id: "big-pickle",
      providerId: "test-provider",
      provider: "opencode",
      providerLabel: "opencode",
      isDefault: true,
      isFree: true,
    })
    expect(body.models.filter((item) => item.provider === "opencode")).toHaveLength(7)
  })

  it("connects the anonymous Kilo free provider without an API key", async () => {
    const create = await request("/api/ai-providers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider: "kilo",
        providerConfig: { defaultModel: "kilo-auto/free" },
      }),
    })
    expect(create.status).toBe(200)
    const created = (await create.json()) as { id: string }

    const list = await request("/api/ai-providers")
    expect(list.status).toBe(200)
    const body = (await list.json()) as {
      providers: Array<{ id: string; provider: string; supportedModels: string[] }>
    }
    expect(body.providers).toContainEqual(
      expect.objectContaining({
        id: created.id,
        provider: "kilo",
        supportedModels: expect.arrayContaining([
          "kilo-auto/free",
          "inclusionai/ling-3.0-flash:free",
        ]),
      })
    )

    const remove = await request(`/api/ai-providers/${created.id}`, { method: "DELETE" })
    expect(remove.status).toBe(200)
  })
})
