import { and, asc, eq } from "drizzle-orm"
import { type Context, Hono } from "hono"
import { db } from "../db"
import { chapter, character, location, lore, plotPoint, project, work } from "../db/schema"
import { chapterMetadataTimestamp } from "../lib/content-revisions"
import {
  applySynthesis,
  buildDistillationPrompt,
  buildSynthesisPrompt,
  type ChapterDistillation,
  type DistillationCategory,
  type DistilledEntity,
  htmlToPlainText,
  mergeChapterDistillations,
  type NovelDistillationReport,
  normalizeChapterDistillation,
  normalizeEntityName,
  normalizeNovelReport,
  parseBookSynthesis,
  parseDistillationResponse,
  splitNovelText,
} from "../lib/distillation"
import { requireAuth, verifyProjectAccess } from "../middleware/auth"
import { isCompletionFailure, runCompletionForUser } from "./ai"

interface Env {
  BETTER_AUTH_SECRET: string
  BETTER_AUTH_URL: string
  CORS_ORIGIN: string
  ENCRYPTION_KEY: string
}

interface Variables {
  activeOrganization: {
    id: string
    name: string
    slug: string
  } | null
  session: {
    id: string
    userId: string
  }
  user: {
    id: string
    email: string
    name: string
  }
}

type AppContext = Context<{ Bindings: Env; Variables: Variables }>

const DISTILLATION_SYSTEM_PROMPT = `你是严谨的中文小说知识抽取引擎。
你的任务是从给定正文中提取结构化事实，所有结论必须能够由正文证据支持。
不要补写正文不存在的背景，不要把猜测写成事实。只输出合法 JSON。`

const SYNTHESIS_SYSTEM_PROMPT = `你是中文小说总编与故事架构师。
请根据分章抽取结果生成全书级梗概、主题、文风、矛盾和待确认问题。
不得引入输入资料之外的事实，只输出合法 JSON。`

const ALL_CATEGORIES: DistillationCategory[] = [
  "overview",
  "characters",
  "locations",
  "lore",
  "factions",
  "events",
]
const MAX_RESULTS_PER_FINALIZE = 300

const distillationRouter = new Hono<{ Bindings: Env; Variables: Variables }>()

function requiredParam(c: AppContext, name: string): string {
  return c.req.param(name) ?? ""
}

async function loadChapter(projectId: string, chapterId: string) {
  return await db
    .select({
      content: chapter.content,
      id: chapter.id,
      order: chapter.order,
      title: chapter.title,
      wordCount: chapter.wordCount,
    })
    .from(chapter)
    .innerJoin(work, eq(chapter.workId, work.id))
    .where(and(eq(chapter.id, chapterId), eq(work.projectId, projectId)))
    .get()
}

function entityDescription(entity: DistilledEntity): string {
  if (entity.details.length === 0) {
    return entity.description
  }
  return `${entity.description}\n\n补充信息：\n${entity.details.map((item) => `- ${item}`).join("\n")}`
}

function entityMetadata(entity: DistilledEntity, category: string): string {
  return JSON.stringify({
    aliases: entity.aliases,
    category,
    evidence: entity.evidence,
    source: "novel_distillation",
    sourceChapterIds: entity.sourceChapterIds,
  })
}

function selectedCategories(value: unknown): Set<DistillationCategory> {
  if (!Array.isArray(value)) {
    return new Set(ALL_CATEGORIES)
  }
  return new Set(
    value.filter((item): item is DistillationCategory =>
      ALL_CATEGORIES.includes(item as DistillationCategory)
    )
  )
}

interface CollectedEntities<T> {
  skipped: number
  values: T[]
}

type LoreInsert = typeof lore.$inferInsert
type CharacterInsert = typeof character.$inferInsert
type LocationInsert = typeof location.$inferInsert
type PlotPointInsert = typeof plotPoint.$inferInsert

interface PreparedDistillation {
  characters: CharacterInsert[]
  events: PlotPointInsert[]
  locations: LocationInsert[]
  lore: LoreInsert[]
  skipped: number
}

function collectUniqueEntities<E extends DistilledEntity, T>(
  entities: E[],
  existingNames: Set<string>,
  build: (entity: E) => T
): CollectedEntities<T> {
  const values: T[] = []
  let skipped = 0
  for (const entity of entities) {
    const key = normalizeEntityName(entity.name)
    if (!key || existingNames.has(key)) {
      skipped += 1
    } else {
      existingNames.add(key)
      values.push(build(entity))
    }
  }
  return { skipped, values }
}

