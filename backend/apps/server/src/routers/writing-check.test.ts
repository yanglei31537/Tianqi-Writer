import { createServer } from "node:http"
import { Hono } from "hono"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { aiProvider, chapter, contentRevision, organization, project, work } from "../db/schema"
import { getLocalIdentity } from "../lib/local-user"
import { applyMigrations, testDb } from "../test/test-db"
import { apiRouter } from "./index"

vi.mock("../db", async () => ({ db: (await import("../test/test-db")).testDb }))

const app = new Hono().route("/api", apiRouter)
const lexicon = "/api/lexicon/sensitive"
const path = "/api/projects/book/chapters/first/check"
const html =
  '<p title="隐藏词">🌊海<strong>风</strong>。</p><p>他跑<em>的</em>很快。网络赌博，海风。</p>'
const plain = "🌊海风。\n他跑的很快。网络赌博，海风。"
const typo = { quote: "跑的", start: 7, end: 9, suggestion: "跑得", reason: "程度补语前用“得”。" }
const nonblank = /\S/
const sensitive = (quote: string, start: number) => ({
  id: expect.any(String),
  kind: "sensitive",
  quote,
  start,
  end: start + quote.length,
  reason: expect.stringMatching(nonblank),
})
const builtin = sensitive("网络赌博", 12)
const timestamps = { createdAt: new Date(), updatedAt: new Date() }
const prompts: string[] = []
let reply: unknown
let apiUrl: string
const provider = createServer(async (req, res) => {
  if (req.url !== "/v1/chat/completions" || req.headers.authorization) {
    res.writeHead(400).end()
    return
  }
  let body = ""
  for await (const chunk of req) {
    body += chunk
  }
  const { messages } = JSON.parse(body) as { messages: { content: string }[] }
  prompts.push(messages.map((message) => message.content).join("\n"))
  res.writeHead(200, { "Content-Type": "application/json" })
  res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply) } }] }))
})
const realFetch = globalThis.fetch
const outbound = vi.fn((...args: Parameters<typeof fetch>) => {
  const input = args[0]
  const url = input instanceof Request ? input.url : String(input)
  if (new URL(url).origin !== apiUrl) {
    throw new Error("Unexpected request outside the test provider")
  }
  return realFetch(...args)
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
    await testDb.insert(chapter).values({
      id: id === "book" ? "first" : id,
      title: id,
      workId: `work-${id}`,
      order: 1,
      content: id === "book" ? html : `其他正文-${id}`,
      ...timestamps,
    })
  }
  await testDb.insert(aiProvider).values({
    id: "fixture",
    provider: "ollama",
    isDefault: true,
    userId: user.id,
    apiKey: "",
    providerConfig: JSON.stringify({ apiUrl, defaultModel: "fixture" }),
    ...timestamps,
  })
}

async function manuscript() {
  return {
    chapters: await testDb.select().from(chapter),
    works: await testDb.select().from(work),
    projects: await testDb.select().from(project),
    revisions: await testDb.select().from(contentRevision),
  }
}

let initial: Awaited<ReturnType<typeof manuscript>>
beforeAll(async () => {
  await applyMigrations()
  await new Promise<void>((resolve) => provider.listen(0, "127.0.0.1", resolve))
  const address = provider.address()
  if (!address || typeof address === "string") {
    throw new Error("Missing test service")
  }
  apiUrl = `http://127.0.0.1:${address.port}`
  vi.stubGlobal("fetch", outbound)
  await seed()
  initial = await manuscript()
})

afterAll(() => {
  vi.unstubAllGlobals()
  provider.closeAllConnections()
  provider.close()
})

beforeEach(async () => {
  prompts.length = 0
  outbound.mockClear()
  reply = { issues: [] }
  await testDb.update(aiProvider).set({ isActive: true })
})

afterEach(async () => {
  expect(await manuscript()).toEqual(initial)
})

