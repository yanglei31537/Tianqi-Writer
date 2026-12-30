import { and, eq, sql } from "drizzle-orm"
import { Hono } from "hono"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { contentRevision, organization, project, projectDocument, storyChunk } from "../db/schema"
import { getLocalIdentity } from "../lib/local-user"
import { applyMigrations, testClient, testDb } from "../test/test-db"
import { apiRouter } from "./index"

vi.mock("../db", async () => ({ db: (await import("../test/test-db")).testDb }))

const app = new Hono().route("/api", apiRouter)
const timestamps = { createdAt: new Date(), updatedAt: new Date() }
const sample = {
  title: "海图",
  content: "冬港灯塔的旧图纸",
  tags: ["港口", "建筑"],
  source: "手记第七页",
}
const outbound = vi.fn(() => {
  throw new Error("Material operations must stay local")
})
interface Material {
  content: string
  id: string
  source?: string | null
  tags: string[]
  title: string
  updatedAt: string
}
let projectId: string
let root: string

async function seedProject(id: string) {
  const { user, activeOrganization } = await getLocalIdentity()
  await testDb.insert(project).values({
    id,
    title: id,
    ownerId: user.id,
    organizationId: id === "outside" ? "away" : activeOrganization.id,
    ...timestamps,
  })
}

beforeAll(async () => {
  vi.stubGlobal("fetch", outbound)
  await applyMigrations()
  await testDb
    .insert(organization)
    .values({ id: "away", name: "远方", slug: "away", ...timestamps })
  await seedProject("other")
  await seedProject("outside")
})

beforeEach(async () => {
  projectId = crypto.randomUUID()
  root = `/api/projects/${projectId}/materials`
  await seedProject(projectId)
})
afterEach(async () => {
  await testClient.execute("DROP TRIGGER IF EXISTS reject_material_index")
  expect(outbound).not.toHaveBeenCalled()
})
afterAll(() => {
  vi.unstubAllGlobals()
})