function prepareCharacters(
  report: NovelDistillationReport,
  include: Set<DistillationCategory>,
  existingNames: Set<string>,
  projectId: string,
  now: Date
): CollectedEntities<CharacterInsert> {
  if (!include.has("characters")) {
    return { skipped: 0, values: [] }
  }
  return collectUniqueEntities(report.characters, existingNames, (entity) => ({
    createdAt: now,
    description: entityDescription(entity),
    id: crypto.randomUUID(),
    metadata: entityMetadata(entity, "character"),
    name: entity.name,
    projectId,
    updatedAt: now,
  }))
}

function prepareLocations(
  report: NovelDistillationReport,
  include: Set<DistillationCategory>,
  existingNames: Set<string>,
  projectId: string,
  now: Date
): CollectedEntities<LocationInsert> {
  if (!include.has("locations")) {
    return { skipped: 0, values: [] }
  }
  return collectUniqueEntities(report.locations, existingNames, (entity) => ({
    createdAt: now,
    description: entityDescription(entity),
    id: crypto.randomUUID(),
    metadata: entityMetadata(entity, "location"),
    name: entity.name,
    projectId,
    updatedAt: now,
  }))
}

type LoreCandidate = DistilledEntity & { category: string; type: string }

function buildLoreCandidates(
  report: NovelDistillationReport,
  include: Set<DistillationCategory>
): LoreCandidate[] {
  const candidates: LoreCandidate[] = []
  if (include.has("overview")) {
    candidates.push({
      aliases: [],
      category: "overview",
      description: [
        report.summary,
        report.themes.length ? `主题：${report.themes.join("；")}` : "",
        report.styleNotes.length ? `文风：${report.styleNotes.join("；")}` : "",
        report.openQuestions.length ? `待确认：${report.openQuestions.join("；")}` : "",
      ]
        .filter(Boolean)
        .join("\n\n"),
      details: [],
      evidence: [],
      name: "全书蒸馏报告",
      sourceChapterIds: report.chapterSummaries.map((item) => item.chapterId),
      type: "custom",
    })
  }
  if (include.has("lore")) {
    candidates.push(
      ...report.lore.map((entity) => ({
        ...entity,
        category: "lore",
        type: entity.type ?? "custom",
      }))
    )
  }
  if (include.has("factions")) {
    candidates.push(
      ...report.factions.map((entity) => ({ ...entity, category: "faction", type: "politics" }))
    )
  }
  return candidates
}

function prepareLore(
  report: NovelDistillationReport,
  include: Set<DistillationCategory>,
  existingNames: Set<string>,
  projectId: string,
  now: Date
): CollectedEntities<LoreInsert> {
  return collectUniqueEntities(buildLoreCandidates(report, include), existingNames, (entity) => ({
    createdAt: now,
    description: entityDescription(entity),
    id: crypto.randomUUID(),
    metadata: entityMetadata(entity, entity.category),
    name: entity.name,
    projectId,
    type: entity.type as LoreInsert["type"],
    updatedAt: now,
  }))
}

function prepareEvents(
  report: NovelDistillationReport,
  include: Set<DistillationCategory>,
  existingNames: Set<string>,
  projectId: string,
  now: Date,
  startingOrder: number
): CollectedEntities<PlotPointInsert> {
  if (!include.has("events")) {
    return { skipped: 0, values: [] }
  }
  let nextOrder = startingOrder
  return collectUniqueEntities(report.events, existingNames, (entity) => {
    nextOrder += 1
    return {
      createdAt: now,
      description: entityDescription(entity),
      id: crypto.randomUUID(),
      order: nextOrder,
      projectId,
      status: "completed",
      title: entity.name,
      type: "custom",
      updatedAt: now,
    }
  })
}

async function persistPreparedDistillation(prepared: PreparedDistillation): Promise<void> {
  if (prepared.characters.length > 0) {
    await db.insert(character).values(prepared.characters)
  }
  if (prepared.locations.length > 0) {
    await db.insert(location).values(prepared.locations)
  }
  if (prepared.lore.length > 0) {
    await db.insert(lore).values(prepared.lore)
  }
  if (prepared.events.length > 0) {
    await db.insert(plotPoint).values(prepared.events)
  }
}

