import { createServer } from "node:http"
import { eq } from "drizzle-orm"
import { Hono } from "hono"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { aiProvider, project, projectDocument, storyChunk } from "../db/schema"
import { getLocalIdentity } from "../lib/local-user"
import { applyMigrations, testClient, testDb } from "../test/test-db"
import { apiRouter } from "./index"

vi.mock("../db", async () => ({ db: (await import("../test/test-db")).testDb }))

const app = new Hono().route("/api", apiRouter)
const timestamps = { createdAt: new Date(), updatedAt: new Date() }
const keyword = "云母贝钟"
const evidence = "每逢望日，石桥会映出三道虹。"
const tail = "船舷下浮起一串气泡。"
const subject = {
  title: "渡口笔记",
  // More than eight later chunks keep the opening fact out of the recent-text fallback.
  content: `${keyword}。${evidence}\n\n${"远处的灯火在水上摇晃。".repeat(1500)}\n\n${tail}`,
  tags: ["盐港传说"],
  source: "渡船记录",
}
const otherTopic = "蓝瓷酒盏"
const otherFact = "盏底刻着火狐的足迹。"
const foreignTitle = "异乡纪事"
const foreignFact = "另一部作品里的桥面铺满青苔。"
let projectId: string
let materialId: string
let foreignId: string

interface Message {
  content: string
  role: string
}
const requests: Message[][] = []
const provider = createServer(async (req, res) => {
  if (req.url !== "/v1/chat/completions" || req.headers.authorization) {
    res.writeHead(400).end()
    return
  }
  let raw = ""
  for await (const chunk of req) {
    raw += chunk
  }
  const { messages, stream } = JSON.parse(raw) as { messages: Message[]; stream: boolean }
  if (!stream) {
    res.writeHead(400).end()
    return
  }
  requests.push(messages)
  res.writeHead(200, { "Content-Type": "text/event-stream" })
  res.write('data: {"choices":[{"delta":{"content":"已读。"}}]}\n\n')
  res.end('data: {"choices":[{"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n')
})

async function createProject() {
  const { user, activeOrganization } = await getLocalIdentity()
  const id = crypto.randomUUID()
  await testDb.insert(project).values({
    id,
    title: "水路",
    ownerId: user.id,
    organizationId: activeOrganization.id,
    ...timestamps,
  })
  return id
}

function post(path: string, body: unknown) {
  return app.request(`/api/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
}

async function createMaterial(
  book: string,
  input: { title: string; content: string; tags: string[]; source?: string }
) {
  const response = await post(`projects/${book}/materials`, input)
  const raw = await response.text()
  expect(response.status, raw).toBe(201)
  const { material } = JSON.parse(raw) as { material: { id: string } }
  expect(material.id).toBeTruthy()
  return material.id
}

beforeAll(async () => {
  await applyMigrations()
  await new Promise<void>((resolve) => provider.listen(0, "127.0.0.1", resolve))
  const address = provider.address()
  if (!address || typeof address === "string") {
    throw new Error("Loopback service unavailable")
  }
  const apiUrl = `http://127.0.0.1:${address.port}`
  const localFetch = globalThis.fetch
  vi.stubGlobal("fetch", (...args: Parameters<typeof fetch>) => {
    const input = args[0]
    const url = input instanceof Request ? input.url : String(input)
    if (new URL(url).origin !== apiUrl) {
      throw new Error("Unexpected request outside the test provider")
    }
    return localFetch(...args)
  })
  const { user } = await getLocalIdentity()
  await testDb.insert(aiProvider).values({
    id: "fixture",
    userId: user.id,
    provider: "ollama",
    apiKey: "",
    isDefault: true,
    providerConfig: JSON.stringify({ apiUrl, defaultModel: "fixture-model" }),
    ...timestamps,
  })
  foreignId = await createMaterial(await createProject(), {
    title: foreignTitle,
    content: `${keyword}。${foreignFact}`,
    tags: [],
  })
})

beforeEach(async () => {
  projectId = await createProject()
  materialId = await createMaterial(projectId, subject)
  await createMaterial(projectId, {
    title: "瓷器图录",
    content: `${otherTopic}。${otherFact}`,
    tags: ["器物"],
  })
})

afterAll(() => {
  vi.unstubAllGlobals()
  provider.closeAllConnections()
  provider.close()
})

