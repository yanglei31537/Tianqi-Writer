import { createServer } from "node:http"
import { eq } from "drizzle-orm"
import { Hono } from "hono"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { aiProvider, chapter, organization, plotPoint, project, work } from "../db/schema"
import { getLocalIdentity } from "../lib/local-user"
import { applyMigrations, testClient, testDb } from "../test/test-db"
import { apiRouter } from "./index"

vi.mock("../db", async () => ({ db: (await import("../test/test-db")).testDb }))

const app = new Hono().route("/api", apiRouter)
const root = "/api/projects/book/chapters"
const path = `${root}/first/beats`
const timestamps = { createdAt: new Date(), updatedAt: new Date() }
const prompts: string[] = []
let reply = ""
const provider = createServer(async (req, res) => {
  if (req.url !== "/v1/chat/completions" || req.headers.authorization) {
    res.writeHead(400).end()
    return
  }
  let body = ""
  for await (const chunk of req) {
    body += chunk
  }
  const request = JSON.parse(body)
  prompts.push(request.messages[1].content)
  if (request.stream) {
    res.writeHead(200, { "Content-Type": "text/event-stream" })
    res.write('data: {"choices":[{"delta":{"content":"海风渐起。"}}]}\n\n')
    res.end('data: {"choices":[{"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n')
    return
  }
  if (!reply) {
    res.writeHead(500).end("private-provider-details")
    return
  }
  res.writeHead(200, { "Content-Type": "application/json" })
  res.end(JSON.stringify({ choices: [{ message: { content: reply } }] }))
})

async function seed() {
  const { user, activeOrganization } = await getLocalIdentity()
  await testDb
    .insert(organization)
    .values({ id: "outside", name: "远方", slug: "away", ...timestamps })
  for (const id of ["book", "other", "outside"]) {
    await testDb.insert(project).values({
      id,
      title: id,
      ownerId: user.id,
      organizationId: id === "outside" ? "outside" : activeOrganization.id,
      ...timestamps,
    })
    await testDb.insert(work).values({
      id: `work-${id}`,
      title: id,
      projectId: id,
      workType: "novel",
      ...timestamps,
    })
  }
  for (const id of ["first", "second", "empty", "ties", "rollback", "other", "outside"]) {
    const workId = id === "outside" || id === "other" ? `work-${id}` : "work-book"
    await testDb.insert(chapter).values({
      id,
      title: id,
      workId,
      order: 1,
      content: `正文-${id}`,
      summary: `摘要-${id}`,
      ...timestamps,
    })
  }
  const base = { chapterId: "first", title: "海边", order: 1, ...timestamps }
  await testDb.insert(plotPoint).values([
    { ...base, id: "work-point", workId: "work-book" },
    { ...base, id: "next", projectId: "book", chapterId: "second", order: 2, title: "别章" },
    { ...base, id: "project-point", projectId: "book", order: 4 },
    { ...base, id: "unlinked", projectId: "book", chapterId: null, order: 5 },
    { ...base, id: "wrong-project", projectId: "other", title: "错项目" },
    { ...base, id: "wrong-work", workId: "work-other", title: "错作品" },
    { ...base, id: "a", projectId: "book", chapterId: "ties", order: 6 },
    { ...base, id: "b", projectId: "book", chapterId: "ties", order: 6 },
    { ...base, id: "x", projectId: "book", chapterId: "rollback", order: 7 },
    { ...base, id: "y", projectId: "book", chapterId: "rollback", order: 8 },
  ])
  const address = provider.address()
  if (!address || typeof address === "string") {
    throw new Error("Missing test service")
  }
  await testDb.insert(aiProvider).values({
    id: "fixture",
    provider: "ollama",
    isDefault: true,
    userId: user.id,
    apiKey: "",
    providerConfig: JSON.stringify({
      apiUrl: `http://127.0.0.1:${address.port}`,
      defaultModel: "fixture",
    }),
    ...timestamps,
  })
}

