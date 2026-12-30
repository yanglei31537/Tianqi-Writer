import type { InStatement, InValue } from "@libsql/client"
import { sql } from "drizzle-orm"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { type AppDatabase, configureD1Database, configureLocalDatabase, db } from "../db"
import { project, storyChunk } from "../db/schema"
import { applyMigrations, testClient, testDb } from "../test/test-db"
import { getLocalIdentity } from "./local-user"
import {
  chunkLongText,
  retrieveLongTextContext,
  storyChunkStatements,
  syncStoryChunks,
} from "./story-chunks"

const source = {
  projectId: "book",
  sourceId: "page",
  sourceType: "chapter",
  sourceTitle: "第一章",
  content: "<p>旧日灯火</p>",
} as const

function ftsRows() {
  return testDb.all(sql`SELECT chunk_id AS id, content FROM story_chunk_fts ORDER BY rowid`)
}

beforeAll(async () => {
  await applyMigrations()
  configureLocalDatabase(testDb as unknown as AppDatabase)
  const { user, activeOrganization } = await getLocalIdentity()
  await testDb.insert(project).values({
    id: source.projectId,
    title: "灯火",
    type: "novel",
    ownerId: user.id,
    organizationId: activeOrganization.id,
    createdAt: new Date(),
    updatedAt: new Date(),
  })
})

beforeEach(async () => {
  configureLocalDatabase(testDb as unknown as AppDatabase)
  await testClient.executeMultiple("DELETE FROM story_chunk_fts; DELETE FROM story_chunk;")
})

afterAll(() => testClient.close())

describe("batched story indexing", () => {
  it("defers replacement of both indexes and preserves chunk order and metadata", async () => {
    expect(await syncStoryChunks(source)).toBe(1)
    const old = await ftsRows()
    const content = `<p>${"山水相逢。".repeat(4000)}</p><p>灯火依旧</p>`
    const chunks = chunkLongText(content)
    const statements = storyChunkStatements({ ...source, sourceOrder: 7, content })
    expect(await ftsRows()).toEqual(old)
    expect(await testDb.select().from(storyChunk)).toMatchObject(old)

    await db.batch(statements)
    const rows = await testDb.select().from(storyChunk).orderBy(storyChunk.chunkIndex)
    expect(rows).toMatchObject(
      chunks.map((value, chunkIndex) => ({
        ...source,
        sourceOrder: 7,
        chunkIndex,
        content: value,
        charCount: value.length,
        fingerprint: expect.any(String),
      }))
    )
    expect(await ftsRows()).toEqual(rows.map(({ id, content: value }) => ({ id, content: value })))
    expect(await retrieveLongTextContext(source.projectId, "灯火依旧")).toMatchObject([
      { id: rows.at(-1)?.id, sourceTitle: source.sourceTitle },
    ])
  })

  it("clears an empty chapter without removing a document with the same ID", async () => {
    const document = { ...source, sourceType: "document", content: "灯塔手记" } as const
    await db.batch([...storyChunkStatements(source), ...storyChunkStatements(document)])
    await db.batch(storyChunkStatements({ ...source, content: "<p>&nbsp;<br></p>" }))
    const rows = await testDb.select().from(storyChunk)
    expect(rows).toMatchObject([{ ...document, sourceOrder: 0 }])
    expect(await ftsRows()).toEqual([{ id: rows[0].id, content: document.content }])
    expect(await syncStoryChunks({ ...document, content: "" })).toBe(0)
    expect(await ftsRows()).toEqual([])
    expect(await testDb.select().from(storyChunk)).toEqual([])
  })

  it("rolls back both indexes for all chapters if a later statement fails", async () => {
    const second = { ...source, sourceId: "next" }
    await syncStoryChunks(source)
    await syncStoryChunks(second)
    const old = await testDb.select().from(storyChunk)
    const oldFts = await ftsRows()
    await expect(
      db.batch([
        ...storyChunkStatements({ ...source, content: "新灯火" }),
        ...storyChunkStatements({ ...second, content: "下一站" }),
        db.insert(storyChunk).values(old[0]),
      ])
    ).rejects.toThrow("UNIQUE constraint failed")
    expect(await testDb.select().from(storyChunk)).toEqual(old)
    expect(await ftsRows()).toEqual(oldFts)
  })

  it("binds long chapters through the Drizzle D1 driver within the parameter limit", async () => {
    // Run the driver's prepared statements against the same in-memory SQLite database.
    configureD1Database({
      prepare: (query: string) => ({
        bind: (...args: InValue[]) => {
          expect(args.length).toBeLessThanOrEqual(100)
          return { sql: query, args }
        },
      }),
      batch: (statements: InStatement[]) => testClient.batch(statements),
    } as unknown as D1Database)
    const content = "abc'def".repeat(5000)
    const count = chunkLongText(content).length
    expect(count).toBeGreaterThan(9)
    expect(await syncStoryChunks({ ...source, content })).toBe(count)
    expect(await ftsRows()).toHaveLength(count)
  })
})
