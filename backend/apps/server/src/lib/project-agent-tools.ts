import { createHash } from "node:crypto"
import { db } from "../db"
import { chapter, projectDocument } from "../db/schema"
import { getOrCreatePrimaryWork, syncProjectWordCount } from "../routers/content"
import {
  checkCall,
  isAgentWrite,
  type ProjectAgentToolName,
  type ToolArgument,
  type VerifiedCall,
} from "./agent-catalog"
import { createWithReceipt } from "./agent-commit"
import {
  type AgentLibrary,
  type CurrentEntry,
  chapterPath,
  type Entry,
  fold,
  history,
  includesBookText,
  listFiles,
  newEntry,
  openLibrary,
  plain,
  readCurrent,
  requireEntry,
  resolveEntry,
  searchBook,
  ToolProblem,
} from "./agent-library"
import { chapterCheck, readFile, writingGuide } from "./agent-resources"
import { addStoryItem, lookup, type StoryAddition } from "./agent-story"
import { runWorkflow } from "./agent-workflows"
import { type BookChange, commitBookChange, isBookChange, planBookChange } from "./book-change"
import { formatChapter, formatSummary } from "./book-format"
import { writeWithRevision } from "./content-revisions"
import { literalQuery, replaceEditor } from "./editor-search"
import { manuscriptHtml, manuscriptText, parseManuscript } from "./manuscript"
import { secondResolutionNow } from "./optimistic-concurrency"
import { containsProjectToolCall, type ProjectAgentToolCall } from "./project-agent-protocol"
import { viewSkill } from "./skill-discovery"
import { guardSkillDocument } from "./skill-write-guard"
import { syncStoryChunks } from "./story-chunks"
import { renderWebSearchResults, searchWeb, type WebSearchConfig } from "./web-search"
import { countWordsInHtml } from "./word-count"

