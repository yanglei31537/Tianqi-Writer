import { eq } from "drizzle-orm"
import { db } from "../db"
import { aiChatMessage } from "../db/schema"
import type { PendingCall } from "./agent-catalog"
import { receiptUpdate } from "./agent-commit"
import type { AgentLibrary } from "./agent-library"
import type { StoryAddition } from "./agent-story"
import { type BookChange, publicEdits } from "./book-change"
import type { AgentQuestion } from "./project-agent-protocol"
import type {
  ProjectAgentToolResult,
  ProjectWriteMode,
  ProjectWriteProposal,
} from "./project-agent-tools"

export type AgentMessageStatus = "completed" | "interrupted" | "running" | "waiting_user"
export interface AgentRunStep {
  detail?: string
  id: string
  input?: string
  output?: string
  status: "completed" | "failed" | "running" | "waiting"
  summary?: string
  title: string
  toolName?: string
  type: "analysis" | "confirmation" | "question" | "result" | "system" | "tool"
}
export type AgentMutation = NonNullable<ProjectAgentToolResult["mutation"]>
export interface AgentChanges {
  additions: StoryAddition[]
  decisions: Record<string, "accepted" | "dismissed" | "undone">
  edits?: BookChange[]
  mutations: AgentMutation[]
  proposalStamps: (number | null)[]
  proposals: ProjectWriteProposal[]
  savedStamps: Record<string, number>
}
export interface AgentResume {
  active?: string
  autoSkills?: boolean
  keys: string[]
  mode: ProjectWriteMode
  receipts: string[]
  skillAuthoring?: boolean
  skillIds?: string[]
  task: string
  web: boolean
}
export interface AgentMessageMetadata extends AgentChanges {
  activities: string[]
  nextLookup?: PendingCall
  questions?: AgentQuestion[]
  resume?: AgentResume
  skillAuthoringMode?: ProjectWriteMode
  status: AgentMessageStatus
  steps: AgentRunStep[]
}
export function parseStoredAgentMetadata(value: string | null) {
  if (!value) {
    return null
  }
  try {
    const parsed = JSON.parse(value)
    return parsed && typeof parsed === "object" ? (parsed as AgentMessageMetadata) : null
  } catch {
    return null
  }
}
export function emptyChanges(): AgentChanges {
  return {
    mutations: [],
    edits: [],
    proposals: [],
    additions: [],
    proposalStamps: [],
    savedStamps: {},
    decisions: {},
  }
}
export function rememberChange(
  book: AgentChanges,
  result: Pick<ProjectAgentToolResult, "mutation" | "proposal" | "addition" | "stamp" | "edit">
) {
  const { mutation, proposal, addition, stamp } = result
  if (result.edit) {
    book.edits ??= []
    book.edits.push(result.edit)
  }
  if (mutation) {
    if (!book.mutations.some((e) => e.id === mutation.id && e.kind === mutation.kind)) {
      book.mutations.push(mutation)
    }
    if (stamp) {
      book.savedStamps[mutation.id] = stamp
    }
  }
  if (proposal) {
    book.proposals.push(proposal)
    book.proposalStamps.push(stamp ?? null)
  }
  if (addition) {
    book.additions.push(addition)
  }
}
const continueTask =
  /^(?:请)?(?:继续(?:上次|刚才|上一个|上一轮|执行|完成|处理|未完成的|之前的)?(?:的)?(?:任务|工作|步骤)?|从上次中断处继续|恢复任务|resume|continue)[！!。.\s]*$/iu
