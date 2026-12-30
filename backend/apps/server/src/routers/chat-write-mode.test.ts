import { createServer } from "node:http"
import { eq } from "drizzle-orm"
import { Hono } from "hono"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import {
  aiProvider,
  chapter,
  contentRevision,
  project,
  projectDocument,
  storyChunk,
  work,
} from "../db/schema"
import { getLocalIdentity } from "../lib/local-user"
import { applyMigrations, testClient, testDb } from "../test/test-db"
import { apiRouter } from "./index"

vi.mock("../db", async () => ({ db: (await import("../test/test-db")).testDb }))

const app = new Hono().route("/api", apiRouter)
const chapterPath = "章节内容/001-远渡.md"
const documentPath = "小说资料/渡口.md"
const oldChapter = "<p>船将靠岸。</p>"
const oldDocument = "# 渡口\n\n水道狭窄。"
const finalAnswer = "雾散了，岸边只剩下一盏灯。"
const now = new Date()
const timestamps = { createdAt: now, updatedAt: now }
let projectId: string
let chapterId: string
let documentId: string
let replies: string[]
let requests: number

// Script complete tool rounds through the real provider adapter. No external service or key.
const provider = createServer(async (req, res) => {
  let body = ""
  for await (const chunk of req) {
    body += chunk
  }
  const reply = replies[requests++]
  if (
    req.url !== "/v1/chat/completions" ||
    req.headers.authorization ||
    !JSON.parse(body).stream ||
    !reply
  ) {
    res.writeHead(400).end()
    return
  }
  res.writeHead(200, { "Content-Type": "text/event-stream" })
  res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: reply } }] })}\n\n`)
  res.end('data: {"choices":[{"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n')
})

beforeAll(async () => {
  await applyMigrations()
  await new Promise<void>((resolve) => provider.listen(0, "127.0.0.1", resolve))
  const address = provider.address()
  if (!address || typeof address === "string") {
    throw new Error("Loopback service unavailable")
  }
  const { user } = await getLocalIdentity()
  await testDb.insert(aiProvider).values({
    id: "fixture",
    userId: user.id,
    provider: "ollama",
    apiKey: "",
    isDefault: true,
    providerConfig: JSON.stringify({
      apiUrl: `http://127.0.0.1:${address.port}`,
      defaultModel: "fixture-model",
    }),
    ...timestamps,
  })
})

afterAll(() => {
  provider.closeAllConnections()
  provider.close()
})

beforeEach(async () => {
  requests = 0
  replies = [finalAnswer]
  projectId = crypto.randomUUID()
  chapterId = crypto.randomUUID()
  documentId = crypto.randomUUID()
  const { user, activeOrganization } = await getLocalIdentity()
  await testDb.insert(project).values({
    id: projectId,
    type: "novel",
    title: "河岸",
    ownerId: user.id,
    organizationId: activeOrganization.id,
    ...timestamps,
  })
  await testDb
    .insert(work)
    .values({ id: projectId, projectId, title: "河岸", workType: "novel", ...timestamps })
  await testDb.insert(chapter).values({
    id: chapterId,
    title: "远渡",
    order: 1,
    workId: projectId,
    content: oldChapter,
    ...timestamps,
  })
  await testDb.insert(projectDocument).values({
    id: documentId,
    projectId,
    path: documentPath,
    title: "渡口.md",
    content: oldDocument,
    ...timestamps,
  })
})

async function state() {
  // Include work creation, project counts and search maintenance in the side-effect check.
  return {
    projects: await testDb.select().from(project).where(eq(project.id, projectId)),
    works: await testDb.select().from(work).where(eq(work.projectId, projectId)),
    chapters: await testDb.select().from(chapter).where(eq(chapter.workId, projectId)),
    documents: await testDb
      .select()
      .from(projectDocument)
      .where(eq(projectDocument.projectId, projectId)),
    revisions: await testDb
      .select()
      .from(contentRevision)
      .where(eq(contentRevision.projectId, projectId)),
    chunks: await testDb.select().from(storyChunk).where(eq(storyChunk.projectId, projectId)),
  }
}

function request(options: Record<string, unknown>) {
  return app.request("/api/ai/chat/stream", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      projectId,
      message: "请改写当前内容",
      activeFilePath: chapterPath,
      ...options,
    }),
  })
}

function toolRound(...calls: Record<string, string>[]) {
  const writes = calls.map((args) => ({ name: "file_write", arguments: args }))
  return `[[TOOL_CALLS]]\n${JSON.stringify(writes)}\n[[/TOOL_CALLS]]`
}

