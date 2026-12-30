import type { StreamPreparationSuccess } from "../routers/ai"
import {
  checkCall,
  isAgentTool,
  isAgentWrite,
  MAX_BATCH,
  type PendingCall,
  type ToolPermissions,
  toolTitle,
  type VerifiedCall,
} from "./agent-catalog"
import { type AgentGateway, AgentPause } from "./agent-gateway"
import { type AgentJournal, AgentReply, type AgentRunStep, joinReply } from "./agent-journal"
import type { LocalCommand } from "./agent-shortcuts"
import {
  type Feedback,
  feedbackMessages,
  publicProse,
  readAgentRound,
  type WireRound,
} from "./agent-wire"
import {
  recoverNewBookPlainTextQuestions,
  repairNewBookQuestionPresentation,
} from "./new-book-workflow"
import {
  type AgentQuestion,
  containsProjectToolCall,
  parseAgentQuestionContext,
  parseAgentQuestions,
  shouldBypassAgentQuestions,
} from "./project-agent-protocol"
import {
  executeProjectAgentTool,
  type ProjectAgentToolResult,
  type ProjectWriteMode,
} from "./project-agent-tools"
import { allowPlainDraft, type ProjectAgentWriteIntent } from "./project-agent-write-intent"
import type { WebSearchConfig } from "./web-search"