function send(url: string, body: unknown, method = "POST") {
  return app.request(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
}

async function configure(builtinEnabled: boolean, words: string[]) {
  const response = await send(lexicon, { builtinEnabled, words }, "PUT")
  expect(response.status).toBe(200)
  return response.json()
}

async function check(kinds: string[], status = 200) {
  const response = await send(path, { kinds })
  expect(response.status).toBe(status)
  return (await response.json()) as {
    code?: string
    issues: { id: string; quote: string; start: number; end: number }[]
  }
}

describe("chapter writing checks", () => {
  it("normalizes and persists the local lexicon, toggling builtins independently", async () => {
    const expected = { builtinEnabled: false, words: ["海风"] }
    expect(await configure(false, [" 海风 ", "海风"])).toEqual(expected)
    expect(await (await app.request(lexicon)).json()).toEqual(expected)
    const local = [sensitive("海风", 2), sensitive("海风", 17)]
    expect((await check(["sensitive"])).issues).toMatchObject(local)
    await configure(true, ["海风"])
    const { issues } = await check(["sensitive"])
    expect(issues).toMatchObject([local[0], builtin, local[1]])
    await configure(true, [])
    expect((await check(["sensitive"])).issues).toMatchObject([builtin])
    expect(outbound).not.toHaveBeenCalled()
  })

  it("indexes visible UTF-16 text across inline tags and paragraphs without sending it out", async () => {
    await configure(false, ["海风", "隐藏词", "。他", "跑的"])
    const { issues } = await check(["sensitive"])
    expect(issues).toMatchObject([
      sensitive("海风", 2),
      sensitive("跑的", 7),
      sensitive("海风", 17),
    ])
    expect(new Set(issues.map((issue) => issue.id)).size).toBe(3)
    for (const issue of issues) {
      expect(plain.slice(issue.start, issue.end)).toBe(issue.quote)
    }
    expect(outbound).not.toHaveBeenCalled()
  })

  it("keeps local results when typo checks have no configured provider", async () => {
    await configure(true, [])
    await testDb.update(aiProvider).set({ isActive: false })
    expect((await check(["sensitive"])).issues).toMatchObject([builtin])
    expect(await check(["typo"], 412)).toMatchObject({ code: "no_provider" })
    expect(await check(["typo", "sensitive"], 412)).toMatchObject({
      code: "no_provider",
      issues: [builtin],
    })
    expect(outbound).not.toHaveBeenCalled()
  })

  it("checks the requested chapter only and drops mislocated or invented quotes", async () => {
    await configure(true, ["隐藏词"])
    reply = {
      issues: [
        typo,
        { ...typo, quote: "海风", start: 0, end: 2 },
        { ...typo, quote: "虚构", start: 2, end: 4 },
      ],
    }
    const { issues } = await check(["typo"])
    expect(issues).toMatchObject([{ ...typo, id: expect.any(String), kind: "typo" }])
    expect(outbound).toHaveBeenCalledTimes(1)
    expect(prompts[0]).toContain(JSON.stringify(plain))
    expect(prompts[0]).toContain("的、地、得")
    expect(prompts[0]).not.toContain("隐藏词")
    expect(prompts[0]).not.toContain("其他正文")
  })

  it("combines local matches with model suggestions and accepts a clean report", async () => {
    await configure(true, [])
    reply = { issues: [typo] }
    const { issues } = await check(["sensitive", "typo"])
    expect(issues).toHaveLength(2)
    expect(issues).toContainEqual(expect.objectContaining({ ...typo, kind: "typo" }))
    expect(issues).toContainEqual(expect.objectContaining(builtin))
    expect(outbound).toHaveBeenCalledTimes(1)
    reply = { issues: [] }
    expect((await check(["typo"])).issues).toEqual([])
  })

  it("rejects missing chapters and cross-project or cross-organization access before checking", async () => {
    for (const url of [
      "/api/projects/book/chapters/missing/check",
      "/api/projects/book/chapters/other/check",
      "/api/projects/outside/chapters/outside/check",
    ]) {
      for (const kinds of [["sensitive"], ["typo"]]) {
        expect((await send(url, { kinds })).status).toBe(404)
      }
    }
    expect(outbound).not.toHaveBeenCalled()
  })

  it("rejects malformed input without using the model or overwriting valid preferences", async () => {
    await configure(false, ["海风"])
    for (const body of [{}, { kinds: [] }, { kinds: ["typo", "other"] }, { kinds: "typo" }]) {
      expect((await send(path, body)).status).toBe(400)
    }
    for (const body of [
      { builtinEnabled: 1, words: [] },
      { builtinEnabled: true, words: [2] },
      { builtinEnabled: true, words: [""] },
      { builtinEnabled: true, words: ["海风", " \t"] },
    ]) {
      expect((await send(lexicon, body, "PUT")).status).toBe(400)
    }
    expect(await (await app.request(lexicon)).json()).toEqual({
      builtinEnabled: false,
      words: ["海风"],
    })
    expect(outbound).not.toHaveBeenCalled()
  })
})
