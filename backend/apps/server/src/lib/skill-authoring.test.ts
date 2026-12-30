import { describe, expect, it } from "vitest"
import { skillAuthoringRequest, skillDocumentExport } from "./skill-authoring"

describe("book skill authoring intent", () => {
  it.each([
    "请帮我编写一个写作技能，要求举例说明如何检查潮位，自动保存到本书技能库。",
    "帮我写个用于检查用词的 Skill",
    "帮我搞一个热词库 skill",
    "帮我建一个热词采集技能",
    "请帮我写一份查重技能，要求将结果保存到素材库",
    "请提交到本书技能库，不要写到小说资料里",
    "给我生成一个定期整理笑话的技能",
    "帮我编写一个把结果保存到素材库的技能",
    "帮我编写一个如何核对引用的技能",
    "帮我做个收集热点的技能，别动正文",
    "帮我修改热点采集技能，增加例子",
    "帮我把热点采集技能加一条规则",
    "Please write a SKILL.md for research",
    "请创建一个名叫写作方法的技能，要求举例说明",
  ])("authoring %s", (input) => {
    expect(skillAuthoringRequest(input)).toBe(true)
  })
  it.each([
    "把潮汐技能另存为普通文件",
    "在小说资料里写一份技能说明",
    "帮我备份这个 SKILL.md 文件",
  ])("allows a deliberate export %s", (input) => {
    expect(skillDocumentExport(input)).toBe(true)
    expect(skillAuthoringRequest(input)).toBe(false)
  })
  it.each([
    "不要创建技能，只讨论一下",
    "如何编写一个技能？",
    "你能编写技能吗？",
    "写作技能如何使用？",
    "用旧技能写第一章",
    "用我现有的写作技能续写第一章",
    "使用写作技能续写",
    "用编写大纲技能给我做准备",
    "帮我检查这个技能",
    "帮我写一个技能，但先不要保存",
    "how to write a skill?",
    "use the write outline skill",
  ])("no write permission for %s", (input) => {
    expect(skillAuthoringRequest(input)).toBe(false)
  })
})
