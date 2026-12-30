import { eq } from "drizzle-orm"
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"
import {
  aiChatMessage,
  aiChatSession,
  chapter,
  character,
  graphConnection,
  graphNode,
  location,
  lore,
  plotPoint,
  project,
  storyFact,
  work,
} from "../db/schema"
import { applyMigrations, testClient, testDb } from "../test/test-db"
import { receiptUpdate } from "./agent-commit"
import { emptyChanges } from "./agent-journal"
import { type AgentLibrary, openLibrary } from "./agent-library"
import { lookup } from "./agent-story"
import { commitStory, planStory, storyTools } from "./book-story"
import { getLocalIdentity } from "./local-user"
import { storyFactFingerprint } from "./story-analysis"

vi.mock("../db", async () => ({ db: (await import("../test/test-db")).testDb }))
const now = new Date()
const dates = { createdAt: now, updatedAt: now }
async function book() {
  const { user, activeOrganization } = await getLocalIdentity()
  const id = crypto.randomUUID()
  await testDb.insert(project).values({
    id,
    title: "江上",
    ownerId: user.id,
    organizationId: activeOrganization.id,
    ...dates,
  })
  await testDb
    .insert(work)
    .values({ id, projectId: id, title: "江上", workType: "novel", ...dates })
  await testDb
    .insert(chapter)
    .values({ id: `ch-${id}`, workId: id, title: "去程", order: 1, ...dates })
  return openLibrary(id)
}
let a: AgentLibrary
let b: AgentLibrary
beforeAll(applyMigrations)
beforeEach(async () => {
  a = await book()
  b = await book()
})

