import { createServer } from "node:http"
import { Hono } from "hono"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import {
  aiProvider,
  chapter,
  character,
  location,
  lore,
  organization,
  plotPoint,
  project,
  storyFact,
  work,
} from "../db/schema"
import { getLocalIdentity } from "../lib/local-user"
import { syncStoryChunks } from "../lib/story-chunks"
import { applyMigrations, testClient, testDb } from "../test/test-db"
import { apiRouter } from "./index"

vi.mock("../db", async () => ({ db: (await import("../test/test-db")).testDb }))

const app = new Hono().route("/api", apiRouter)
const defaults = {
  projectId: "book",
  chapterId: "page",
  action: "continue",
  before: "阿遥回到了河岸。",
}
const now = new Date()
const timestamps = { createdAt: now, updatedAt: now }

interface Upstream {
  messages: { content: string; role: string }[]
  model: string
  stream: boolean
}
const requests: Upstream[] = []
let interrupted = false
let behavior = "normal"
function frame(content: string) {
  return `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`
}

const provider = createServer(async (req, res) => {
  if (req.url !== "/v1/chat/completions" || req.headers.authorization) {
    res.writeHead(400).end()
    return
  }
  let body = ""
  for await (const chunk of req) {
    body += chunk
  }
  requests.push(JSON.parse(body))
  res.on("close", () => {
    if (!res.writableEnded) {
      interrupted = true
    }
  })
  if (behavior === "waiting") {
    return
  }
  if (behavior === "upstream_http") {
    res.writeHead(500).end("upstream-private-details")
    return
  }
  res.writeHead(200, { "Content-Type": "text/event-stream" })
  res.write('data: {"choices":[{"delta":{"reasoning_content":"隐藏推理"}}]}\n\n')
  if (behavior === "empty") {
    res.end("data: [DONE]\n\n")
    return
  }
  if (behavior === "tool" && requests.length === 2) {
    res.write(frame("[[TOOL_"))
    res.write(frame('CALLS]][{"name":"file_write"}][[/TOOL_CALLS]]'))
    res.end("data: [DONE]\n\n")
    return
  }
  if (behavior === "thinking") {
    res.write(frame("<think>隐藏推理</think>"))
    res.end("data: [DONE]\n\n")
    return
  }
  if (behavior === "native_tool") {
    res.write(frame("雨停了。"))
    res.end(
      'data: {"choices":[{"delta":{"tool_calls":[{"function":{"name":"file_write"}}]}}]}\n\ndata: [DONE]\n\n'
    )
    return
  }
  if (behavior === "fence") {
    res.write(frame("```markdown\n雨停了。\n```"))
    res.end("data: [DONE]\n\n")
    return
  }
  if (behavior === "error") {
    res.end('data: {"error":{"message":"upstream-private-details"}}\n\n')
    return
  }
  res.write(frame("雨停了。"))
  if (behavior === "paused") {
    return
  }
  if (behavior === "incomplete") {
    res.end()
    return
  }
  res.write(frame(`第${requests.length}稿`))
  res.end('data: {"choices":[{"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n')
})

