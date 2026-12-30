/**
 * AI chat API client
 *
 * Sends chat messages to the server, which routes them to the
 * user's configured AI provider.
 */

import { ApiError, apiCall, apiFetch } from "./base"

export interface AiChatMessage {
  content: string
  role: "user" | "assistant"
}

export interface AiChatRequest {
  editorContext?: string
  fileRefs?: string[]
  messages: AiChatMessage[]
  model?: string
  projectId?: string
  providerId?: string
  skillIds?: string[]
}

export interface AiChatResponse {
  message: string
  model: string | null
  position: number
  provider: string
}

export interface AiChatSession {
  createdAt: string
  id: string
  projectId: string | null
  title: string
  updatedAt: string
}

export interface AiAgentQuestionOption {
  description?: string
  label: string
  value: string
}

export interface AiAgentQuestion {
  id: string
  options: AiAgentQuestionOption[]
  question: string
}

export interface AiAgentStep {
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

export interface AiStoryAddition {
  aliases?: string[]
  description: string
  id?: string
  kind: "character" | "location" | "lore" | "beat"
  path?: string
  title: string
}
/** Public preview only. The server keeps the original change and its undo data. */
export interface BookEdit {
  affectedChapterIds?: string[]
  after: string
  before: string
  canUndo: boolean
  id: string
  label: string
  saved: boolean
  target?: { kind: "chapter" | "document"; id: string }
  tool: string
}
export interface AgentDecision {
  action: "dismiss" | "adopt" | "undo"
  index: number
  kind: "mutation" | "proposal" | "addition" | "edit"
}
export interface AiReceipt {
  additions: AiStoryAddition[]
  canPage?: boolean
  decisions: Record<string, "accepted" | "dismissed" | "undone">
  edits?: BookEdit[]
  mutations: AiProjectMutation[]
  proposals: AiWriteProposal[]
}
export interface AiTool {
  access: "read" | "write" | "network"
  description: string
  name: string
  title: string
}
export interface AiAgentMessageMetadata extends Partial<AiReceipt> {
  activities: string[]
  questions?: AiAgentQuestion[]
  reasoning?: string
  status: "completed" | "interrupted" | "running" | "waiting_user"
  steps?: AiAgentStep[]
}

export interface AiProjectMutation {
  id: string
  kind: "chapter" | "document"
  path: string
  /** The version saved just before this write; null for newly created content. */
  revisionId?: string | null
}

export type AgentWriteMode = "auto" | "review" | "read"

/** A write the Agent prepared in "review" mode; nothing is saved until the author adopts it. */
export interface AiWriteProposal {
  content: string
  formatSummary?: string
  id?: string
  kind: "chapter" | "document"
  mode: "append" | "overwrite"
  patch?: { oldText: string; newText: string }
  path: string
}

export interface AiStoredMessage {
  content: string
  createdAt: string
  id: string
  metadata: AiAgentMessageMetadata | null
  model: string | null
  provider: string | null
  role: "user" | "assistant"
  sessionId: string
}

export type AiStreamEvent =
  | { type: "session"; sessionId: string; model: string; provider: string; messageId?: string }
  | { type: "activity"; text: string }
  | { type: "step"; step: AiAgentStep }
  | { type: "questions"; questions: AiAgentQuestion[] }
  | { type: "delta"; text: string }
  | { type: "replace"; text: string }
  | ({ type: "changes"; messageId: string } & AiReceipt)
  | ({
      type: "done"
      message: string
      messageId?: string
      status?: AiAgentMessageMetadata["status"]
    } & AiReceipt)

export interface AiStreamRequest {
  activeFilePath?: string
  allowProjectWrites?: boolean
  autoSkills?: boolean
  deepThinking?: boolean
  editorContext?: string
  fileRefs?: string[]
  message: string
  model?: string
  projectId?: string
  providerId?: string
  sessionId?: string
  skillAuthoring?: boolean
  skillIds?: string[]
  webSearch?: boolean
  writeMode?: AgentWriteMode
}

export interface AiContinuationRequest {
  editorContext: string
  model?: string
  projectId: string
  providerId?: string
}

export function decodeSseEvent(block: string): { data: string; event: string } | null {
  let event = "message"
  const data: string[] = []
  for (const line of block.split("\n")) {
    if (line.startsWith("event:")) {
      event = line.slice(6).trim()
    } else if (line.startsWith("data:")) {
      data.push(line.slice(5).trimStart())
    }
  }
  return data.length > 0 ? { event, data: data.join("\n") } : null
}

export async function responseError(response: Response): Promise<ApiError> {
  try {
    const body = (await response.json()) as { code?: string; error?: string }
    return new ApiError(
      readableAiError(body.error, response.status, body.code),
      response.status,
      body.code
    )
  } catch {
    return new ApiError(`AI 请求失败（${response.status}）`, response.status)
  }
}

const UPSTREAM_CONNECTION_ERROR_PATTERN =
  /failed to fetch|failed to reach|fetch failed|network error|网络错误/iu

function readableAiError(message: string | undefined, status: number, code?: string): string {
  if (code === "no_provider") {
    return "尚未配置可用的 AI 服务，请先在“AI 模型”页面连接服务商"
  }
  if (code === "web_search_unavailable") {
    return "联网搜索暂不可用，请关闭“联网”后重试，或在设置中配置搜索服务"
  }
  if (message && UPSTREAM_CONNECTION_ERROR_PATTERN.test(message)) {
    return "当前 AI 模型服务连接失败；本地项目仍在运行，请稍后重试或切换模型"
  }
  return message || `AI 请求失败（${status}）`
}

export function localServiceError(): ApiError {
  return new ApiError(
    "无法连接天启写作助手的内置服务，请重新启动应用。若仍失败，请查看数据目录中的日志",
    0,
    "local_service_unreachable"
  )
}

export function interruptedStreamError(): ApiError {
  return new ApiError(
    "AI 流式连接意外中断；已生成内容仍会保留，请重试本轮或切换模型",
    0,
    "stream_connection_interrupted"
  )
}

function receipt(payload: Record<string, unknown>): AiReceipt {
  return {
    canPage: payload.canPage === true,
    edits: Array.isArray(payload.edits) ? payload.edits : [],
    mutations: Array.isArray(payload.mutations) ? payload.mutations : [],
    proposals: Array.isArray(payload.proposals) ? payload.proposals : [],
    additions: Array.isArray(payload.additions) ? payload.additions : [],
    decisions: (payload.decisions ?? {}) as AiReceipt["decisions"],
  }
}

// Older servers could send internal markers split across several deltas.
// Hold only a possible marker suffix, never buffer the whole conversation.
const privateMarker =
  /\[\[\/?TOOL|<\/?(?:tool(?:_call)?|function|arguments|parameter|think(?:ing)?|reasoning|analysis)\b/iu
const closedReasoning = /<(think(?:ing)?|reasoning|analysis)\b[^>]*>[\s\S]*?<\/\1>/giu
const privateStarts = [
  "[[tool",
  "[[/tool",
  ...[
    "tool_call",
    "function",
    "arguments",
    "parameter",
    "thinking",
    "reasoning",
    "analysis",
  ].flatMap((tag) => [`<${tag}`, `</${tag}`]),
]
const possibleTag = /(?:\[\[?\/?|<\/?)[a-z_]*$/iu

export function publicAssistantText(value: string) {
  const prose = value.replace(closedReasoning, "")
  const index = prose.search(privateMarker)
  return index < 0 ? prose : prose.slice(0, index).trimEnd()
}

function publicChatEvents(emit: (event: AiStreamEvent) => void) {
  let pending = ""
  let hidden = false
  return (event: AiStreamEvent) => {
    if (event.type === "done") {
      emit({ ...event, message: publicAssistantText(event.message) })
      return
    }
    if (event.type !== "delta" && event.type !== "replace") {
      emit(event)
      return
    }
    if (event.type === "delta" && hidden) {
      return
    }
    const value = event.type === "delta" ? pending + event.text : event.text
    let text = publicAssistantText(value)
    hidden = text !== value
    pending = ""
    if (!hidden && event.type === "delta") {
      const tail = text.slice(-16).match(possibleTag)?.[0]
      if (tail && privateStarts.some((tag) => tag.startsWith(tail.toLowerCase()))) {
        pending = tail
        text = text.slice(0, -tail.length)
      }
    }
    if (text) {
      emit({ type: event.type, text })
    }
  }
}

export const aiApi = {
  async tools(mode: AgentWriteMode, web: boolean): Promise<AiTool[]> {
    const response = (await apiCall(`/api/ai/tools?mode=${mode}&web=${web ? "1" : "0"}`)) as {
      tools: AiTool[]
    }
    return response.tools
  },
  async decide(sessionId: string, messageId: string, decision: AgentDecision) {
    return (await apiCall(
      `/api/ai/sessions/${encodeURIComponent(sessionId)}/messages/${encodeURIComponent(messageId)}/change`,
      { method: "POST", body: JSON.stringify(decision) }
    )) as { messageId: string; mutation?: AiProjectMutation; metadata: AiAgentMessageMetadata }
  },

  /**
   * Send a chat conversation and get the assistant's reply
   */
  async chat(data: AiChatRequest): Promise<AiChatResponse> {
    return (await apiCall("/api/ai/chat", {
      method: "POST",
      body: JSON.stringify(data),
    })) as AiChatResponse
  },

  async continueWriting(data: AiContinuationRequest): Promise<AiChatResponse> {
    return (await apiCall("/api/ai/continue", {
      method: "POST",
      body: JSON.stringify(data),
    })) as AiChatResponse
  },

  async listSessions(projectId?: string): Promise<AiChatSession[]> {
    const query = projectId ? `?projectId=${encodeURIComponent(projectId)}` : ""
    const result = (await apiCall(`/api/ai/sessions${query}`)) as {
      sessions: AiChatSession[]
    }
    return result.sessions
  },

  async createSession(projectId?: string): Promise<AiChatSession> {
    const result = (await apiCall("/api/ai/sessions", {
      method: "POST",
      body: JSON.stringify({ projectId }),
    })) as { session: AiChatSession }
    return result.session
  },

  async renameSession(sessionId: string, title: string): Promise<AiChatSession> {
    const result = (await apiCall(`/api/ai/sessions/${sessionId}`, {
      method: "PATCH",
      body: JSON.stringify({ title }),
    })) as { session: AiChatSession }
    return result.session
  },

  async deleteSession(sessionId: string): Promise<void> {
    await apiCall(`/api/ai/sessions/${sessionId}`, { method: "DELETE" })
  },

  async getMessages(sessionId: string): Promise<AiStoredMessage[]> {
    const result = (await apiCall(`/api/ai/sessions/${sessionId}/messages`)) as {
      messages: AiStoredMessage[]
    }
    return result.messages
  },

  async streamChat(
    data: AiStreamRequest,
    onEvent: (event: AiStreamEvent) => void,
    signal?: AbortSignal
  ): Promise<void> {
    signal?.throwIfAborted()
    let response: Response
    try {
      response = await apiFetch("/api/ai/chat/stream", {
        method: "POST",
        body: JSON.stringify(data),
        headers: { Accept: "text/event-stream" },
        signal,
      })
    } catch {
      signal?.throwIfAborted()
      throw localServiceError()
    }
    if (!response.ok) {
      throw await responseError(response)
    }
    if (!response.body) {
      throw new Error("浏览器无法读取流式响应")
    }
    const emit = publicChatEvents(onEvent)
    try {
      for await (const block of streamBlocks(response.body, signal)) {
        signal?.throwIfAborted()
        const event = decodeSseEvent(block)
        if (!event) {
          continue
        }
        const payload = JSON.parse(event.data) as Record<string, unknown>
        dispatchChat(event.event, payload, emit)
        if (event.event === "done") {
          return
        }
      }
      throw interruptedStreamError()
    } catch (error) {
      signal?.throwIfAborted()
      if (error instanceof ApiError) {
        throw error
      }
      throw interruptedStreamError()
    }
  },
}

// A packet may split an event, a UTF-8 code point, or the two halves of CRLF.
async function* streamBlocks(body: ReadableStream<Uint8Array>, signal?: AbortSignal) {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  const cancel = () => {
    reader.cancel().catch(() => undefined)
  }
  signal?.addEventListener("abort", cancel, { once: true })
  let buffer = ""
  try {
    for (;;) {
      signal?.throwIfAborted()
      const { value, done } = await reader.read()
      signal?.throwIfAborted()
      const next = decoder.decode(value, { stream: !done })
      if (buffer.endsWith("\r") && next.startsWith("\n")) {
        buffer = buffer.slice(0, -1)
      }
      buffer += next.replaceAll("\r\n", "\n")
      let end = buffer.indexOf("\n\n")
      while (end >= 0) {
        yield buffer.slice(0, end)
        buffer = buffer.slice(end + 2)
        end = buffer.indexOf("\n\n")
      }
      if (done) {
        if (buffer.trim()) {
          yield buffer
        }
        return
      }
    }
  } finally {
    signal?.removeEventListener("abort", cancel)
    cancel()
    reader.releaseLock()
  }
}

function dispatchError(payload: Record<string, unknown>, onEvent: (event: AiStreamEvent) => void) {
  // A pause can carry the final saved text even when no replace frame arrived.
  if (typeof payload.message === "string" && payload.message.trim()) {
    onEvent({ type: "replace", text: payload.message })
  }
  if (
    payload.messageId &&
    (payload.mutations || payload.proposals || payload.additions || payload.edits)
  ) {
    onEvent({ type: "changes", messageId: String(payload.messageId), ...receipt(payload) })
  }
  throw new ApiError(
    readableAiError(typeof payload.error === "string" ? payload.error : undefined, 502),
    502,
    "upstream_stream_interrupted"
  )
}
function dispatchChat(
  event: string,
  payload: Record<string, unknown>,
  onEvent: (event: AiStreamEvent) => void
) {
  if (event === "error") {
    return dispatchError(payload, onEvent)
  }
  if (event === "session") {
    onEvent({
      type: "session",
      sessionId: String(payload.sessionId ?? ""),
      ...(payload.messageId ? { messageId: String(payload.messageId) } : {}),
      model: String(payload.model ?? ""),
      provider: String(payload.provider ?? ""),
    })
  } else if (event === "activity" || event === "delta" || event === "replace") {
    onEvent({ type: event, text: String(payload.text ?? "") })
  } else if (event === "step" && payload.step) {
    onEvent({ type: "step", step: payload.step as unknown as AiAgentStep })
  } else if (event === "questions" && Array.isArray(payload.questions)) {
    onEvent({ type: "questions", questions: payload.questions as AiAgentQuestion[] })
  } else if (event === "changes") {
    onEvent({
      type: "changes",
      messageId: String(payload.messageId ?? ""),
      ...receipt(payload),
    })
  } else if (event === "done") {
    onEvent({
      type: "done",
      message: String(payload.message ?? ""),
      messageId: payload.messageId as string | undefined,
      status: payload.status as AiAgentMessageMetadata["status"],
      ...receipt(payload),
    })
  }
}