export type ProjectWriteMode = "auto" | "review" | "read"
export interface ProjectWriteProposal {
  content: string
  format?: ToolArgument<"file_format">
  formatSummary?: string
  id?: string
  kind: "chapter" | "document"
  mode: "append" | "overwrite"
  patch?: { oldText: string; newText: string }
  path: string
}
interface AgentToolOptions {
  allowProjectWrites?: boolean
  call: ProjectAgentToolCall
  library?: AgentLibrary
  projectId: string
  searchConfig: WebSearchConfig
  webSearch?: boolean
  writeMode?: ProjectWriteMode
}
export interface ProjectAgentToolResult {
  addition?: StoryAddition
  content: string
  duplicate?: boolean
  edit?: BookChange
  error?: boolean
  label: string
  mutation?: { id: string; kind: "chapter" | "document"; path: string; revisionId: string | null }
  name: ProjectAgentToolName
  nextOffset?: number
  proposal?: ProjectWriteProposal
  stamp?: number
}
type Output = Omit<ProjectAgentToolResult, "name">
type WriteCall = Extract<VerifiedCall, { name: "file_patch" | "file_write" | "file_format" }>
type Target = Entry | ReturnType<typeof newEntry>
function incomingText(target: Target, content: string) {
  if (target.kind === "document") {
    return { stored: content, visible: content }
  }
  const blocks = parseManuscript(content, target.title)
  if (!blocks.length && content.trim()) {
    throw new ToolProblem("没有收到正文。请去掉外层标记，提供有效文字。")
  }
  return { stored: manuscriptHtml(blocks), visible: manuscriptText(blocks) }
}
function documentKind(title: string) {
  if (title === "人物库.md") {
    return "characters" as const
  }
  if (title === "世界观.md") {
    return "world" as const
  }
  if (title === "章节摘要.md") {
    return "summaries" as const
  }
  return "custom" as const
}
function validateText(content: string) {
  if (!content.isWellFormed() || content.includes("\u0000") || containsProjectToolCall(content)) {
    throw new ToolProblem("内容包含工具指令或非法字符。仅提交要写入书中的纯文本。")
  }
}
function replaceUnique(file: CurrentEntry, patch: ToolArgument<"file_patch">) {
  const { oldText, newText } = patch
  validateText(newText)
  if (!oldText.trim() || oldText === newText) {
    throw new ToolProblem("请提供不同的原文和新文字。")
  }
  const text = plain(file, file.content)
  const index = text.indexOf(oldText)
  if (index < 0) {
    throw new ToolProblem("原文未命中。请先 file_read 复制完全一致的片段，含标点和空格。")
  }
  if (text.indexOf(oldText, index + 1) >= 0) {
    throw new ToolProblem("命中多处。请把前后文字一同放进 oldText 和 newText，只定位一处。")
  }
  if (file.kind === "document") {
    return text.slice(0, index) + newText + text.slice(index + oldText.length)
  }
  const result = replaceEditor(file.content ?? "", literalQuery(oldText, true), newText)
  if (result.count !== 1) {
    throw new ToolProblem("请在同一段内选出唯一的原文，不要跨段。")
  }
  return result.content
}
function normalizeLines(text: string) {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n")
}
function echoesManuscript(current: CurrentEntry, content: string) {
  const previous = normalizeLines(plain(current, current.content))
  if (previous.length < 24) {
    return false
  }
  const submitted = normalizeLines(content)
  const tail = previous.slice(previous.lastIndexOf("\n") + 1)
  return [previous, tail].some(
    (part) => part.length >= 24 && (submitted === part || submitted.startsWith(`${part}\n`))
  )
}
function change(call: WriteCall, target: Target, current?: CurrentEntry) {
  if (call.name === "file_format") {
    if (current?.kind !== "chapter") {
      throw new ToolProblem("格式调整只适用于已有章节。请用 file_list 核对章节。")
    }
    return {
      mode: "overwrite" as const,
      next: formatChapter(current.content ?? "", call.arguments),
      content: formatSummary(call.arguments),
      patch: undefined,
    }
  }
  if (call.name === "file_patch") {
    if (!current) {
      throw new ToolProblem("局部修改要求已有文件，请先用 file_list 核对。")
    }
    const { oldText, newText } = call.arguments
    return {
      mode: "overwrite" as const,
      next: replaceUnique(current, call.arguments),
      content: newText,
      patch: { oldText, newText },
    }
  }
  const { content, mode } = call.arguments
  validateText(content)
  if (current && (!mode || mode === "create")) {
    throw new ToolProblem(
      "已有同名文件。请先 file_read，续写用 append，局部修改用 file_patch，整篇改写必须明确 overwrite。"
    )
  }
  if (current && !content.trim()) {
    throw new ToolProblem("不能清空现有文件。请提供有效正文。")
  }
  const { stored: incoming, visible } = incomingText(target, content)
  let next = incoming
  if (mode === "append" && current?.content?.trim()) {
    if (echoesManuscript(current, visible)) {
      throw new ToolProblem("续写重复了原文。请去掉已有章节或末段，只传新增段落。")
    }
    next =
      target.kind === "chapter"
        ? current.content + incoming
        : `${current.content.trimEnd()}\n\n${content.trimStart()}`
  }
  return {
    mode: mode === "append" ? ("append" as const) : ("overwrite" as const),
    next,
    content,
    patch: undefined,
  }
}
function signature(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex")
}
function writeKey(call: WriteCall, target: Target) {
  let action: string[]
  if (call.name === "file_format") {
    action = [call.name, JSON.stringify(call.arguments)]
  } else if (call.name === "file_patch") {
    action = [call.name, call.arguments.oldText, call.arguments.newText]
  } else {
    const { mode, content } = call.arguments
    const payload = target.kind === "chapter" ? content.trim().replaceAll("\r\n", "\n") : content
    action = [mode === "append" ? "append" : "overwrite", payload]
  }
  return signature([target.kind, "id" in target ? target.id : fold(target.path), ...action])
}
function duplicate(path: string): Output {
  return {
    label: `已处理过 · ${path}`,
    content: "本次任务已经处理过完全相同的修改。没有再次写入。请检查结果或继续其余工作。",
    duplicate: true,
  }
}