const MAX_REQUESTS = 24
const MAX_ACTIONS = 64
const MAX_FIXES = 3
const MAX_CONTINUATIONS = 2
const summaryPattern =
  /^(?:好[的哒]?[,，。！!]|当然|我(?:已|会|将|可以|无法|不能|来)|已(?:完成|帮|写入|保存|为你|替换|修改|生成|成功|按|经)|无法|抱歉|请(?:提供|告诉|确认|选择|检查|查看|先)|以下是|这是(?:我|为)|作为(?:一个)?(?:AI|助手)|sorry\b|I (?:can|will|have)|here(?:'s| is)|done[.!]?|```|<[/!]?[a-z]|[[{]\s*["{])/iu
const partialMarker = /\[\[\/?TOOL|<\/?(?:tool_call|function|think(?:ing)?)\b/iu
const endsInQuestion = /[？?]\s*$/u
const explicitRewrite =
  /^(?:请|帮我|请帮我)?(?:改写|重写|替换)(?:当前(?:内容|正文|章节|文档|资料)|整篇|全文|整章)[。！!.\s]*$/u
const safeName = /^[\w.-]{1,80}$/u
interface EngineOptions {
  gateway: AgentGateway
  journal: AgentJournal
  mode: ProjectWriteMode
  newBook: boolean
  original: string
  permissions: ToolPermissions
  required: ProjectAgentWriteIntent | null
  resumed: boolean
  search: WebSearchConfig
  signal: AbortSignal
}
function detail(input: VerifiedCall) {
  const args = input.arguments
  if ("path" in args && args.path) {
    return args.path
  }
  if ("title" in args) {
    return args.title
  }
  if ("query" in args && args.query) {
    return args.query.slice(0, 160)
  }
  if ("category" in args) {
    return args.category
  }
  return
}

function feedback(result: ProjectAgentToolResult): Feedback {
  const saved =
    result.proposal ||
    (result.edit && !result.edit.saved) ||
    (result.addition && !result.addition.id)
      ? "仅生成草稿"
      : "成功"
  const status = result.error ? "失败" : saved
  const next = result.nextOffset ? `[下一页请保留原参数并设 offset=${result.nextOffset}]\n` : ""
  return {
    content: `[${status}] ${result.label}\n${next}${result.content}`,
    error: result.error,
  }
}
function cleanName(name: string) {
  return safeName.test(name) ? name : "unknown"
}
function validQuestions(questions: AgentQuestion[]) {
  const ids = new Set<string>()
  for (const q of questions) {
    if (Object.hasOwn(Object.prototype, q.id) || ids.has(q.id)) {
      return false
    }
    ids.add(q.id)
    const choices = q.options
    const labels = new Set(choices.map((o) => o.label.trim()))
    const values = new Set(choices.map((o) => o.value))
    if (labels.size !== choices.length || values.size !== choices.length) {
      return false
    }
  }
  return questions.length > 0
}
export class AgentEngine {
  private readonly options: EngineOptions
  private readonly journal: AgentJournal
  private readonly gateway: AgentGateway
  private actions = 0
  private fixes = 0
  private continuations = 0
  private emptyRounds = 0
  private safeToSave = true
  private reviewFallback = false
  private readonly failedInBatch = new Set<string>()
  private readonly pending = new Map<string, string>()
  private readonly batches = new Map<string, number>()
  // This buffer is only for interrupted chapter drafts. The journal holds
  // the public conversation across *all* rounds, never a source for writes.
  private committedText = ""
  private beforeDraft = ""
  private unverified = false
  private requestedSkill = false
  constructor(options: EngineOptions) {
    this.options = options
    this.journal = options.journal
    this.gateway = options.gateway
    this.safeToSave = !(options.newBook || options.resumed)
  }
  private async reject(name: string, problem: string): Promise<Feedback> {
    const key = cleanName(name)
    this.failedInBatch.add(key)
    this.pending.set(key, problem)
    this.safeToSave = false
    await this.journal.step({
      id: crypto.randomUUID(),
      type: "tool",
      toolName: key,
      title: `${toolTitle(name)}未执行`,
      status: "failed",
      output: problem,
    })
    await this.journal.save()
    return { error: true, content: `[失败] ${problem}` }
  }
  private async perform(call: VerifiedCall, reviewOnly = false) {
    const { mode, search, permissions, signal } = this.options
    const library = this.journal.library
    if (!library) {
      throw new AgentPause("请先打开一本书。")
    }
    signal.throwIfAborted()
    const step: AgentRunStep = {
      id: crypto.randomUUID(),
      type: "tool",
      toolName: call.name,
      title: toolTitle(call.name),
      input: detail(call),
      status: "running",
    }
    await this.journal.step(step)
    const result = await executeProjectAgentTool({
      call,
      projectId: library.projectId,
      library,
      writeMode: reviewOnly ? "review" : mode,
      searchConfig: search,
      webSearch: permissions.network,
    })
    if (result.error) {
      this.failedInBatch.add(call.name)
      this.pending.set(call.name, result.content)
    } else {
      this.resolved(call.name)
      // Re-reading after a real save checks new state. A duplicate, a draft,
      // or a failed action does not reset the repetition limit.
      if (result.mutation || result.addition?.id || result.edit?.saved) {
        this.batches.clear()
      }
    }
    await this.journal.record(
      {
        ...step,
        title: result.label,
        status: result.error ? "failed" : "completed",
        output:
          !result.error && ["skill_view", "skill_save", "writing_workflow"].includes(call.name)
            ? undefined
            : result.content.slice(0, 1500).toWellFormed(),
      },
      result
    )
    return result
  }
  private resolved(name: string) {
    if (!this.failedInBatch.has(name)) {
      this.pending.delete(name)
    }
    if (name === "skill_save" && this.options.permissions.skillOnly) {
      // A successful registration supersedes an earlier attempt to use
      // a document as a substitute. No ordinary book writes were allowed.
      for (const key of ["file_write", "file_patch", "material_save"]) {
        this.pending.delete(key)
      }
    }
    if (name === "file_write" || name === "file_patch") {
      for (const key of ["file_write", "file_patch"]) {
        if (!this.failedInBatch.has(key)) {
          this.pending.delete(key)
        }
      }
    }
  }
  async local(command: LocalCommand) {
    let text = command.help ?? ""
    if (command.call) {
      const check = checkCall(command.call, { write: false, network: false })
      if (check.ok) {
        const result = await this.perform(check.call)
        if (result.nextOffset) {
          this.journal.state.nextLookup = {
            name: check.call.name,
            arguments: { ...check.call.arguments, offset: result.nextOffset },
          }
        }
        text = `${result.label}\n\n${readableResult(result)}`
      } else {
        text = check.problem
      }
    }
    await this.journal.replace(text)
    await this.journal.save("completed")
  }
  private async question(call: VerifiedCall) {
    if (
      !this.options.newBook &&
      this.options.mode === "auto" &&
      shouldBypassAgentQuestions(this.options.original)
    ) {
      return await this.reject(
        "ask_user",
        "作者已指定新文件。缺少正文时可创建空白资料，无需再问用途。"
      )
    }
    const questions = parseAgentQuestions(call)
    const context = parseAgentQuestionContext(call)
    const presentation = this.options.newBook
      ? repairNewBookQuestionPresentation(call, questions, context)
      : { questions, context: context ?? undefined }
    if (!validQuestions(presentation.questions)) {
      return await this.reject(
        "ask_user",
        "请提供 1–3 个具体问题，问题编号不能重复，每题 2–4 个不同的选项。"
      )
    }
    if (presentation.context) {
      const reply = new AgentReply(this.journal, false, this.checkClaims())
      await reply.push(publicProse(presentation.context), true)
    }
    await this.journal.ask(presentation.questions)
  }
  private checkBudget(round: WireRound) {
    this.actions += round.calls.length
    if (this.actions > MAX_ACTIONS) {
      throw new AgentPause("已到本轮操作上限。")
    }
    const repeated = JSON.stringify(round.calls.map((c) => [c.name, c.arguments]))
    const count = (this.batches.get(repeated) ?? 0) + 1
    if (count > 3) {
      throw new AgentPause("模型重复了同一组操作，已暂停以避免空转。")
    }
    this.batches.set(repeated, count)
  }
  private blockedBySource(invalid: boolean) {
    return invalid || Array.from(this.failedInBatch).some((key) => !isAgentWrite(key))
  }
  private async batch(round: WireRound) {
    // A plain reply after consulting sources may contain analysis and prose.
    // Keep the author in control of any inferred edit in that case.
    this.reviewFallback = true
    if (round.calls.some((c) => isAgentWrite(c.name))) {
      this.safeToSave = false
    }
    this.checkBudget(round)
    this.failedInBatch.clear()
    this.journal.library?.refreshed.clear()
    const checks = round.calls.map((call) => checkCall(call, this.options.permissions))
    const mixed = round.calls.length > 1 && round.calls.some((c) => c.name === "ask_user")
    const hasInvalid = checks.some((check) => !check.ok)
    const feedbacks: Feedback[] = []
    for (const [i, checked] of checks.entries()) {
      this.options.signal.throwIfAborted()
      const { name } = round.calls[i]
      if (mixed) {
        feedbacks.push(await this.reject(name, "提问必须单独进行，本批未执行。请先核对目标。"))
      } else if (!checked.ok) {
        feedbacks.push(await this.reject(name, checked.problem))
      } else if (isAgentWrite(name) && this.blockedBySource(hasInvalid)) {
        feedbacks.push(
          await this.reject(
            name,
            "同一批有非法参数或前面的查询失败，本次未写入。请先核对资料后提交。"
          )
        )
      } else if (name === "ask_user") {
        const issue = await this.question(checked.call)
        if (!issue) {
          return true
        }
        feedbacks.push(issue)
      } else {
        feedbacks.push(feedback(await this.perform(checked.call)))
      }
    }
    await this.submitResults(round, feedbacks)
    return false
  }
  private async submitResults(round: WireRound, feedbacks: Feedback[]) {
    const failed = feedbacks.filter((f) => f.error)
    if (failed.length) {
      this.fixes++
      if (this.fixes >= MAX_FIXES) {
        throw new AgentPause(`连续多次未能完成操作。${failed[0].content.slice(0, 240)}`)
      }
      await this.journal.activity("已返回具体原因，正在调整下一步")
    } else {
      for (const name of this.pending.keys()) {
        if (!isAgentTool(name)) {
          this.pending.delete(name)
        }
      }
      this.pending.delete("ask_user")
      this.fixes = 0
    }
    const summary = feedbacks.map((f) => f.content.split("\n")[0]).join("、")
    this.gateway.push(feedbackMessages(round, feedbacks), summary)
  }
  private canContinueProse(round: WireRound) {
    const text = round.text.trim()
    if (!text || partialMarker.test(text) || containsProjectToolCall(text)) {
      return false
    }
    if (round.state === "length") {
      return true
    }
    return (
      round.state === "incomplete" &&
      !!this.options.required &&
      text.length >= 12 &&
      !summaryPattern.test(text)
    )
  }
  private async repair(round: WireRound) {
    if (round.state === "blocked") {
      throw new AgentPause("模型没有完成这次请求，未执行本轮操作。")
    }
    if (this.canContinueProse(round)) {
      this.reviewFallback = true
      this.committedText = joinReply(this.committedText, round.text, true)
      if (++this.continuations > MAX_CONTINUATIONS) {
        throw new AgentPause("回答太长，请缩小范围或继续。")
      }
      this.gateway.push([
        { role: "assistant", content: round.text.slice(-12_000) },
        { role: "user", content: "从最后一句接着输出正文，不要重复已写段落或执行任何修改。" },
      ])
      await this.journal.activity(
        round.state === "length"
          ? "已保留已有段落，正在继续生成"
          : "连接中断，已保留收到的段落，正在尝试续接"
      )
      return
    }
    this.safeToSave = false

    if (++this.emptyRounds > 2) {
      throw new AgentPause("没有收到完整回复，请稍后继续。")
    }
    if (round.state === "malformed") {
      this.gateway.push([
        {
          role: "user",
          content: `工具参数未完整解析，本批没有执行。请按工具格式重新提交，每批最多 ${MAX_BATCH} 个，不要混用工具格式。`,
        },
      ])
      await this.journal.activity("参数不完整，正在请求模型修正")
    } else {
      if (round.state === "length") {
        this.gateway.push([
          { role: "user", content: "上次输出被截断，本批未执行。请把长内容拆成较小的段落后重试。" },
        ])
      }
      await this.journal.activity("本次回复不完整，未执行其中的操作。正在重试当前步骤")
    }
  }
  private async autoDraft(text: string) {
    const required = this.options.required
    if (
      !(
        required &&
        !this.pending.size &&
        this.safeToSave &&
        text.trim() &&
        allowPlainDraft(this.options.original)
      )
    ) {
      return
    }
    if (
      summaryPattern.test(text.trim()) ||
      partialMarker.test(text) ||
      containsProjectToolCall(text) ||
      text.trimEnd().endsWith("？")
    ) {
      this.pending.set("file_write", "没有收到可直接写入的正文，原稿未变。")
      return
    }
    const call: PendingCall = { name: "file_write", arguments: { ...required, content: text } }
    const checked = checkCall(call, this.options.permissions)
    if (checked.ok) {
      const inferredOverwrite =
        required.mode === "overwrite" && !explicitRewrite.test(this.options.original)
      await this.perform(checked.call, this.reviewFallback || inferredOverwrite)
    } else {
      await this.reject(call.name, checked.problem)
    }
  }
  private savedCount() {
    const { mutations, edits = [], additions } = this.journal.state
    return (
      mutations.length + edits.filter((e) => e.saved).length + additions.filter((a) => a.id).length
    )
  }
  private checkClaims() {
    return (
      !!this.journal.library &&
      (this.journal.library.skillDocumentBlocked === true ||
        !(this.options.resumed || this.savedCount()))
    )
  }
  private async correctSkill(output: string) {
    const { permissions, resumed } = this.options
    if (
      !(permissions.skillOnly && permissions.write) ||
      resumed ||
      this.journal.state.edits?.some((e) => e.tool === "skill_save") ||
      endsInQuestion.test(output)
    ) {
      return false
    }
    if (this.requestedSkill) {
      if (!this.pending.has("skill_save")) {
        this.pending.set("skill_save", "未收到技能保存结果，技能库未更改。")
      }
      return false
    }
    this.requestedSkill = true
    this.committedText = ""
    await this.journal.save()
    this.gateway.push([
      { role: "assistant", content: output.slice(-12_000) },
      {
        role: "user",
        content:
          "程序尚未收到技能保存结果。请根据原要求调用 skill_save，等工具返回后再说明实际结果。缺少必要信息时先向我提问。",
      },
    ])
    await this.journal.activity("正在核对技能是否已保存")
    return true
  }
  private skillNotes() {
    const journal = this.journal
    const edits = journal.state.edits ?? []
    const skillChanges = edits.filter((e) => e.tool === "skill_save")
    if (journal.library?.skillDocumentBlocked && !skillChanges.length) {
      this.pending.set(
        "skill_save",
        "技能库未更改。请在「技能库」中选择「让助手编写」，再发送要求。"
      )
    }
    const notes: string[] = []
    if (skillChanges.some((e) => e.saved)) {
      notes.push("已保存到本书技能库。")
    }
    if (skillChanges.some((e) => !e.saved)) {
      notes.push("技能草稿已生成，采用后才会保存到本书技能库。")
    }
    return notes
  }
  private async finish(output: string) {
    const journal = this.journal
    const text = joinReply(this.committedText, output, true).trim()
    if (this.options.newBook) {
      const recovered = recoverNewBookPlainTextQuestions(
        journal.text.slice(this.beforeDraft.length).trim()
      )
      if (recovered.questions.length) {
        await journal.ask(recovered.questions, recovered.context, this.beforeDraft)
        return
      }
    }
    if (!this.unverified) {
      await this.autoDraft(text)
    }
    const { proposals, additions, edits = [] } = journal.state
    const saved = this.savedCount()
    const waiting =
      proposals.length +
      edits.filter((e) => !e.saved).length +
      additions.filter((a) => !a.id).length
    const notes = this.skillNotes()
    const skillReceipt = notes.length > 0
    const failed = this.pending.size > 0
    if (failed) {
      notes.push(`尚未完成。${[...new Set(this.pending.values())].slice(-2).join(" ")}`)
    }
    if (waiting && !text && !skillReceipt) {
      notes.push("修改已整理为草稿。")
    }
    const unverified = !saved && this.unverified
    if (unverified && !waiting && !failed) {
      notes.push("本轮没有修改书中内容。")
    }
    if (unverified && waiting && !failed && !skillReceipt) {
      notes.push("修改已整理为草稿，采用后才会保存。")
    }
    if (!(text || notes.length || saved)) {
      throw new AgentPause("模型没有返回可显示的内容。")
    }
    if (!text && saved && !notes.length) {
      notes.push(`已保存 ${saved} 项修改。`)
    }
    await journal.replace(joinReply(journal.text.trimEnd(), notes.join("\n\n")))
    await journal.step({
      id: crypto.randomUUID(),
      type: "result",
      title: resultTitle(failed, waiting, saved),
      status: failed ? "failed" : "completed",
      summary: notes.join(" ") || undefined,
    })
    await journal.save(failed ? "interrupted" : "completed")
  }
  private async consume(round: WireRound) {
    if (round.state !== "complete") {
      await this.repair(round)
      return false
    }
    if (round.calls.length) {
      if (this.committedText) {
        throw new AgentPause("正文续接期间出现新的操作请求，本步未执行。")
      }
      this.emptyRounds = 0
      return await this.batch(round)
    }
    if (
      !(
        round.text.trim() ||
        this.committedText ||
        this.journal.state.mutations.length ||
        this.journal.state.proposals.length ||
        this.journal.state.edits?.length ||
        this.journal.state.additions.length
      )
    ) {
      await this.repair({ ...round, state: "incomplete" })
      return false
    }
    if (await this.correctSkill(joinReply(this.committedText, round.text, true))) {
      return false
    }
    await this.finish(round.text)
    return true
  }
  async run(first: StreamPreparationSuccess) {
    for (let i = 0; i < MAX_REQUESTS; i++) {
      this.options.signal.throwIfAborted()
      const current = i === 0 ? first : await this.gateway.next()
      for (const note of this.gateway.takeNotes()) {
        await this.journal.activity(note)
      }
      if (!this.committedText) {
        this.beforeDraft = this.journal.text
      }
      const reply = new AgentReply(this.journal, !!this.committedText, this.checkClaims())
      const round = await readAgentRound({
        response: current.response,
        protocol: current.protocol,
        project: Boolean(this.journal.library),
        signal: this.options.signal,
        onText: (text) => reply.push(text),
      })
      await reply.push("", true)
      this.unverified ||= reply.unverified
      if (round.state !== "complete" || round.calls.length) {
        await this.journal.save()
      }
      if (await this.consume(round)) {
        return
      }
    }
    throw new AgentPause("本轮步骤较多，已保留进度。")
  }
}

function resultTitle(failed: boolean, waiting: number, saved: number) {
  if (failed) {
    return "还有步骤未完成"
  }
  if (waiting) {
    return "草稿待审阅"
  }
  return saved ? "已保存修改" : "已答复"
}

const offsetInfo = /（offset=\d+）/gu
const revisionCode = /　revisionId=[^\n]+/gu
const revisionLabels: Record<string, string> = {
  auto: "自动保存",
  before_ai: "助手写入前",
  manual: "手动保存",
  restore: "恢复前",
  before_replace: "替换前",
}
const reasons = /　(auto|before_ai|manual|restore|before_replace)　/gu
function readableResult(result: ProjectAgentToolResult) {
  if (result.name === "story_search") {
    return result.content.replace(offsetInfo, "")
  }
  if (result.name === "version_read") {
    return result.content
      .replace(revisionCode, "")
      .replace(reasons, (_, key: string) => `　${revisionLabels[key]}　`)
  }
  return result.content
}
