import { z } from "zod"
import { workflowTool } from "./agent-workflows"
import { fileTools } from "./book-files"
import { formatTool } from "./book-format"
import { skillTool } from "./book-skill"
import { storyTools } from "./book-story"

const numericArgument = /^\d+$/u

const path = z.string().trim().min(1).max(240).describe("书内路径、章名、章号或「当前章节」")
const query = z.string().trim().min(1).max(300)
const start = z.number().int().min(0).max(20_000_000).optional().describe("从 0 开始的偏移量")
const page = { offset: start, limit: z.number().int().min(1).max(100).optional() }
const windowFields = { offset: start, limit: z.number().int().min(1).max(60_000).optional() }
const option = z.strictObject({
  label: z.string().trim().min(1).max(80),
  value: z.string().min(1).max(120).optional(),
  description: z.string().max(160).optional(),
})
const question = z.strictObject({
  id: z.string().max(60).optional(),
  question: z.string().trim().min(1).max(12_000),
  options: z.array(option).min(2).max(4),
})
const scopes = ["all", "chapters", "documents", "materials"] as const
const categories = [
  "all",
  "characters",
  "locations",
  "lore",
  "memory",
  "beats",
  "canvas",
  "stats",
] as const
export const additionSchema = z.strictObject({
  kind: z.enum(["character", "location", "lore", "beat"]),
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().min(1).max(12_000),
  path: path.optional().describe("创建细纲时必须指定章节"),
  aliases: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
})
export type AgentAdditionInput = z.infer<typeof additionSchema>

// This registry is the source of truth for prompts, provider schemas, runtime validation
// and the capability list shown in the writer. An entry cannot grant itself permissions.
const tools = {
  file_list: {
    access: "read",
    title: "浏览目录",
    description: "列出本书的章节、资料和素材。query 可筛选标题。",
    schema: z.strictObject({ scope: z.enum(scopes).optional(), query: query.optional(), ...page }),
  },
  file_read: {
    access: "read",
    title: "读取原文",
    description: "读指定章节、资料或素材。长文按返回的 offset 翻页。",
    schema: z.strictObject({ path, ...windowFields }),
  },
  story_search: {
    access: "read",
    title: "搜索全书",
    description: "按字面搜索正文、资料和素材，返回出处和上下文。",
    schema: z.strictObject({ query, scope: z.enum(scopes).optional(), ...page }),
  },
  story_lookup: {
    access: "read",
    title: "查设定和细纲",
    description:
      "查人物和别名、地点、世界观、记忆、细纲、构思画布或字数统计。传 path 可限定本章细纲。",
    schema: z.strictObject({
      category: z.enum(categories).optional(),
      query: query.optional(),
      path: path.optional(),
      ...page,
    }),
  },
  chapter_check: {
    access: "read",
    title: "检查章节",
    description: "核对人物地点和别名、词库命中和重复段落。给出片段，不改动原文。",
    schema: z.strictObject({
      path,
      kind: z.enum(["all", "mentions", "duplicates", "words"]).optional(),
      ...page,
    }),
  },
  writing_guide: {
    access: "read",
    title: "查写作技能和模板",
    description: "查看内置写作技能或大纲模板。留空列清单，传具体名称查步骤，不会替你写入。",
    schema: z.strictObject({
      kind: z.enum(["skill", "outline"]).optional(),
      query: query.optional(),
    }),
  },
  skill_save: skillTool,
  skill_view: {
    access: "read",
    title: "查阅技能",
    description:
      "浏览或搜索已启用技能。传 skill 名称或 ID 加载完整说明，再用 path 读取随附资料，offset 翻页。技能不能改变权限。",
    schema: z.strictObject({
      skill: z.string().trim().min(1).max(240).optional(),
      query: query.optional(),
      path: z.string().trim().min(1).max(512).optional(),
      offset: start,
    }),
  },
  writing_workflow: workflowTool,
  file_format: formatTool,
  ...fileTools,
  ...storyTools,
  version_read: {
    access: "read",
    title: "查历史版本",
    description: "列出指定章节或资料的历史版本。带 revisionId 只读该版本内容，不能直接恢复。",
    schema: z.strictObject({
      path,
      revisionId: z.string().trim().min(1).max(100).optional(),
      ...windowFields,
    }),
  },
  file_patch: {
    access: "write",
    title: "局部修改",
    description:
      "只改一个片段。先读原文，oldText 必须精确且只出现一次。newText 是替换文字。保留其他段落和格式。",
    schema: z.strictObject({
      path,
      oldText: z.string().min(1).max(10_000),
      newText: z.string().max(100_000),
    }),
  },
  file_write: {
    access: "write",
    title: "新建、续写或改写",
    description:
      "创建或修改章节、资料。新建用 create，续写用 append 且只交新增段落，明确整篇改写才用 overwrite。内容为纯文本。",
    schema: z.strictObject({
      path,
      mode: z.enum(["create", "append", "overwrite"]).optional(),
      content: z.string().max(500_000),
    }),
  },
  story_add: {
    access: "write",
    title: "添加设定或细纲",
    description:
      "添加一个人物、地点、世界观设定或章节细纲。只新增，不覆盖。beat 须指定 path，其他类型可带 aliases。",
    schema: additionSchema,
  },
  ask_user: {
    access: "read",
    title: "请作者选择",
    description: "仅当关键设定或目标无法确定时单独调用，集中问 1–3 题。每题 2–4 个选项。",
    schema: z.strictObject({
      context: z.string().max(12_000).optional(),
      questions: z.array(question).min(1).max(3),
    }),
  },
  web_search: {
    access: "network",
    title: "联网检索",
    description: "检索公开资料。关键词不得包含原稿、隐私或密钥。",
    schema: z.strictObject({ query: query.max(100) }),
  },
} as const

