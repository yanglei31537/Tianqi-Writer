import { eq } from "drizzle-orm"
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { contentRevision, project } from "../db/schema"
import { applyMigrations, testClient, testDb } from "../test/test-db"
import { getLocalIdentity } from "./local-user"
import {
  executeProjectAgentTool,
  type ProjectWriteMode,
  renderProjectToolResults,
} from "./project-agent-tools"

vi.mock("../db", async () => ({ db: (await import("../test/test-db")).testDb }))

let projectId: string
const chapterPath = "章节内容/序幕.md"
const documentPath = "小说资料/人物笔记.md"
const targets = [
  { kind: "chapter", path: chapterPath, resolved: "章节内容/001-序幕.md" },
  { kind: "document", path: documentPath, resolved: documentPath },
] as const

beforeAll(applyMigrations)
beforeEach(async () => {
  const { user, activeOrganization } = await getLocalIdentity()
  projectId = crypto.randomUUID()
  await testDb.insert(project).values({
    id: projectId,
    title: "写入模式测试",
    ownerId: user.id,
    organizationId: activeOrganization.id,
    createdAt: new Date(),
    updatedAt: new Date(),
  })
})

function write(
  path: string,
  content: string,
  writeMode?: ProjectWriteMode,
  allowProjectWrites?: boolean,
  mode = "overwrite"
) {
  return executeProjectAgentTool({
    projectId,
    call: { name: "file_write", arguments: { path, content, mode } },
    searchConfig: {},
    allowProjectWrites,
    writeMode,
  })
}

async function totalChanges() {
  return (await testClient.execute("SELECT total_changes() AS changes")).rows[0].changes
}

describe("project agent write modes", () => {
  it("requires explicit legacy authorization and rejects unknown modes even if the old flag is true", async () => {
    const before = await totalChanges()
    for (const result of [
      await write(chapterPath, "正文"),
      await write(documentPath, "资料", undefined, false),
      await write(chapterPath, "正文", "read", true),
      await write(chapterPath, "正文", "invalid" as ProjectWriteMode, true),
      await write(documentPath, "资料", null as unknown as ProjectWriteMode, true),
    ]) {
      expect(result.error).toBe(true)
      expect(result.proposal).toBeUndefined()
      expect(result.mutation).toBeUndefined()
    }
    expect(await totalChanges()).toBe(before)
    expect((await write(chapterPath, "正文", undefined, true)).mutation).toMatchObject({
      kind: "chapter",
      revisionId: null,
    })
  })

  it.each(targets)("reviews new $kind without creating anything", async ({ kind, path }) => {
    const before = await totalChanges()
    const result = await write(path, "第一段\n\n第二段", "review", true)
    expect(result.proposal).toEqual({ kind, path, mode: "overwrite", content: "第一段\n\n第二段" })
    expect(result.proposal).not.toHaveProperty("id")
    expect(result.mutation).toBeUndefined()
    expect(result.error).toBeUndefined()
    expect(renderProjectToolResults([result])).toContain("尚未保存")
    expect(await totalChanges()).toBe(before)
  })

  it.each(targets)("resolves existing $kind without writing and preserves append text", async ({
    kind,
    path,
    resolved,
  }) => {
    const created = await write(path, "原文", "auto", false)
    expect(created.mutation).toMatchObject({ kind, path: resolved, revisionId: null })
    const before = await totalChanges()
    const incoming = "  补充文字  \n\n原样保留换行\n"
    const result = await write(path, incoming, "review", false, "append")
    expect(result.proposal).toEqual({
      kind,
      id: created.mutation?.id,
      path: resolved,
      mode: "append",
      content: incoming,
    })
    expect(result.mutation).toBeUndefined()
    const read = await executeProjectAgentTool({
      projectId,
      call: { name: "file_read", arguments: { path } },
      searchConfig: {},
      writeMode: "read",
    })
    expect(read.content).toBe("原文")
    expect(await totalChanges()).toBe(before)
  })

  it.each(
    targets
  )("returns the exact before_ai id for successive automatic changes to a $kind", async ({
    kind,
    path,
  }) => {
    const created = await write(path, "原文", "auto")
    const changed = await write(path, "续篇", "auto", false, "append")
    const replaced = await write(path, "重写", undefined, true)
    const edits = [changed, replaced]
    const ids = edits.map((edit) => edit.mutation?.revisionId)
    expect(ids).toEqual([expect.any(String), expect.any(String)])
    expect(ids[0]).not.toBe(ids[1])
    const expected =
      kind === "chapter" ? ["<p>原文</p>", "<p>原文</p><p>续篇</p>"] : ["原文", "原文\n\n续篇"]
    for (const [index, edit] of edits.entries()) {
      expect(edit.proposal).toBeUndefined()
      const row = await testDb
        .select()
        .from(contentRevision)
        .where(eq(contentRevision.id, edit.mutation?.revisionId ?? ""))
        .get()
      expect(row).toMatchObject({
        projectId,
        targetType: kind,
        targetId: created.mutation?.id,
        content: expected[index],
        reason: "before_ai",
      })
    }
  })

  it("runs normal validation before offering a proposal", async () => {
    const before = await totalChanges()
    for (const [path, content] of [
      ["章节内容/../越界.md", "正文"],
      ["", "正文"],
      [chapterPath, "[[TOOL_CALLS]]"],
      [documentPath, "字".repeat(500_001)],
    ]) {
      const result = await write(path, content, "review", true)
      expect(result.error).toBe(true)
      expect(result.proposal).toBeUndefined()
      expect(result.mutation).toBeUndefined()
    }
    expect(await totalChanges()).toBe(before)
  })
})