beforeAll(async () => {
  await applyMigrations()
  await new Promise<void>((resolve) => provider.listen(0, "127.0.0.1", resolve))
  await seed()
})
afterAll(() => {
  provider.closeAllConnections()
  provider.close()
})
beforeEach(async () => {
  prompts.length = 0
  reply = ""
  await testDb.update(aiProvider).set({ isActive: true })
})

function send(url: string, body?: unknown, method = "POST") {
  return app.request(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
}
async function stored(id: string) {
  return await testDb.select().from(plotPoint).where(eq(plotPoint.id, id)).get()
}
async function listed(url = path) {
  const response = await app.request(url)
  expect(response.status).toBe(200)
  return ((await response.json()) as { beats: { id: string; order: number }[] }).beats
}

describe("chapter beats", () => {
  it("appends a project-owned beat, edits it, drafts from it and removes it", async () => {
    const url = `${root}/empty/beats`
    expect(await listed(url)).toEqual([])
    const created = await send(url, { title: " 出航 " })
    expect(created.status).toBe(201)
    const { beat } = (await created.json()) as { beat: { id: string } }
    expect(beat).toEqual({
      id: expect.any(String),
      title: "出航",
      description: "",
      status: "planned",
      order: 1,
    })
    expect(await stored(beat.id)).toMatchObject({
      projectId: "book",
      workId: null,
      chapterId: "empty",
      type: "custom",
    })
    const fields = { status: "in_progress", description: "登上帆船" }
    const updated = await send(`${url}/${beat.id}`, fields, "PUT")
    expect(await updated.json()).toEqual({ beat: { ...beat, ...fields } })
    const draft = await send("/api/ai/compose/stream", {
      projectId: "book",
      chapterId: "empty",
      action: "draft_beat",
      beatId: beat.id,
      before: "",
    })
    expect(await draft.text()).toContain("event: done")
    expect(prompts[0]).toContain("登上帆船")
    const deleted = await send(`${url}/${beat.id}`, undefined, "DELETE")
    expect(await deleted.json()).toEqual({ success: true })
    expect(await listed(url)).toEqual([])
  })

  it("reorders only this chapter's global slots across both legacy scopes", async () => {
    expect(await listed()).toMatchObject([
      { id: "work-point", order: 1 },
      { id: "project-point", order: 2 },
    ])
    const next = await stored("next")
    const unlinked = await stored("unlinked")
    const response = await send(`${path}/reorder`, { beatIds: ["project-point", "work-point"] })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      beats: [
        { id: "project-point", order: 1 },
        { id: "work-point", order: 2 },
      ],
    })
    expect((await stored("project-point"))?.order).toBe(1)
    expect((await stored("work-point"))?.order).toBe(4)
    expect(await stored("next")).toEqual(next)
    expect(await stored("unlinked")).toEqual(unlinked)
  })

  it("resolves duplicate legacy positions without shifting unrelated points", async () => {
    const url = `${root}/ties/beats`
    expect((await listed(url)).map((beat) => beat.id)).toEqual(["a", "b"])
    expect((await send(`${url}/reorder`, { beatIds: ["b", "a"] })).status).toBe(200)
    expect((await listed(url)).map((beat) => beat.id)).toEqual(["b", "a"])
    expect((await stored("b"))?.order).toBe(6)
    expect((await stored("a"))?.order).toBeGreaterThan(8)
  })

  it("rejects a partial, duplicate or foreign order before changing any row", async () => {
    const original = await listed()
    for (const beatIds of [
      [],
      ["work-point"],
      ["work-point", "work-point"],
      ["project-point", "next"],
      ["work-point", "wrong-work"],
    ]) {
      const res = await send(`${path}/reorder`, { beatIds })
      expect(res.status).toBe(400)
      expect(await res.json()).toMatchObject({ code: "invalid_order" })
    }
    expect(await listed()).toEqual(original)
  })

  it("rolls back the entire reorder when one position fails to save", async () => {
    await testClient.execute(`CREATE TRIGGER block_position BEFORE UPDATE OF "order" ON plot_point
      WHEN OLD.id = 'y' BEGIN SELECT RAISE(ABORT,'private persistence details'); END`)
    const url = `${root}/rollback/beats`
    const res = await send(`${url}/reorder`, { beatIds: ["y", "x"] })
    expect(res.status).toBe(500)
    expect(await res.json()).toMatchObject({ code: "beats_failed" })
    expect((await stored("x"))?.order).toBe(7)
    expect((await stored("y"))?.order).toBe(8)
  })

  it("rejects invalid fields and attempts to change ownership", async () => {
    for (const input of [
      {},
      { title: "  " },
      { title: "旧梦", status: "done" },
      { title: "偷换", projectId: "other" },
    ]) {
      expect((await send(path, input)).status).toBe(400)
    }
    for (const input of [
      {},
      { description: 3 },
      { title: "改", chapterId: "second" },
      { order: -1 },
    ]) {
      expect((await send(`${path}/project-point`, input, "PUT")).status).toBe(400)
    }
    expect((await stored("project-point"))?.title).toBe("海边")
  })

  it("checks organization, project, chapter and point even for inconsistent old foreign keys", async () => {
    for (const url of [
      `${root}/other/beats`,
      "/api/projects/outside/chapters/outside/beats",
      `${root}/missing/beats`,
    ]) {
      expect((await app.request(url)).status).toBe(404)
      expect((await send(url, { title: "无效" })).status).toBe(404)
      expect((await send(`${url}/suggest`, {})).status).toBe(404)
    }
    expect(prompts).toEqual([])
    for (const id of ["unlinked", "wrong-project", "wrong-work", "next"]) {
      const before = await stored(id)
      expect((await send(`${path}/${id}`, { title: "无效" }, "PUT")).status).toBe(404)
      expect((await send(`${path}/${id}`, undefined, "DELETE")).status).toBe(404)
      expect(await stored(id)).toEqual(before)
    }
  })
})

