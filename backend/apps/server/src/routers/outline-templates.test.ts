import { createServer } from "node:http"
import { Hono } from "hono"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import {
  aiProvider,
  chapter,
  contentRevision,
  organization,
  plotPoint,
  project,
  work,
} from "../db/schema"
import { getLocalIdentity } from "../lib/local-user"
import { applyMigrations, testDb } from "../test/test-db"
import { apiRouter } from "./index"

vi.mock("../db", async () => ({ db: (await import("../test/test-db")).testDb }))

const app = new Hono().route("/api", apiRouter)
const templateId = "three-act"
const title = "孤岛守灯人"
const names = ["三幕式", "起承转合", "英雄之旅", "救猫咪", "故事环", "黄金三章"]
const nonblank = /\S/
interface Template {
  description: string
  id: string
  name: string
  stages: { name: string; description: string }[]
}

const timestamps = { createdAt: new Date(), updatedAt: new Date() }
const prompts: string[] = []
let reply = ""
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
  if (!reply) {
    res.writeHead(500).end("fixture-internal-error")
    return
  }
  res.writeHead(200, { "Content-Type": "application/json" })
  res.end(JSON.stringify({ choices: [{ message: { content: reply } }] }))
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
      title: id === "book" ? title : `别书标题-${id}`,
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
      content: `已有正文-${id}`,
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
    points: await testDb.select().from(plotPoint),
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
  reply = ""
  await testDb.update(aiProvider).set({ isActive: true })
})

afterEach(async () => {
  expect(await manuscript()).toEqual(initial)
})

async function templates() {
  const response = await app.request("/api/outline-templates")
  expect(response.status).toBe(200)
  const data = (await response.json()) as { templates: Template[] }
  return data.templates
}

async function propose(body: unknown, status = 200, projectId = "book") {
  const response = await app.request(`/api/projects/${projectId}/outline/from-template`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  expect(response.status).toBe(status)
  return response.json()
}

function proposalsFor(template: Template) {
  return template.stages.map(({ name }, i) => ({
    stage: name,
    ...(i === 0 ? { volumeTitle: "归航" } : {}),
    chapters: [{ title: `灯塔来信${i + 1}`, summary: `第${i + 1}封信讲述旧事。` }],
  }))
}

async function threeActs() {
  const template = (await templates()).find((item) => item.id === templateId)
  if (!template) {
    throw new Error("Missing three-act template")
  }
  return proposalsFor(template)
}

describe("outline templates", () => {
  it("lists six complete builtins offline, even without a configured model", async () => {
    await testDb.update(aiProvider).set({ isActive: false })
    const list = await templates()
    expect(list.map((template) => template.name).sort()).toEqual([...names].sort())
    expect(new Set(list.map((template) => template.id)).size).toBe(names.length)
    for (const template of list) {
      expect(template.id).toMatch(nonblank)
      expect(template.description).toMatch(nonblank)
      expect(template.stages.length).toBeGreaterThan(0)
      for (const stage of template.stages) {
        expect(stage.name).toMatch(nonblank)
        expect(stage.description).toMatch(nonblank)
      }
    }
    expect(list.find((item) => item.id === templateId)?.stages).toHaveLength(3)
    expect(outbound).not.toHaveBeenCalled()
  })

  it("accepts the published stages of every template without optional inputs", async () => {
    const list = await templates()
    for (const template of list) {
      const expected = { proposals: proposalsFor(template) }
      reply = JSON.stringify(expected)
      expect(await propose({ templateId: template.id })).toEqual(expected)
      const prompt = prompts.at(-1)
      expect(prompt).toContain(title)
      for (const stage of template.stages) {
        expect(prompt).toContain(stage.name)
      }
    }
    expect(outbound).toHaveBeenCalledTimes(names.length)
  })

  it("uses the selected project's title, premise and instruction without writing the draft", async () => {
    const premise = "每次点灯都会收到一封来自未来的信。"
    const instruction = "从最后一封信倒叙。"
    const expected = { proposals: await threeActs() }
    expected.proposals[0].chapters.push({ title: "风向", summary: "信封里还有一张航海图。" })
    reply = `\`\`\`json\n${JSON.stringify(expected)}\n\`\`\``
    expect(await propose({ templateId, premise, instruction })).toEqual(expected)
    expect(outbound).toHaveBeenCalledTimes(1)
    for (const item of [title, premise, instruction]) {
      expect(prompts[0]).toContain(item)
    }
    expect(prompts[0]).not.toContain("别书标题")
    expect(prompts[0]).not.toContain("已有正文-other")
    expect(prompts[0]).not.toContain("已有正文-outside")
  })

  it("reports no_provider without contacting any endpoint", async () => {
    await testDb.update(aiProvider).set({ isActive: false })
    expect(await propose({ templateId }, 412)).toMatchObject({ code: "no_provider" })
    expect(outbound).not.toHaveBeenCalled()
  })

  it("refuses missing or inaccessible projects before contacting a provider", async () => {
    for (const projectId of ["missing", "outside"]) {
      await propose({ templateId }, 404, projectId)
    }
    expect(outbound).not.toHaveBeenCalled()
  })

  it("validates template IDs and optional inputs before contacting a provider", async () => {
    expect(await propose({ templateId: "absent" }, 400)).toMatchObject({ code: "invalid_template" })
    for (const body of [
      {},
      { templateId: " " },
      { templateId, premise: 42 },
      { templateId, instruction: [] },
    ]) {
      await propose(body, 400)
    }
    expect(outbound).not.toHaveBeenCalled()
  })

  it("requires exactly one chapter per stage of the opening-three template", async () => {
    const opening = (await templates()).find((item) => item.name === "黄金三章")
    if (!opening) {
      throw new Error("Missing opening template")
    }
    const proposals = proposalsFor(opening)
    expect(proposals).toHaveLength(3)
    proposals[1].chapters.push({ title: "多出的章节", summary: "多余的第四章。" })
    reply = JSON.stringify({ proposals })
    expect(await propose({ templateId: opening.id }, 502)).toMatchObject({
      code: "invalid_suggestions",
    })
  })

  it("rejects missing, extra, renamed or reordered stages", async () => {
    const proposals = await threeActs()
    const [first, second, third] = proposals
    for (const stages of [
      [first, second],
      [...proposals, first],
      [first, { ...second, stage: "模板外的阶段" }, third],
      [second, first, third],
      [first, first, third],
    ]) {
      reply = JSON.stringify({ proposals: stages })
      expect(await propose({ templateId }, 502)).toMatchObject({ code: "invalid_suggestions" })
    }
  })

  it("rejects malformed replies, invalid chapters and embedded tool calls", async () => {
    const [first, ...rest] = await threeActs()
    const withChapters = (chapters: unknown[]) =>
      JSON.stringify({ proposals: [{ ...first, chapters }, ...rest] })
    for (const invalid of [
      "not JSON",
      '{"proposals":null}',
      withChapters([]),
      withChapters([{ title: "空白", summary: "   " }]),
      withChapters([{ title: 1, summary: "正文" }]),
      withChapters([{ title: "海图", summary: "[[TOOL_CALLS]]" }]),
      withChapters([{ title: "<tool_call>", summary: "海图" }]),
    ]) {
      reply = invalid
      expect(await propose({ templateId }, 502)).toMatchObject({ code: "invalid_suggestions" })
    }
  })

  it("keeps upstream error details out of the response", async () => {
    const error = await propose({ templateId }, 502)
    expect(error).toMatchObject({ code: "provider_error" })
    expect(JSON.stringify(error)).not.toContain("fixture-internal-error")
  })
})
