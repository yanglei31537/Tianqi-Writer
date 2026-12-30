import { strToU8, zipSync } from "fflate"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { type AppDatabase, configureLocalDatabase } from "../db"
import { aiSkill, aiSkillFile, project } from "../db/schema"
import { agentToolsRouter } from "../routers/agent-tools"
import { applyMigrations, testClient, testDb } from "../test/test-db"
import { type AgentSkillDefinition, resolveAgentSkills, skillResourcePaths } from "./agent-context"
import { getLocalIdentity } from "./local-user"
import { discoverSkills, shouldAutoLoad, viewSkill } from "./skill-discovery"
import { parseSkillPackage } from "./skill-package"

const scope = { userId: "", projectId: "book-skills" }
const endpoint = "/agent/skills"
const request = (path: string, init?: RequestInit) =>
  agentToolsRouter.request(endpoint + path, init)
const update = (id: string, fields: Record<string, unknown>) =>
  request(`/${id}`, { method: "PUT", body: JSON.stringify(fields) })

async function add(name: string, fields: Record<string, unknown> = {}) {
  const result = await request("", {
    method: "POST",
    body: JSON.stringify({
      projectId: scope.projectId,
      name,
      instructions: "独立正文，不能出现在目录",
      ...fields,
    }),
  })
  expect(result.status).toBe(200)
  return ((await result.json()) as { id: string }).id
}

async function upload(file: File, manualOnly = false) {
  const data = new FormData()
  data.append("file", file)
  data.append("projectId", scope.projectId)
  data.append("manualOnly", String(manualOnly))
  const response = await request("/import", { method: "POST", body: data })
  expect(response.status).toBe(200)
  return (await response.json()) as { id: string; skill: AgentSkillDefinition }
}

async function list(includeDisabled = false) {
  const result = await request(
    `?projectId=${scope.projectId}&includeDisabled=${Number(includeDisabled)}`
  )
  expect(result.status).toBe(200)
  return ((await result.json()) as { skills: AgentSkillDefinition[] }).skills
}

beforeAll(async () => {
  configureLocalDatabase(testDb as unknown as AppDatabase)
  await applyMigrations()
  const identity = await getLocalIdentity()
  scope.userId = identity.user.id
  const now = new Date()
  await testDb.insert(project).values({
    id: scope.projectId,
    title: "测试技能",
    type: "novel",
    status: "draft",
    visibility: "private",
    ownerId: scope.userId,
    organizationId: identity.activeOrganization.id,
    createdAt: now,
    updatedAt: now,
  })
})

afterAll(() => testClient.close())

