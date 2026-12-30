import { and, eq, sql } from "drizzle-orm"
import { beforeAll, describe, expect, it, vi } from "vitest"
import {
  aiChatMessage,
  aiChatSession,
  chapter,
  contentRevision,
  projectDocument as doc,
  project,
  storyChunk,
  work,
} from "../db/schema"
import { applyMigrations, testDb as db, testClient } from "../test/test-db"
import { receiptUpdate } from "./agent-commit"
import { emptyChanges } from "./agent-journal"
import { type AgentLibrary, openLibrary, readCurrent, requireEntry } from "./agent-library"
import { commitFile, fileTools, planFile } from "./book-files"
import { getLocalIdentity } from "./local-user"
import { syncStoryChunks } from "./story-chunks"

vi.mock("../db", async () => ({ db: (await import("../test/test-db")).testDb }))
beforeAll(applyMigrations)
const time = new Date("2025-01-01T00:00:00.000Z")
const dates = { createdAt: time, updatedAt: time }
const sample = {
  title: "江港水位",
  content: "潮水回落后才看得见水线。",
  tags: ["气象", "地理", "气象"],
  source: "港务周报",
  url: "https://example.org/harbour?utm_source=paper#day",
}

async function seed() {
  const identity = await getLocalIdentity()
  const id = crypto.randomUUID()
  await db.insert(project).values({
    id,
    title: "回潮",
    ownerId: identity.user.id,
    organizationId: identity.activeOrganization.id,
    ...dates,
  })
  await db.insert(work).values({ id, projectId: id, title: "上卷", workType: "novel", ...dates })
  await db.insert(chapter).values(
    ["渡口", "远航", "灯火"].map((name, i) => ({
      id: `${id}-${i + 1}`,
      title: name,
      order: i + 1,
      workId: id,
      content: `<p>${name}的故事</p>`,
      ...dates,
    }))
  )
  await db.insert(doc).values({
    id: `${id}-map`,
    projectId: id,
    title: "地图.md",
    path: "小说资料/地图.md",
    content: "原始路线图",
    ...dates,
  })
  await db
    .insert(aiChatSession)
    .values({ id, userId: identity.user.id, projectId: id, title: "对话", ...dates })
  await db.insert(aiChatMessage).values({
    id,
    sessionId: id,
    role: "assistant",
    content: "",
    position: 1,
    createdAt: time,
  })
  return await openLibrary(id, "章节内容/001-渡口.md")
}
function receipt(id: string) {
  return receiptUpdate(id, { ...emptyChanges(), activities: [], steps: [], status: "completed" })
}
function message(id: string) {
  return db.select().from(aiChatMessage).where(eq(aiChatMessage.id, id)).get()
}
function shelf(id: string) {
  return db.select().from(project).where(eq(project.id, id)).get()
}
function documents(id: string) {
  return db.select().from(doc).where(eq(doc.id, id)).get()
}
function chunks(id: string) {
  return db.select().from(storyChunk).where(eq(storyChunk.sourceId, id))
}
function fts(id: string) {
  return db.all<{ content: string; title: string }>(sql`
    SELECT content, source_title AS title FROM story_chunk_fts WHERE source_id = ${id}`)
}
function titles(library: AgentLibrary) {
  return library.files.filter((item) => item.kind === "chapter").map((item) => item.title)
}
async function apply(library: AgentLibrary, name: string, args: unknown) {
  const change = await planFile(library, name, args)
  expect(change.saved).toBe(false)
  const stored = JSON.parse(JSON.stringify(change))
  await commitFile(library, stored, false, receipt(library.projectId))
  expect((await message(library.projectId))?.metadata).toContain("completed")
  return change
}

