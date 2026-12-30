import { type AgentLibrary, fold, ToolProblem } from "./agent-library"

const skillName = /^(?:技能|skill)[-_:：—\s]/iu
const skillHeading = /^#{1,2}[ \t]*(?:技能|skill)[-_:：—\s]/iu
const purpose = /^[ \t]*#{1,6}[ \t]*(?:用途|适用场景|功能说明|purpose)\s*(?:[:：]|$)/imu
const trigger =
  /^[ \t]*#{1,6}[ \t]*(?:触发方式|触发条件|触发词|调用方式|triggers?|when to use)\s*(?:[:：]|$)/imu
const inWorld =
  /武功|武学|功法|武技|招式|轻功|法术|真气|内力|灵力|法力值|冷却时间|技能伤害|技能等级/u
const agentInstructions =
  /触发词|自动调用|作者(?:输入|说|要求)|用户(?:输入|说|要求)|采集流程|skill_save/iu
const packageName = /^skill\.md$/iu
const frontmatter = /^---[ \t]*\r?\n([\s\S]*?)^---[ \t]*\r?$/mu
const nameField = /^name[ \t]*:/imu
const descriptionField = /^description[ \t]*:/imu

function isDefinition(title: string, text: string) {
  const manifest = packageName.test(title)
  if (manifest && text.startsWith("---")) {
    const header = frontmatter.exec(text.slice(0, 32_768))?.[1] ?? ""
    if (nameField.test(header) && descriptionField.test(header)) {
      return true
    }
  }
  // A name alone is ambiguous in fiction. Require an actual instruction structure.
  const declared = manifest || skillName.test(title) || skillHeading.test(text)
  if (!(declared && purpose.test(text) && trigger.test(text))) {
    return false
  }
  return !inWorld.test(text) || agentInstructions.test(text)
}

const reference =
  /[《「【[]([^》」】\]\r\n]{1,140})[》」】\]]|(?:小说资料|素材库)\/([^/\r\n]{1,120}?\.md)/giu

function linksToBlockedDocument(library: AgentLibrary, text: string) {
  if (!library.blockedSkillTitles) {
    return false
  }
  for (const match of text.matchAll(reference)) {
    const name = (match[1] ?? match[2]).split("/").at(-1) ?? ""
    if (library.blockedSkillTitles.has(fold(name))) {
      return true
    }
  }
  return false
}

export function guardSkillDocument(library: AgentLibrary, title: string, content: string) {
  if (library.skillDocumentExport) {
    return
  }
  const definition = isDefinition(title, content.trimStart())
  if (definition) {
    // Only remember names rejected during this run. Other indexes remain writable.
    library.blockedSkillTitles ??= new Set()
    library.blockedSkillTitles.add(fold(title))
  } else if (!linksToBlockedDocument(library, content)) {
    return
  }
  library.skillDocumentBlocked = true
  const reason = definition
    ? "普通资料和素材无法将技能保存到技能库。"
    : "此处引用的技能文件在本轮没有保存。"
  throw new ToolProblem(
    `本步未写入。${reason}请在获得授权后使用 skill_save，未授权时请作者选择「编写技能」。`
  )
}