describe("scoped skill discovery", () => {
  it("prefers a relevant user skill, respects pinned ids and ignores generic prose", async () => {
    const message = "更新今天的热点文库"
    const custom = await add("自定义热点采集", { description: "整理今日热点素材" })
    const result = await discoverSkills({ ...scope, message })
    expect(result.selectedIds).toEqual([custom])
    expect(result.catalog).not.toContain("独立正文")
    expect(result.catalog.length).toBeLessThanOrEqual(4000)
    expect(
      (await discoverSkills({ ...scope, message: "Collect today's trending news" })).selectedIds
    ).toEqual([custom])
    expect((await discoverSkills({ ...scope, message, projectId: "other" })).selectedIds).toEqual([
      "builtin:trending-library",
    ])
    expect(
      (await discoverSkills({ ...scope, message, skillIds: ["builtin:outline"] })).selectedIds
    ).toEqual(["builtin:outline"])
    expect(
      (await discoverSkills({ ...scope, message: "今天第一章里出现了谁？" })).selectedIds
    ).toEqual([])
    expect(await discoverSkills({ ...scope, message, auto: false })).toMatchObject({
      selectedIds: [],
      catalog: "",
    })
    expect(shouldAutoLoad("不要自动使用任何技能，收集热点")).toBe(false)
    expect(shouldAutoLoad("no skills please")).toBe(false)
    expect(shouldAutoLoad("这次别用任何 Skill。")).toBe(false)
    expect(shouldAutoLoad("Don't use skills for this.")).toBe(false)
    for (const messageText of [
      "核对章节摘要里的地名",
      "今天手机热点坏了，写进第一章。",
      "不要调用去 AI 味。",
    ]) {
      expect((await discoverSkills({ ...scope, message: messageText })).selectedIds).toEqual([])
    }
    const builtin = await viewSkill({ ...scope, skill: "builtin:trending-library" })
    expect(builtin.content).toContain("material_save")
    expect(builtin.content).toContain("web_search")
  })

  it("limits manual-only skills to explicit author use and honors changes immediately", async () => {
    const id = await add("Rain-voice", { manualOnly: true })
    const ordinary = await discoverSkills({ ...scope, message: "Rain-voice" })
    expect(ordinary.selectedIds).not.toContain(id)
    expect(ordinary.catalog).not.toContain("Rain-voice")
    expect((await viewSkill({ ...scope, skill: id })).ok).toBe(false)
    for (const marker of ["$", "@", "/"]) {
      const result = await discoverSkills({ ...scope, message: `请用${marker}rAin-Voice。` })
      expect(result.selectedIds).toEqual([id])
    }
    const byEmail = await discoverSkills({ ...scope, message: "reader@rain-voice.example" })
    expect(byEmail.selectedIds).not.toContain(id)
    const pinned = { ...scope, auto: false, skillIds: [id] }
    expect((await viewSkill({ ...pinned, skill: id })).ok).toBe(true)
    expect((await viewSkill({ ...pinned, skill: "builtin:continue" })).ok).toBe(false)
    expect(
      (await update(id, { manualOnly: false, name: "Fog-Voice", instructions: "编辑后" })).status
    ).toBe(200)
    expect((await viewSkill({ ...scope, skill: "fog-VOICE" })).content).toBe("编辑后")
    expect((await discoverSkills({ ...scope, message: "Use fog-voice." })).selectedIds).toEqual([
      id,
    ])
    expect((await update(id, { isEnabled: false })).status).toBe(200)
    expect((await list()).some((skill) => skill.id === id)).toBe(false)
    expect((await list(true)).find((skill) => skill.id === id)?.isEnabled).toBe(false)
    expect((await viewSkill({ ...pinned, skill: id })).ok).toBe(false)
    expect(await resolveAgentSkills(pinned)).toEqual([])
    expect((await update(id, { isEnabled: true })).status).toBe(200)
    expect((await viewSkill({ ...scope, skill: id })).ok).toBe(true)
  })

  it("keeps references out of the initial prompt and reads scoped pages by relative path", async () => {
    const reference = `${"雾".repeat(7999)}🌙独立参考内容`
    const archive = zipSync({
      "writer/SKILL.md": strToU8(
        "---\r\nname: Mood\r\ndescription: >\r\n  迷雾写景\r\nmetadata:\r\n  triggers: [暮色描写]\r\n---\r\n指令文本"
      ),
      "writer/references/fog.md": strToU8(reference),
      "writer/scripts/run.py": strToU8("pass"),
      "writer/scripts/private.md": strToU8("ignored"),
      "writer/icon.png": new Uint8Array([0, 1, 2]),
      "outside.md": strToU8("ignored"),
    })
    const { id, skill } = await upload(new File([archive], "mood.skill"))
    expect(skill.fileCount).toBe(2)
    expect((await discoverSkills({ ...scope, message: "试试暮色描写" })).selectedIds).toEqual([id])
    const sections = await resolveAgentSkills({ ...scope, skillIds: [id] })
    expect(sections[0]).toContain("指令文本")
    expect(sections[0]).toContain("references/fog.md")
    expect(sections[0]).not.toContain("独立参考内容")
    const results = await viewSkill({ ...scope, query: "迷雾写景" })
    expect(results.skills?.map((item) => item.id)).toEqual([id])
    const target = { ...scope, skill: "MOOD" }
    expect((await viewSkill(target)).paths).toEqual(["references/fog.md"])
    const ref = { ...target, path: "./references/fog.md" }
    const first = await viewSkill(ref)
    expect(first.nextOffset).toBe(7999)
    const second = await viewSkill({ ...ref, offset: first.nextOffset })
    expect(`${first.content}${second.content}`).toBe(reference)
    for (const path of [
      "../outside.md",
      "scripts/run.py",
      "scripts/private.md",
      "icon.png",
      "C:\\x.txt",
      "outside.md",
    ]) {
      expect((await viewSkill({ ...target, path })).ok).toBe(false)
    }
    expect((await viewSkill({ ...ref, skill: id, userId: "other", skillIds: [id] })).ok).toBe(false)
    expect((await viewSkill({ ...ref, skill: id, projectId: "other", skillIds: [id] })).ok).toBe(
      false
    )
    expect(await resolveAgentSkills({ ...scope, projectId: "other", skillIds: [id] })).toEqual([])
    expect((await request("?projectId=other")).status).toBe(404)
    expect((await update(id, { instructions: "已编辑" })).status).toBe(200)
    expect((await viewSkill({ ...target, path: "SKILL.md" })).content).toBe("已编辑")
  })

  it("protects package policy even when the form requests automatic use", async () => {
    const archive = zipSync({
      "sample/SKILL.md": strToU8("---\nname: Quiet\n---\n只可手动"),
      "sample/agents/openai.yaml": strToU8("policy:\n  allow_implicit_invocation: false"),
    })
    const { id, skill } = await upload(new File([archive], "quiet.zip"))
    expect(skill.manualOnlyLocked).toBe(true)
    expect((await update(id, { manualOnly: false })).status).toBe(400)
    expect((await discoverSkills({ ...scope, message: "Quiet" })).catalog).not.toContain(id)
    expect((await viewSkill({ ...scope, skill: id })).ok).toBe(false)
    expect((await viewSkill({ ...scope, skill: id, skillIds: [id] })).content).toBe("只可手动")
    const optional = await upload(new File(["手动一次"], "one.txt"), true)
    expect(optional.skill.manualOnly).toBe(true)
    expect((await update(optional.id, { manualOnly: false })).status).toBe(200)
  })

  it.each([
    ["zip", "old/agents/openai.yaml", "policy:\n  allow_implicit_invocation: false"],
    ["json", "old.json", '{"disable-model-invocation":true,"instructions":"原文件"}'],
  ])("keeps opt-outs in pre-upgrade %s skills", async (format, path, content) => {
    const id = crypto.randomUUID()
    const createdAt = new Date()
    const manifest = JSON.stringify({
      entry: format === "zip" ? "old/SKILL.md" : "SKILL.md",
      files: [{ path, encoding: "utf8" }],
    })
    await testDb.insert(aiSkill).values({
      id,
      ...scope,
      manifest,
      name: format,
      sourceName: format === "zip" ? "old.zip" : path,
      sourceFormat: format,
      instructions: "保留的旧设置",
      createdAt,
      updatedAt: createdAt,
    })
    await testDb.insert(aiSkillFile).values({
      id: crypto.randomUUID(),
      skillId: id,
      path,
      content,
      size: content.length,
      encoding: "utf8",
      createdAt,
    })
    expect((await list()).find((skill) => skill.id === id)?.manualOnlyLocked).toBe(true)
    expect((await update(id, { manualOnly: false })).status).toBe(400)
    expect((await viewSkill({ ...scope, skill: id })).ok).toBe(false)
    const opened = await viewSkill({ ...scope, skill: id, skillIds: [id] })
    expect(opened.content).toBe("保留的旧设置")
    expect(opened.paths).toEqual([])
  })

  it("keeps long imported instructions editable and bounded when selected", async () => {
    const { id } = await upload(new File(["长".repeat(12_050)], "long.md"))
    expect((await update(id, { name: "长指令" })).status).toBe(200)
    const [rendered] = await resolveAgentSkills({ ...scope, skillIds: [id] })
    expect(rendered).toContain("offset=12000")
    expect((await viewSkill({ ...scope, skill: id, offset: 12_000 })).content).toBe("长".repeat(50))
  })
})

