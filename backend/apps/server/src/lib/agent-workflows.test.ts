import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { z } from "zod"
import { chapter, character, plotPoint, project, projectDocument, work } from "../db/schema"
import { applyMigrations, testClient, testDb } from "../test/test-db"
import { humanizeInstruction } from "./agent-context"
import { openLibrary, ToolProblem } from "./agent-library"
import { runWorkflow, workflowTool } from "./agent-workflows"
import { getLocalIdentity } from "./local-user"

vi.mock("../db", async () => ({ db: (await import("../test/test-db")).testDb }))

const timestamps = { createdAt: new Date(), updatedAt: new Date() }
const source = "阿遥看着河岸，雨停了。"
const long = `开头${"月".repeat(4000)}中段${"风".repeat(4000)}结尾`
const currentBook = () => openLibrary("book", "第一章")

beforeAll(async () => {
  await applyMigrations()
  const { user, activeOrganization } = await getLocalIdentity()
  for (const id of ["book", "other"]) {
    await testDb.insert(project).values({
      id,
      title: id,
      genre: "探险",
      ownerId: user.id,
      organizationId: activeOrganization.id,
      type: "novel",
      ...timestamps,
    })
    await testDb
      .insert(work)
      .values({ id, projectId: id, title: id, workType: "novel", ...timestamps })
    const name = id === "book" ? "阿遥" : "别书人物"
    await testDb.insert(character).values({
      id,
      projectId: id,
      name,
      description: `${name}是河岸的船夫。`,
      ...timestamps,
    })
    await testDb.insert(projectDocument).values({
      id: `${id}-ranking`,
      path: "素材库/新书榜.md",
      title: "新书榜",
      projectId: id,
      kind: "material",
      materialSource: "作者保存",
      content: id === "book" ? "榜首《雾河》" : "别书榜单",
      ...timestamps,
    })
  }
  await testDb.insert(chapter).values([
    {
      id: "first",
      workId: "book",
      title: "归舟",
      order: 1,
      content: `<p>雨停了。</p><p><strong>${source}</strong></p><p>船靠岸。船在两秒内走过 30 米。</p>`,
      ...timestamps,
    },
    { id: "long", workId: "book", title: "夜雨", order: 2, content: long, ...timestamps },
    {
      id: "secret",
      workId: "other",
      title: "别书章节",
      order: 1,
      content: "别书原稿",
      ...timestamps,
    },
  ])
  await testDb.insert(plotPoint).values([
    {
      id: "arrival",
      workId: "book",
      chapterId: "first",
      title: "抵达",
      description: "阿遥收起船桨。",
      order: 1,
      ...timestamps,
    },
    {
      id: "wrong",
      projectId: "other",
      chapterId: "first",
      title: "别书细纲",
      order: 2,
      ...timestamps,
    },
  ])
  await testClient.execute("PRAGMA query_only = ON")
})

afterAll(() => testClient.close())