const answerPrefix = /^以下是我对上一轮关键设定的确认[：:]/u
export function resumeTask(message: string, value: string | null, interview = false) {
  const input = message.trim()
  const answer = !interview && answerPrefix.test(input)
  const continuation = continueTask.test(input)
  if (!(answer || continuation)) {
    return
  }
  const metadata = parseStoredAgentMetadata(value)
  if (!metadata?.resume?.task) {
    return
  }
  if (continuation && ["interrupted", "running"].includes(metadata.status)) {
    return metadata.resume
  }
  if (
    answer &&
    metadata.status === "waiting_user" &&
    metadata.questions?.some((q) => input.includes(`- [${q.id}]`))
  ) {
    return metadata.resume
  }
}
export function effectiveMode(mode: ProjectWriteMode, previous?: AgentResume) {
  if (mode === "read" || previous?.mode === "read") {
    return "read"
  }
  if (mode === "review" || previous?.mode === "review") {
    return "review"
  }
  return "auto"
}
export type AgentSend = (event: string, data: Record<string, unknown>) => Promise<void>
const boundary = /[。！？.!?\n]/u
const clause = /(?<=[。！？.!?\n，,；;])/u
const clauseEnd = /[。！？.!?\n，,；;]$/u
const dialogue = /[“”「」『』"\n]/gu
const claimStarts = [
  "已",
  "成功",
  "我已",
  "我为",
  "我帮",
  "本轮已",
  "本次已",
  "技能已",
  "正文已",
  "原稿已",
  "章节已",
  "i've ",
  "i have ",
  "i saved",
  "i created",
  "successfully ",
]
const skillStarts = ["技能", "两样", "两项", "都已", "已经", "注册", "创建", "建好"]
const skillSuccess =
  /^(?:(?:我|本轮|本次)?(?:已(?:经)?|成功)(?:为你|帮你)?(?:建好|建成|注册|提交|创建完成)|(?:技能.{0,45}|两样东西|两项|都)(?:都|已经?|成功)?(?:保存成功|已保存|创建成功|已创建|注册成功|已注册|已提交|已加入|已建好|保存到|加入技能库|存入技能库))/u
const marker = /\*\*/gu
const claimLead = /^(?:我|本轮|本次)?(?:已经?(?:[为帮][你您])?(?:成功)?|成功|[为帮][你您])/u
const savedSubject =
  /^(?:技能|正文|原稿|章节)已经?(?:成功)?(?:保存|写入|修改|创建|更新|替换)(?!的)/u
const savedAction = /^(?:[将把].{1,40}?)?(?:保存|写入|落盘|存入|加入技能库)(?!的)/u
const bookAction =
  /^(?:创建|添加|更新|修改|替换|新建|收录)(?!的).{0,24}(?:技能|章节|第.{1,6}章|正文|资料|文档|文件|原稿|人物卡|设定|素材|细纲|大纲|书名)/u
const englishAction =
  /^(?:i(?:'ve| have)? |successfully )(?:successfully )?(?:saved|wrote|created|updated|edited)\b/iu

// The author may be quoting a past operation or writing dialogue. Only a
// short, direct statement about a write needs a matching receipt.
function claimsWrite(text: string) {
  const action = text.replace(claimLead, "")
  return (
    savedSubject.test(text) ||
    englishAction.test(text) ||
    (action !== text && (savedAction.test(action) || bookAction.test(action)))
  )
}

// A retry can replay the entire answer. A continuation can also repeat the
// last sentence from the provider's context window. Keep short matches only
// at a sentence boundary so ordinary repeated characters survive.
function replayLength(before: string, next: string) {
  if (!(before && next)) {
    return 0
  }
  if (next.startsWith(before)) {
    return before.length
  }
  const start = Math.max(0, before.length - Math.min(12_000, next.length))
  for (let i = before.indexOf(next[0], start); i >= 0; i = before.indexOf(next[0], i + 1)) {
    const size = before.length - i
    if ((size >= 8 || !i || boundary.test(before[i - 1])) && next.startsWith(before.slice(i))) {
      return size
    }
  }
  return 0
}
export function joinReply(before: string, next: string, continuation = false) {
  if (!(before && next)) {
    return before || next
  }
  const replay = replayLength(before, next)
  if (replay || continuation || before.endsWith("\n\n")) {
    return before + next.slice(replay)
  }
  return before + (before.endsWith("\n") ? "\n" : "\n\n") + next
}

// Only public text reaches the journal. Hold an ambiguous prefix until it
// diverges from the previous round, and claims until their sentence ends.
export class AgentReply {
  private readonly journal: AgentJournal
  private readonly continuation: boolean
  private readonly checkClaims: boolean
  private pending = ""
  private prefix = ""
  private started = false
  private clauseStart = true
  private quoted = false
  unverified = false
  constructor(journal: AgentJournal, continuation: boolean, checkClaims: boolean) {
    this.journal = journal
    this.continuation = continuation
    this.checkClaims = checkClaims
  }
  private filterClause(part: string, end: boolean) {
    const closed = clauseEnd.test(part)
    if (this.clauseStart && !this.quoted && part.length <= 160) {
      const text = part.replace(marker, "").trim().toLowerCase()
      const checkingSkill =
        this.journal.library?.skillDocumentBlocked || this.journal.library?.skillOnly
      if (
        !(end || closed) &&
        (claimStarts.some((start) => start.startsWith(text) || text.startsWith(start)) ||
          (checkingSkill &&
            skillStarts.some((start) => start.startsWith(text) || text.startsWith(start))))
      ) {
        this.pending = part
        return ""
      }
      if (claimsWrite(text) || (checkingSkill && skillSuccess.test(text))) {
        this.unverified = true
        return ""
      }
    }
    for (const [char] of part.matchAll(dialogue)) {
      this.quoted = char === '"' ? !this.quoted : "“「『".includes(char)
    }
    this.clauseStart = closed
    return part
  }
  private filter(chunk: string, end: boolean) {
    if (!this.checkClaims) {
      return chunk
    }
    const parts = (this.pending + chunk).split(clause)
    this.pending = ""
    return parts.map((part) => this.filterClause(part, end)).join("")
  }
  async push(chunk: string, end = false) {
    let delta = this.filter(chunk, end)
    if (!this.started) {
      const before = this.journal.text
      this.prefix += delta
      if (!this.continuation) {
        this.prefix = this.prefix.trimStart()
      }
      if (!this.prefix || (!end && before.includes(this.prefix))) {
        return
      }
      delta = joinReply(before, this.prefix, this.continuation).slice(before.length)
      this.started = true
      this.prefix = ""
    }
    if (delta) {
      await this.journal.chunk(delta)
    }
  }
}

export class AgentJournal {
  readonly messageId: string
  readonly send: AgentSend
  readonly state: AgentMessageMetadata
  readonly library?: AgentLibrary
  text = ""

  private checkpointLength = 0
  private checkpointAt = 0
  constructor(
    messageId: string,
    initial: AgentRunStep,
    send: AgentSend,
    resume: AgentResume | undefined,
    library?: AgentLibrary
  ) {
    this.messageId = messageId
    this.library = library
    this.send = send
    this.state = { ...emptyChanges(), status: "running", activities: [], steps: [initial], resume }
    if (resume?.skillAuthoring) {
      this.state.skillAuthoringMode = resume.mode
    }
    if (library) {
      library.saveReceipt = (effect, keys) => {
        const pending = structuredClone(this.state)
        rememberChange(pending, effect)
        const step = pending.steps.at(-1)
        if (step?.status === "running") {
          step.status = "completed"
          step.title = effect.label
        }
        if (pending.resume) {
          pending.resume.receipts.push(effect.label)
          pending.resume.keys = [...library.committed, ...keys]
        }
        return receiptUpdate(messageId, pending)
      }
    }
  }
  changes() {
    const { mutations, proposals, additions, proposalStamps, savedStamps, decisions } = this.state
    return {
      messageId: this.messageId,
      edits: publicEdits(this.state.edits),
      canPage: !!this.state.nextLookup,
      mutations,
      proposals,
      additions,
      proposalStamps,
      savedStamps,
      decisions,
    }
  }
  async save(status: AgentMessageStatus = "running") {
    this.state.status = status
    if (this.state.resume && this.library) {
      this.state.resume.keys = [...this.library.committed]
    }
    if (status === "completed") {
      this.state.resume = undefined
    }
    await db
      .update(aiChatMessage)
      .set({ content: this.text, metadata: JSON.stringify(this.state) })
      .where(eq(aiChatMessage.id, this.messageId))
  }
  async step(item: AgentRunStep) {
    const steps = this.state.steps
    const index = steps.findIndex((s) => s.id === item.id)
    if (index >= 0) {
      steps[index] = item
    } else {
      steps.push(item)
    }
    await this.send("step", { step: item })
  }
  async start(title: string) {
    await this.step(this.state.steps[0])
    await this.activity(title)
    await this.step({ ...this.state.steps[0], status: "completed" })
  }
  async activity(text: string) {
    if (this.state.activities.at(-1) === text) {
      return
    }
    this.state.activities.push(text)
    await this.send("activity", { text })
  }
  async chunk(text: string) {
    this.text += text
    // Checkpoint only already visible prose, never call frames or private
    // provider fields. These are chat messages, not edits to the book.
    const now = Date.now()
    const added = this.text.length - this.checkpointLength
    if (added >= 128 && (added >= 4096 || now - this.checkpointAt >= 2500)) {
      this.checkpointAt = now
      this.checkpointLength = this.text.length
      await db
        .update(aiChatMessage)
        .set({ content: this.text })
        .where(eq(aiChatMessage.id, this.messageId))
    }
    await this.send("delta", { text })
  }
  async replace(text: string) {
    if (text !== this.text) {
      this.text = text
      this.checkpointLength = text.length
      await this.send("replace", { text })
    }
  }
  async record(step: AgentRunStep, result: ProjectAgentToolResult) {
    rememberChange(this.state, result)
    const resume = this.state.resume
    if (resume) {
      resume.receipts.push(
        (result.error ? "未完成 " : "") +
          step.title +
          (result.error ? ` ${result.content.slice(0, 160)}` : "")
      )
      resume.receipts = resume.receipts.slice(-48)
    }
    const index = this.state.steps.findIndex((s) => s.id === step.id)
    if (index >= 0) {
      this.state.steps[index] = step
    } else {
      this.state.steps.push(step)
    }
    // The author may close the window while the next inference is running.
    // The receipt and first revision ID must be durable before another request.
    await this.save()
    await this.send("step", { step })
    if (result.mutation || result.proposal || result.addition || result.edit) {
      await this.send("changes", this.changes())
    }
  }
  async ask(questions: AgentQuestion[], context?: string, before = this.text) {
    this.state.questions = questions
    const prompt = joinReply(before.trimEnd(), context?.trim() ?? "")
    await this.replace(prompt || "有几处会影响后面的写法，请先选一下。")
    await this.step({
      type: "question",
      title: "等待作者选择",
      id: crypto.randomUUID(),
      status: "waiting",
    })
    await this.save("waiting_user")
    await this.send("questions", { questions })
  }
  async pause(reason: string) {
    const suffix = `【本轮中断】${reason} 已完成的步骤已保留。`
    this.text = [this.text.trim(), suffix].filter(Boolean).join("\n\n")
    for (const item of this.state.steps) {
      if (item.status === "running") {
        item.status = "failed"
      }
    }
    this.state.steps.push({
      id: crypto.randomUUID(),
      type: "system",
      title: "任务已暂停",
      status: "failed",
    })
    await this.save("interrupted")
    await this.send("replace", { text: this.text })
    await this.send("error", {
      ...this.changes(),
      message: this.text,
      status: "interrupted",
      error: reason,
    })
  }
}
