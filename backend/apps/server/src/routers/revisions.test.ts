import { Hono } from "hono"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { writeWithRevision } from "../lib/content-revisions"
import { executeProjectAgentTool } from "../lib/project-agent-tools"
import { applyMigrations, testClient } from "../test/test-db"
import { getChapterInProject } from "./content"
import { apiRouter } from "./index"

vi.mock("../db", async () => ({ db: (await import("../test/test-db")).testDb }))

const app = new Hono().route("/api", apiRouter)
const startedAt = Date.parse("2026-06-01T10:00:00.000Z")
const chapterPath = "章节内容/前篇.md"
const documentPath = "小说资料/地图.md"
const original = "<p>古城 <strong>Old Town</strong></p>"
let projectId = ""

type Target = "chapter" | "document"
interface Metadata {
  createdAt: string
  id: string
  label: string | null
  reason: string
  wordCount: number
}

function request(path: string, data?: unknown, method = data === undefined ? "GET" : "POST") {
  return app.request(`/api/projects/${projectId}/${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  })
}

async function json<T>(res: Response, status = 200): Promise<T> {
  const body = await res.text()
  expect(res.status, body).toBe(status)
  return JSON.parse(body) as T
}

async function newProject() {
  const response = await app.request("/api/projects", {
    method: "POST",
    body: JSON.stringify({ title: "测试作品" }),
  })
  return (await json<{ id: string }>(response)).id
}

function write(path: string, content: string, mode = "overwrite", allowProjectWrites = true) {
  return executeProjectAgentTool({
    projectId,
    allowProjectWrites,
    call: { name: "file_write", arguments: { mode, path, content } },
    searchConfig: {},
  })
}

async function seed(path = chapterPath, content = original) {
  // Rich HTML belongs to the editor. Agent text is escaped even when it
  // looks like a paragraph. Seed the same visible words, then the editor markup.
  const formatted = path === chapterPath && content === original
  const result = await write(path, formatted ? "古城 Old Town" : content)
  if (!result.mutation) {
    throw new Error(result.content)
  }
  if (formatted) {
    await testClient.execute({
      sql: "UPDATE chapter SET content = ? WHERE id = ?",
      args: [original, result.mutation.id],
    })
  }
  return result.mutation.id
}

async function history(id: string, target: Target = "chapter") {
  const res = await request(`revisions?targetType=${target}&targetId=${id}`)
  return (await json<{ revisions: Metadata[] }>(res)).revisions
}

async function revision(id: string) {
  const res = await request(`revisions/${id}`)
  return (await json<{ revision: Metadata & { content: string } }>(res)).revision
}

async function read(id: string) {
  return json<{ content: string; updatedAt: string; wordCount: number }>(
    await request(`chapters/${id}/content`)
  )
}

async function manual(id: string, targetType: Target = "chapter") {
  const res = await request("revisions", { targetType, targetId: id, label: "  第一稿  " })
  return (await json<{ revision: Metadata }>(res, 201)).revision
}

beforeAll(applyMigrations)
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(startedAt)
  projectId = await newProject()
})
afterEach(async () => {
  vi.useRealTimers()
  await testClient.execute("DROP TRIGGER IF EXISTS reject_write")
})

describe("project content revisions", () => {
  it("restores exact editor HTML, refreshes counts and preserves the displaced text", async () => {
    const id = await seed()
    expect(await history(id)).toEqual([])
    const before = await read(id)
    expect((await write(chapterPath, "新章")).error).toBeUndefined()
    const after = await read(id)
    expect(after.updatedAt).not.toBe(before.updatedAt)
    expect(after.content).toBe("<p>新章</p>")
    const records = await history(id)
    expect(records).toEqual([
      {
        id: expect.any(String),
        reason: "before_ai",
        wordCount: 4,
        createdAt: new Date(startedAt).toISOString(),
        label: null,
      },
    ])
    expect((await revision(records[0].id)).content).toBe(original)
    const path = `revisions/${records[0].id}/restore`
    const restore = await request(path, { baseUpdatedAt: after.updatedAt })
    const restored = await json<{ updatedAt: string }>(restore)
    expect(restored).toEqual({ content: original, wordCount: 4, updatedAt: expect.any(String) })
    expect(restored.updatedAt).not.toBe(after.updatedAt)
    expect(await read(id)).toMatchObject(restored)
    const [displaced] = await history(id)
    expect(await revision(displaced.id)).toMatchObject({
      reason: "restore",
      content: after.content,
    })
    const counts = await testClient.execute({
      sql: "SELECT current_word_count FROM project WHERE id = ?",
      args: [projectId],
    })
    expect(counts.rows[0].current_word_count).toBe(4)
    const chunks = await testClient.execute({
      sql: "SELECT content FROM story_chunk WHERE source_id = ?",
      args: [id],
    })
    expect(chunks.rows[0].content).toContain("Old Town")
  })

  it("records before appending and rejects disabled and non-boolean permission flags", async () => {
    const id = await seed()
    for (const flag of [false, "true" as unknown as boolean]) {
      expect((await write(chapterPath, "不得写入", "append", flag)).error).toBe(true)
    }
    expect(await history(id)).toEqual([])
    expect((await write(chapterPath, "续篇", "append")).error).toBeUndefined()
    expect((await read(id)).content).toBe(`${original}<p>续篇</p>`)
    expect(await revision((await history(id))[0].id)).toMatchObject({
      content: original,
      reason: "before_ai",
    })
  })

  it("stores before both kinds of AI document changes and restores the raw Markdown", async () => {
    const text = "# 地图\n\n河岸  \n"
    const id = await seed(documentPath, text)
    const first = await manual(id, "document")
    expect(first).toMatchObject({ label: "第一稿", reason: "manual", wordCount: 4 })
    await write(documentPath, "岛屿", "append")
    await write(documentPath, "草稿")
    const records = await history(id, "document")
    expect(records.map((r) => r.reason)).toEqual(["before_ai", "before_ai", "manual"])
    expect((await revision(records[0].id)).content).toBe("# 地图\n\n河岸\n\n岛屿")
    expect((await revision(records[1].id)).content).toBe(text)
    const get = async () =>
      (
        await json<{ document: { updatedAt: string; content: string } }>(
          await request(`documents/${id}`)
        )
      ).document
    const baseUpdatedAt = (await get()).updatedAt
    const restore = await request(`revisions/${first.id}/restore`, { baseUpdatedAt })
    expect(await json(restore)).toMatchObject({ content: text, wordCount: 4 })
    expect((await get()).content).toBe(text)
    expect((await history(id, "document"))[0].reason).toBe("restore")
    expect((await request(`revisions/${first.id}/restore`, { baseUpdatedAt })).status).toBe(409)
  })

  it.each([
    "chapter",
    "document",
  ] as const)("only captures changes after > 10 min for %s", async (target) => {
    const id = await seed(target === "chapter" ? chapterPath : documentPath, original)
    const url = target === "chapter" ? `chapters/${id}/content` : `documents/${id}`
    const save = async (content: string) => json(await request(url, { content }, "PUT"))
    await save(original)
    expect(await history(id, target)).toEqual([])
    await save("甲")
    vi.setSystemTime(startedAt + 599_999)
    await save("乙")
    vi.setSystemTime(startedAt + 600_000)
    await save("丙")
    expect(await history(id, target)).toHaveLength(1)
    await manual(id, target)
    vi.setSystemTime(startedAt + 600_001)
    await save("丙")
    expect(await history(id, target)).toHaveLength(2)
    await save("丁")
    const records = await history(id, target)
    expect(records.map((r) => r.reason)).toEqual(["auto", "manual", "auto"])
    expect((await revision(records[0].id)).content).toBe("丙")
    expect((await revision(records[2].id)).content).toBe(original)
  })

  it("also protects the legacy primary chapter save endpoint", async () => {
    const id = await seed()
    await json(await request("content", { content: "<p>旧接口</p>" }, "PUT"))
    const [saved] = await history(id)
    expect(await revision(saved.id)).toMatchObject({ reason: "auto", content: original })
  })

  it("rejects missing and stale restore tokens after same-second saves and metadata changes", async () => {
    const id = await seed()
    const old = await read(id)
    const first = await manual(id)
    const path = `revisions/${first.id}/restore`
    await json(
      await request(
        `chapters/${id}/content`,
        { content: "保留", baseUpdatedAt: old.updatedAt },
        "PUT"
      )
    )
    await json(await request(`chapters/${id}`, { title: "修改标题" }, "PUT"))
    await json(await request("chapters/reorder", { chapterIds: [id] }))
    expect((await request(path, {})).status).toBe(400)
    const stale = await request(path, { baseUpdatedAt: old.updatedAt })
    expect(await json(stale, 409)).toMatchObject({ code: "stale_content" })
    expect((await read(id)).content).toBe("保留")
    expect((await history(id)).map((r) => r.reason)).toEqual(["auto", "manual"])
  })

  it("guards the SQL write against racing authors even when both initially see the same token", async () => {
    const id = await seed()
    const current = await getChapterInProject(projectId, id)
    if (!current) {
      throw new Error("Missing test chapter")
    }
    const changes = await Promise.all(
      ["甲", "乙"].map((content) =>
        writeWithRevision({ projectId, current, targetType: "chapter", content, reason: "restore" })
      )
    )
    expect(changes.filter((r) => r.ok)).toHaveLength(1)
    expect(changes.find((r) => !r.ok)).toMatchObject({ status: 409 })
    expect(await history(id)).toHaveLength(1)
    expect((await revision((await history(id))[0].id)).content).toBe(original)
  })

  it("restricts all history operations to the requested project and validates targets", async () => {
    const id = await seed()
    const first = await manual(id)
    projectId = await newProject()
    expect(await history(id)).toEqual([])
    expect((await request(`revisions/${first.id}`)).status).toBe(404)
    expect(
      (await request(`revisions/${first.id}/restore`, { baseUpdatedAt: first.createdAt })).status
    ).toBe(404)
    expect((await request("revisions", { targetId: id, targetType: "chapter" })).status).toBe(404)
    expect((await request("revisions", { targetId: id, targetType: "project" })).status).toBe(400)
    expect((await request("revisions?targetType=chapter")).status).toBe(400)
  })

  it.each(["ABORT, 'blocked'", "IGNORE"])("stops AI on rejected snapshot (%s)", async (action) => {
    const id = await seed()
    const before = await read(id)
    await testClient.execute(`CREATE TEMP TRIGGER reject_write BEFORE INSERT ON content_revision
      BEGIN SELECT RAISE(${action}); END`)
    const result = await write(chapterPath, "不能写入")
    expect(result.error).toBe(true)
    expect(result.mutation).toBeUndefined()
    expect(await read(id)).toEqual(before)
    expect(await history(id)).toEqual([])
  })

  it("rolls back a snapshot if the subsequent chapter update fails", async () => {
    const id = await seed()
    await testClient.execute(`CREATE TEMP TRIGGER reject_write BEFORE UPDATE ON chapter
      BEGIN SELECT RAISE(ABORT, 'blocked'); END`)
    expect((await write(chapterPath, "不能写入")).error).toBe(true)
    expect((await read(id)).content).toBe(original)
    expect(await history(id)).toEqual([])
  })

  it("keeps current text on failed manual, autosave and restore snapshots without leaking it", async () => {
    const id = await seed()
    const first = await manual(id)
    await write(chapterPath, "未公开的草稿")
    const before = await read(id)
    const previous = await history(id)
    await testClient.execute(`CREATE TEMP TRIGGER reject_write BEFORE INSERT ON content_revision
      BEGIN SELECT RAISE(ABORT, 'internal database error'); END`)
    const responses = [
      await request("revisions", { targetType: "chapter", targetId: id }),
      await request(`chapters/${id}/content`, { content: "新稿" }, "PUT"),
      await request(`revisions/${first.id}/restore`, { baseUpdatedAt: before.updatedAt }),
    ]
    for (const response of responses) {
      const body = await json<{ error: string; code: string }>(response, 500)
      expect(body.code).toBe("revision_failed")
      expect(body.error).not.toContain("internal database error")
      expect(body.error).not.toContain("未公开的草稿")
    }
    expect(await read(id)).toEqual(before)
    expect(await history(id)).toEqual(previous)
  })

  it("does not invite a duplicate append when post-commit indexing fails", async () => {
    const id = await seed()
    await testClient.execute(`CREATE TEMP TRIGGER reject_write BEFORE INSERT ON story_chunk
      BEGIN SELECT RAISE(ABORT, 'blocked'); END`)
    expect((await write(chapterPath, "尾声", "append")).error).toBeUndefined()
    expect((await read(id)).content).toBe(`${original}<p>尾声</p>`)
    expect(await history(id)).toHaveLength(1)
  })
})
