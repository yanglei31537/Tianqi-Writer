import { and, eq } from "drizzle-orm"
import { db } from "../db"
import { aiSkill, aiSkillFile } from "../db/schema"
import {
  type AgentSkillDefinition,
  BUILT_IN_SKILLS,
  listAgentSkills,
  skillResourcePaths,
  skillScope,
  skillTextPage,
  storedSkillManifest,
} from "./agent-context"
import { legacyPolicyPath, manualOnlyLocked, safeSkillPath } from "./skill-package"

interface SkillScope {
  auto?: boolean
  projectId?: string
  skillIds?: string[]
  userId: string
}

interface SkillSummary {
  description: string
  id: string
  name: string
}

interface SkillView {
  content?: string
  error?: string
  id?: string
  name?: string
  nextOffset?: number
  ok: boolean
  paths?: string[]
  skills?: SkillSummary[]
}

const AUTO_OFF =
  /(?:不要|不用|别|禁用|关闭|不需要|不)(?:自动)?(?:启用|调用|加载|用|使用|匹配)?(?:任何|所有)?\s*(?:技能|skills?)|\b(?:no|without|disable|do not use|don't use|don't load|do not load) (?:any |automatic )?skills?\b/iu
const DIRECT_REQUEST = /(?:使用|调用|启用|请用|按|套用|切换到|选择|加载)\s*[《“「"']?$/u
const NEGATIVE =
  /(?:不要|别|禁止|不用|不必|不再|无需|停止)(?:自动)?(?:使用|调用|启用|加载)?\s*[《“「"']?$/u
const DEVICE_HOTSPOT = /(?:手机|共享|个人|连接|无线|wifi|wi-fi)\s*热点/u
const HOT =
  /热点|热榜|热搜|流行话题|热门(?:话题|事件|新闻)|\b(?:trends?|trending|viral|hot topics?)\b/u
const HOT_TASK =
  /收集|整理|更新|采集|热榜|热搜|文库|入库|素材|今天|今日|本周|近期|最新|爬取|搜索|搜集|检索|抓取|查找|搜一下|\b(?:collect|gather|update|refresh|search|find|news|today|library|latest|weekly)\b/u
const BUILTIN_INTENTS: Record<string, RegExp> = {
  "builtin:summarize":
    /(?:写|生成|整理|提炼|做)(?:个|一份|一段)?章节摘要|\bsummarize (?:the|this) chapter\b/u,
  "builtin:outline": /(?:做|列|写|生成|帮我|请)(?:个|一份|一下)?章节规划/u,
  "builtin:humanize":
    /去(?:除|掉)?\s*ai\s*(?:味|感|痕迹)|\bhumanize (?:this|the) (?:text|chapter|passage)\b/u,
  "builtin:continue":
    /(?:请|帮我|直接|接着|继续|正文|^)\s*续写|\bcontinue (?:this|the) (?:chapter|story)\b/u,
  "builtin:continuity":
    /(?:检查|核对|排查).{0,12}(?:一致性|设定冲突|前后矛盾)|\bcontinuity check\b/u,
  "builtin:naming":
    /(?:帮|给|为).{0,12}(?:取|起)(?:个|几个)?名[字称]?|\b(?:suggest|generate) (?:character |place )?names\b/u,
  "builtin:brainstorm": /头脑风暴|脑暴|\bbrainstorm\b/u,
}
const TOKEN_PATTERN = /\p{Script=Han}+|[a-z0-9]+/gu
const CJK = /\p{Script=Han}/u
const COMMON_WORDS = new Set(
  `需要 今天 今日 本周 最新 更新 帮我 请你 一下 整理 使用 人名 写作 正文 章节 作品 小说 素材 文库 工具 用户 适合 用于 技能 自定
定义 根据 要求 资料 进行 生成 收集 内容 当前 这个 这段 故事 人物 已经 相关 通过 描述 检查 and can for the that
about from our with without your you this new use using custom skill skills
today latest please help update story chapter book author write writing
create generate text fiction novel content material collect
check`.split(/\s+/u)
)
const EXPLICIT = /[$@/]/gu
const WORD_CHAR = /[a-z0-9_-]/u
const BAD_PREFIX = /[a-z0-9_./:@$-]/u
const WHITESPACE = /\s+/gu
const MAX_SELECTED = 8
const MAX_CATALOG = 4000

function normalized(text: string) {
  return text.normalize("NFKC").toLowerCase().replace(WHITESPACE, " ").trim()
}

function keywords(text: string) {
  const tokens = new Set<string>()
  for (const word of text.match(TOKEN_PATTERN) || []) {
    if (CJK.test(word)) {
      for (let i = 0; i < word.length - 1; i++) {
        tokens.add(word.slice(i, i + 2))
      }
    } else if (word.length >= 3) {
      tokens.add(word)
    }
  }
  for (const word of COMMON_WORDS) {
    tokens.delete(word)
  }
  return tokens
}

function exactPhrase(text: string, phrase: string) {
  if (!phrase) {
    return false
  }
  const start = text.indexOf(phrase)
  if (start < 0) {
    return false
  }
  return !(
    (WORD_CHAR.test(phrase[0]) && WORD_CHAR.test(text[start - 1] || "")) ||
    (WORD_CHAR.test(phrase.at(-1) || "") && WORD_CHAR.test(text[start + phrase.length] || ""))
  )
}

function priority(skill: AgentSkillDefinition) {
  if (skill.builtIn) {
    return 0
  }
  return skill.projectId ? 2 : 1
}

function preferred(skills: AgentSkillDefinition[]) {
  return skills.sort((left, right) => priority(right) - priority(left))
}

function requestedByName(text: string, skills: AgentSkillDefinition[]) {
  const mentions = new Set<string>()
  const longestFirst = skills
    .map(({ id, name }) => ({ id, label: normalized(name) }))
    .sort((a, b) => b.label.length - a.label.length)
  for (const marker of text.matchAll(EXPLICIT)) {
    if (
      BAD_PREFIX.test(text[marker.index - 1] || "") ||
      NEGATIVE.test(text.slice(0, marker.index))
    ) {
      continue
    }
    const rest = text.slice(marker.index + 1, marker.index + 85).trimStart()
    const match = longestFirst.find(
      ({ label }) => rest.startsWith(label) && exactPhrase(rest, label)
    )
    if (match) {
      mentions.add(match.id)
    }
    if (mentions.size === MAX_SELECTED) {
      break
    }
  }
  return [...mentions]
}

function overlaps(input: Set<string>, label: string) {
  return [...keywords(label)].filter((term) => input.has(term)).length
}

function keywordConfidence(terms: Set<string>, name: string, details: string) {
  const nameScore = overlaps(terms, name)
  const total = overlaps(terms, details)
  if ((nameScore && total >= 2) || total >= 3) {
    return 78 + Math.min(10, total + nameScore)
  }
  return 0
}

// Match metadata only. Similarity of broad words such as “章节” or “小说”
// is insufficient to add instructions to a prompt.
function confidence(skill: AgentSkillDefinition, text: string, terms: Set<string>) {
  const name = normalized(skill.name)
  const beforeName = text.slice(0, text.indexOf(name))
  if (text.includes(name) && NEGATIVE.test(beforeName)) {
    return 0
  }
  const triggers = (skill.triggers || []).map(normalized)
  if (triggers.some((phrase) => phrase.length >= 2 && exactPhrase(text, phrase))) {
    return 95
  }
  if (name.length >= 2 && !COMMON_WORDS.has(name) && exactPhrase(text, name)) {
    if (!skill.builtIn) {
      return 100
    }
    if (text === name || DIRECT_REQUEST.test(beforeName)) {
      return 75
    }
  }
  const details = [name, normalized(skill.description), ...triggers].join(" ")
  if (HOT.test(text) && !DEVICE_HOTSPOT.test(text) && HOT_TASK.test(text) && HOT.test(details)) {
    return skill.builtIn ? 70 : 90
  }
  if (skill.builtIn) {
    return BUILTIN_INTENTS[skill.id]?.test(text) ? 65 : 0
  }
  return keywordConfidence(terms, name, details)
}

function summary(skill: AgentSkillDefinition): SkillSummary {
  return {
    id: skill.id,
    name: skill.name,
    description: skill.description.slice(0, 180).toWellFormed(),
  }
}

function catalogFor(skills: AgentSkillDefinition[]) {
  let result = ""
  for (const skill of skills) {
    const row = JSON.stringify(summary(skill))
    if (result.length + row.length + 1 > MAX_CATALOG) {
      break
    }
    result += `${row}\n`
  }
  return result.trim()
}

const SKIP_ALL =
  /(?:不要|不用|别|禁用|关闭|不需要|不)(?:启用|调用|加载|用|使用)?(?:任何|所有)?\s*(?:技能|skills?)|\b(?:no|without|disable|do not use|don't use|don't load|do not load) (?:any )?skills?\b/iu
export function skipAllSkills(message: string) {
  return SKIP_ALL.test(normalized(message))
}

export async function localSkillCommand(userId: string, projectId: string, name?: string) {
  const available = preferred(await listAgentSkills(userId, projectId, { metadataOnly: true }))
  const match = name ? available.find((s) => normalized(s.name) === normalized(name)) : undefined
  return { ids: available.map((s) => s.id), selected: match?.id }
}

export function shouldAutoLoad(message: string) {
  return !AUTO_OFF.test(normalized(message))
}

export async function discoverSkills(options: SkillScope & { message: string }) {
  const text = normalized(options.message.slice(0, 6000))
  const skills = preferred(
    await listAgentSkills(options.userId, options.projectId, { metadataOnly: true })
  )
  const byId = new Map(skills.map((skill) => [skill.id, skill]))
  const auto = options.auto !== false && shouldAutoLoad(options.message)
  const named = auto ? requestedByName(text, skills) : []
  const ids = new Set([...(options.skillIds || []), ...named])
  const selectedIds = [...ids].filter((id) => byId.has(id)).slice(0, MAX_SELECTED)
  const terms = keywords(text)
  const ranked = auto
    ? skills
        .filter((skill) => !(skill.manualOnly || ids.has(skill.id)))
        .map((skill) => ({ skill, score: confidence(skill, text, terms) }))
        .sort((left, right) => right.score - left.score)
    : []
  // Explicit choices take precedence. Offer the remaining metadata for
  // on-demand use, but auto-load at most one high-confidence match.
  if (!selectedIds.length && ranked[0]?.score) {
    selectedIds.push(ranked[0].skill.id)
  }
  const selectedNames = selectedIds.map((id) => byId.get(id)?.name || "")
  const remaining = ranked
    .map((item) => item.skill)
    .filter((skill) => !(selectedIds.includes(skill.id) || selectedNames.includes(skill.name)))
  return { selectedIds, selectedNames, catalog: catalogFor(remaining) }
}

function listPage(skills: AgentSkillDefinition[], query: string, offset: number): SkillView {
  const matching = query
    ? skills.filter((skill) =>
        normalized(
          [skill.id, skill.name, skill.description, ...(skill.triggers || [])].join(" ")
        ).includes(query)
      )
    : skills
  const next = offset + 20
  return {
    ok: true,
    skills: matching.slice(offset, next).map(summary),
    ...(next < matching.length ? { nextOffset: next } : {}),
  }
}

const missingSkill: SkillView = { ok: false, error: "没有找到可用的技能，请核对名称或编号。" }
const missingFile: SkillView = {
  ok: false,
  error: "请选择这个技能列出的相对路径，只可读取文本参考文件。",
}

async function readSkill(
  options: SkillScope,
  skill: AgentSkillDefinition,
  path: string,
  offset: number
): Promise<SkillView> {
  const { id, name } = skill
  const main = path.toLowerCase() === "skill.md"
  if (skill.builtIn) {
    if (!main) {
      return missingFile
    }
    const instructions = BUILT_IN_SKILLS.find((item) => item.id === id)?.instructions || ""
    return { ok: true, id, name, paths: [], ...skillTextPage(instructions, offset) }
  }
  const row = await db
    .select({
      id: aiSkill.id,
      sourceFormat: aiSkill.sourceFormat,
      sourceName: aiSkill.sourceName,
      instructions: aiSkill.instructions,
      manifest: aiSkill.manifest,
    })
    .from(aiSkill)
    .where(and(skillScope(options.userId, options.projectId), eq(aiSkill.id, id)))
    .get()
  if (!row) {
    return missingSkill
  }
  const manifest = await storedSkillManifest(row)
  if (
    (manualOnlyLocked(manifest) || manifest.manualOnly === true) &&
    !options.skillIds?.includes(id)
  ) {
    return missingSkill
  }
  const resources = skillResourcePaths(
    manifest,
    legacyPolicyPath(manifest, row.sourceFormat, row.sourceName)
  )
  if (main) {
    return {
      ok: true,
      id,
      name,
      paths: [...resources.keys()].slice(0, 40),
      ...skillTextPage(row.instructions, offset),
    }
  }
  const stored = resources.get(path)
  if (!stored) {
    return missingFile
  }
  const file = await db
    .select({ content: aiSkillFile.content })
    .from(aiSkillFile)
    .where(
      and(
        eq(aiSkillFile.skillId, id),
        eq(aiSkillFile.path, stored),
        eq(aiSkillFile.encoding, "utf8")
      )
    )
    .get()
  return file ? { ok: true, id, name, ...skillTextPage(file.content, offset) } : missingFile
}

export async function viewSkill(
  options: SkillScope & {
    skill?: string
    query?: string
    path?: string
    offset?: number
  }
): Promise<SkillView> {
  const offset = options.offset ?? 0
  if (!Number.isSafeInteger(offset) || offset < 0) {
    return { ok: false, error: "请使用上次返回的下一页位置。" }
  }
  const available = await listAgentSkills(options.userId, options.projectId, { metadataOnly: true })
  const skills = preferred(
    available.filter(
      (skill) =>
        options.skillIds?.includes(skill.id) || (options.auto !== false && !skill.manualOnly)
    )
  )
  const target = normalized(options.skill || "")
  if (!target) {
    return options.path ? missingFile : listPage(skills, normalized(options.query || ""), offset)
  }
  const match =
    skills.find((skill) => normalized(skill.id) === target) ??
    skills.find((skill) => normalized(skill.name) === target)
  if (!match) {
    return missingSkill
  }
  const path = safeSkillPath(options.path || "SKILL.md")
  return path ? readSkill(options, match, path, offset) : missingFile
}
