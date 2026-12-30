import { Hono } from "hono"
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import {
  chapter,
  character,
  contentRevision,
  location,
  lore,
  organization,
  project,
  work,
} from "../db/schema"
import { getLocalIdentity } from "../lib/local-user"
import { applyMigrations, testDb } from "../test/test-db"
import { apiRouter } from "./index"

vi.mock("../db", async () => ({ db: (await import("../test/test-db")).testDb }))

const app = new Hono().route("/api", apiRouter)
const book = "/api/projects/book"
const timestamps = { createdAt: new Date(), updatedAt: new Date() }
const local = { projectId: "book", ...timestamps }
const plain = "🌊海生港，海生在新港。\n阿生见潮+，潮汐。"
const html = '<p title="阿生">🌊海<strong>生港</strong>，海生在新港。</p><p>阿生见潮+，潮汐。</p>'
const legacy = JSON.stringify({ aliases: [" 阿生 ", "阿生", "新港"], source: "novel_distillation" })
const outbound = vi.fn(() => {
  throw new Error("Entity matching must stay local")
})

async function seed() {
  const { user, activeOrganization } = await getLocalIdentity()
  await testDb
    .insert(organization)
    .values({ id: "away", name: "远方", slug: "away", ...timestamps })
  for (const id of ["book", "edit", "other", "outside"]) {
    await testDb.insert(project).values({
      id,
      title: id,
      ownerId: user.id,
      organizationId: id === "outside" ? "away" : activeOrganization.id,
      ...timestamps,
    })
  }
  for (const [id, projectId, order] of [
    ["v2", "book", 2],
    ["v1", "book", 1],
    ["edit", "edit", 1],
    ["other", "other", 1],
    ["outside", "outside", 1],
  ] as const) {
    await testDb
      .insert(work)
      .values({ id, projectId, order, title: id, workType: "novel", ...timestamps })
  }
  await testDb.insert(chapter).values([
    { id: "next", workId: "v2", order: 1, title: "次卷", content: "阿生到海生港。", ...timestamps },
    { id: "first", workId: "v1", order: 3, title: "初见", content: html, ...timestamps },
    { id: "twins", workId: "v1", order: 4, title: "重名", content: "白帆，白帆", ...timestamps },
    { id: "empty", workId: "v1", order: 5, title: "海生", content: null, ...timestamps },
    { id: "upper", workId: "v1", order: 6, title: "上", content: "灯塔", ...timestamps },
    { id: "lower", workId: "v2", order: 6, title: "下", content: "灯塔", ...timestamps },
    { id: "edit", workId: "edit", order: 1, title: "修改", content: "临崖，青山", ...timestamps },
    { id: "other", workId: "other", order: 1, title: "另书", content: plain, ...timestamps },
    { id: "outside", workId: "outside", order: 1, title: "外部", content: plain, ...timestamps },
  ])
  await testDb.insert(character).values([
    { ...local, id: "pilot", name: "海生", metadata: legacy },
    { ...local, id: "twin-b", name: "白帆" },
    { ...local, id: "twin-a", name: "白帆" },
    { projectId: "other", id: "other", name: "海生在新港", ...timestamps },
    { projectId: "outside", id: "outside", name: "阿生见潮", ...timestamps },
  ])
  await testDb.insert(location).values([
    { ...local, id: "port", name: "新港", aliases: ["海生港", "港"] },
    { workId: "v2", id: "tower", name: "灯塔", ...timestamps },
  ])
  await testDb
    .insert(lore)
    .values({ ...local, id: "tide", name: "潮汐", aliases: ["潮+", "生在新港"] })
}

beforeAll(async () => {
  vi.stubGlobal("fetch", outbound)
  await applyMigrations()
  await seed()
})
afterEach(() => {
  expect(outbound).not.toHaveBeenCalled()
})
afterAll(() => {
  vi.unstubAllGlobals()
})

async function get<T = unknown>(url: string) {
  const response = await app.request(url)
  expect(response.status).toBe(200)
  return (await response.json()) as T
}