async function seed() {
  const { user, activeOrganization } = await getLocalIdentity()
  await testDb
    .insert(organization)
    .values({ id: "other", name: "别处", slug: "other", ...timestamps })
  for (const id of ["book", "unrelated", "outside"]) {
    const organizationId = id === "outside" ? "other" : activeOrganization.id
    await testDb
      .insert(project)
      .values({ id, title: id, type: "novel", ownerId: user.id, organizationId, ...timestamps })
    await testDb
      .insert(work)
      .values({ id, title: id, projectId: id, workType: "novel", ...timestamps })
  }
  for (const [id, workId] of [
    ["page", "book"],
    ["next", "book"],
    ["else", "unrelated"],
    ["foreign", "outside"],
  ]) {
    await testDb.insert(chapter).values({
      id,
      title: id,
      workId,
      content: "原稿",
      order: 1,
      summary: "阿遥回到了河岸。",
      ...timestamps,
    })
  }
  const beat = {
    chapterId: "page",
    title: "停船",
    description: "阿遥收起船桨",
    order: 1,
    ...timestamps,
  }
  await testDb.insert(plotPoint).values([
    { ...beat, id: "project-beat", projectId: "book" },
    { ...beat, id: "work-beat", workId: "book" },
    { ...beat, id: "next-beat", chapterId: "next", projectId: "book" },
    { ...beat, id: "wrong-project", projectId: "unrelated" },
    { ...beat, id: "wrong-work", workId: "unrelated" },
  ])
  const material = { projectId: "book", description: "阿遥回到了河岸。", ...timestamps }
  await testDb.insert(character).values([
    { ...material, id: "person", name: "阿遥" },
    { ...material, id: "private", projectId: "unrelated", name: "无关资料" },
  ])
  await testDb.insert(location).values({ ...material, id: "place", name: "河岸" })
  await testDb.insert(lore).values({ ...material, id: "rule", name: "河岸风俗" })
  await testDb.insert(storyFact).values({
    projectId: "book",
    id: "fact",
    subject: "阿遥",
    category: "character_state",
    content: "阿遥回到了河岸。",
    fingerprint: "example",
    ...timestamps,
  })
  await syncStoryChunks({
    projectId: "book",
    sourceType: "chapter",
    sourceId: "next",
    sourceTitle: "旧事",
    content: "阿遥回到了河岸。",
  })
  await syncStoryChunks({
    projectId: "book",
    sourceType: "chapter",
    sourceId: "page",
    sourceTitle: "本章旧稿",
    content: "阿遥已离开。",
  })
  await testClient.execute("CREATE TABLE compose_writes (op TEXT)")
  for (const op of ["INSERT", "UPDATE", "DELETE"]) {
    await testClient.execute(
      `CREATE TRIGGER count_${op} AFTER ${op} ON chapter BEGIN INSERT INTO compose_writes VALUES ('${op}'); END`
    )
  }

  const address = provider.address()
  if (!address || typeof address === "string") {
    throw new Error("Loopback service unavailable")
  }
  const apiUrl = `http://127.0.0.1:${address.port}`
  await testDb.insert(aiProvider).values({
    id: "fixture",
    userId: user.id,
    provider: "ollama",
    apiKey: "",
    isDefault: true,
    providerConfig: JSON.stringify({ apiUrl, defaultModel: "fixture-model" }),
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
  requests.length = 0
  behavior = "normal"
  interrupted = false
  await testClient.execute("UPDATE ai_provider SET is_active = 1")
})
afterEach(async () => {
  expect((await testClient.execute("SELECT * FROM compose_writes")).rows).toEqual([])
})

function post(input: Record<string, unknown> = {}, signal?: AbortSignal) {
  return app.request("/api/ai/compose/stream", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...defaults, ...input }),
    signal,
  })
}

async function readEvents(response: Response) {
  const body = await response.text()
  expect(response.status, body).toBe(200)
  expect(response.headers.get("content-type")).toContain("text/event-stream")
  return body
    .trim()
    .split("\n\n")
    .map((record) => {
      const [event, data] = record.split("\n")
      return { event: event.slice(7), data: JSON.parse(data.slice(6)) as Record<string, unknown> }
    })
}