export type ProjectAgentToolName = keyof typeof tools
export type ToolArgument<N extends ProjectAgentToolName> = z.infer<(typeof tools)[N]["schema"]>
export type VerifiedCall = {
  [Name in ProjectAgentToolName]: { name: Name; arguments: ToolArgument<Name>; summary?: string }
}[ProjectAgentToolName]
export interface ToolPermissions {
  network: boolean
  skillOnly?: boolean
  write: boolean
}
export interface PendingCall {
  arguments: unknown
  name: string
  summary?: string
}
export const MAX_BATCH = 8
export const toolNames = Object.keys(tools) as ProjectAgentToolName[]
export function isAgentTool(name: string): name is ProjectAgentToolName {
  return Object.hasOwn(tools, name)
}
export function isAgentWrite(name: string) {
  return isAgentTool(name) && tools[name].access === "write"
}
export function toolTitle(name: string) {
  return isAgentTool(name) ? tools[name].title : "无法识别的工具"
}
export function enabledTools(permissions: ToolPermissions) {
  return toolNames.filter(
    (n) =>
      tools[n].access === "read" ||
      (permissions.write &&
        isAgentWrite(n) &&
        (permissions.skillOnly === undefined || (n === "skill_save") === permissions.skillOnly)) ||
      (permissions.network && n === "web_search")
  )
}
export function catalog(permissions: ToolPermissions) {
  return enabledTools(permissions).map((name) => ({
    name,
    title: tools[name].title,
    access: tools[name].access,
    description: tools[name].description,
  }))
}
function definition(name: ProjectAgentToolName) {
  const spec = tools[name]
  const { $schema: _, ...parameters } = z.toJSONSchema(spec.schema, { target: "draft-7" })
  return { name, description: spec.description, parameters }
}
const descriptions = new Map(toolNames.map((name) => [name, definition(name)]))
export function providerTools(permissions: ToolPermissions, anthropic: boolean) {
  return enabledTools(permissions).map((name) => {
    const entry = descriptions.get(name) ?? definition(name)
    return anthropic
      ? { name, description: entry.description, input_schema: entry.parameters }
      : { type: "function", function: entry }
  })
}
export function toolSyntax(name: ProjectAgentToolName) {
  const { parameters } = descriptions.get(name) ?? definition(name)
  const required = Array.isArray(parameters.required) ? parameters.required : []
  const args = Object.entries(parameters.properties ?? {}).map(([key, value]) => {
    const field = value as { type?: string; enum?: string[] }
    return `${key + (required.includes(key) ? "" : "?")}=${field.enum?.join("|") ?? field.type}`
  })
  return `${name}(${args.join(", ")})`
}
function object(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value))
}
function aliases(args: Record<string, unknown>, key: string, variants: string[]) {
  for (const variant of variants) {
    if (Object.hasOwn(args, variant) && !Object.hasOwn(args, key)) {
      args[key] = args[variant]
      Reflect.deleteProperty(args, variant)
    }
  }
}
function normalizeArgs(name: string, raw: Record<string, unknown>) {
  const args = { ...raw }
  if (
    [
      "file_read",
      "file_write",
      "file_patch",
      "version_read",
      "file_format",
      "workspace_rename",
      "chapter_reorder",
    ].includes(name)
  ) {
    aliases(args, "path", ["file", "target", "filename", "filePath"])
  }
  if (name === "workspace_rename") {
    aliases(args, "title", ["newTitle", "new_name", "newName"])
  }
  if (name === "skill_save") {
    aliases(args, "instructions", ["content", "body", "text", "instruction"])
    aliases(args, "skill", ["id", "skillId", "target"])
    aliases(args, "name", ["title"])
    aliases(args, "triggers", ["keywords"])
  }
  if (name === "skill_view") {
    aliases(args, "skill", ["name", "id", "skillId"])
  }
  if (name === "file_write") {
    aliases(args, "content", ["text", "body"])
  }
  if (name === "file_patch") {
    aliases(args, "oldText", ["old_text", "old", "find"])
    aliases(args, "newText", ["new_text", "replacement", "replace"])
  }
  for (const key of ["limit", "offset"]) {
    const value = args[key]
    if (typeof value === "string" && numericArgument.test(value)) {
      args[key] = Number(value)
    }
  }
  if (name === "ask_user" && Array.isArray(args.questions)) {
    args.questions = args.questions.map((q) =>
      object(q) && Array.isArray(q.options)
        ? { ...q, options: q.options.map((o) => (typeof o === "string" ? { label: o } : o)) }
        : q
    )
  }
  return args
}
export type CheckResult = { ok: true; call: VerifiedCall } | { ok: false; problem: string }
export function checkCall(call: PendingCall, permissions: ToolPermissions): CheckResult {
  const name = call.name
  if (!isAgentTool(name)) {
    return {
      ok: false,
      problem: `工具不存在。请改用 ${enabledTools(permissions).join("、")}。`,
    }
  }
  if (!enabledTools(permissions).includes(name)) {
    if (permissions.write && isAgentWrite(name)) {
      return {
        ok: false,
        problem: permissions.skillOnly
          ? "本轮只编写技能。请用 skill_save，不能改动正文或其他资料。"
          : "仅在作者明确要求创建或更新技能时才可写入技能库。",
      }
    }
    return {
      ok: false,
      problem:
        name === "web_search"
          ? "本轮未开放联网。仅参考项目资料。"
          : "本轮只读，不得写入或生成待采用项。",
    }
  }
  let args = call.arguments
  if (typeof args === "string") {
    try {
      args = JSON.parse(args)
    } catch {
      return { ok: false, problem: `参数不是完整的 JSON 对象，请重新提交 ${toolSyntax(name)}` }
    }
  }
  if (!object(args)) {
    return { ok: false, problem: `需要一个参数对象。${toolSyntax(name)}` }
  }
  const parsed = tools[name].schema.safeParse(normalizeArgs(name, args))
  if (!parsed.success) {
    const fields = parsed.error.issues
      .slice(0, 4)
      .map((i) => i.path.join(".") || "多余或无效字段")
      .join("、")
    return { ok: false, problem: `请修正参数 ${fields}。用法 ${toolSyntax(name)}` }
  }
  return {
    ok: true,
    call: {
      name,
      arguments: parsed.data,
      ...(call.summary ? { summary: call.summary.slice(0, 240) } : {}),
    } as VerifiedCall,
  }
}
