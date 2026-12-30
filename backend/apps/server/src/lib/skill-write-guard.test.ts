import { beforeAll, describe, expect, it, vi } from "vitest"
import { project } from "../db/schema"
import { applyMigrations, testClient, testDb } from "../test/test-db"
import { openLibrary } from "./agent-library"
import { getLocalIdentity } from "./local-user"
import type { ProjectAgentToolCall } from "./project-agent-protocol"
import { executeProjectAgentTool, type ProjectWriteMode } from "./project-agent-tools"

vi.mock("../db", async () => ({ db: (await import("../test/test-db")).testDb }))
beforeAll(applyMigrations)

const path = "小说资料/技能-航海库.md"
const packageFile = {
  name: "file_write",
  arguments: {
    filename: "SKILL.md",
    text: "---\nname: sail\ndescription: 采集术语\n---\n收集术语。",
  },
} as const
const content =
  "# 技能：航海库\n## 用途\n收集航海术语。\n## 触发方式\n作者说“收录”。\n## 采集流程\n核对出处。"
const definition = { name: "file_write", arguments: { path, content } } as const
const index = {
  name: "material_save",
  arguments: {
    title: "航海库",
    content:
      "收集航海术语。采集与调用规则见资料《技能-航海库》。\n## 分类\n船帆\n## 已核实条目\n（暂无）",
  },
} as const
const skill = {
  name: "skill_save",
  arguments: { name: "航海库", instructions: "收集航海术语并核对出处。" },
} as const

async function workspace() {
  const { user, activeOrganization } = await getLocalIdentity()
  const projectId = crypto.randomUUID()
  await testDb.insert(project).values({
    id: projectId,
    title: "远洋",
    ownerId: user.id,
    organizationId: activeOrganization.id,
    createdAt: new Date(),
    updatedAt: new Date(),
  })
  const library = await openLibrary(projectId)
  library.userId = user.id
  library.skillOnly = false
  const run = (call: ProjectAgentToolCall, writeMode: ProjectWriteMode = "auto") =>
    executeProjectAgentTool({ projectId, library, call, writeMode, searchConfig: {} })
  return { library, run }
}

async function changes() {
  return (await testClient.execute("SELECT total_changes() AS n")).rows[0].n
}

describe("skill definitions cannot be registered as book files", () => {
  it.each([
    "auto",
    "review",
  ] as const)("blocks a definition and its linked index in %s", async (mode) => {
    const { library, run } = await workspace()
    const before = await changes()
    const link = {
      name: "material_save",
      arguments: { title: "航海资料索引", content: `参考[采集流程](${path})` },
    } as const
    for (const call of [definition, index, link]) {
      const result = await run(call, mode)
      expect(result.error).toBe(true)
      expect(result.content).toContain("skill_save")
      expect(result.content).toContain("编写技能")
      expect(result.proposal ?? result.mutation ?? result.edit).toBeUndefined()
    }
    expect(library.skillDocumentBlocked).toBe(true)
    expect(library.committed.size).toBe(0)
    expect(await changes()).toBe(before)
    const unrelated = await run({
      name: "material_save",
      arguments: { title: "术语索引", content: "查阅资料《技能-掌舵》与《技能-航海库房》。" },
    })
    expect(unrelated.edit?.saved).toBe(true)
    const nextTurn = await executeProjectAgentTool({
      projectId: library.projectId,
      call: index,
      writeMode: "auto",
      searchConfig: {},
    })
    expect(nextTurn.edit?.saved).toBe(true)
  })

  it("rejects a material definition and a disguised SKILL.md package", async () => {
    const { run } = await workspace()
    const before = await changes()
    const material = await run({ name: "material_save", arguments: { title: "航海库", content } })
    expect(material.content).toContain("skill_save")
    const file = await run(packageFile)
    expect(file.content).toContain("skill_save")
    expect(await changes()).toBe(before)
  })

  it("uses the existing material title when an update supplies only its id", async () => {
    const { library, run } = await workspace()
    const original = await run({
      name: "material_save",
      arguments: { title: "技能-航海库", content: "港口用语与船帆分类。" },
    })
    expect(original.edit?.saved).toBe(true)
    const before = await changes()
    const update = await run({
      name: "material_save",
      arguments: {
        path: library.files[0].id,
        content: "## 用途\n整理航海术语。\n## 触发方式\n作者说收录。",
      },
    })
    expect(update.content).toContain("skill_save")
    expect(await changes()).toBe(before)
  })

  it("checks the combined document on append and patch before saving a revision", async () => {
    const { run } = await workspace()
    const start = "# 技能：航海库\n## 用途\n收集航海术语。"
    const ending = "\n## 触发方式\n作者说“收录”。"
    expect(
      (await run({ name: "file_write", arguments: { path, content: start } })).mutation
    ).toBeDefined()
    const before = await changes()
    expect(
      (await run({ name: "file_write", arguments: { path, content: ending, mode: "append" } }))
        .error
    ).toBe(true)
    expect(
      (await run({ name: "file_patch", arguments: { path, oldText: "。", newText: ending } })).error
    ).toBe(true)
    expect(await changes()).toBe(before)
  })

  it("leaves chapter text, martial arts, ordinary reference notes and indexes alone", async () => {
    const { library, run } = await workspace()
    const martial = "# 技能：御风\n## 用途\n轻功身法。\n## 触发方式\n运转内力，消耗真气。"
    for (const args of [
      { path: "章节内容/第一章.md", content },
      { path: "小说资料/技能-御风.md", content: martial },
      { path: "小说资料/热梗索引.md", content: "## 用途\n人物对话。\n## 触发方式\n熟人见面。" },
    ]) {
      expect((await run({ name: "file_write", arguments: args })).mutation).toBeDefined()
    }
    expect(
      (await run({ name: "material_save", arguments: { title: "技能-御风", content: martial } }))
        .edit?.saved
    ).toBe(true)
    expect(library.skillDocumentBlocked).toBeUndefined()
  })

  it("allows an explicit document export without granting skill access", async () => {
    const { library, run } = await workspace()
    library.skillDocumentExport = true
    expect((await run(definition)).mutation?.kind).toBe("document")
    expect((await run(packageFile, "review")).proposal?.path).toBe("小说资料/SKILL.md")
    expect(
      (await run({ name: "material_save", arguments: { title: "技能备份", content } })).edit?.saved
    ).toBe(true)
    expect((await run(skill)).error).toBe(true)
    expect(library.skillDocumentBlocked).toBeUndefined()
  })

  it("enforces skill-only and read-only permissions at dispatch, including new chapters", async () => {
    const { library, run } = await workspace()
    library.skillOnly = true
    library.skillDocumentExport = true
    const before = await changes()
    expect((await run(skill, "read")).error).toBe(true)
    expect((await run(index, "review")).error).toBe(true)
    expect(
      (
        await run({
          name: "file_write",
          arguments: { path: "章节内容/第一章.md", content: "正文" },
        })
      ).error
    ).toBe(true)
    expect(await changes()).toBe(before)
    expect((await run(skill)).edit?.saved).toBe(true)
  })
})