async function updateChapterSummaries(
  report: NovelDistillationReport,
  include: Set<DistillationCategory>,
  validChapterIds: Set<string>,
  now: Date
): Promise<void> {
  if (!include.has("overview")) {
    return
  }
  for (const item of report.chapterSummaries) {
    if (validChapterIds.has(item.chapterId) && item.summary) {
      await db
        .update(chapter)
        .set({ summary: item.summary, updatedAt: chapterMetadataTimestamp(now) })
        .where(eq(chapter.id, item.chapterId))
    }
  }
}

async function applyDistillationReport(
  projectId: string,
  report: NovelDistillationReport,
  include: Set<DistillationCategory>
): Promise<PreparedDistillation> {
  const now = new Date()
  const [existingCharacters, existingLocations, existingLore, existingEvents, validChapters] =
    await Promise.all([
      db.select({ name: character.name }).from(character).where(eq(character.projectId, projectId)),
      db.select({ name: location.name }).from(location).where(eq(location.projectId, projectId)),
      db.select({ name: lore.name }).from(lore).where(eq(lore.projectId, projectId)),
      db
        .select({ order: plotPoint.order, title: plotPoint.title })
        .from(plotPoint)
        .where(eq(plotPoint.projectId, projectId)),
      db
        .select({ id: chapter.id })
        .from(chapter)
        .innerJoin(work, eq(chapter.workId, work.id))
        .where(eq(work.projectId, projectId)),
    ])

  const characters = prepareCharacters(
    report,
    include,
    new Set(existingCharacters.map((item) => normalizeEntityName(item.name))),
    projectId,
    now
  )
  const locations = prepareLocations(
    report,
    include,
    new Set(existingLocations.map((item) => normalizeEntityName(item.name))),
    projectId,
    now
  )
  const preparedLore = prepareLore(
    report,
    include,
    new Set(existingLore.map((item) => normalizeEntityName(item.name))),
    projectId,
    now
  )
  const events = prepareEvents(
    report,
    include,
    new Set(existingEvents.map((item) => normalizeEntityName(item.title))),
    projectId,
    now,
    existingEvents.reduce((maxOrder, item) => Math.max(maxOrder, item.order), 0)
  )
  const prepared: PreparedDistillation = {
    characters: characters.values,
    events: events.values,
    locations: locations.values,
    lore: preparedLore.values,
    skipped: characters.skipped + locations.skipped + preparedLore.skipped + events.skipped,
  }

  await persistPreparedDistillation(prepared)
  await updateChapterSummaries(report, include, new Set(validChapters.map((item) => item.id)), now)
  await db.update(project).set({ updatedAt: now }).where(eq(project.id, projectId))
  return prepared
}

distillationRouter.get(
  "/projects/:projectId/distillation/manifest",
  requireAuth,
  verifyProjectAccess,
  async (c: AppContext) => {
    const projectId = requiredParam(c, "projectId")
    const [projectData, rows] = await Promise.all([
      db
        .select({ genre: project.genre, title: project.title })
        .from(project)
        .where(eq(project.id, projectId))
        .get(),
      db
        .select({
          content: chapter.content,
          id: chapter.id,
          order: chapter.order,
          title: chapter.title,
          wordCount: chapter.wordCount,
        })
        .from(chapter)
        .innerJoin(work, eq(chapter.workId, work.id))
        .where(eq(work.projectId, projectId))
        .orderBy(asc(chapter.order), asc(chapter.createdAt)),
    ])

    if (!projectData) {
      return c.json({ error: "Project not found" }, 404)
    }

    const chapters = rows.map((item) => {
      const text = htmlToPlainText(item.content)
      return {
        charCount: text.length,
        chunkCount: splitNovelText(text).length,
        id: item.id,
        order: item.order,
        title: item.title,
        wordCount: item.wordCount ?? 0,
      }
    })

    return c.json({
      chapters,
      genre: projectData.genre,
      projectTitle: projectData.title,
      totalChunks: chapters.reduce((sum, item) => sum + item.chunkCount, 0),
      totalWords: chapters.reduce((sum, item) => sum + item.wordCount, 0),
    })
  }
)