async function create(
  library: AgentLibrary,
  spec: ReturnType<typeof newEntry>,
  call: WriteCall,
  key: string,
  content: string
): Promise<Entry> {
  // Recheck inside the per-book write queue. Never reinterpret a concurrent
  // creation as permission to replace a file the model hasn't seen.
  const current = await openLibrary(library.projectId)
  if (resolveEntry(current, spec.path) || newEntry(current, spec.path).order !== spec.order) {
    throw new ToolProblem("目录已变化，未创建同名内容。请重新打开此书的目录。")
  }
  const now = secondResolutionNow()
  const common = {
    id: crypto.randomUUID(),
    title: spec.title,
    content,
    createdAt: now,
    updatedAt: now,
  }
  library.signal?.throwIfAborted()
  const created: Entry = {
    ...spec,
    id: common.id,
    updatedAt: now,
    path: spec.kind === "chapter" ? chapterPath(spec) : spec.path,
  }
  const receipt = library.saveReceipt?.(
    {
      label: `已创建 · ${created.path}`,
      mutation: { id: created.id, path: created.path, kind: created.kind, revisionId: null },
      stamp: now.getTime(),
    },
    [key, writeKey(call, created)]
  )
  if (spec.kind === "document") {
    await createWithReceipt(
      db.insert(projectDocument).values({
        ...common,
        projectId: library.projectId,
        path: spec.path,
        kind: documentKind(spec.title),
        sortOrder: spec.order,
      }),
      receipt
    )
    return created
  }
  const workId = await getOrCreatePrimaryWork(library.projectId)
  if (!workId) {
    throw new ToolProblem("当前书籍已不可用。")
  }
  library.signal?.throwIfAborted()
  const wordCount = countWordsInHtml(content)
  await createWithReceipt(
    db.insert(chapter).values({ ...common, workId, order: spec.order, wordCount, status: "draft" }),
    receipt
  )
  return {
    ...spec,
    id: common.id,
    path: chapterPath(spec),
    words: wordCount,
    workId,
    updatedAt: now,
  }
}
export async function syncAgentIndex(library: AgentLibrary, entry: Entry, content: string) {
  const jobs: Promise<unknown>[] = [
    syncStoryChunks({
      projectId: library.projectId,
      sourceType: entry.kind,
      sourceId: entry.id,
      sourceTitle: entry.title,
      sourceOrder: entry.order,
      content,
    }),
  ]
  if (entry.kind === "chapter") {
    jobs.push(syncProjectWordCount(library.projectId, true))
  }
  return (await Promise.allSettled(jobs)).some((r) => r.status === "rejected")
    ? " 正文已保存，但索引或字数更新失败。请勿重复提交。"
    : ""
}
async function save(
  library: AgentLibrary,
  target: Target,
  call: WriteCall,
  key: string,
  next: string,
  current?: CurrentEntry
): Promise<Output> {
  let entry: Entry
  let revisionId: string | null = null
  library.signal?.throwIfAborted()
  if ("id" in target) {
    if (!current) {
      throw new ToolProblem("请重新读取文件。")
    }
    const result = await writeWithRevision({
      current,
      projectId: library.projectId,
      targetType: target.kind,
      reason: "before_ai",
      content: next,
      receipt: (revision, updatedAt) =>
        library.saveReceipt?.(
          {
            label: `已保存 · ${target.path}`,
            stamp: updatedAt.getTime(),
            mutation: { id: target.id, path: target.path, kind: target.kind, revisionId: revision },
          },
          [key]
        ),
    })
    if (!result.ok) {
      throw new ToolProblem(result.problem.error)
    }
    entry = target
    entry.updatedAt = result.updatedAt
    if (entry.kind === "chapter") {
      entry.words = result.wordCount
    }
    revisionId = result.revisionId
  } else {
    entry = await create(library, target, call, key, next)
    library.files.push(entry)
  }
  const warning = await syncAgentIndex(library, entry, next)
  return {
    label: (current ? "更新 · " : "创建 · ") + entry.path,
    content: `已保存${entry.kind === "chapter" ? `，共 ${entry.words} 字` : ""}。${warning}`,
    stamp: entry.updatedAt.getTime(),
    mutation: { id: entry.id, kind: entry.kind, path: entry.path, revisionId },
  }
}
function validateTarget(library: AgentLibrary, file: Entry | undefined, call: WriteCall) {
  if (file?.material || file?.path.startsWith("素材库/")) {
    throw new ToolProblem("请用 material_save 编辑素材。")
  }
  if (file && library.refreshed.has(file.id)) {
    throw new ToolProblem("刚才读到作者的最新编辑，请在下一步依据新原文提交修改。本步没有写入。")
  }
  if (call.name !== "file_write") {
    if (library.scope === "append") {
      throw new ToolProblem("本次只允许续写。请用 file_write 和 append 追加，不修改已有文字。")
    }
    return
  }
  const { mode, path } = call.arguments
  if (!file && mode === "append") {
    throw new ToolProblem("未找到要续写的文件。请先用 file_list 核对路径，确需新建时改用 create。")
  }
  if (!file && mode === "overwrite" && !path.includes("/")) {
    throw new ToolProblem("找不到要替换的文件，请用 file_list 核实全名。新建请用 create。")
  }
  if (file && library.scope === "patch" && mode === "append") {
    throw new ToolProblem("作者要求局部编辑。用 file_patch 定位要改的原文。")
  }
  if (!file || mode !== "overwrite") {
    return
  }
  if (library.scope === "append" || library.scope === "supplement") {
    throw new ToolProblem("作者要求续写，不允许替换已有文件。请将 mode 改为 append，只传新增段落。")
  }
  if (library.scope === "patch") {
    throw new ToolProblem("作者要求局部编辑。请先读原文并使用 file_patch 定位片段，保留其他内容。")
  }
}
function preventsEmptyFile(file: CurrentEntry, next: string) {
  if (!next.trim()) {
    return true
  }
  if (next.length > 0 && file.kind === "document") {
    return false
  }
  return !plain(file, next).trim() && Boolean(plain(file, file.content).trim())
}
async function write(library: AgentLibrary, call: WriteCall, review: boolean): Promise<Output> {
  const path = call.arguments.path
  const file = resolveEntry(library, path)
  validateTarget(library, file, call)
  const target = file ?? newEntry(library, path)
  if (
    target.kind === "chapter" &&
    library.targetOrder !== undefined &&
    target.order !== library.targetOrder
  ) {
    throw new ToolProblem(
      `作者指定了第${library.targetOrder}章，当前选中的是第${target.order}章。请核对目录后再提交。`
    )
  }
  const key = writeKey(call, target)
  if (library.committed.has(key)) {
    return duplicate(target.path)
  }
  const current = file ? await readCurrent(library, file) : undefined
  const { mode, next, content, patch } = change(call, target, current)
  if (target.kind === "document") {
    guardSkillDocument(library, target.title, next)
  }
  if (current && preventsEmptyFile(current, next)) {
    throw new ToolProblem("修改会清空原文，未执行。")
  }
  if (current && current.content === next) {
    return {
      label: `无改动 · ${target.path}`,
      content: "内容已经一致，无需再次保存。",
      duplicate: true,
    }
  }
  if (new TextEncoder().encode(next).byteLength > 1_000_000) {
    throw new ToolProblem("目标超过篇幅上限，请分章处理。")
  }
  let result: Output
  if (review) {
    const proposal: ProjectWriteProposal = {
      kind: target.kind,
      ...(file ? { id: file.id } : {}),
      path: target.path,
      mode,
      content,
      ...(patch ? { patch } : {}),
      ...(call.name === "file_format" ? { format: call.arguments, formatSummary: content } : {}),
    }
    result = {
      proposal,
      label: `待作者采用 · ${target.path}`,
      content: "草稿已生成，尚未保存。请等待作者采用。",
      stamp: file?.updatedAt.getTime(),
    }
  } else {
    result = await save(library, target, call, key, next, current)
  }
  library.committed.add(key)
  if (!file) {
    rememberCreated(library, call, result)
  }
  return result
}
function rememberCreated(library: AgentLibrary, call: WriteCall, result: Output) {
  if (result.mutation) {
    const created = library.files.find((f) => f.id === result.mutation?.id)
    if (created) {
      library.committed.add(writeKey(call, created))
    }
  }
}
const writers = new Map<string, Promise<unknown>>()
export async function serializeBook<T>(id: string, action: () => Promise<T>): Promise<T> {
  const previous = writers.get(id)
  const next = (previous ?? Promise.resolve()).catch(() => undefined).then(action)
  writers.set(id, next)
  try {
    return await next
  } finally {
    if (next === writers.get(id)) {
      writers.delete(id)
    }
  }
}
async function workspaceChange(
  library: AgentLibrary,
  call: VerifiedCall,
  review: boolean
): Promise<Output> {
  if (library.scope === "append") {
    throw new ToolProblem("本轮仅允许续写，不修改其他内容。")
  }
  for (const value of Object.values(call.arguments).flat()) {
    if (typeof value === "string") {
      validateText(value)
    }
  }
  const key = signature([call.name, call.arguments])
  if (library.committed.has(key)) {
    return duplicate("本书")
  }
  const edit = await planBookChange(library, call.name, call.arguments)
  const label = (review ? "待作者采用 · " : "已保存 · ") + edit.label
  if (!review) {
    edit.saved = true
    library.signal?.throwIfAborted()
    await commitBookChange(library, edit, false, library.saveReceipt?.({ label, edit }, [key]))
  }
  library.committed.add(key)
  return { label, content: (review ? "仅生成提议，未保存。" : "已保存。") + edit.after, edit }
}