async function send(url: string, method: "PUT" | "POST", body: unknown, status = 200) {
  const response = await app.request(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  expect(response.status).toBe(status)
  return (await response.json()) as { id: string; success: boolean }
}

const entities = [
  { type: "character", route: "characters", extra: { image: "portrait.png" } },
  { type: "location", route: "locations", extra: { image: "map.png", parentLocationId: null } },
  { type: "lore", route: "lore", extra: { type: "history" } },
]

describe.each(entities)("$type aliases", ({ type, route, extra }) => {
  const url = `/api/projects/edit/${route}`
  it("round-trips aliases through both existing endpoints and preserves other fields", async () => {
    const fields = { name: "青崖", description: "旧描述", metadata: legacy, ...extra }
    const { id } = await send(url, "POST", { ...fields, aliases: [" 临崖 ", "山崖", "临崖"] })
    const item = `${url}/${id}`
    const created = { ...fields, id, aliases: ["临崖", "山崖"] }
    const chapterUrl = "/api/projects/edit/chapters/edit/mentions"
    expect(await get(item)).toMatchObject({ [type]: created })
    expect(await get(chapterUrl)).toMatchObject({
      mentions: [{ entityType: type, entityId: id, matched: "临崖" }],
    })
    expect(await get(url)).toMatchObject({
      [route]: expect.arrayContaining([expect.objectContaining(created)]),
    })
    await send(item, "PUT", { aliases: [" 青山 ", "青山"] })
    await send(item, "PUT", { description: "新描述" })
    const updated = { ...created, description: "新描述", aliases: ["青山"] }
    expect(await get(item)).toMatchObject({ [type]: updated })
    expect(await get(chapterUrl)).toMatchObject({
      mentions: [{ entityType: type, entityId: id, matched: "青山" }],
    })
    await send(item, "PUT", { aliases: [] })
    expect(await get(item)).toMatchObject({ [type]: { ...updated, aliases: [] } })
    expect(await get(chapterUrl)).toEqual({ mentions: [] })
  })

  it("reads imported aliases until explicitly cleared and defaults missing aliases to []", async () => {
    const { id } = await send(url, "POST", { name: "旧称", metadata: legacy })
    const item = `${url}/${id}`
    await send(item, "PUT", { description: "补充" })
    expect(await get(item)).toMatchObject({
      [type]: { aliases: ["阿生", "新港"], metadata: legacy },
    })
    await send(item, "PUT", { aliases: [] })
    expect(await get(item)).toMatchObject({ [type]: { aliases: [], metadata: legacy } })
    const fresh = await send(url, "POST", { name: "无别名" })
    expect(await get(`${url}/${fresh.id}`)).toMatchObject({ [type]: { aliases: [] } })
  })

  it("rejects invalid aliases on both create and edit without partial changes", async () => {
    const { id } = await send(url, "POST", { name: "原名", aliases: ["原别名"] })
    const previous = await get(url)
    for (const aliases of ["山", null, ["山", 1], ["  "]]) {
      const body = { name: "不应保存", aliases }
      await send(url, "POST", body, 400)
      await send(`${url}/${id}`, "PUT", body, 400)
    }
    expect(await get(url)).toEqual(previous)
  })
})

interface Mention {
  end: number
  entityId: string
  entityType: string
  matched: string
  start: number
}

async function mentions(id: string) {
  const data = await get<{ mentions: Mention[] }>(`${book}/chapters/${id}/mentions`)
  return data.mentions
}

async function appearances(type: string, id: string) {
  const data = await get<{ chapters: unknown[] }>(`${book}/entities/${type}/${id}/appearances`)
  return data.chapters
}

describe("project entity matching", () => {
  it("uses the leftmost longest literal, preferring names over equal aliases, in visible UTF-16 text", async () => {
    const chapters = await testDb.select().from(chapter)
    const found = await mentions("first")
    expect(found).toEqual([
      {
        entityType: "location",
        entityId: "port",
        name: "新港",
        matched: "海生港",
        start: 2,
        end: 5,
      },
      {
        entityType: "character",
        entityId: "pilot",
        name: "海生",
        matched: "海生",
        start: 6,
        end: 8,
      },
      {
        entityType: "location",
        entityId: "port",
        name: "新港",
        matched: "新港",
        start: 9,
        end: 11,
      },
      {
        entityType: "character",
        entityId: "pilot",
        name: "海生",
        matched: "阿生",
        start: 13,
        end: 15,
      },
      { entityType: "lore", entityId: "tide", name: "潮汐", matched: "潮+", start: 16, end: 18 },
      { entityType: "lore", entityId: "tide", name: "潮汐", matched: "潮汐", start: 19, end: 21 },
    ])
    for (const { start, end, matched } of found) {
      expect(plain.slice(start, end)).toBe(matched)
    }
    expect(await mentions("empty")).toEqual([])
    expect(await testDb.select().from(chapter)).toEqual(chapters)
    expect(await testDb.select().from(contentRevision)).toEqual([])
  })

  it("counts the same winning matches in chapter order across volumes, excluding other projects", async () => {
    const first = { chapterId: "first", order: 3, title: "初见", count: 2 }
    const next = { chapterId: "next", order: 1, title: "次卷", count: 1 }
    expect(await appearances("character", "pilot")).toEqual([first, next])
    expect(await appearances("location", "port")).toEqual([first, next])
    expect(await appearances("lore", "tide")).toEqual([first])
  })

  it("attributes identical names consistently without double counting", async () => {
    const found = await mentions("twins")
    expect(found).toHaveLength(2)
    const winner = found[0].entityId
    expect(["twin-a", "twin-b"]).toContain(winner)
    expect(found.map((entry) => entry.entityId)).toEqual([winner, winner])
    expect(await mentions("twins")).toEqual(found)
    expect(await appearances("character", winner)).toEqual([
      { chapterId: "twins", order: 4, title: "重名", count: 2 },
    ])
    const other = winner === "twin-a" ? "twin-b" : "twin-a"
    expect(await appearances("character", other)).toEqual([])
  })

  it("keeps a legacy volume-specific location in its original volume", async () => {
    expect(await mentions("upper")).toEqual([])
    expect(await mentions("lower")).toMatchObject([{ entityType: "location", entityId: "tower" }])
    expect(await appearances("location", "tower")).toEqual([
      { chapterId: "lower", order: 6, title: "下", count: 1 },
    ])
  })

  it("returns 404 for absent, mistyped, cross-project and outside-workspace targets", async () => {
    for (const url of [
      `${book}/chapters/missing/mentions`,
      `${book}/chapters/other/mentions`,
      "/api/projects/outside/chapters/outside/mentions",
      `${book}/entities/character/missing/appearances`,
      `${book}/entities/location/pilot/appearances`,
      `${book}/entities/character/other/appearances`,
      "/api/projects/outside/entities/character/outside/appearances",
    ]) {
      expect((await app.request(url)).status).toBe(404)
    }
  })
})