describe("skill package validation", () => {
  it.each([
    ["sample.md", "\uFEFF---\nname: Sample\ndisable-model-invocation: true\n---\n正文"],
    ["sample.json", '{"instructions":"正文","disable-model-invocation":true}'],
    ["sample.yml", "prompt: 正文\npolicy:\n  allow_implicit_invocation: false"],
    ["sample.yaml", "instructions: 正文\nallow_implicit_invocation: 'false'"],
  ])("honors manual-only metadata in %s", async (name, body) => {
    const imported = await parseSkillPackage(new File([body], name))
    expect(imported.manifest.manualOnlyLocked).toBe(true)
    expect(imported.instructions).toBe("正文")
  })

  it("rejects malformed policy, malformed UTF-8, ambiguous entry files and inflated content", async () => {
    const bad = [
      new File(["---\ndisable-model-invocation: [\n---\n正文"], "bad.md"),
      new File([new Uint8Array([0xff, 0xfe])], "bad.txt"),
      new File([zipSync({ "not-skill.md": strToU8("wrong") })], "bad.zip"),
      new File([zipSync({ "a/SKILL.md": strToU8("a"), "b/SKILL.md": strToU8("b") })], "bad.zip"),
      new File(
        [zipSync({ "SKILL.md": strToU8("a"), "x\\..\\other.txt": strToU8("b") })],
        "bad.zip"
      ),
      new File(
        [zipSync({ "SKILL.md": strToU8("a"), "big.txt": new Uint8Array(4 * 1024 * 1024 + 1) })],
        "large.skill"
      ),
    ]
    for (const file of bad) {
      await expect(parseSkillPackage(file)).rejects.toThrow()
    }
  })

  it("supports old nested package paths without exposing scripts or other folders", () => {
    const paths = skillResourcePaths({
      entry: "foo/SKILL.md",
      files: ["foo/SKILL.md", "foo/references/one.md", "foo/run.js", "bar/two.md"].map((path) => ({
        path,
        encoding: "utf8",
      })),
    })
    expect([...paths]).toEqual([["references/one.md", "foo/references/one.md"]])
  })
})