const privateQuery =
  /[\\<>\r\n]|(?:[\p{L}\d_.-]+@[\p{L}\d.-]+\.\w+)|(?:\b(?:sk-|bearer\s|password\s*[=:]|token\s*[=:]|api[_-]?key\s*[=:])|\b[\w-]{32,}\b|(?<!\d)\d{11,}(?!\d))/iu

async function checkSearch(library: AgentLibrary, query: string) {
  if (query.length > 100 || privateQuery.test(query)) {
    throw new ToolProblem("请改用简短的公开关键词，不要提交隐私、原稿、密钥或路径。")
  }
  if (await includesBookText(library, query)) {
    throw new ToolProblem("检索词包含书内原文，未发送。请先提取简短的公开主题。")
  }
}

async function readSkill(
  library: AgentLibrary,
  call: Extract<VerifiedCall, { name: "skill_view" }>
): Promise<Output> {
  if (!library.userId) {
    throw new ToolProblem("需要登录后才能读取技能。")
  }
  const result = await viewSkill({
    ...call.arguments,
    userId: library.userId,
    projectId: library.projectId,
    skillIds: library.skillIds,
    auto: library.autoSkills,
  })
  if (!result.ok) {
    throw new ToolProblem(result.error ?? "无法读取技能。")
  }
  const label = result.name ? `加载技能 · ${result.name}` : "浏览技能库"
  const content = result.skills
    ? result.skills.map((item) => `${item.name} (${item.id}) ${item.description}`).join("\n") ||
      "没有匹配的技能。"
    : [result.content, result.paths?.length ? `可查阅资料 ${result.paths.join("、")}` : ""]
        .filter(Boolean)
        .join("\n")
  return { label, content, nextOffset: result.nextOffset }
}
async function run(
  library: AgentLibrary,
  call: VerifiedCall,
  review: boolean,
  searchConfig: WebSearchConfig
): Promise<Output> {
  library.signal?.throwIfAborted()
  switch (call.name) {
    case "file_list":
      return listFiles(library, call.arguments)
    case "file_read":
      return await readFile(library, call.arguments)
    case "chapter_check":
      return await chapterCheck(library, call.arguments)
    case "writing_guide":
      if (library.autoSkills === false && call.arguments.kind !== "outline") {
        throw new ToolProblem("本轮未启用自动选用技能。请用 skill_view 查阅作者指定的技能。")
      }
      return writingGuide(call.arguments)
    case "skill_view":
      return await readSkill(library, call)
    case "writing_workflow":
      return await runWorkflow(library, call.arguments)
    case "file_format":
    case "file_write":
    case "file_patch":
      return await write(library, call, review)
    case "story_lookup":
      return await lookup(library, call.arguments)
    case "story_search":
      return await searchBook(library, call.arguments)
    case "version_read":
      return await history(library, call.arguments)
    case "story_add": {
      if (library.scope === "append") {
        throw new ToolProblem("本轮仅允许续写，不修改设定。")
      }
      const args = call.arguments
      validateText(args.description)
      validateText(args.title)
      const target = args.path ? requireEntry(library, args.path).id : null
      const key = signature(["story_add", args.kind, target, fold(args.title), args.description])
      if (library.committed.has(key)) {
        return duplicate(args.title)
      }
      const result = await addStoryItem(library, args, review, key)
      library.committed.add(key)
      return result
    }
    case "web_search": {
      await checkSearch(library, call.arguments.query)
      const search = await searchWeb({
        config: searchConfig,
        query: call.arguments.query,
        signal: library.signal,
      })
      return {
        label: `联网检索 · ${call.arguments.query}`,
        content: renderWebSearchResults(search.results) || "未找到结果。",
      }
    }
    case "ask_user":
      throw new ToolProblem("请单独请求作者选择。")
    default:
      if (isBookChange(call.name)) {
        return await workspaceChange(library, call, review)
      }
      throw new ToolProblem("工具不可用。")
  }
}
export async function executeProjectAgentTool(
  options: AgentToolOptions
): Promise<ProjectAgentToolResult> {
  const name = options.call.name
  const legacy = options.allowProjectWrites === true ? "auto" : "read"
  const mode = options.writeMode === undefined ? legacy : options.writeMode
  const allowed = mode === "auto" || mode === "review"
  if (isAgentWrite(name) && !allowed) {
    return { name, label: "写入需要授权", content: "当前为只读模式。", error: true }
  }
  try {
    const checked = checkCall(options.call, {
      write: allowed,
      network: options.webSearch === true,
      skillOnly: options.library?.skillOnly === true,
    })
    if (!checked.ok) {
      throw new ToolProblem(checked.problem)
    }
    const library = options.library ?? (await openLibrary(options.projectId))
    if (library.projectId !== options.projectId) {
      throw new ToolProblem("书籍不匹配。")
    }
    const execute = () => run(library, checked.call, mode === "review", options.searchConfig)
    const result = isAgentWrite(name)
      ? await serializeBook(options.projectId, execute)
      : await execute()
    return { name, ...result }
  } catch (error) {
    options.library?.signal?.throwIfAborted()
    const content =
      error instanceof ToolProblem ? error.message : "工具暂时不可用，请核对当前书籍和目标后重试。"
    return { name, label: "本步未执行", content, error: true }
  }
}
export function renderProjectToolResults(results: ProjectAgentToolResult[]) {
  return results
    .map(
      (r) =>
        `${r.name}（${r.error ? "失败" : feedbackStatus(r)}）${r.label}\n${r.content.slice(0, 16_000)}`
    )
    .join("\n\n")
}
function feedbackStatus(r: ProjectAgentToolResult) {
  return r.proposal || (r.edit && !r.edit.saved) ? "待采用，尚未保存" : "成功"
}