async function systemPrompt(message: string, fileRefs?: string[]) {
  const before = requests.length
  const response = await post("ai/chat/stream", { projectId, message, fileRefs, writeMode: "read" })
  const body = await response.text()
  expect(response.status, body).toBe(200)
  expect(response.headers.get("content-type")).toContain("text/event-stream")
  expect(body).toContain("event: done")
  expect(requests).toHaveLength(before + 1)
  const messages = requests[before]
  expect(messages).toContainEqual({ role: "user", content: message })
  const system = messages.find((item) => item.role === "system")?.content
  expect(system).toBeTruthy()
  expect(system).not.toContain(foreignTitle)
  expect(system).not.toContain(foreignFact)
  return system
}

describe("materials in Agent context", () => {
  it("lists materials alongside legacy entries and resolves only selected files in this project", async () => {
    const document = await testDb
      .select()
      .from(projectDocument)
      .where(eq(projectDocument.id, materialId))
      .get()
    expect(document).toMatchObject({ projectId, kind: "material", content: subject.content })
    const response = await app.request(`/api/projects/${projectId}/context-files`)
    expect(response.status).toBe(200)
    const { files } = (await response.json()) as { files: { ref: string; name: string }[] }
    const ref = `document:${materialId}`
    const foreignRef = `document:${foreignId}`
    expect(files.map((item) => item.ref)).toEqual(
      expect.arrayContaining([
        "project:overview",
        "world:lore",
        "characters:all",
        "chapters:summaries",
        ref,
      ])
    )
    expect(files.find((item) => item.ref === ref)?.name).toContain(subject.title)
    expect(files.map((item) => item.ref)).not.toContain(foreignRef)
    const baseline = await systemPrompt(otherTopic)
    expect(baseline).toContain(otherFact)
    expect(baseline).not.toContain(evidence)
    const cited = await systemPrompt(otherTopic, [ref, foreignRef])
    expect(cited).toContain(ref)
    expect(cited).toContain(evidence)
    expect(cited).toContain(subject.tags[0])
    expect(cited).toContain(subject.source)
    expect(cited).not.toContain(foreignRef)
  })

  it("recalls the opening by keyword without fileRefs or a match in the title", async () => {
    const fallback = await systemPrompt("未曾记载的线索")
    expect(fallback).toContain("小说资料/世界观.md")
    expect(fallback).toContain("小说资料/人物库.md")
    expect(fallback).toContain(tail)
    expect(fallback).not.toContain(evidence)
    const found = await systemPrompt(keyword)
    expect(found).toContain(evidence)
    expect(found).not.toContain(tail)
    expect(found).not.toContain(otherFact)
  })

  it("retrieves the same passage via its tag and source before and after a rebuild", async () => {
    for (const term of [subject.tags[0], subject.source]) {
      expect(await systemPrompt(term)).toContain(evidence)
    }
    const response = await post(`projects/${projectId}/reindex`, {})
    expect(response.status).toBe(200)
    for (const term of [subject.tags[0], subject.source]) {
      expect(await systemPrompt(term)).toContain(evidence)
    }
  })

  it("rebuilds the missing material indexes and restores automatic recall", async () => {
    await testClient.execute({
      sql: "DELETE FROM story_chunk_fts WHERE project_id = ? AND source_id = ?",
      args: [projectId, materialId],
    })
    await testDb.delete(storyChunk).where(eq(storyChunk.sourceId, materialId))
    expect(await systemPrompt(keyword)).not.toContain(evidence)
    const response = await post(`projects/${projectId}/reindex`, {})
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ success: true })
    const hits = await testClient.execute({
      sql: `SELECT chunk_id FROM story_chunk_fts
        WHERE story_chunk_fts MATCH ? AND project_id = ? AND source_id = ?`,
      args: [keyword, projectId, materialId],
    })
    expect(hits.rows).toHaveLength(1)
    const indexed = await testDb
      .select()
      .from(storyChunk)
      .where(eq(storyChunk.sourceId, materialId))
    expect(indexed).toContainEqual(
      expect.objectContaining({
        projectId,
        sourceType: "document",
        id: hits.rows[0].chunk_id,
        content: expect.stringContaining(evidence),
      })
    )
    expect(await systemPrompt(keyword)).toContain(evidence)
  })
})