async function request<T = unknown>(method: string, url: string, status: number, body?: unknown) {
  const response = await app.request(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  const raw = await response.text()
  expect(response.status, raw).toBe(status)
  return JSON.parse(raw) as T
}

async function create(body: unknown = sample, url = root) {
  const result = await request<{ material: Material }>("POST", url, 201, body)
  return result.material
}

async function update(id: string, body: unknown) {
  const result = await request<{ material: Material }>("PUT", `${root}/${id}`, 200, body)
  return result.material
}

async function state() {
  return {
    documents: await testDb.select().from(projectDocument).orderBy(projectDocument.id),
    history: await testDb.select().from(contentRevision).orderBy(contentRevision.id),
    chunks: await testDb.select().from(storyChunk).orderBy(storyChunk.id),
    fts: await testDb.all(sql`SELECT * FROM story_chunk_fts ORDER BY chunk_id`),
  }
}

async function indexes(id: string) {
  const chunks = await testDb
    .select({ id: storyChunk.id, title: storyChunk.sourceTitle, content: storyChunk.content })
    .from(storyChunk)
    .where(
      and(
        eq(storyChunk.projectId, projectId),
        eq(storyChunk.sourceType, "document"),
        eq(storyChunk.sourceId, id)
      )
    )
    .orderBy(storyChunk.chunkIndex)
  const fts = await testDb.all(sql`
      SELECT chunk_id AS id, source_title AS title, content FROM story_chunk_fts
      WHERE project_id = ${projectId} AND source_type = 'document' AND source_id = ${id}
      ORDER BY rowid`)
  expect(fts).toEqual(chunks)
  return chunks
}

async function matches(term: string) {
  const hits = await testDb.all<{ id: string }>(sql`
    SELECT DISTINCT source_id AS id FROM story_chunk_fts
    WHERE story_chunk_fts MATCH ${term} AND project_id = ${projectId} AND source_type = 'document'`)
  return hits.map((row) => row.id)
}

describe("project materials", () => {
  it("creates independent documents for duplicate titles and returns complete items", async () => {
    const first = await create({ ...sample, tags: [" 港口 ", "建筑", "港口"] })
    expect(first).toMatchObject({ ...sample, id: expect.any(String) })
    expect(new Date(first.updatedAt).toISOString()).toBe(first.updatedAt)
    const second = await create({ title: sample.title })
    expect(second).toMatchObject({ title: sample.title, content: "", tags: [] })
    expect(second.id).not.toBe(first.id)
    expect(await request("GET", root, 200)).toEqual({
      materials: expect.arrayContaining([first, second]),
    })
    const documents = await testDb
      .select()
      .from(projectDocument)
      .where(eq(projectDocument.projectId, projectId))
    expect(documents).toHaveLength(2)
    expect(documents.map((row) => row.kind)).toEqual(["material", "material"])
    expect(new Set(documents.map((row) => row.path)).size).toBe(2)
    const url = `${root}/${first.id}`
    expect(await request("GET", url, 200)).toEqual({ material: first })
    expect(await request("DELETE", url, 200)).toEqual({ success: true })
    await request("GET", url, 404)
    expect(await request("GET", root, 200)).toEqual({ materials: [second] })
  })

  it("preserves omitted fields, clears tags and source, and rejects stale writes", async () => {
    const created = await create()
    const renamed = await update(created.id, {
      title: "冬港地图",
      baseUpdatedAt: created.updatedAt,
    })
    expect(renamed).toMatchObject({ ...sample, id: created.id, title: "冬港地图" })
    expect(Date.parse(renamed.updatedAt)).toBeGreaterThan(Date.parse(created.updatedAt))
    const before = await state()
    await request("PUT", `${root}/${created.id}`, 409, {
      content: "过期写入",
      baseUpdatedAt: created.updatedAt,
    })
    expect(await state()).toEqual(before)
    const changed = await update(created.id, { tags: [" 新图 ", "新图"], source: "增订本" })
    expect(changed).toMatchObject({
      title: renamed.title,
      content: created.content,
      tags: ["新图"],
      source: "增订本",
    })
    const cleared = await update(created.id, { tags: [], source: null })
    expect(cleared).toMatchObject({ title: renamed.title, content: sample.content, tags: [] })
    expect(cleared.source ?? null).toBeNull()
    expect(await request("GET", `${root}/${created.id}`, 200)).toEqual({ material: cleared })
  })

  it("keeps both the document chunks and FTS entries in sync on edit and removal", async () => {
    const original = await create()
    const initial = await indexes(original.id)
    expect(initial).toMatchObject([{ title: sample.title }])
    for (const term of [sample.content, sample.title, ...sample.tags, sample.source]) {
      expect(initial[0].content).toContain(term)
    }
    expect(await matches("冬港灯塔")).toEqual([original.id])
    expect(await matches(sample.source)).toEqual([original.id])
    const title = "修订海图"
    await update(original.id, { title })
    expect(await indexes(original.id)).toMatchObject([
      { title, content: expect.stringContaining(sample.content) },
    ])
    expect(await matches(title)).toEqual([original.id])
    await update(original.id, { tags: ["航海图鉴"], source: null })
    expect(await matches("航海图鉴")).toEqual([original.id])
    expect(await matches(sample.source)).toEqual([])
    const content = "港口迁至西岸。"
    await update(original.id, { content })
    expect(await indexes(original.id)).toMatchObject([
      { title, content: expect.stringContaining(content) },
    ])
    expect(await matches("冬港灯塔")).toEqual([])
    expect(await matches("迁至西岸")).toEqual([original.id])
    await request("DELETE", `${root}/${original.id}`, 200)
    expect(await indexes(original.id)).toEqual([])
    expect(await matches("迁至西岸")).toEqual([])
    expect(
      await testDb.select().from(projectDocument).where(eq(projectDocument.id, original.id))
    ).toEqual([])
  })

  it("isolates other projects and excludes ordinary project documents from every material route", async () => {
    await testDb.insert(projectDocument).values({
      id: "notes",
      projectId,
      title: "普通笔记",
      kind: "custom",
      path: "小说资料/笔记.md",
      content: "不属于素材",
      ...timestamps,
    })
    const foreign = await create(sample, "/api/projects/other/materials")
    const own = await create()
    const previous = await state()
    expect(await request("GET", root, 200)).toEqual({ materials: [own] })
    const outside = "/api/projects/outside/materials"
    await request("GET", outside, 404)
    await request("POST", outside, 404, sample)
    for (const url of [
      `${root}/notes`,
      `${root}/${foreign.id}`,
      `${root}/missing`,
      `${outside}/${own.id}`,
    ]) {
      await request("GET", url, 404)
      await request("PUT", url, 404, { title: "篡改" })
      await request("DELETE", url, 404)
    }
    expect(await state()).toEqual(previous)
  })

  it("validates material fields before touching documents or indexes", async () => {
    const item = await create()
    const before = await state()
    await request("POST", root, 400, {})
    for (const invalid of [
      { title: " \t " },
      { tags: [2] },
      { tags: "港" },
      { content: 1 },
      { source: [] },
    ]) {
      await request("POST", root, 400, { ...sample, ...invalid })
      await request("PUT", `${root}/${item.id}`, 400, invalid)
    }
    expect(await state()).toEqual(before)
  })

  it.each([
    "POST",
    "PUT",
  ])("rolls back %s when the second chunk cannot be inserted", async (method) => {
    const current = await create()
    const body = { title: "新的海图", content: "防波堤与旧码头。".repeat(500) }
    const control = await create(body)
    expect((await indexes(control.id)).length).toBeGreaterThan(1)
    const previous = await state()
    await testClient.execute(`CREATE TEMP TRIGGER reject_material_index BEFORE INSERT ON story_chunk
      WHEN NEW.source_type = 'document' AND NEW.chunk_index = 1
      BEGIN SELECT RAISE(ABORT, 'internal-index-error'); END`)
    const error = await request(
      method,
      method === "POST" ? root : `${root}/${current.id}`,
      500,
      body
    )
    expect(JSON.stringify(error)).not.toContain("internal-index-error")
    expect(await state()).toEqual(previous)
  })

  it("rolls back indexes when a trigger silently skips document removal", async () => {
    const item = await create()
    const before = await state()
    await testClient.execute(`CREATE TEMP TRIGGER reject_material_index BEFORE DELETE ON project_document
      WHEN OLD.kind='material' BEGIN SELECT RAISE(IGNORE); END`)
    await request("DELETE", `${root}/${item.id}`, 500)
    expect(await state()).toEqual(before)
  })

  it("restores the document and both indexes if deletion fails after FTS removal", async () => {
    const item = await create()
    const before = await state()
    await testClient.execute(`CREATE TEMP TRIGGER reject_material_index BEFORE DELETE ON story_chunk
      WHEN OLD.source_type = 'document' BEGIN SELECT RAISE(ABORT, 'blocked'); END`)
    await request("DELETE", `${root}/${item.id}`, 500)
    expect(await state()).toEqual(before)
  })
})