describe("inline compose", () => {
  it.each([
    ["continue", "续写"],
    ["draft_beat", "指定细纲"],
    ["rewrite", "重写选区"],
    ["expand", "扩写选区"],
    ["condense", "精简选区"],
    ["custom", "按照作者要求修改选区"],
  ])("streams only prose for %s", async (action, instruction) => {
    const events = await readEvents(
      await post({
        action,
        selection: "阿遥说。",
        after: "天亮了。",
        instruction: "改成第一人称",
        beatId: "project-beat",
        allowProjectWrites: true,
      })
    )
    expect(events.map((e) => e.event)).toEqual(["start", "context", "delta", "delta", "done"])
    const runId = events[0].data.runId
    expect(events[0].data).toEqual({
      runId: expect.any(String),
      model: "fixture-model",
      provider: "ollama",
    })
    expect(events[2].data).toEqual({ variant: 0, text: "雨停了。" })
    expect(events[4].data).toEqual({
      runId,
      variants: [{ text: "雨停了。第1稿", wordCount: 6 }],
      finishReason: "stop",
    })
    expect(requests).toHaveLength(1)
    expect(requests[0].stream).toBe(true)
    const [system, user] = requests[0].messages
    expect(system.content).toContain(instruction)
    expect(system.content).toContain("400 字")
    expect(user.content).toContain("天亮了。")
    expect(user.content).toContain("阿遥说。")
    expect(user.content).toContain("改成第一人称")
    if (action === "draft_beat") {
      expect(user.content).toContain("阿遥收起船桨")
    }
  })

  it("discloses precisely the material sent to the model, without stale text or unrelated data", async () => {
    const events = await readEvents(await post())
    const sent = requests[0].messages[1].content
    expect(sent).not.toContain("无关资料")
    expect(sent).not.toContain("本章旧稿")
    const material = JSON.parse(sent.slice(sent.indexOf("{"))).参考资料 as {
      kind: string
      id: string
      title: string
    }[]
    expect(events[1].data.items).toEqual(
      material.map(({ kind, id, title }) => ({ kind, id, title }))
    )
    expect(new Set(material.map((item) => item.kind))).toEqual(
      new Set(["character", "location", "lore", "chapter_summary", "passage", "fact"])
    )
  })

  it("keeps variants independent, indexed and in order with a work-scoped beat", async () => {
    const events = await readEvents(
      await post({
        action: "draft_beat",
        before: "",
        beatId: "work-beat",
        variants: 3,
        length: "short",
        providerId: "fixture",
        model: "override",
      })
    )
    expect(requests).toHaveLength(3)
    expect(requests.every((item) => item.model === "override")).toBe(true)
    expect(new Set(requests.map((item) => item.messages[1].content)).size).toBe(3)
    expect(requests[0].messages[1].content).toContain("阿遥收起船桨")
    expect(requests[0].messages[0].content).toContain("150 字")
    expect(events.filter((e) => e.event === "delta").map((e) => e.data.variant)).toEqual([
      0, 0, 1, 1, 2, 2,
    ])
    expect(events.at(-1)?.data.variants).toEqual(
      [1, 2, 3].map((n) => ({ text: `雨停了。第${n}稿`, wordCount: 6 }))
    )
  })

  it("humanizes only the selection without prompting for new facts or scenes", async () => {
    const events = await readEvents(
      await post({ action: "humanize", selection: "三日后，他回到渡口。", variants: 3 })
    )
    expect(events.at(-1)?.data.variants).toHaveLength(3)
    expect(requests).toHaveLength(3)
    for (const {
      messages: [system, user],
    } of requests) {
      expect(system.content).toContain("不改变情节和事实")
      expect(system.content).not.toContain("400 字")
      expect(user.content).toContain("三日后，他回到渡口。")
      expect(user.content).not.toContain("现场细节")
    }
  })

  it("rejects missing or malformed inputs before contacting the model", async () => {
    for (const input of [
      { action: "humanize" },
      { action: "humanize", selection: "  " },
      { action: "unknown" },
      { action: "draft_beat" },
      { action: "rewrite" },
      { action: "expand" },
      { action: "condense" },
      { action: "custom", selection: " " },
      { before: null },
      { before: "文".repeat(12_001) },
      { after: "文".repeat(4001) },
      { variants: 0 },
      { variants: 4 },
      { length: "tiny" },
    ]) {
      const response = await post(input)
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ code: "invalid_request" })
    }
    expect(requests).toHaveLength(0)
  })

  it("validates organization, project, chapter and both legacy beat ownership forms", async () => {
    for (const input of [{ chapterId: "else" }, { projectId: "outside", chapterId: "foreign" }]) {
      const response = await post(input)
      expect(response.status).toBe(404)
      expect(await response.json()).toMatchObject({ code: "chapter_not_found" })
    }
    for (const beatId of ["missing", "next-beat", "wrong-project", "wrong-work"]) {
      const response = await post({ action: "draft_beat", beatId })
      expect(response.status).toBe(404)
      expect(await response.json()).toMatchObject({ code: "beat_not_found" })
    }
    expect(requests).toHaveLength(0)
  })

  it("returns HTTP JSON before SSE for unconfigured or disabled providers", async () => {
    await testClient.execute("UPDATE ai_provider SET is_active = 0")
    const missing = await post()
    expect(missing.status).toBe(412)
    expect(await missing.json()).toMatchObject({ code: "no_provider" })
    const disabled = await post({ providerId: "fixture" })
    expect(disabled.status).toBe(400)
    expect(await disabled.json()).toMatchObject({ code: "invalid_provider" })
    expect(requests).toHaveLength(0)
  })

  it("does not expose private provider details in pre-stream failures", async () => {
    behavior = "upstream_http"
    const response = await post()
    expect(response.status).toBe(502)
    expect(await response.text()).not.toContain("upstream-private-details")
  })

  it.each([
    "empty",
    "error",
    "tool",
    "native_tool",
    "thinking",
    "fence",
    "incomplete",
  ])("sends an error instead of done for %s", async (mode) => {
    behavior = mode
    const events = await readEvents(await post({ variants: 3 }))
    expect(events.at(-1)).toMatchObject({ event: "error", data: { code: "stream_error" } })
    expect(events.map((e) => e.event)).not.toContain("done")
    expect(JSON.stringify(events)).not.toContain("upstream-private-details")
    expect(JSON.stringify(events)).not.toContain("file_write")
    expect(JSON.stringify(events)).not.toContain("隐藏推理")
    expect(requests).toHaveLength(mode === "tool" ? 2 : 1)
  })

  it("cancels upstream during a streaming edit and skips pending variants", async () => {
    behavior = "paused"
    const response = await post({ variants: 3 })
    const reader = response.body?.getReader()
    expect(reader).toBeDefined()
    await reader?.read()
    await reader?.read()
    expect(new TextDecoder().decode((await reader?.read())?.value)).toContain("event: delta")
    await reader?.cancel()
    await vi.waitFor(() => expect(interrupted).toBe(true))
    expect(requests).toHaveLength(1)
  })

  it("cancels before the provider sends its HTTP headers", async () => {
    behavior = "waiting"
    const controller = new AbortController()
    const response = post({}, controller.signal)
    await vi.waitFor(() => expect(requests).toHaveLength(1))
    controller.abort()
    await response
    await vi.waitFor(() => expect(interrupted).toBe(true))
  })
})