function create(name: string, args: unknown) {
  return planStory(a, name, args).then(async (item) => {
    expect(item.saved).toBe(false)
    expect(JSON.parse(JSON.stringify(item))).toEqual(item)
    await commitStory(a, JSON.parse(JSON.stringify(item)), false)
    return item
  })
}
describe("book story tools", () => {
  it("exports strict provider schemas without accepting project or raw database fields", async () => {
    for (const tool of Object.values(storyTools)) {
      expect(z.toJSONSchema(tool.schema, { target: "draft-7" }).additionalProperties).toBe(false)
    }
    await expect(
      planStory(a, "canvas_edit", { title: "人物", projectId: b.projectId })
    ).rejects.toThrow()
    await expect(
      planStory(a, "story_edit", { kind: "beat", title: "去程", description: "差错" })
    ).rejects.toThrow("章节")
    await expect(
      planStory(a, "memory_save", {
        category: "relationship",
        subject: "甲",
        content: "兄弟",
        path: b.files[0].id,
      })
    ).rejects.toThrow()
  })

  it("changes a work's aliases without touching another book, and restores legacy aliases on undo", async () => {
    const person = {
      name: "小石",
      description: "船夫",
      metadata: '{"aliases":["石头"],"note":"未改"}',
      ...dates,
    }
    await testDb.insert(character).values([
      { ...person, id: a.projectId, workId: a.projectId },
      { ...person, id: b.projectId, projectId: b.projectId },
      {
        ...person,
        id: crypto.randomUUID(),
        projectId: a.projectId,
        name: "渔人",
        aliases: ["岸生"],
      },
    ])
    const input = {
      kind: "character",
      title: "石头",
      newTitle: "小木",
      description: "舵手",
      aliases: ["木头"],
    }
    await expect(planStory(a, "story_edit", { ...input, newTitle: "岸生" })).rejects.toThrow("重复")
    const item = await planStory(a, "story_edit", input)
    expect(item.before).toContain("石头")
    expect(item.after).toContain("木头")
    const get = (id: string) => testDb.select().from(character).where(eq(character.id, id)).get()
    expect((await get(a.projectId))?.name).toBe("小石")
    await expect(commitStory(b, item, false)).rejects.toThrow("未写入")
    await commitStory(a, JSON.parse(JSON.stringify(item)), false)
    expect(await get(a.projectId)).toMatchObject({
      name: "小木",
      aliases: ["木头"],
      description: "舵手",
      metadata: person.metadata,
    })
    expect(await get(b.projectId)).toMatchObject({ name: "小石", aliases: null })
    await commitStory(a, item, true)
    expect(await get(a.projectId)).toMatchObject({
      name: "小石",
      aliases: null,
      metadata: person.metadata,
    })
  })

  it("keeps location and lore fields and rejects duplicate or stale targets", async () => {
    const setting = {
      id: a.projectId,
      projectId: a.projectId,
      name: "江心",
      description: "原地",
      ...dates,
    }
    await testDb.insert(location).values({ ...setting, image: "private.jpg" })
    await testDb.insert(lore).values({ ...setting, type: "history" })
    await create("story_edit", { kind: "location", title: "江心", description: "岛屿" })
    expect(
      await testDb.select().from(location).where(eq(location.id, a.projectId)).get()
    ).toMatchObject({ image: "private.jpg", description: "岛屿" })
    const update = { kind: "lore", title: "江心", description: "旧城" }
    const stale = await planStory(a, "story_edit", update)
    await testDb.update(lore).set({ description: "作者刚写" }).where(eq(lore.id, a.projectId))
    await expect(commitStory(a, stale, false)).rejects.toThrow("未写入")
    await testDb.insert(lore).values({ ...setting, id: crypto.randomUUID() })
    await expect(planStory(a, "story_edit", update)).rejects.toThrow("多个")
  })

  it("distinguishes chapter beats and whole-book plot points, including a moved chapter", async () => {
    const title = "出发"
    const id = a.projectId
    await testDb
      .insert(plotPoint)
      .values({ id, projectId: id, chapterId: a.files[0].id, title, order: 2, ...dates })
    const input = { title, type: "midpoint", description: "起航" }
    const planned = await planStory(a, "plot_save", input)
    const whole = await create("plot_save", input)
    expect(whole.canUndo).toBe(false)
    await expect(commitStory(a, whole, true)).rejects.toThrow()
    await expect(commitStory(a, planned, false)).rejects.toThrow("未写入")
    const edit = { kind: "beat", path: "第1章", title, status: "completed", description: "风暴" }
    const beat = await create("story_edit", edit)
    const plot = await create("plot_save", {
      title,
      mode: "update",
      newTitle: "远行",
      status: "in_progress",
    })
    const rows = await testDb
      .select()
      .from(plotPoint)
      .where(eq(plotPoint.projectId, id))
      .orderBy(plotPoint.order)
    expect(rows).toMatchObject([
      { title, status: "completed", description: "风暴", chapterId: a.files[0].id },
      {
        title: "远行",
        type: "midpoint",
        description: "起航",
        status: "in_progress",
        order: 3,
        chapterId: null,
      },
    ])
    await commitStory(a, plot, true)
    await commitStory(a, beat, true)
    const moved = await planStory(a, "story_edit", edit)
    await testDb.update(chapter).set({ workId: b.projectId }).where(eq(chapter.id, a.files[0].id))
    await expect(commitStory(a, moved, false)).rejects.toThrow("未写入")
  })

  it("uses the analysis fingerprint and chapter scope for memory with a reversible update", async () => {
    const identity = { subject: "石头", category: "character_state" as const }
    const args = { ...identity, content: "失忆", path: "1" }
    await create("memory_save", args)
    await expect(planStory(a, "memory_save", args)).rejects.toThrow("已存在")
    await create("memory_save", { ...args, content: "想起渡口" })
    const update = { ...identity, mode: "update", content: "恢复", status: "resolved" as const }
    await expect(planStory(a, "memory_save", update)).rejects.toThrow("多个")
    const item = await create("memory_save", { ...update, originalContent: "失忆" })
    const rows = () => testDb.select().from(storyFact).where(eq(storyFact.projectId, a.projectId))
    const fingerprint = storyFactFingerprint({ ...update, severity: 1, evidence: "" })
    expect((await rows()).find((r) => r.status === "resolved")).toMatchObject({
      content: "恢复",
      sourceChapterId: a.files[0].id,
      firstSeenOrder: 1,
      fingerprint,
    })
    await commitStory(a, item, true)
    expect((await rows()).map((r) => r.content).sort()).toEqual(["失忆", "想起渡口"])
    const next = await planStory(a, "memory_save", { ...args, content: "乘船" })
    await testDb.update(chapter).set({ title: "编辑改名" }).where(eq(chapter.id, a.files[0].id))
    await expect(commitStory(a, next, false)).rejects.toThrow("未写入")
  })

  it("updates canvas nodes and directed edges and rechecks both endpoints on adoption", async () => {
    const title = "开场"
    await create("canvas_edit", { title, subType: "scene" })
    const node = await create("canvas_edit", {
      title,
      mode: "update",
      positionX: -100,
      description: "潮头",
    })
    const get = () =>
      testDb.select().from(graphNode).where(eq(graphNode.projectId, a.projectId)).get()
    expect(await get()).toMatchObject({
      positionX: -100,
      description: "潮头",
      subType: "scene",
      wordCount: 0,
    })
    await commitStory(a, node, true)
    expect(await get()).toMatchObject({ positionX: 0, description: null })
    await commitStory(b, await planStory(b, "canvas_edit", { title: "返航" }), false)
    const link = { source: title, target: "返航", connectionType: "story_flow" }
    await expect(planStory(a, "canvas_link", link)).rejects.toThrow("未找到")
    await create("canvas_edit", { title: "返航" })
    await create("canvas_link", link)
    const edge = await create("canvas_link", { ...link, mode: "update", connectionStrength: 4 })
    const canvas = await lookup(a, { category: "canvas", query: title })
    expect(canvas.content).toContain("开场 → 返航")
    expect(canvas.content).toContain("强度 4")
    expect((await lookup(b, { category: "canvas" })).content).not.toContain("开场")
    const connection = () =>
      testDb.select().from(graphConnection).where(eq(graphConnection.projectId, a.projectId)).get()
    expect((await connection())?.connectionStrength).toBe(4)
    await commitStory(a, edge, true)
    expect((await connection())?.connectionStrength).toBe(1)
    const pending = await planStory(a, "canvas_link", {
      ...link,
      mode: "update",
      connectionStrength: 2,
    })
    await testDb
      .update(graphNode)
      .set({ projectId: b.projectId })
      .where(eq(graphNode.projectId, a.projectId))
    await expect(commitStory(a, pending, false)).rejects.toThrow("未写入")
    expect((await lookup(a, { category: "canvas" })).content).not.toContain("开场")
  })

  it("does not acknowledge an ignored mutation, and does not undo over a later author edit", async () => {
    const { user } = await getLocalIdentity()
    const id = a.projectId
    await testDb
      .insert(aiChatSession)
      .values({ id, userId: user.id, projectId: id, title: "草稿", ...dates })
    await testDb
      .insert(aiChatMessage)
      .values({ id, sessionId: id, position: 1, role: "assistant", content: "", createdAt: now })
    const metadata = { ...emptyChanges(), activities: [], steps: [], status: "completed" as const }
    const message = () => testDb.select().from(aiChatMessage).where(eq(aiChatMessage.id, id)).get()
    const title = "江雾"
    const item = await planStory(a, "canvas_edit", { title })
    await testClient.execute(
      "CREATE TRIGGER ignore_one BEFORE INSERT ON graph_node WHEN NEW.title = '江雾' BEGIN SELECT RAISE(IGNORE); END"
    )
    await expect(commitStory(a, item, false, receiptUpdate(id, metadata))).rejects.toThrow("未写入")
    expect((await message())?.metadata).toBeNull()
    const saved = await planStory(a, "canvas_edit", { title: "新船" })
    await expect(
      commitStory(a, saved, false, receiptUpdate("missing-message", metadata))
    ).rejects.toThrow("未写入")
    expect(await testDb.select().from(graphNode).where(eq(graphNode.projectId, id))).toHaveLength(0)
    await commitStory(a, saved, false, receiptUpdate(id, metadata))
    expect((await message())?.metadata).toBe(JSON.stringify(metadata))
    const change = await create("canvas_edit", {
      title: "新船",
      mode: "update",
      description: "入海",
    })
    await testDb
      .update(graphNode)
      .set({ description: "作者原文" })
      .where(eq(graphNode.projectId, id))
    await expect(commitStory(a, change, true)).rejects.toThrow("未写入")
  })
})