distillationRouter.post(
  "/projects/:projectId/distillation/extract",
  requireAuth,
  verifyProjectAccess,
  async (c: AppContext) => {
    const projectId = requiredParam(c, "projectId")
    const user = c.get("user")
    let body: { chapterId?: unknown; chunkIndex?: unknown; model?: unknown }
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400)
    }

    const chapterId = typeof body.chapterId === "string" ? body.chapterId : ""
    const chunkIndex = Number(body.chunkIndex)
    if (!(chapterId && Number.isInteger(chunkIndex) && chunkIndex >= 0)) {
      return c.json({ error: "chapterId and a valid chunkIndex are required" }, 400)
    }

    const [projectData, chapterData] = await Promise.all([
      db
        .select({ genre: project.genre, title: project.title })
        .from(project)
        .where(eq(project.id, projectId))
        .get(),
      loadChapter(projectId, chapterId),
    ])
    if (!(projectData && chapterData)) {
      return c.json({ error: "Project or chapter not found" }, 404)
    }

    const chunks = splitNovelText(htmlToPlainText(chapterData.content))
    const text = chunks[chunkIndex]
    if (!text) {
      return c.json({ error: "The requested chapter chunk is empty or out of range" }, 400)
    }

    const prompt = buildDistillationPrompt({
      chapterTitle: chapterData.title,
      chunkCount: chunks.length,
      chunkIndex,
      genre: projectData.genre,
      projectTitle: projectData.title,
      text,
    })
    const completion = await runCompletionForUser({
      env: c.env,
      maxOutputTokens: 4096,
      messages: [{ content: prompt, role: "user" }],
      model: typeof body.model === "string" ? body.model : undefined,
      system: DISTILLATION_SYSTEM_PROMPT,
      userId: user.id,
    })

    if (isCompletionFailure(completion)) {
      return c.json(
        { error: completion.error, ...(completion.code ? { code: completion.code } : {}) },
        completion.status
      )
    }

    const parsed = parseDistillationResponse(completion.message)
    if (!parsed) {
      return c.json({ error: "AI 返回的蒸馏结果无法解析，请重试这个片段" }, 502)
    }

    const result: ChapterDistillation = {
      ...parsed,
      chapterId,
      chapterTitle: chapterData.title,
      chunkCount: chunks.length,
      chunkIndex,
    }
    return c.json({ model: completion.model, provider: completion.provider, result })
  }
)

distillationRouter.post(
  "/projects/:projectId/distillation/finalize",
  requireAuth,
  verifyProjectAccess,
  async (c: AppContext) => {
    const user = c.get("user")
    let body: { model?: unknown; results?: unknown }
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400)
    }

    if (!Array.isArray(body.results) || body.results.length > MAX_RESULTS_PER_FINALIZE) {
      return c.json({ error: "results must be a list containing at most 300 chunks" }, 400)
    }
    const results = body.results
      .map(normalizeChapterDistillation)
      .filter((item): item is ChapterDistillation => item !== null)
    if (results.length === 0) {
      return c.json({ error: "没有可合并的蒸馏结果" }, 400)
    }

    let report = mergeChapterDistillations(results)
    const completion = await runCompletionForUser({
      env: c.env,
      maxOutputTokens: 3000,
      messages: [{ content: buildSynthesisPrompt(report), role: "user" }],
      model: typeof body.model === "string" ? body.model : undefined,
      system: SYNTHESIS_SYSTEM_PROMPT,
      userId: user.id,
    })

    if (isCompletionFailure(completion)) {
      report = { ...report, synthesisWarning: `全书归纳失败：${completion.error}` }
    } else {
      const synthesis = parseBookSynthesis(completion.message)
      report = synthesis
        ? applySynthesis(report, synthesis)
        : { ...report, synthesisWarning: "全书归纳输出无法解析，已保留分章合并结果" }
    }

    return c.json({ report })
  }
)

distillationRouter.post(
  "/projects/:projectId/distillation/apply",
  requireAuth,
  verifyProjectAccess,
  async (c: AppContext) => {
    const projectId = requiredParam(c, "projectId")
    let body: { include?: unknown; report?: unknown }
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400)
    }

    const report = normalizeNovelReport(body.report)
    if (!report) {
      return c.json({ error: "蒸馏报告格式无效" }, 400)
    }
    const include = selectedCategories(body.include)
    const prepared = await applyDistillationReport(projectId, report, include)

    return c.json({
      created: {
        characters: prepared.characters.length,
        events: prepared.events.length,
        locations: prepared.locations.length,
        lore: prepared.lore.length,
      },
      skipped: prepared.skipped,
      success: true,
    })
  }
)

export { distillationRouter }