describe("book file changes", () => {
  it("renames the current book, changes ordinary fields only and supports undo after reopening", async () => {
    const first = await seed()
    const other = await seed()
    const { projectId } = first
    const change = await planFile(first, "workspace_rename", { path: "本书", title: "冬港" })
    expect((await shelf(projectId))?.title).toBe("回潮")
    await expect(commitFile(other, change, false)).rejects.toThrow("已有更新")
    await commitFile(first, change, false)
    expect((await shelf(projectId))?.title).toBe("冬港")
    expect((await shelf(other.projectId))?.title).toBe("回潮")
    await commitFile(await openLibrary(projectId), change, true)
    const fields = {
      description: "港口小镇",
      genre: "历史",
      targetWordCount: 50_000,
      status: "in_progress",
    }
    const edit = await apply(first, "book_update", fields)
    expect(await shelf(projectId)).toMatchObject({
      ...fields,
      title: "回潮",
      visibility: "private",
    })
    await db.update(project).set({ genre: "推理" }).where(eq(project.id, projectId))
    await expect(commitFile(first, edit, true)).rejects.toThrow("已有更新")
    expect((await shelf(projectId))?.genre).toBe("推理")
  })

  it("prevents metadata escalation, invalid paths and non-HTTP source links", async () => {
    const library = await seed()
    for (const invalid of [
      { visibility: "public" },
      { projectId: "other" },
      { status: "published" },
      { ownerId: "other" },
    ]) {
      expect(fileTools.book_update.schema.safeParse(invalid).success).toBe(false)
    }
    for (const url of [
      "file:///private",
      "javascript:alert()",
      "https://user:password@example.org",
    ]) {
      expect(fileTools.material_save.schema.safeParse({ url }).success).toBe(false)
    }
    await expect(
      planFile(library, "workspace_rename", { path: "地图", title: "../别处" })
    ).rejects.toThrow()
    await expect(
      planFile(library, "material_save", { path: "地图", content: "测试" })
    ).rejects.toThrow("素材库")
    await expect(planFile(library, "material_save", { title: "空白素材" })).rejects.toThrow(
      "新建素材"
    )
    await expect(planFile(library, "chapter_reorder", { path: "渡口", order: 9 })).rejects.toThrow(
      "章号"
    )
  })

  it.each([
    ["chapter", "第一章", "渡口", "新渡口", "章节内容/001-新渡口.md"],
    ["document", "地图", "地图.md", "海图.md", "小说资料/海图.md"],
  ])("renames a %s and both index copies without changing its content or id", async (kind, path, old, title, expected) => {
    const library = await seed()
    const id = requireEntry(library, path).id
    const edit = await apply(library, "workspace_rename", { path, title })
    expect(edit.target).toEqual({ kind, id })
    expect(requireEntry(library, expected)).toMatchObject({ id, title })
    expect(await fts(id)).toMatchObject([{ title }])
    expect(await chunks(id)).toMatchObject([{ sourceTitle: title }])
    if (kind === "chapter") {
      expect(requireEntry(library, "当前章节").id).toBe(id)
      expect((await db.select().from(chapter).where(eq(chapter.id, id)).get())?.content).toBe(
        "<p>渡口的故事</p>"
      )
    } else {
      expect((await documents(id))?.content).toBe("原始路线图")
    }
    await commitFile(library, edit, true)
    expect(requireEntry(library, id).title).toBe(old)
    expect(await fts(id)).toMatchObject([{ title: old }])
  })

  it("preserves a conflict on another chapter when a file is renamed", async () => {
    const library = await seed()
    const path = "远航"
    const id = requireEntry(library, path).id
    await db
      .update(chapter)
      .set({ content: "用户新稿", updatedAt: new Date() })
      .where(eq(chapter.id, id))
    await apply(library, "workspace_rename", { path: "地图", title: "海图" })
    await expect(readCurrent(library, requireEntry(library, path))).rejects.toThrow("作者已更新")
  })

  it("allows just one concurrent creation from the same source", async () => {
    const library = await seed()
    const another = await openLibrary(library.projectId)
    const first = await planFile(library, "material_save", sample)
    const second = await planFile(another, "material_save", {
      title: "新摘要",
      content: "另一段话",
      url: "https://example.org/harbour",
    })
    const results = await Promise.allSettled([
      commitFile(library, first, false),
      commitFile(another, second, false),
    ])
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1)
    const files = (await openLibrary(library.projectId)).files
    expect(files.filter((file) => file.material)).toHaveLength(1)
  })

  it("stores real materials, keeps missing fields, snapshots content, and rejects duplicate articles in the same book", async () => {
    const library = await seed()
    const other = await seed()
    const create = await apply(library, "material_save", sample)
    const entry = requireEntry(library, sample.title)
    const id = entry.id
    const source = `${sample.source} ${sample.url}`
    expect(create.canUndo).toBe(false)
    await expect(commitFile(library, create, true)).rejects.toThrow()
    expect(entry).toMatchObject({
      material: true,
      materialTags: ["气象", "地理"],
      materialSource: source,
    })
    expect(await documents(id)).toMatchObject({
      kind: "material",
      projectId: library.projectId,
      content: sample.content,
    })
    expect((await fts(id))[0].content).toContain(source)
    const duplicate = { title: "另一版", content: "另一版简介", url: "https://example.org/harbour" }
    await expect(planFile(library, "material_save", duplicate)).rejects.toThrow("同网址")
    await expect(
      planFile(library, "material_save", { ...duplicate, url: undefined, content: sample.content })
    ).rejects.toThrow("同内容")
    await apply(other, "material_save", sample)
    const rename = await apply(library, "workspace_rename", { path: id, title: "航运通报" })
    expect(requireEntry(library, "航运通报").path).toBe(`素材库/航运通报（${id}）.md`)
    await commitFile(library, rename, true)
    const edit = await apply(library, "material_save", {
      path: entry.path,
      content: "本周涨潮",
      tags: ["潮汐"],
    })
    expect((await fts(id))[0].content).toContain("潮汐")
    expect((await fts(id))[0].content).toContain(source)
    const revision = await db
      .select()
      .from(contentRevision)
      .where(eq(contentRevision.targetId, id))
      .get()
    expect(revision).toMatchObject({ content: sample.content, reason: "before_ai" })
    await commitFile(library, edit, true)
    expect((await fts(id))[0].content).toContain(sample.content)
    expect((await documents(id))?.materialTags).toEqual(["气象", "地理"])
  })

  it("rejects a stale material commit without a stray revision, receipt or index", async () => {
    const library = await seed()
    await apply(library, "material_save", sample)
    const id = requireEntry(library, sample.title).id
    const change = await planFile(library, "material_save", { path: id, content: "候选改稿" })
    await db.update(doc).set({ content: "用户修订" }).where(eq(doc.id, id))
    await db
      .update(aiChatMessage)
      .set({ metadata: null })
      .where(eq(aiChatMessage.id, library.projectId))
    await expect(commitFile(library, change, false, receipt(library.projectId))).rejects.toThrow(
      "已有更新"
    )
    expect((await documents(id))?.content).toBe("用户修订")
    expect((await message(library.projectId))?.metadata).toBeNull()
    expect((await fts(id))[0].content).toContain(sample.content)
    expect(
      await db.select().from(contentRevision).where(eq(contentRevision.targetId, id))
    ).toHaveLength(0)
  })

  it("rolls back both the material and its receipt if indexing fails", async () => {
    const library = await seed()
    const change = await planFile(library, "material_save", sample)
    await testClient.execute(`CREATE TEMP TRIGGER reject_book_files BEFORE INSERT ON story_chunk
      WHEN NEW.source_type='document' BEGIN SELECT RAISE(ABORT, 'index blocked'); END`)
    try {
      await expect(commitFile(library, change, false, receipt(library.projectId))).rejects.toThrow(
        "保存失败"
      )
    } finally {
      await testClient.execute("DROP TRIGGER reject_book_files")
    }
    expect((await message(library.projectId))?.metadata).toBeNull()
    expect(
      await db
        .select()
        .from(doc)
        .where(and(eq(doc.projectId, library.projectId), eq(doc.kind, "material")))
    ).toHaveLength(0)
  })

  it("moves and undoes one chapter, updates index order and rejects a stale interval", async () => {
    const library = await seed()
    const { projectId } = library
    const id = requireEntry(library, "渡口").id
    await syncStoryChunks({
      projectId,
      sourceId: id,
      sourceType: "chapter",
      sourceOrder: 1,
      sourceTitle: "渡口",
      content: "渡口的故事",
    })
    const move = await apply(library, "chapter_reorder", { path: "渡口", order: 3 })
    expect(move.target).toEqual({ kind: "chapter", id })
    expect(move.affectedChapterIds).toEqual([id, `${projectId}-2`, `${projectId}-3`])
    expect(titles(library)).toEqual(["远航", "灯火", "渡口"])
    expect(requireEntry(library, "当前章节").order).toBe(3)
    expect((await chunks(id))[0].sourceOrder).toBe(3)
    await commitFile(library, move, true)
    expect(titles(library)).toEqual(["渡口", "远航", "灯火"])
    expect((await chunks(id))[0].sourceOrder).toBe(1)
    const stale = await planFile(library, "chapter_reorder", { path: "灯火", order: 1 })
    await db
      .update(chapter)
      .set({ title: "新远航" })
      .where(eq(chapter.id, requireEntry(library, "远航").id))
    await expect(commitFile(library, stale, false)).rejects.toThrow("已有更新")
    expect(titles(await openLibrary(projectId))).toEqual(["渡口", "新远航", "灯火"])
  })

  it("rolls back shifted chapters if the receipt is missing", async () => {
    const library = await seed()
    const move = await planFile(library, "chapter_reorder", { path: "灯火", order: 1 })
    await expect(commitFile(library, move, false, receipt("missing"))).rejects.toThrow("已有更新")
    expect(titles(await openLibrary(library.projectId))).toEqual(["渡口", "远航", "灯火"])
  })
})