describe("beat suggestions", () => {
  it("uses only the requested chapter and returns suggestions without saving them", async () => {
    const chapters = await testDb.select().from(chapter)
    const points = await testDb.select().from(plotPoint)
    const expected = { beats: [{ title: "靠岸", description: "远处出现港口。" }] }
    reply = `\`\`\`json\n${JSON.stringify(expected)}\n\`\`\``
    const res = await send(`${path}/suggest`, { count: 1, instruction: "突出转折" })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual(expected)
    for (const included of ["突出转折", "正文-first", "摘要-first", "海边"]) {
      expect(prompts[0]).toContain(included)
    }
    for (const excluded of ["错项目", "错作品", "别章", "正文-other"]) {
      expect(prompts[0]).not.toContain(excluded)
    }
    expect(await testDb.select().from(plotPoint)).toEqual(points)
    expect(await testDb.select().from(chapter)).toEqual(chapters)
  })

  it("validates the requested count and reports an unconfigured model", async () => {
    for (const count of [0, 1.5, 11, "3"]) {
      expect((await send(`${path}/suggest`, { count })).status).toBe(400)
    }
    await testDb.update(aiProvider).set({ isActive: false })
    const res = await send(`${path}/suggest`, {})
    expect(res.status).toBe(412)
    expect(await res.json()).toMatchObject({ code: "no_provider" })
    expect(prompts).toEqual([])
  })

  it("rejects malformed AI responses, tool requests and private upstream errors", async () => {
    const original = await listed()
    for (const value of [
      "",
      "not JSON",
      '{"beats":[]}',
      '{"beats":[{"title":"A","description":3}]}',
      '{"beats":[{"title":"A","description":"[[TOOL_CALLS]]"}]}',
    ]) {
      reply = value
      const res = await send(`${path}/suggest`, { count: 1 })
      expect(res.status).toBe(502)
      const json = await res.json()
      expect(json).toMatchObject({ code: value ? "invalid_suggestions" : "provider_error" })
      expect(JSON.stringify(json)).not.toContain("private-provider-details")
    }
    expect(await listed()).toEqual(original)
  })
})
