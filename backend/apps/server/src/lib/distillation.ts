const BLOCK_TAG_PATTERN = /<\/?(?:p|div|h[1-6]|li|blockquote|pre|br|hr)[^>]*>/gi
const HTML_TAG_PATTERN = /<[^>]+>/g
const HTML_ENTITY_PATTERN = /&(#x?[0-9a-f]+|amp|lt|gt|quot|apos|nbsp);/gi
const MULTIPLE_SPACES_PATTERN = /[ \t]+/g
const MULTIPLE_NEWLINES_PATTERN = /\n{3,}/g
const JSON_FENCE_PATTERN = /^```(?:json)?\s*|\s*```$/gi
const NORMALIZE_NAME_PATTERN = /[\s\p{P}\p{S}]+/gu

const DEFAULT_CHUNK_CHARS = 14_000
const MIN_CHUNK_CHARS = 2000
const MAX_ENTITY_ITEMS = 40
const MAX_REPORT_ITEMS = 240
const VALID_LORE_TYPES = new Set([
  "core_rule",
  "history",
  "culture",
  "magic_system",
  "technology",
  "religion",
  "politics",
  "custom",
])

export type DistillationCategory =
  | "overview"
  | "characters"
  | "locations"
  | "lore"
  | "factions"
  | "events"

export interface DistilledEntity {
  aliases: string[]
  description: string
  details: string[]
  evidence: string[]
  name: string
  sourceChapterIds: string[]
  type?: string
}

export interface DistillationExtraction {
  characters: DistilledEntity[]
  contradictions: string[]
  events: DistilledEntity[]
  factions: DistilledEntity[]
  locations: DistilledEntity[]
  lore: DistilledEntity[]
  styleNotes: string[]
  summary: string
  themes: string[]
}

export interface ChapterDistillation extends DistillationExtraction {
  chapterId: string
  chapterTitle: string
  chunkCount: number
  chunkIndex: number
}

export interface ChapterDistillationSummary {
  chapterId: string
  chapterTitle: string
  summary: string
}

export interface NovelDistillationReport extends DistillationExtraction {
  chapterSummaries: ChapterDistillationSummary[]
  generatedAt: string
  openQuestions: string[]
  sourceChapterCount: number
  sourceChunkCount: number
  synthesisWarning?: string
}

export interface BookSynthesis {
  contradictions: string[]
  openQuestions: string[]
  styleNotes: string[]
  summary: string
  themes: string[]
}

function decodeHtmlEntity(_match: string, entity: string): string {
  const normalized = entity.toLowerCase()
  if (normalized.startsWith("#x")) {
    return String.fromCodePoint(Number.parseInt(normalized.slice(2), 16))
  }
  if (normalized.startsWith("#")) {
    return String.fromCodePoint(Number.parseInt(normalized.slice(1), 10))
  }
  const named: Record<string, string> = {
    amp: "&",
    apos: "'",
    gt: ">",
    lt: "<",
    nbsp: " ",
    quot: '"',
  }
  return named[normalized] ?? _match
}

export function htmlToPlainText(html: string | null | undefined): string {
  if (!html) {
    return ""
  }
  return html
    .replace(BLOCK_TAG_PATTERN, "\n")
    .replace(HTML_TAG_PATTERN, "")
    .replace(HTML_ENTITY_PATTERN, decodeHtmlEntity)
    .replace(/\r\n?/g, "\n")
    .replace(MULTIPLE_SPACES_PATTERN, " ")
    .replace(MULTIPLE_NEWLINES_PATTERN, "\n\n")
    .trim()
}

function findNaturalBreak(text: string, start: number, target: number): number {
  const minimum = start + Math.floor((target - start) * 0.65)
  for (let index = target; index > minimum; index -= 1) {
    const char = text[index]
    if (char === "\n" || "。！？!?；;".includes(char)) {
      return index + 1
    }
  }
  return target
}

export function splitNovelText(text: string, maxChars = DEFAULT_CHUNK_CHARS): string[] {
  const normalized = text.trim()
  if (!normalized) {
    return []
  }

  const limit = Math.max(MIN_CHUNK_CHARS, maxChars)
  const chunks: string[] = []
  let start = 0

  while (start < normalized.length) {
    const target = Math.min(start + limit, normalized.length)
    const end = target === normalized.length ? target : findNaturalBreak(normalized, start, target)
    const chunk = normalized.slice(start, end).trim()
    if (chunk) {
      chunks.push(chunk)
    }
    start = end
  }

  return chunks
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function cleanString(value: unknown, maxLength: number): string {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : ""
}

function uniqueStrings(values: unknown, maxItems = 20, maxLength = 240): string[] {
  if (!Array.isArray(values)) {
    return []
  }
  const seen = new Set<string>()
  const result: string[] = []
  for (const value of values) {
    const text = cleanString(value, maxLength)
    const key = text.toLocaleLowerCase("zh-CN")
    if (text && !seen.has(key)) {
      seen.add(key)
      result.push(text)
    }
    if (result.length >= maxItems) {
      break
    }
  }
  return result
}

function entityDetails(record: Record<string, unknown>): string[] {
  const explicit = uniqueStrings(record.details, 12, 300)
  const fields = ["role", "traits", "goals", "relationships", "significance"]
  for (const field of fields) {
    const value = record[field]
    if (typeof value === "string" && value.trim()) {
      explicit.push(`${field}: ${value.trim().slice(0, 300)}`)
    } else if (Array.isArray(value)) {
      for (const item of uniqueStrings(value, 6, 200)) {
        explicit.push(`${field}: ${item}`)
      }
    }
  }
  return uniqueStrings(explicit, 16, 320)
}

function sanitizeEntity(value: unknown, chapterId = ""): DistilledEntity | null {
  const record = asRecord(value)
  if (!record) {
    return null
  }
  const name = cleanString(record.name ?? record.title, 160)
  const description = cleanString(record.description, 1600)
  if (!(name && description)) {
    return null
  }
  const rawType = cleanString(record.type, 40)
  const type = rawType && VALID_LORE_TYPES.has(rawType) ? rawType : undefined
  return {
    aliases: uniqueStrings(record.aliases, 12, 100),
    description,
    details: entityDetails(record),
    evidence: uniqueStrings(record.evidence, 4, 160),
    name,
    sourceChapterIds: chapterId ? [chapterId] : uniqueStrings(record.sourceChapterIds, 40, 80),
    ...(type ? { type } : {}),
  }
}

function sanitizeEntities(values: unknown, chapterId = ""): DistilledEntity[] {
  if (!Array.isArray(values)) {
    return []
  }
  return values
    .slice(0, MAX_ENTITY_ITEMS)
    .map((value) => sanitizeEntity(value, chapterId))
    .filter((value): value is DistilledEntity => value !== null)
}

function parseJsonObject(raw: string): Record<string, unknown> | null {
  const unfenced = raw.replace(JSON_FENCE_PATTERN, "").trim()
  const start = unfenced.indexOf("{")
  const end = unfenced.lastIndexOf("}")
  if (start < 0 || end <= start) {
    return null
  }
  try {
    return asRecord(JSON.parse(unfenced.slice(start, end + 1)))
  } catch {
    return null
  }
}

function extractionFromRecord(
  record: Record<string, unknown>,
  chapterId = ""
): DistillationExtraction {
  return {
    characters: sanitizeEntities(record.characters, chapterId),
    contradictions: uniqueStrings(record.contradictions, 20, 500),
    events: sanitizeEntities(record.events, chapterId),
    factions: sanitizeEntities(record.factions, chapterId),
    locations: sanitizeEntities(record.locations, chapterId),
    lore: sanitizeEntities(record.lore, chapterId),
    styleNotes: uniqueStrings(record.styleNotes, 20, 400),
    summary: cleanString(record.summary, 2200),
    themes: uniqueStrings(record.themes, 20, 240),
  }
}

export function parseDistillationResponse(raw: string): DistillationExtraction | null {
  const record = parseJsonObject(raw)
  if (!record) {
    return null
  }
  const parsed = extractionFromRecord(record)
  const findingCount =
    parsed.characters.length +
    parsed.locations.length +
    parsed.lore.length +
    parsed.factions.length +
    parsed.events.length
  return parsed.summary || findingCount > 0 ? parsed : null
}

export function normalizeChapterDistillation(value: unknown): ChapterDistillation | null {
  const record = asRecord(value)
  if (!record) {
    return null
  }
  const chapterId = cleanString(record.chapterId, 80)
  const chapterTitle = cleanString(record.chapterTitle, 200)
  const chunkIndex = Number(record.chunkIndex)
  const chunkCount = Number(record.chunkCount)
  if (
    !(chapterId && chapterTitle && Number.isInteger(chunkIndex) && Number.isInteger(chunkCount))
  ) {
    return null
  }
  return {
    ...extractionFromRecord(record, chapterId),
    chapterId,
    chapterTitle,
    chunkCount: Math.max(1, Math.min(500, chunkCount)),
    chunkIndex: Math.max(0, Math.min(499, chunkIndex)),
  }
}

export function normalizeEntityName(name: string): string {
  return name.toLocaleLowerCase("zh-CN").replace(NORMALIZE_NAME_PATTERN, "")
}

function mergeDescription(current: string, incoming: string): string {
  if (!incoming || current.includes(incoming)) {
    return current
  }
  if (!current || incoming.includes(current)) {
    return incoming.slice(0, 2400)
  }
  return `${current}\n${incoming}`.slice(0, 2400)
}

function mergeEntity(target: DistilledEntity, incoming: DistilledEntity): void {
  target.description = mergeDescription(target.description, incoming.description)
  target.aliases = uniqueStrings([...target.aliases, ...incoming.aliases], 20, 100)
  target.details = uniqueStrings([...target.details, ...incoming.details], 24, 320)
  target.evidence = uniqueStrings([...target.evidence, ...incoming.evidence], 12, 160)
  target.sourceChapterIds = uniqueStrings(
    [...target.sourceChapterIds, ...incoming.sourceChapterIds],
    80,
    80
  )
  target.type = target.type ?? incoming.type
}

function entityKeys(entity: DistilledEntity): Set<string> {
  return new Set(
    [entity.name, ...entity.aliases].map(normalizeEntityName).filter((value) => value.length > 0)
  )
}

function mergeEntityLists(lists: DistilledEntity[][]): DistilledEntity[] {
  const merged: DistilledEntity[] = []
  for (const entity of lists.flat()) {
    const incomingKeys = entityKeys(entity)
    const existing = merged.find((candidate) => {
      const candidateKeys = entityKeys(candidate)
      return [...incomingKeys].some((key) => candidateKeys.has(key))
    })
    if (existing) {
      mergeEntity(existing, entity)
    } else {
      merged.push({
        ...entity,
        aliases: [...entity.aliases],
        details: [...entity.details],
        evidence: [...entity.evidence],
        sourceChapterIds: [...entity.sourceChapterIds],
      })
    }
    if (merged.length >= MAX_REPORT_ITEMS) {
      break
    }
  }
  return merged
}

function mergeChapterSummaries(results: ChapterDistillation[]): ChapterDistillationSummary[] {
  const grouped = new Map<string, ChapterDistillationSummary>()
  for (const result of results) {
    const existing = grouped.get(result.chapterId)
    if (existing) {
      existing.summary = mergeDescription(existing.summary, result.summary).slice(0, 2200)
    } else {
      grouped.set(result.chapterId, {
        chapterId: result.chapterId,
        chapterTitle: result.chapterTitle,
        summary: result.summary,
      })
    }
  }
  return [...grouped.values()]
}

export function mergeChapterDistillations(results: ChapterDistillation[]): NovelDistillationReport {
  const chapterSummaries = mergeChapterSummaries(results)
  return {
    chapterSummaries,
    characters: mergeEntityLists(results.map((result) => result.characters)),
    contradictions: uniqueStrings(
      results.flatMap((result) => result.contradictions),
      80,
      500
    ),
    events: mergeEntityLists(results.map((result) => result.events)),
    factions: mergeEntityLists(results.map((result) => result.factions)),
    generatedAt: new Date().toISOString(),
    locations: mergeEntityLists(results.map((result) => result.locations)),
    lore: mergeEntityLists(results.map((result) => result.lore)),
    openQuestions: [],
    sourceChapterCount: chapterSummaries.length,
    sourceChunkCount: results.length,
    styleNotes: uniqueStrings(
      results.flatMap((result) => result.styleNotes),
      60,
      400
    ),
    summary: chapterSummaries
      .map((chapter) => `【${chapter.chapterTitle}】${chapter.summary}`)
      .join("\n")
      .slice(0, 12_000),
    themes: uniqueStrings(
      results.flatMap((result) => result.themes),
      60,
      240
    ),
  }
}

export function buildDistillationPrompt(options: {
  chapterTitle: string
  chunkCount: number
  chunkIndex: number
  genre: string | null
  projectTitle: string
  text: string
}): string {
  return `请从下面的小说正文中提取可核验的创作资料。这是《${options.projectTitle}》${
    options.genre ? `（${options.genre}）` : ""
  }的“${options.chapterTitle}”，片段 ${options.chunkIndex + 1}/${options.chunkCount}。

规则：
1. 只提取正文明确出现或能够直接推出的信息，不用模型常识补写。
2. 人物别名放入 aliases；同一个对象不要重复创建。
3. evidence 必须是正文中的简短原句或短语，每条不超过 60 字。
4. description、details 和 summary 使用简体中文；没有内容的数组返回 []。
5. 世界观 type 只能是 core_rule、history、culture、magic_system、technology、religion、politics、custom 之一。
6. 只返回一个 JSON 对象，不要 Markdown 代码块或说明文字。

JSON 结构：
{
  "summary": "本片段发生了什么，150-400字",
  "characters": [{"name":"", "aliases":[], "description":"", "role":"", "traits":[], "goals":[], "relationships":[], "evidence":[]}],
  "locations": [{"name":"", "aliases":[], "description":"", "details":[], "evidence":[]}],
  "lore": [{"name":"设定名称", "type":"custom", "description":"规则、历史、文化、能力体系等", "details":[], "evidence":[]}],
  "factions": [{"name":"", "aliases":[], "description":"", "details":[], "evidence":[]}],
  "events": [{"name":"事件标题", "description":"事件、因果和影响", "details":[], "evidence":[]}],
  "themes": ["主题或母题"],
  "styleNotes": ["叙事视角、语气、句式、节奏等可观察特征"],
  "contradictions": ["仅记录片段内部明确存在的矛盾或待核对点"]
}

正文：
${options.text}`
}

export function buildSynthesisPrompt(report: NovelDistillationReport): string {
  const lines = [
    "请根据下面按章节抽取的小说资料，完成全书级归纳。不要虚构，无法确定的内容放入 openQuestions。只返回 JSON 对象。",
    '结构：{"summary":"500-1000字全书梗概","themes":["主题及其体现"],"styleNotes":["文风特征及依据"],"contradictions":["跨章节矛盾"],"openQuestions":["仍需作者确认的问题"]}',
    "",
    "章节摘要：",
  ]
  for (const chapter of report.chapterSummaries) {
    lines.push(`- ${chapter.chapterTitle}：${chapter.summary.slice(0, 500)}`)
  }
  lines.push("", `主要人物：${report.characters.map((item) => item.name).join("、")}`)
  lines.push(`地点：${report.locations.map((item) => item.name).join("、")}`)
  lines.push(`世界观：${report.lore.map((item) => `${item.name}：${item.description}`).join("；")}`)
  lines.push(`势力：${report.factions.map((item) => item.name).join("、")}`)
  lines.push(`事件：${report.events.map((item) => item.name).join(" → ")}`)
  lines.push(`候选主题：${report.themes.join("；")}`)
  lines.push(`候选文风：${report.styleNotes.join("；")}`)
  return lines.join("\n").slice(0, 30_000)
}

export function parseBookSynthesis(raw: string): BookSynthesis | null {
  const record = parseJsonObject(raw)
  if (!record) {
    return null
  }
  const summary = cleanString(record.summary, 8000)
  if (!summary) {
    return null
  }
  return {
    contradictions: uniqueStrings(record.contradictions, 60, 500),
    openQuestions: uniqueStrings(record.openQuestions, 60, 500),
    styleNotes: uniqueStrings(record.styleNotes, 40, 500),
    summary,
    themes: uniqueStrings(record.themes, 40, 400),
  }
}

export function applySynthesis(
  report: NovelDistillationReport,
  synthesis: BookSynthesis
): NovelDistillationReport {
  return {
    ...report,
    contradictions: synthesis.contradictions,
    openQuestions: synthesis.openQuestions,
    styleNotes: synthesis.styleNotes,
    summary: synthesis.summary,
    themes: synthesis.themes,
  }
}

export function normalizeNovelReport(value: unknown): NovelDistillationReport | null {
  const record = asRecord(value)
  if (!record) {
    return null
  }
  const extraction = extractionFromRecord(record)
  const chapterSummaries = Array.isArray(record.chapterSummaries)
    ? record.chapterSummaries
        .slice(0, MAX_REPORT_ITEMS)
        .map((item) => {
          const entry = asRecord(item)
          if (!entry) {
            return null
          }
          const chapterId = cleanString(entry.chapterId, 80)
          const chapterTitle = cleanString(entry.chapterTitle, 200)
          const summary = cleanString(entry.summary, 2200)
          return chapterId && chapterTitle ? { chapterId, chapterTitle, summary } : null
        })
        .filter((item): item is ChapterDistillationSummary => item !== null)
    : []
  if (!(extraction.summary || chapterSummaries.length > 0)) {
    return null
  }
  return {
    ...extraction,
    chapterSummaries,
    generatedAt: cleanString(record.generatedAt, 80) || new Date().toISOString(),
    openQuestions: uniqueStrings(record.openQuestions, 60, 500),
    sourceChapterCount: chapterSummaries.length,
    sourceChunkCount: Math.max(0, Math.min(500, Number(record.sourceChunkCount) || 0)),
  }
}
