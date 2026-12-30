import { eq } from "drizzle-orm"
import { type Context, Hono } from "hono"
import { db } from "../db"
import { aiSkill, project } from "../db/schema"
import {
  type ChapterBreakdown,
  parseChapterBreakdown,
  parseNamingResult,
  parseStyleProfile,
  sampleNovelText,
} from "../lib/creative-tools"
import { requireAuth, verifyProjectAccess } from "../middleware/auth"
import { isCompletionFailure, runCompletionForUser } from "./ai"

interface Env {
  BETTER_AUTH_SECRET: string
  BETTER_AUTH_URL: string
  CORS_ORIGIN: string
  ENCRYPTION_KEY: string
}

interface Variables {
  activeOrganization: { id: string; name: string; slug: string } | null
  session: { id: string; userId: string }
  user: { id: string; email: string; name: string }
}

type AppContext = Context<{ Bindings: Env; Variables: Variables }>

const creativeToolsRouter = new Hono<{ Bindings: Env; Variables: Variables }>()
const STYLE_SYSTEM =
  "你是中文小说文体分析师。只分析表达技法，不复述或续写原作，不输出大段原文。只输出严格 JSON。"
const DECOMPOSE_SYSTEM =
  "你是中文网文拆解编辑。只依据用户提供的章节分析剧情结构，不补写正文中不存在的事实。只输出严格 JSON。"
const NAMING_SYSTEM =
  "你是专业的中文小说起名编辑。名称必须原创、易读、有辨识度、符合题材和指定类别，避免照搬知名作品专有名词。只输出严格 JSON。"

const NAMING_CATEGORY_LABELS: Record<string, string> = {
  male: "男性人物名字",
  female: "女性人物名字",
  technique: "功法名称",
  place: "地名",
  sect: "门派或势力名称",
  weapon: "兵器名称",
  artifact: "法宝名称",
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined
}

function styleExcerptPrompt(
  sourceName: string,
  index: number,
  count: number,
  text: string
): string {
  return `分析小说《${sourceName}》的第 ${index + 1}/${count} 个均匀抽样片段。提炼可迁移的写作技法，禁止照抄原句。

关注：叙事视角、句长与节奏、对话、描写密度、情绪、信息揭示、场景转场、章节钩子、常用修辞与应避免的倾向。

用不超过 900 字的 JSON 输出：
{"observations":[{"name":"维度","finding":"发现"}],"summary":"片段风格摘要"}

片段：
${text}`
}

function styleSynthesisPrompt(styleName: string, analyses: string[]): string {
  return `把下面多段风格分析合并为一个名为“${styleName}”的可复用写作 Style Skill。去掉偶然情节信息，只保留稳定、可执行的文体规律。

必须输出严格 JSON：
{
  "summary":"200字以内的风格概述",
  "dimensions":[{"name":"维度名","finding":"具体、可验证的风格规律"}],
  "skillInstructions":"给写作 Agent 的完整中文指令。说明应该怎样写、怎样自检；不得要求复制原文专有角色、地名或句子。"
}

分段分析：
${analyses.map((item, index) => `【样本${index + 1}】\n${item}`).join("\n\n")}`
}

creativeToolsRouter.post(
  "/projects/:projectId/tools/names",
  requireAuth,
  verifyProjectAccess,
  async (c: AppContext) => {
    const projectId = c.req.param("projectId") ?? ""
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null
    const category = optionalString(body?.category)
    const categoryLabel = category ? NAMING_CATEGORY_LABELS[category] : undefined
    if (!categoryLabel) {
      return c.json({ error: "请选择正确的起名类型" }, 400)
    }
    const requirements = optionalString(body?.requirements)?.slice(0, 1200) ?? "无额外要求"
    const projectData = await db
      .select({
        title: project.title,
        description: project.description,
        genre: project.genre,
      })
      .from(project)
      .where(eq(project.id, projectId))
      .get()
    if (!projectData) {
      return c.json({ error: "Project not found" }, 404)
    }

    const prompt = `为当前小说生成 12 个“${categoryLabel}”。

小说信息：
- 书名：${projectData.title}
- 题材：${projectData.genre || "未填写"}
- 简介：${projectData.description || "未填写"}
- 补充要求：${requirements}

要求：
1. 每个名称彼此区分，符合中文阅读习惯和当前题材。
2. 人名避免生僻到无法阅读；物品、功法、地点、门派名称要体现类别特征。
3. 不要直接使用知名小说、影视、游戏的标志性专有名词。
4. meaning 用一句话解释命名感觉或适用对象。
5. 只输出严格 JSON：{"names":[{"name":"名称","meaning":"简短说明"}]}`

    const completion = await runCompletionForUser({
      userId: c.get("user").id,
      env: c.env,
      system: NAMING_SYSTEM,
      messages: [{ role: "user", content: prompt }],
      providerId: optionalString(body?.providerId),
      model: optionalString(body?.model),
      maxOutputTokens: 2200,
      temperature: 0.85,
    })
    if (isCompletionFailure(completion)) {
      return c.json(
        { error: completion.error, ...(completion.code ? { code: completion.code } : {}) },
        completion.status
      )
    }
    const parsed = parseNamingResult(completion.message)
    if (!parsed) {
      return c.json({ error: "AI 返回的名字格式无法解析，请换一个模型重试" }, 502)
    }
    return c.json({
      success: true,
      category,
      names: parsed.names,
      provider: completion.provider,
      model: completion.model,
    })
  }
)

