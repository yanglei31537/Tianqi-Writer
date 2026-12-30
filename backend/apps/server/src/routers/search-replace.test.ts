import { Hono } from "hono"
import { type DefaultTreeAdapterTypes, parseFragment, serialize } from "parse5"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { chapter, contentRevision, organization, project, storyChunk, work } from "../db/schema"
import { getLocalIdentity } from "../lib/local-user"
import { syncStoryChunks } from "../lib/story-chunks"
import { countWordsInHtml } from "../lib/word-count"
import { applyMigrations, testClient, testDb } from "../test/test-db"
import { apiRouter } from "./index"

vi.mock("../db", async () => ({ db: (await import("../test/test-db")).testDb }))

const app = new Hono().route("/api", apiRouter)
const date = new Date("2026-01-01T00:00:00Z")
const timestamps = { createdAt: date, updatedAt: date }
const query = "a+b[0]."
const whole = { scope: "project", query }
const single = { scope: "chapter", chapterId: "first", query }
const first = "<p>🌊A+<strong>B[0].出航</strong>，a+b[0].</p>"
const second = "<p>靠岸 A+B[0].</p>"
const entities =
  '<p title="A&amp;B > 潮">潮🌊A<em>&amp;&#66;声</em>，A&#38;B &lt;尾&gt;</p>' +
  '<script>const name = "A&B"</script>'
const fixtures = [
  { id: "first", workId: "v1", title: "出航", order: 3, content: first },
  { id: "second", workId: "v2", title: "靠岸", order: 1, content: second },
  { id: "symbols", workId: "v2", title: "双潮", order: 2, content: entities },
  { id: "empty", workId: "v2", title: query, order: 3, content: null },
  { id: "other", workId: "other", title: "另一本", order: 1, content: first },
  { id: "outside", workId: "outside", title: "工作区外", order: 1, content: first },
]

beforeAll(async () => {
  await applyMigrations()
  const { user, activeOrganization } = await getLocalIdentity()
  await testDb
    .insert(organization)
    .values({ id: "away", name: "另一个工作区", slug: "away", ...timestamps })
  for (const id of ["book", "other", "outside"]) {
    await testDb.insert(project).values({
      id,
      title: id,
      ownerId: user.id,
      organizationId: id === "outside" ? "away" : activeOrganization.id,
      ...timestamps,
    })
  }
  for (const [id, projectId, order] of [
    ["v1", "book", 1],
    ["v2", "book", 2],
    ["other", "other", 1],
    ["outside", "outside", 1],
  ] as const) {
    await testDb
      .insert(work)
      .values({ id, projectId, order, title: id, workType: "novel", ...timestamps })
  }
})

beforeEach(async () => {
  await testDb.insert(chapter).values(
    fixtures.map((row) => ({
      ...row,
      wordCount: countWordsInHtml(row.content ?? ""),
      ...timestamps,
    }))
  )
  for (const row of fixtures.filter(({ id }) => id === "first" || id === "second")) {
    await syncStoryChunks({
      projectId: "book",
      sourceType: "chapter",
      sourceId: row.id,
      sourceTitle: row.title,
      sourceOrder: row.order,
      content: row.content ?? "",
    })
  }
})

afterEach(async () => {
  await testClient.execute("DROP TRIGGER IF EXISTS reject_second")
  await testClient.execute("DELETE FROM story_chunk_fts")
  await testDb.delete(contentRevision)
  await testDb.delete(storyChunk)
  await testDb.delete(chapter)
  await testDb.update(project).set({ currentWordCount: 0, updatedAt: date, lastWrittenAt: null })
})

