import { setTimeout as delay } from "node:timers/promises"
import type { StreamPreparationResult, StreamPreparationSuccess } from "../routers/ai"
import type { AgentWireMessage } from "./agent-wire"

export interface StreamTokens {
  field?: "max_tokens" | "max_completion_tokens"
  limit?: number
  providerDefault?: boolean
}
export interface OpenRequest {
  history: AgentWireMessage[]
  native: boolean
  pinned?: { providerId: string; model: string }
  signal: AbortSignal
  tokens: StreamTokens
}
type Prepare = (request: OpenRequest) => Promise<StreamPreparationResult>
const deniesThinking = /enable_thinking|reasoning_effort|thinking\b|reasoning\b|思考模式/iu
const deniesTools = /(?:tool(?:s|_choice|_calls)?|function[_ -]?call(?:ing)?|函数调用|工具调用)/iu
const unsupported =
  /unsupported|does (?:not|n't) support|doesn.t support|not (?:supported|enabled|available|allowed|implemented)|unrecognized|unknown (?:field|parameter|argument)|unexpected|extra inputs|no endpoints|不支持|未开启/iu
const overflow =
  /context.{0,20}(?:exceed|too long|limit|length|maximum)|(?:input|prompt).{0,18}too long|上下文.{0,12}(?:过长|超出)/iu
const requestsModern = /\bmax_tokens\b[\s\S]{0,150}\bmax_completion_tokens\b/iu
const requestsLegacy = /\bmax_completion_tokens\b[\s\S]{0,150}\bmax_tokens\b/iu
const tokenLimit =
  /(?:max_tokens|max_completion_tokens|output tokens).{0,120}(?:range|too large|at most|must be|limit|exceed|less than|maximum|过大|超出|上限)/iu
const transient = new Set([0, 408, 429, 500, 502, 503, 504, 529])
const toolRejection = new Set([400, 404, 422])
function tokenField(error: string) {
  if (requestsModern.test(error)) {
    return "max_completion_tokens" as const
  }
  if (requestsLegacy.test(error)) {
    return "max_tokens" as const
  }
}
const delaySeconds = /^\d+(?:\.\d+)?$/u
export function providerDelay(value: string | null): number | undefined {
  const raw = value?.trim()
  if (!raw) {
    return
  }
  const wait = delaySeconds.test(raw) ? Number(raw) * 1000 : Date.parse(raw) - Date.now()
  return Number.isFinite(wait) && wait > 0 ? wait : undefined
}
export function providerIssue(code: number | undefined, retryAfterMs?: number) {
  if (code === 401 || code === 403) {
    return "模型服务拒绝访问，请检查连接设置。"
  }
  if (code === 429) {
    return retryAfterMs
      ? `模型服务暂时限流，请等约 ${Math.ceil(retryAfterMs / 1000)} 秒再试。`
      : "模型服务暂时限流，请稍后继续。"
  }
  if (code === 0) {
    return "无法连接到模型服务，请检查连接。"
  }
  return code ? `模型服务暂时无法响应（HTTP ${code}）。` : "当前模型暂不可用。"
}

// Shorten only the returned book excerpts. Never edit signed assistant
// blocks, native function arguments, tool IDs or acknowledgement order.
function compactResults(group: AgentWireMessage[], budget: number) {
  const count = group.reduce((sum, m) => {
    if (m.role === "tool") {
      return sum + 1
    }
    if (m.role === "user" && Array.isArray(m.content)) {
      return sum + m.content.filter((b) => b.type === "tool_result").length
    }
    return sum
  }, 0)
  if (!count) {
    return group
  }
  const max = Math.max(256, Math.floor((budget - 3600) / count))
  const short = (content: unknown) =>
    typeof content === "string" && content.length > max
      ? `${content.slice(0, max).toWellFormed()}\n[只保留了开头。请按需分次读取相关段落。]`
      : content
  return group.map((m): AgentWireMessage => {
    if (m.role === "tool" && typeof m.content === "string") {
      return { ...m, content: String(short(m.content)) }
    }
    if (m.role === "user" && Array.isArray(m.content)) {
      return {
        ...m,
        content: m.content.map((b) =>
          b.type === "tool_result" ? { ...b, content: short(b.content) } : b
        ),
      }
    }
    return m
  })
}
export class AgentGateway {
  private readonly prepare: Prepare
  private readonly signal: AbortSignal
  private native: boolean
  private pinned?: OpenRequest["pinned"]
  private readonly turns: AgentWireMessage[][] = []
  private condensed = false
  private tokens: StreamTokens = {}
  private readonly visibleNotes: string[] = []
  private readonly results: string[] = []
  constructor(prepare: Prepare, signal: AbortSignal, project: boolean) {
    this.prepare = prepare
    this.signal = signal
    this.native = project
  }
  takeNotes() {
    return this.visibleNotes.splice(0)
  }
  push(messages: AgentWireMessage[], summary?: string) {
    this.turns.push(messages)
    if (summary) {
      this.results.push(summary.slice(0, 480))
    }
  }
  // Keep a complete tool-use/result group together when pruning the oldest
  // context. Never create an orphan native result or replay earlier effects.
  private history() {
    const kept: AgentWireMessage[][] = []
    let budget = this.condensed ? 16_000 : 66_000
    for (let i = this.turns.length - 1; i >= 0; i--) {
      const group = this.turns[i]
      const size = JSON.stringify(group).length
      if (size > budget && kept.length) {
        break
      }
      if (size > budget) {
        const compact = compactResults(group, budget)
        if (JSON.stringify(compact).length <= budget * 1.25) {
          kept.unshift(compact)
        }
        break
      }
      kept.unshift(group)
      budget -= size
    }
    const earlier = this.turns.length > kept.length
    const summary = this.results.slice(-16).join("\n")
    if (earlier && summary) {
      kept.unshift([
        { role: "user", content: `程序保存的已执行步骤，勿重复已完成的写入。\n${summary}` },
      ])
    }
    return kept.flat()
  }
  private switchToText() {
    this.native = false
    if (this.turns.length) {
      // The server rejected tool fields. Replace prior wire messages with a
      // compact receipt instead of sending tools again under a new protocol.
      this.turns.length = 0
      this.push([
        {
          role: "user",
          content:
            "服务已改用兼容格式。已执行的操作如下，请从未完成的步骤继续。\n" +
            this.results.slice(-12).join("\n"),
        },
      ])
    }
    this.visibleNotes.push("该模型不支持原生工具，已切换到兼容格式")
  }
  private adjust(status: number, error: string) {
    if (
      this.native &&
      toolRejection.has(status) &&
      deniesTools.test(error) &&
      unsupported.test(error)
    ) {
      this.switchToText()
      return true
    }
    if (![400, 413, 422].includes(status)) {
      return false
    }
    if (!this.tokens.providerDefault && deniesThinking.test(error) && unsupported.test(error)) {
      this.tokens = { ...this.tokens, providerDefault: true }
      this.visibleNotes.push("模型不接受思考参数，已按服务默认模式继续")
      return true
    }
    if (!this.tokens.field && unsupported.test(error)) {
      const field = tokenField(error)
      if (field) {
        this.tokens = { ...this.tokens, field }
        this.visibleNotes.push("已按模型要求调整长度参数")
        return true
      }
    }
    if (!this.condensed && overflow.test(error)) {
      this.condensed = true
      this.tokens = { ...this.tokens, limit: Math.min(4096, this.tokens.limit ?? 4096) }
      this.visibleNotes.push("上下文接近上限，已压缩早期记录并保留完成清单")
      return true
    }
    if (tokenLimit.test(error) && (this.tokens.limit ?? 4096) > 2048) {
      this.tokens = { ...this.tokens, limit: this.tokens.limit ? 2048 : 4096 }
      this.visibleNotes.push("已缩短单次回复，长文将分段处理")
      return true
    }
    return false
  }
  private async request() {
    // Bound the wait for response headers. After that, the SSE reader
    // enforces an idle deadline so a steady long answer can finish.
    const timeout = new AbortController()
    const timer = setTimeout(() => timeout.abort(), 180_000)
    try {
      return await this.prepare({
        native: this.native,
        tokens: this.tokens,
        pinned: this.pinned,
        history: this.history(),
        signal: AbortSignal.any([this.signal, timeout.signal]),
      })
    } catch {
      this.signal.throwIfAborted()
      return {
        status: 502 as const,
        error: "模型响应超时。",
        upstreamStatus: 0,
        target: this.pinned,
        retryAfterMs: timeout.signal.aborted ? 6000 : undefined,
      }
    } finally {
      clearTimeout(timer)
    }
  }
  async open(): Promise<StreamPreparationResult> {
    let retries = 0
    for (;;) {
      this.signal.throwIfAborted()
      const result = await this.request()
      if (!("status" in result)) {
        this.pinned = { providerId: result.providerId, model: result.model }
        return result
      }
      const { error, upstreamStatus: status, retryAfterMs } = result
      if (status === undefined) {
        return result
      }
      this.pinned ??= result.target
      if (this.adjust(status, error)) {
        continue
      }
      if (!transient.has(status) || retries >= 2 || (retryAfterMs ?? 0) > 5000) {
        return { ...result, error: providerIssue(status, retryAfterMs) }
      }
      retries++
      this.visibleNotes.push(`连接暂时中断，正在重试当前请求（${retries}/2）`)
      await delay(retryAfterMs ?? 200 * retries, undefined, { signal: this.signal })
    }
  }
  async next(): Promise<StreamPreparationSuccess> {
    const result = await this.open()
    if ("status" in result) {
      throw new AgentPause(result.error)
    }
    return result
  }
  get short() {
    return this.condensed
  }
}
export class AgentPause extends Error {}