async function chat(options: Record<string, unknown>, ...calls: Record<string, string>[]) {
  requests = 0
  replies = calls.length > 0 ? [toolRound(...calls), finalAnswer] : [finalAnswer]
  const response = await request(options)
  const body = await response.text()
  expect(response.status, body).toBe(200)
  expect(response.headers.get("content-type")).toContain("text/event-stream")
  const events = body
    .trim()
    .split("\n\n")
    .map((record) => {
      const [event, data] = record.split("\n")
      return { event: event.slice(7), data: JSON.parse(data.slice(6)) as Record<string, unknown> }
    })
  expect(events.at(-1)?.event, body).toBe("done")
  expect(requests).toBe(replies.length)
  const steps = events.filter(({ event }) => event === "step").map(({ data }) => data.step)
  return { steps, done: events.at(-1)?.data }
}

const writeChapter = { path: chapterPath, content: "甲板上落了雪。", mode: "overwrite" }
const addNote = { path: documentPath, body: "冬天停航。", mode: "append" }

describe("chat write permissions and undo references", () => {
  it.each([
    ["omitted", {}],
    ["false", { allowProjectWrites: false }],
    ["string", { allowProjectWrites: "true" }],
    ["read wins", { writeMode: "read", allowProjectWrites: true }],
  ] as const)("blocks tool and fallback writes when permission is %s", async (_, options) => {
    const before = await state()
    const { done } = await chat(options, writeChapter, addNote)
    expect(done).toMatchObject({ mutations: [], proposals: [] })
    expect((await chat(options)).done).toMatchObject({ mutations: [], proposals: [] })
    expect(await state()).toEqual(before)
  })

  it.each([
    "unknown",
    "",
    null,
    1,
  ])("rejects invalid writeMode %j before model access", async (writeMode) => {
    const before = await state()
    const response = await request({ writeMode, allowProjectWrites: true })
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({
      code: "invalid_write_mode",
      error: expect.any(String),
    })
    expect(requests).toBe(0)
    expect(await state()).toEqual(before)
  })

  it.each([
    ["legacy true", { allowProjectWrites: true }],
    ["auto wins", { writeMode: "auto", allowProjectWrites: false }],
  ] as const)("persists both targets with exact before_ai links for %s", async (_, options) => {
    const { done } = await chat(options, writeChapter, addNote)
    const { chapters, documents, revisions } = await state()
    expect(chapters[0].content).toBe(`<p>${writeChapter.content}</p>`)
    expect(documents[0].content).toBe(`${oldDocument}\n\n${addNote.body}`)
    expect(revisions).toHaveLength(2)
    const previous = (id: string, content: string) => {
      const revision = revisions.find((row) => row.targetId === id)
      expect(revision).toMatchObject({ reason: "before_ai", content })
      return revision?.id
    }
    expect(done?.proposals).toEqual([])
    expect(done?.mutations).toEqual([
      {
        kind: "chapter",
        id: chapterId,
        path: chapterPath,
        revisionId: previous(chapterId, oldChapter),
      },
      {
        kind: "document",
        id: documentId,
        path: documentPath,
        revisionId: previous(documentId, oldDocument),
      },
    ])
  })

  it("keeps humanize proposals out of the book even when the chat normally saves automatically", async () => {
    const before = await state()
    const skillIds = ["builtin:humanize"]
    const { done } = await chat({ writeMode: "auto", skillIds }, writeChapter)
    expect(done?.mutations).toEqual([])
    expect(done?.proposals).toMatchObject([{ id: chapterId, content: writeChapter.content }])
    const read = await chat({ writeMode: "read", skillIds }, writeChapter)
    expect(read.done).toMatchObject({ mutations: [], proposals: [] })
    expect(await state()).toEqual(before)
  })

  it("preserves a snapshot per write while undo points to the start of the turn", async () => {
    const { done } = await chat({ writeMode: "auto" }, writeChapter, {
      path: chapterPath,
      mode: "append",
      content: "雪很快便化了。",
    })
    const { chapters, revisions } = await state()
    expect(chapters[0].content).toBe(`<p>${writeChapter.content}</p><p>雪很快便化了。</p>`)
    expect(revisions).toHaveLength(2)
    expect(revisions.map((r) => r.content)).toContain(`<p>${writeChapter.content}</p>`)
    const first = revisions.find((r) => r.content === oldChapter)
    expect(first).toMatchObject({ reason: "before_ai", targetId: chapterId })
    expect(done?.mutations).toEqual([
      { kind: "chapter", id: chapterId, path: chapterPath, revisionId: first?.id },
    ])
  })

  it("coalesces identical proposals even when the provider uses a different path alias", async () => {
    const before = await state()
    const { done } = await chat({ writeMode: "review" }, writeChapter, {
      ...writeChapter,
      path: "章节内容/远渡.md",
    })
    expect(done?.proposals).toEqual([{ kind: "chapter", id: chapterId, ...writeChapter }])
    expect(done?.mutations).toEqual([])
    expect(await state()).toEqual(before)
  })

  it("returns null undo links for newly created targets", async () => {
    const { done } = await chat(
      { writeMode: "auto" },
      { path: "章节内容/归港.md", content: "归港。" },
      { path: "小说资料/船名.md", content: "朝露" }
    )
    const { chapters, documents, revisions } = await state()
    expect(chapters).toHaveLength(2)
    expect(documents).toHaveLength(2)
    expect(revisions).toEqual([])
    expect(done?.mutations).toMatchObject([
      { kind: "chapter", id: chapters.find((item) => item.id !== chapterId)?.id, revisionId: null },
      {
        kind: "document",
        id: documents.find((item) => item.id !== documentId)?.id,
        revisionId: null,
      },
    ])
    expect(done?.proposals).toEqual([])
  })

  it("returns raw review proposals without saving, duplicating or disclosing tool inputs", async () => {
    const before = await state()
    const { done, steps } = await chat(
      { writeMode: "review", allowProjectWrites: true },
      writeChapter,
      addNote
    )
    expect(done?.mutations).toEqual([])
    expect(done?.proposals).toEqual([
      { kind: "chapter", id: chapterId, ...writeChapter },
      {
        kind: "document",
        id: documentId,
        path: documentPath,
        mode: "append",
        content: addNote.body,
      },
    ])
    const inputs = steps.map((step) => (step as { input?: string }).input)
    expect(JSON.stringify(inputs)).not.toContain(writeChapter.content)
    expect(JSON.stringify(inputs)).not.toContain(addNote.body)
    expect(await state()).toEqual(before)
  })

  it("reviews new targets without allocating IDs or creating chapters and documents", async () => {
    const before = await state()
    const { done } = await chat(
      { writeMode: "review", allowProjectWrites: false },
      { path: "章节内容/归港.md", content: "归港。" },
      { path: "小说资料/船名.md", content: "朝露" }
    )
    expect(done?.mutations).toEqual([])
    expect(done?.proposals).toMatchObject([
      { kind: "chapter", mode: "overwrite", content: "归港。" },
      { kind: "document", mode: "overwrite", content: "朝露" },
    ])
    for (const item of done?.proposals as unknown[]) {
      expect(item).not.toHaveProperty("id")
    }
    expect(await state()).toEqual(before)
  })

  it("converts plain prose into one review proposal on a direct edit request", async () => {
    const before = await state()
    const { done } = await chat({ writeMode: "review", message: "续写这里" })
    expect(done?.proposals).toEqual([
      { kind: "chapter", id: chapterId, path: chapterPath, mode: "append", content: finalAnswer },
    ])
    expect(done?.mutations).toEqual([])
    expect(await state()).toEqual(before)
  })

  it("makes fallback writes undoable in auto mode", async () => {
    const { done } = await chat({ writeMode: "auto", activeFilePath: documentPath })
    const { documents, revisions } = await state()
    expect(documents[0].content).toBe(finalAnswer)
    expect(revisions).toHaveLength(1)
    expect(revisions[0]).toMatchObject({ reason: "before_ai", content: oldDocument })
    expect(done?.mutations).toEqual([
      { kind: "document", id: documentId, path: documentPath, revisionId: revisions[0].id },
    ])
    expect(done?.proposals).toEqual([])
  })

  it.each([
    "auto",
    "review",
  ])("does not turn a failed tool into a second write in %s", async (writeMode) => {
    const before = await state()
    const { done, steps } = await chat(
      { writeMode },
      { path: "../outside.md", content: "无效目标" }
    )
    expect(steps).toContainEqual(
      expect.objectContaining({ toolName: "file_write", status: "failed" })
    )
    expect(done).toMatchObject({ mutations: [], proposals: [] })
    expect(await state()).toEqual(before)
  })

  it("does not save an explanation over another target if the history insert failed", async () => {
    const before = await state()
    await testClient.execute(`CREATE TRIGGER reject_chat_revision BEFORE INSERT ON content_revision
      WHEN NEW.target_id = '${chapterId}' BEGIN SELECT RAISE(ABORT, 'blocked'); END`)
    const { done, steps } = await chat(
      { writeMode: "auto", activeFilePath: documentPath },
      writeChapter
    )
    expect(steps).toContainEqual(
      expect.objectContaining({ toolName: "file_write", status: "failed" })
    )
    expect(done).toMatchObject({ mutations: [], proposals: [] })
    expect(await state()).toEqual(before)
  })
})
