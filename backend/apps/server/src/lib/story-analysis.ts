import { htmlToPlainText } from "./distillation"

const JSON_FENCE_PATTERN = /^```(?:json)?\s*|\s*```$/gi
const VALID_CATEGORIES = new Set([
  "foreshadowing",
  "character_state",
  "relationship",
  "timeline",
  "world_rule",
  "continuity_issue",
])
const VALID_STATUSES = new Set(["active", "resolved", "superseded", "warning"])

export interface AnalyzedStoryFact {
  category:
    | "foreshadowing"
    | "character_state"
    | "relationship"
    | "timeline"
    | "world_rule"
    | "continuity_issue"
  content: string
  evidence: string
  severity: number
  status: "active" | "resolved" | "superseded" | "warning"
  subject: string
}

export interface ChapterStoryAnalysis {
  facts: AnalyzedStoryFact[]
  summary: string
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function clean(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : ""
}

function parseObject(raw: string): Record<string, unknown> | null {
  const unfenced = raw.replace(JSON_FENCE_PATTERN, "").trim()
  const start = unfenced.indexOf("{")
  const end = unfenced.lastIndexOf("}")
  if (start < 0 || end <= start) {
    return null
  }
  try {
    return recordOf(JSON.parse(unfenced.slice(start, end + 1)))
  } catch {
    return null
  }
}

function sanitizeFact(value: unknown, issue = false): AnalyzedStoryFact | null {
  const record = recordOf(value)
  if (!record) {
    return null
  }
  const rawCategory = issue ? "continuity_issue" : clean(record.category, 40)
  const category = VALID_CATEGORIES.has(rawCategory)
    ? (rawCategory as AnalyzedStoryFact["category"])
    : null
  const subject = clean(record.subject, 160)
  const content = clean(record.content ?? record.description, 1600)
  if (!(category && subject && content)) {
    return null
  }
  const rawStatus = issue ? "warning" : clean(record.status, 30)
  let status: AnalyzedStoryFact["status"] = category === "continuity_issue" ? "warning" : "active"
  if (VALID_STATUSES.has(rawStatus)) {
    status = rawStatus as AnalyzedStoryFact["status"]
  }
  return {
    category,
    subject,
    content,
    status,
    severity: Math.max(1, Math.min(3, Math.round(Number(record.severity) || 1))),
    evidence: clean(record.evidence, 300),
  }
}

export function parseChapterStoryAnalysis(raw: string): ChapterStoryAnalysis | null {
  const record = parseObject(raw)
  if (!record) {
    return null
  }
  const facts = [
    ...(Array.isArray(record.facts) ? record.facts.map((item) => sanitizeFact(item)) : []),
    ...(Array.isArray(record.issues) ? record.issues.map((item) => sanitizeFact(item, true)) : []),
  ].filter((item): item is AnalyzedStoryFact => item !== null)
  const summary = clean(record.summary, 2200)
  return summary || facts.length > 0 ? { facts: facts.slice(0, 80), summary } : null
}

export function storyFactFingerprint(fact: AnalyzedStoryFact): string {
  const normalized = `${fact.category}|${fact.subject}|${fact.content}`
    .toLocaleLowerCase("zh-CN")
    .replace(/[\s\p{P}\p{S}]+/gu, "")
  let hash = 5381
  for (let index = 0; index < normalized.length; index += 1) {
    hash = (hash * 33 + normalized.charCodeAt(index)) % 2_147_483_647
  }
  return `${fact.category}:${hash.toString(36)}`
}

export function buildChapterAnalysisPrompt(options: {
  chapterContent: string
  chapterOrder: number
  chapterTitle: string
  knownFacts: Array<{
    category: string
    content: string
    status: string
    subject: string
  }>
  previousSummaries: Array<{ summary: string; title: string }>
  projectTitle: string
}): string {
  const known = options.knownFacts
    .slice(0, 120)
    .map((item) => `- [${item.category}/${item.status}] ${item.subject}：${item.content}`)
    .join("\n")
  const summaries = options.previousSummaries
    .slice(-40)
    .map((item) => `- ${item.title}：${item.summary}`)
    .join("\n")
  const content = htmlToPlainText(options.chapterContent).slice(0, 28_000)
  return `你是小说连续性编辑。请分析《${options.projectTitle}》第 ${options.chapterOrder} 章“${options.chapterTitle}”，更新故事事实，并找出与前文明确冲突的地方。

要求：
1. 只记录正文中明确出现、改变或兑现的信息，不要猜测。
2. 伏笔用 foreshadowing；人物即时状态用 character_state；关系变化用 relationship；时间顺序用 timeline；不可违背的设定用 world_rule。
3. 伏笔埋下时 status=active，明确兑现时 status=resolved；问题放 issues。
4. continuity_issue 只能用于有证据的冲突；拿不准时不要报错。
5. evidence 引用本章不超过 80 字的短句。
6. 只返回 JSON，不要 Markdown。

JSON 结构：
{
  "summary":"本章 150-400 字摘要",
  "facts":[{"category":"foreshadowing|character_state|relationship|timeline|world_rule","subject":"人物/物件/规则","content":"事实或状态","status":"active|resolved|superseded","severity":1,"evidence":"本章短句"}],
  "issues":[{"subject":"冲突对象","content":"具体矛盾及前后差异","severity":1,"evidence":"本章短句"}]
}

已有故事事实：
${known || "（暂无）"}

前文章节摘要：
${summaries || "（暂无）"}

本章正文：
${content}`
}