function request(path: string, body?: unknown, projectId = "book") {
  return app.request(`/api/projects/${projectId}/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
}

async function read<T = unknown>(path: string, body?: unknown) {
  const response = await request(path, body)
  const raw = await response.text()
  expect(response.status, raw).toBe(200)
  return JSON.parse(raw) as T
}

async function state() {
  return {
    chapters: await testDb.select().from(chapter).orderBy(chapter.id),
    history: await testDb.select().from(contentRevision),
    projects: await testDb.select().from(project).orderBy(project.id),
    chunks: await testDb.select().from(storyChunk).orderBy(storyChunk.sourceId),
    fts: (await testClient.execute("SELECT * FROM story_chunk_fts ORDER BY source_id")).rows,
  }
}

// Compare decoded text separately from the preserved elements, attributes and script contents.
function inspectHtml(html: string) {
  const root = parseFragment(html)
  let text = ""
  function visit(nodes: DefaultTreeAdapterTypes.ChildNode[]) {
    for (const node of nodes) {
      if ("value" in node) {
        text += node.value
        node.value = ""
      } else if ("tagName" in node && node.tagName !== "script") {
        visit(node.childNodes)
      }
    }
  }
  visit(root.childNodes)
  return { text, markup: serialize(root) }
}

function content(id: string) {
  return read<{ content: string; updatedAt: string; wordCount: number }>(`chapters/${id}/content`)
}

describe("chapter and project search", () => {
  it("matches literals across inline tags, returns visible context in book order and never writes", async () => {
    const previous = await state()
    const lower = { before: expect.stringContaining("出航，"), match: query, after: "" }
    const upper = { before: "🌊", match: "A+B[0].", after: expect.stringContaining("出航") }
    const hit = { chapterId: "first", order: 3, title: "出航", count: 2, samples: [upper, lower] }
    expect(await read("search", whole)).toEqual({
      total: 3,
      chapters: [
        hit,
        {
          chapterId: "second",
          order: 1,
          title: "靠岸",
          count: 1,
          samples: [{ before: "靠岸 ", match: "A+B[0].", after: "" }],
        },
      ],
    })
    expect(await read("search", single)).toEqual({ total: 2, chapters: [hit] })
    expect(await read("search", { ...single, matchCase: true })).toEqual({
      total: 1,
      chapters: [{ ...hit, count: 1, samples: [lower] }],
    })
    expect(await state()).toEqual(previous)
  })

  it.each([
    "search",
    "replace",
  ])("validates %s and scopes access to the requested project", async (path) => {
    const previous = await state()
    const options = path === "replace" ? { replacement: "改" } : {}
    for (const body of [
      { ...whole, query: "" },
      { query, scope: "chapter" },
    ]) {
      expect((await request(path, { ...body, ...options })).status).toBe(400)
    }
    for (const chapterId of ["missing", "other"]) {
      expect((await request(path, { ...single, chapterId, ...options })).status).toBe(404)
    }
    expect((await request(path, { ...whole, ...options }, "outside")).status).toBe(404)
    expect(await state()).toEqual(previous)
  })
})

interface Replacement {
  chapters: { chapterId: string; revisionId: string; updatedAt: string }[]
  replaced: number
}

describe("text-only replacement", () => {
  it("decodes entities, ignores attributes and scripts, and inserts replacement text literally", async () => {
    const options = { ...single, chapterId: "symbols", query: "A&B" }
    expect(await read("search", options)).toMatchObject({
      total: 2,
      chapters: [{ chapterId: "symbols", count: 2, samples: [{ match: "A&B" }, { match: "A&B" }] }],
    })
    const replacement = '<b title="&">新潮</b> &amp; $& $$'
    expect(await read("replace", { ...options, replacement })).toMatchObject({
      replaced: 2,
      chapters: [{ chapterId: "symbols" }],
    })
    expect(inspectHtml((await content("symbols")).content)).toEqual({
      markup: inspectHtml(entities).markup,
      text: `潮🌊${replacement}声，${replacement} <尾>`,
    })
    expect(await read("search", options)).toEqual({ total: 0, chapters: [] })
  })

  it("allows an empty replacement and respects chapter scope and case", async () => {
    const previous = await content("second")
    const options = { ...single, query: "A+B[0].", matchCase: true, replacement: "" }
    expect(await read("replace", options)).toMatchObject({
      replaced: 1,
      chapters: [{ chapterId: "first" }],
    })
    expect(inspectHtml((await content("first")).content)).toEqual({
      markup: inspectHtml(first).markup,
      text: "🌊出航，a+b[0].",
    })
    expect(await content("second")).toEqual(previous)
    expect((await state()).history).toMatchObject([{ targetId: "first", reason: "before_replace" }])
  })

  it("does not touch timestamps or history when no text changes", async () => {
    const previous = await state()
    for (const options of [
      { ...whole, query: "没有出现", replacement: "新词" },
      { ...single, query: "靠岸", replacement: "新词" },
      { ...whole, query: "A&B", replacement: "A&B" },
      { ...single, matchCase: true, replacement: query },
    ]) {
      expect(await read("replace", options)).toEqual({ replaced: 0, chapters: [] })
      expect(await state()).toEqual(previous)
    }
  })

  it("returns one restorable before_replace revision per changed chapter across volumes", async () => {
    const previous = await state()
    const result = await read<Replacement>("replace", { ...whole, replacement: "灯塔" })
    expect(result.replaced).toBe(3)
    expect(result.chapters.map((row) => row.chapterId).sort()).toEqual(["first", "second"])
    const changed = await state()
    expect(changed.history).toHaveLength(2)
    const total = changed.chapters
      .filter((row) => row.workId === "v1" || row.workId === "v2")
      .reduce((sum, row) => sum + (row.wordCount ?? 0), 0)
    expect(changed.projects.find((row) => row.id === "book")?.currentWordCount).toBe(total)
    expect(changed.chunks.map((row) => row.sourceId)).toEqual(["first", "second"])
    expect(changed.fts).toHaveLength(2)
    for (const [index, row] of changed.chunks.entries()) {
      expect(row.content).toContain("灯塔")
      expect(changed.fts[index]).toMatchObject({ chunk_id: row.id, content: row.content })
    }
    const unaffected = (row: typeof chapter.$inferSelect) => !["first", "second"].includes(row.id)
    expect(changed.chapters.filter(unaffected)).toEqual(previous.chapters.filter(unaffected))
    for (const { chapterId, revisionId, updatedAt } of result.chapters) {
      const original = chapterId === "first" ? first : second
      const current = await content(chapterId)
      expect(current.updatedAt).toBe(updatedAt)
      expect(updatedAt).not.toBe(date.toISOString())
      expect(current.wordCount).toBe(countWordsInHtml(current.content))
      expect(inspectHtml(current.content)).toEqual({
        text: chapterId === "first" ? "🌊灯塔出航，灯塔" : "靠岸 灯塔",
        markup: inspectHtml(original).markup,
      })
      expect(await read(`revisions/${revisionId}`)).toMatchObject({
        revision: {
          id: revisionId,
          reason: "before_replace",
          targetType: "chapter",
          targetId: chapterId,
          content: original,
        },
      })
      expect(
        await read(`revisions/${revisionId}/restore`, { baseUpdatedAt: updatedAt })
      ).toMatchObject({
        content: original,
        wordCount: countWordsInHtml(original),
      })
      expect((await content(chapterId)).content).toBe(original)
    }
  })

  it("rolls back both chapter writes and both indexes if indexing the second chapter fails", async () => {
    const previous = await state()
    await testClient.execute(`CREATE TEMP TRIGGER reject_second BEFORE INSERT ON story_chunk
      WHEN NEW.source_id = 'second' BEGIN SELECT RAISE(ABORT, 'blocked'); END`)
    const response = await request("replace", { ...whole, replacement: "灯塔" })
    expect([409, 500]).toContain(response.status)
    expect(await state()).toEqual(previous)
  })

  describe.each([
    { operation: "INSERT ON content_revision", id: "NEW.target_id" },
    { operation: "UPDATE ON chapter", id: "NEW.id" },
  ])("atomicity on $operation", ({ operation, id }) => {
    it.each([
      "ABORT, 'blocked'",
      "IGNORE",
    ])("rolls back the entire project on RAISE(%s) for the second chapter", async (action) => {
      const previous = await state()
      expect(previous.chunks).toHaveLength(2)
      expect(previous.fts).toHaveLength(2)
      await testClient.execute(`CREATE TEMP TRIGGER reject_second BEFORE ${operation}
        WHEN ${id} = 'second' BEGIN SELECT RAISE(${action}); END`)
      const response = await request("replace", { ...whole, replacement: "灯塔" })
      expect([409, 500]).toContain(response.status)
      expect(await state()).toEqual(previous)
    })
  })
})