describe("Agent writing workflows", () => {
  it("exposes a strict read-only provider schema without a project or model override", () => {
    const schema = z.toJSONSchema(workflowTool.schema, { target: "draft-7" })
    expect(schema).toMatchObject({ additionalProperties: false, required: ["action"] })
    expect(workflowTool.access).toBe("read")
    expect(workflowTool.schema.shape.action.options).toHaveLength(16)
    expect(workflowTool.schema.safeParse({ action: "rewrite", projectId: "other" }).success).toBe(
      false
    )
    expect(workflowTool.schema.safeParse({ action: "rewrite", model: "other" }).success).toBe(false)
  })

  it.each([
    "rewrite",
    "expand",
    "condense",
    "humanize",
    "custom",
  ])("locates the exact %s selection and keeps nearby text and relevant references separate", async (action) => {
    const result = await runWorkflow(await currentBook(), {
      action,
      selection: source,
      instruction: "保留人称",
    })
    expect(result.content).toContain(`"原文":"${source}"`)
    expect(result.content).toContain("船靠岸")
    expect(result.content).toContain("河岸的船夫")
    expect(result.content).toContain("保留人称")
    expect(result.content).toContain("file_patch")
    expect(result.content).not.toContain("别书")
    expect(result.content).not.toContain("<strong>")
    if (action === "humanize") {
      expect(result.content).toContain(humanizeInstruction)
    }
  })

  it("does not accept stale, ambiguous, foreign or unscoped source text", async () => {
    const library = await currentBook()
    for (const args of [
      { selection: "旧稿" },
      { selection: "雨停了。" },
      { path: "别书章节" },
      { path: "../secret" },
      { action: "draft_beat", beatId: "wrong" },
      { action: "draft_beat", path: "第二章", beatId: "arrival" },
      { action: "draft_beat", path: "第二章" },
      { action: "custom", beatId: "arrival" },
      { action: "not_available" },
      { offset: 1_000_000 },
    ]) {
      await expect(runWorkflow(library, { action: "rewrite", ...args })).rejects.toThrow(
        ToolProblem
      )
    }
    await expect(runWorkflow(await openLibrary("book"), { action: "rewrite" })).rejects.toThrow(
      "file_list"
    )
  })

  it("tracks a changed source revision and honors cancellation", async () => {
    const library = await currentBook()
    library.files[0].updatedAt = new Date(0)
    await runWorkflow(library, { action: "rewrite" })
    expect(library.refreshed.has("first")).toBe(true)
    library.signal = AbortSignal.abort()
    await expect(runWorkflow(library, { action: "rewrite" })).rejects.toMatchObject({
      name: "AbortError",
    })
  })

  it("uses the end for continuation and reads the selected beat or existing plan", async () => {
    const library = await currentBook()
    const tail = await runWorkflow(library, { action: "continue", path: "第二章", limit: 35 })
    expect(tail.content).toContain("结尾")
    expect(tail.content).not.toContain("开头")
    expect(tail.content).toContain("file_write append")
    expect(tail.nextOffset).toBeUndefined()
    for (const args of [{ action: "outline" }, { action: "draft_beat", beatId: "arrival" }]) {
      const result = await runWorkflow(library, args)
      expect(result.content).toContain("阿遥收起船桨")
      expect(result.content).not.toContain("别书")
    }
  })

  it("uses the book and existing names without assuming that a chapter is open", async () => {
    const result = await runWorkflow(await openLibrary("book"), { action: "naming" })
    expect(result.content).toContain("探险")
    expect(result.content).toContain("阿遥")
    expect(result.content).not.toContain("别书")
  })

  it.each([
    "math_check",
    "science_check",
    "fact_check",
  ])("prepares %s with evidence limits and no automatic web request", async (action) => {
    const result = await runWorkflow(await currentBook(), { action, instruction: "核算速度" })
    expect(result.content).toContain("核算速度")
    expect(result.content).toContain(source)
    expect(result.content).toContain("未查询外部来源")
    expect(result.content).toContain("待核实")
    expect(result.content).toContain('"片段":"船在两秒内走过 30 米。"')
  })

  it.each(["distill", "decompose"])("paginates %s against the exact source", async (action) => {
    const library = await currentBook()
    const args = { action, path: "第二章", limit: 4050 }
    const first = await runWorkflow(library, args)
    expect(first.nextOffset).toBe(4050)
    expect(first.content).toContain(`"原文":"${long.slice(0, 4050)}"`)
    const second = await runWorkflow(library, { ...args, offset: first.nextOffset })
    expect(second.content).toContain(`"原文":"${long.slice(4050)}"`)
    expect(second.nextOffset).toBeUndefined()
  })

  it("samples beginning, middle and end for style analysis", async () => {
    const data = await runWorkflow(await currentBook(), { action: "style", path: "第二章" })
    for (const marker of ["均匀抽样", "开头", "中段", "结尾"]) {
      expect(data.content).toContain(marker)
    }
  })

  it("reads saved rankings only from the current book and distinguishes snapshots from live results", async () => {
    const data = await runWorkflow(await currentBook(), { action: "rankings" })
    expect(data.content).toContain("榜首《雾河》")
    expect(data.content).toContain("作者保存")
    expect(data.content).toContain("未查询外部来源")
    expect(data.content).not.toContain("别书")
    expect(data.content).not.toContain(source)
  })

  it("separates material metadata from the exact text to be analyzed", async () => {
    const data = await runWorkflow(await currentBook(), {
      action: "decompose",
      path: "素材库/新书榜.md",
    })
    expect(data.content).toContain('"原文":"榜首《雾河》"')
    expect(data.content).toContain('"source":"作者保存"')
    expect(data.content).toContain("material_save")
    expect(data.content).not.toContain("别书")
  })
})