creativeToolsRouter.post(
  "/projects/:projectId/tools/style-distill",
  requireAuth,
  verifyProjectAccess,
  async (c: AppContext) => {
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null
    const styleName = optionalString(body?.styleName)?.slice(0, 80)
    const sourceName = optionalString(body?.sourceName)?.slice(0, 180)
    const text = optionalString(body?.text)
    if (!(styleName && sourceName && text)) {
      return c.json({ error: "请填写风格名称并上传小说文本" }, 400)
    }
    if (text.length > 100_000) {
      return c.json({ error: "风格蒸馏单次最多支持 10 万字" }, 400)
    }

    const excerpts = sampleNovelText(text)
    const analyses: string[] = []
    for (const [index, excerpt] of excerpts.entries()) {
      const result = await runCompletionForUser({
        userId: c.get("user").id,
        env: c.env,
        system: STYLE_SYSTEM,
        messages: [
          {
            role: "user",
            content: styleExcerptPrompt(sourceName, index, excerpts.length, excerpt),
          },
        ],
        providerId: optionalString(body?.providerId),
        model: optionalString(body?.model),
        maxOutputTokens: 1400,
        temperature: 0.15,
      })
      if (isCompletionFailure(result)) {
        return c.json(
          { error: result.error, ...(result.code ? { code: result.code } : {}) },
          result.status
        )
      }
      analyses.push(result.message)
    }

    const synthesis = await runCompletionForUser({
      userId: c.get("user").id,
      env: c.env,
      system: STYLE_SYSTEM,
      messages: [{ role: "user", content: styleSynthesisPrompt(styleName, analyses) }],
      providerId: optionalString(body?.providerId),
      model: optionalString(body?.model),
      maxOutputTokens: 3600,
      temperature: 0.1,
    })
    if (isCompletionFailure(synthesis)) {
      return c.json(
        { error: synthesis.error, ...(synthesis.code ? { code: synthesis.code } : {}) },
        synthesis.status
      )
    }
    const profile = parseStyleProfile(synthesis.message)
    if (!profile) {
      return c.json({ error: "AI 返回的风格资料无法解析，请换一个模型重试" }, 502)
    }

    const id = crypto.randomUUID()
    const now = new Date()
    await db.insert(aiSkill).values({
      id,
      userId: c.get("user").id,
      projectId: c.req.param("projectId"),
      name: styleName,
      description: profile.summary,
      instructions: profile.skillInstructions,
      category: "style",
      sourceFormat: "distilled",
      sourceName,
      manifest: JSON.stringify({
        type: "style-profile",
        sourceName,
        sourceCharCount: text.length,
        sampledCharCount: excerpts.reduce((total, item) => total + item.length, 0),
        dimensions: profile.dimensions,
        provider: synthesis.provider,
        model: synthesis.model,
      }),
      isEnabled: true,
      createdAt: now,
      updatedAt: now,
    })

    return c.json({
      success: true,
      skill: { id, name: styleName, description: profile.summary },
      profile,
      sourceCharCount: text.length,
      sampledCharCount: excerpts.reduce((total, item) => total + item.length, 0),
      provider: synthesis.provider,
      model: synthesis.model,
    })
  }
)

creativeToolsRouter.post(
  "/projects/:projectId/tools/decompose",
  requireAuth,
  verifyProjectAccess,
  async (c: AppContext) => {
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null
    const rawChapters = Array.isArray(body?.chapters) ? body.chapters : []
    const chapters = rawChapters
      .map((item) => {
        if (!(item && typeof item === "object" && !Array.isArray(item))) {
          return null
        }
        const value = item as Record<string, unknown>
        const title = optionalString(value.title)?.slice(0, 160)
        const content = optionalString(value.content)?.slice(0, 30_000)
        return title && content ? { title, content } : null
      })
      .filter((item): item is { title: string; content: string } => item !== null)
      .slice(0, 20)
    if (chapters.length === 0) {
      return c.json({ error: "请至少选择一个有正文的章节" }, 400)
    }
    if (chapters.reduce((total, item) => total + item.content.length, 0) > 120_000) {
      return c.json({ error: "一次拆解的章节正文不能超过 12 万字" }, 400)
    }

    const results: ChapterBreakdown[] = []
    for (const item of chapters) {
      const prompt = `拆解章节“${item.title}”。输出严格 JSON：
{"title":"章节名","summary":"剧情摘要","plotBeats":["按发生顺序列出的关键节拍"],"characters":["本章重要人物"],"hook":"章节开头或结尾的读者钩子；没有则为空字符串"}

正文：
${item.content}`
      const completion = await runCompletionForUser({
        userId: c.get("user").id,
        env: c.env,
        system: DECOMPOSE_SYSTEM,
        messages: [{ role: "user", content: prompt }],
        providerId: optionalString(body?.providerId),
        model: optionalString(body?.model),
        maxOutputTokens: 2400,
        temperature: 0.1,
      })
      if (isCompletionFailure(completion)) {
        return c.json(
          { error: completion.error, ...(completion.code ? { code: completion.code } : {}) },
          completion.status
        )
      }
      const parsed = parseChapterBreakdown(completion.message, item.title)
      if (!parsed) {
        return c.json({ error: `“${item.title}”的 AI 拆解格式无法解析，请换一个模型重试` }, 502)
      }
      results.push(parsed)
    }
    return c.json({ success: true, chapters: results })
  }
)

export { creativeToolsRouter }
