import type { QueryClient } from "@tanstack/react-query"
import {
  type AiAgentQuestion,
  type AiAgentStep,
  type AiProjectMutation,
  type AiReceipt,
  type AiStoredMessage,
  type AiStreamEvent,
  type AiStreamRequest,
  aiApi,
  type BookEdit,
  publicAssistantText,
} from "@/lib/api/ai"
import { ApiError } from "@/lib/api/base"
import { flushPendingWrites } from "@/lib/pending-writes"
import { createTaskStore } from "@/lib/task-store"

export interface AgentMessage {
  activity?: string[]
  content: string
  id: string
  internal?: boolean
  local?: boolean
  questions?: AiAgentQuestion[]
  receipt?: Partial<AiReceipt>
  role: "user" | "assistant"
  status?: "completed" | "interrupted" | "running" | "waiting_user"
  steps?: AiAgentStep[]
  storedId?: string
  timestamp: Date
}

export function fromStoredMessage(message: AiStoredMessage): AgentMessage {
  const text = message.role === "assistant" ? publicAssistantText(message.content) : message.content
  const internal = text !== message.content
  const placeholder = internal ? "这条旧记录只包含内部工具调用，已隐藏。" : ""
  return {
    id: message.id,
    internal,
    content:
      text ||
      placeholder ||
      (message.metadata?.status === "interrupted" ? "上次执行中断，可以从已完成的步骤继续。" : ""),
    storedId: message.id,
    local: message.provider === "local",
    receipt: message.metadata ?? undefined,
    activity: internal ? undefined : message.metadata?.activities,
    questions: internal ? undefined : message.metadata?.questions,
    role: message.role,
    status: message.metadata?.status,
    steps: internal ? undefined : message.metadata?.steps,
    timestamp: new Date(message.createdAt),
  }
}

interface AgentWorkspace {
  errorText: string | null
  input: string
  needsProvider: boolean
  sessionId: string | null
  skillDraft: { sessionId: string | null; addedStarter: boolean } | null
  turn: { controller: AbortController; messages: AgentMessage[]; request: AiStreamRequest } | null
}

// Both the writing sidebar and Agent page observe the same turn, including
// before the server assigns the first session ID. History stays in the DB.
const workspaces = createTaskStore<AgentWorkspace>({
  sessionId: null,
  skillDraft: null,
  input: "",
  errorText: null,
  needsProvider: false,
  turn: null,
})

export function agentWorkspace(projectId?: string) {
  return workspaces.forKey(JSON.stringify(projectId ?? null))
}

export function isAgentWorkingOnBook(projectId: string) {
  const book = JSON.stringify(projectId)
  return workspaces.some((state, key) => key === book && state.turn !== null)
}

const skillStarter = "请为本书编写一个技能，保存到技能库。具体要求如下。\n"

// The author can replace every word of the prompt without changing its destination.
export function startSkillDraft(state: AgentWorkspace): AgentWorkspace {
  if (state.turn || state.skillDraft) {
    return state
  }
  const addedStarter = !state.input.startsWith(skillStarter.trimEnd())
  return {
    ...state,
    input: addedStarter ? skillStarter + state.input : state.input,
    skillDraft: { sessionId: state.sessionId, addedStarter },
  }
}

export function cancelSkillDraft(state: AgentWorkspace): AgentWorkspace {
  if (!state.skillDraft) {
    return state
  }
  const { input, skillDraft } = state
  return {
    ...state,
    input:
      skillDraft.addedStarter && input.startsWith(skillStarter)
        ? input.slice(skillStarter.length)
        : input,
    skillDraft: null,
  }
}

const preparing = "正在准备项目上下文"

type SessionEvent = Extract<AiStreamEvent, { type: "session" }>

// The first history request can still be reading the empty "running" row when
// the stream ends. Seed this session's cache before releasing the live turn,
// including when neither view is mounted or the history request fails.
function cacheTurn(client: QueryClient, session: SessionEvent, messages: AgentMessage[]) {
  const [question, answer] = messages.slice(-2)
  const { sessionId, model, provider } = session
  const id = answer.storedId || session.messageId
  const receipt = id ? answer.receipt : undefined
  const status = answer.status === "running" ? "interrupted" : answer.status
  const reply: AiStoredMessage = {
    id: id || answer.id,
    sessionId,
    role: "assistant",
    provider,
    model,
    createdAt: answer.timestamp.toISOString(),
    content: answer.content,
    metadata: {
      additions: receipt?.additions,
      canPage: receipt?.canPage,
      decisions: receipt?.decisions,
      edits: receipt?.edits,
      mutations: receipt?.mutations,
      proposals: receipt?.proposals,
      activities: (answer.activity ?? []).filter((item) => item !== preparing),
      questions: answer.questions,
      steps: answer.steps,
      status: status ?? "interrupted",
    },
  }
  client.setQueryData<AiStoredMessage[]>(["ai-chat-messages", sessionId], (rows = []) => {
    const found = rows.findIndex((row) => row.id === reply.id)
    if (found >= 0) {
      const saved = rows[found]
      if (saved.metadata?.status !== "running" && saved.content.trim()) {
        return rows
      }
      const next = [...rows]
      next[found] = {
        ...reply,
        createdAt: saved.createdAt,
        content: reply.content || saved.content,
      }
      return next
    }
    return [
      ...rows,
      {
        id: question.id,
        sessionId,
        role: "user",
        provider: provider === "local" ? provider : null,
        model: null,
        createdAt: question.timestamp.toISOString(),
        content: question.content,
        metadata: null,
      },
      reply,
    ]
  })
}

// History is append-only. A nonempty final reply is authoritative, even if it
// is shorter than the preview (e.g. converted to questions or corrected).
export async function loadAgentMessages(client: QueryClient, sessionId: string) {
  const rows = await aiApi.getMessages(sessionId)
  const cached = client.getQueryData<AiStoredMessage[]>(["ai-chat-messages", sessionId])
  const last = cached?.at(-1)
  if (!cached || last?.role !== "assistant" || last.sessionId !== sessionId) {
    return rows
  }
  const index = rows.findIndex((row) => row.id === last.id)
  if (index < 0) {
    return rows.length < cached.length ? cached : rows
  }
  const server = rows[index]
  const running = server.metadata?.status === "running"
  if (
    running &&
    (last.metadata?.status === "completed" || last.metadata?.status === "waiting_user")
  ) {
    rows[index] = last
  } else if (!server.content.trim() || (running && last.content.startsWith(server.content))) {
    rows[index] = { ...server, content: last.content }
  }
  return rows
}

function applyEvent(message: AgentMessage, event: AiStreamEvent) {
  switch (event.type) {
    case "session":
      return {
        ...message,
        id: event.messageId || message.id,
        storedId: event.messageId,
        local: event.provider === "local",
      }
    case "delta":
      return { ...message, content: message.content + event.text }
    case "replace":
      return event.text.trim() ? { ...message, content: event.text } : message
    case "activity":
      return {
        ...message,
        activity: [...(message.activity ?? []).filter((item) => item !== preparing), event.text],
      }
    case "step": {
      const steps = [...(message.steps ?? [])]
      const index = steps.findIndex((step) => step.id === event.step.id)
      steps[index < 0 ? steps.length : index] = event.step
      return { ...message, steps }
    }
    case "questions":
      return { ...message, questions: event.questions, status: "waiting_user" as const }
    case "changes":
      return { ...message, storedId: event.messageId, receipt: event }
    case "done":
      return {
        ...message,
        storedId: event.messageId || message.storedId,
        receipt: event,
        content: event.message.trim() ? event.message : message.content,
        status: event.status ?? "completed",
      }
    default:
      return message
  }
}

// An edit ID identifies a receipt. Only explicit targets name files. A chapter
// move can update hundreds of version stamps, while only one editor is open.
function changedFiles(
  client: QueryClient,
  projectId: string,
  mutations: AiProjectMutation[],
  edits: BookEdit[]
) {
  const chapters = new Set<string>()
  const documents = new Set<string>()
  for (const target of [...mutations, ...edits.flatMap((edit) => edit.target ?? [])]) {
    if (target.kind === "chapter") {
      chapters.add(target.id)
    } else {
      documents.add(target.id)
    }
  }
  const shifted = new Set(edits.flatMap((edit) => edit.affectedChapterIds ?? []))
  if (shifted.size) {
    const cached = client.getQueriesData({ queryKey: ["chapter-content", projectId] })
    for (const [[, , id]] of cached) {
      if (typeof id === "string" && shifted.has(id)) {
        chapters.add(id)
      }
    }
  }
  return [
    ...Array.from(chapters, (id) => ["chapter-content", projectId, id]),
    ...Array.from(documents, (id) => ["project-document", projectId, id]),
  ]
}

// Never navigate the current editor when a background task finishes. A
// chapter-content refresh can remount the editor, so always require a file ID.
export async function refreshAgentQueries(
  client: QueryClient,
  projectId: string | undefined,
  sessionId: string | null,
  mutations: AiProjectMutation[] = [],
  edits: BookEdit[] = []
) {
  const keys: string[][] = []
  if (sessionId) {
    keys.push(["ai-chat-messages", sessionId])
  }
  if (edits.some((edit) => edit.tool === "skill_save")) {
    keys.push(["agent-skills"])
  }
  if (projectId) {
    keys.push(["projects"])
    for (const key of [
      "project",
      "chapters",
      "project-documents",
      "agent-context-files",
      "materials",
      "beats",
      "lore",
      "characters",
      "locations",
      "plot",
      "story-facts",
      "mentions",
      "entity",
      "entity-appearances",
      "graph-nodes",
      "graph-connections",
      "writing-workflows",
    ]) {
      keys.push([key, projectId])
    }
    for (const type of ["characters", "locations", "lore", "plot"]) {
      keys.push(["codex", type, projectId])
    }
    if (mutations.some((change) => change.kind === "chapter")) {
      keys.push(["writing-stats"])
    }
    keys.push(...changedFiles(client, projectId, mutations, edits))
    for (const change of mutations) {
      keys.push(["revisions", projectId, change.kind, change.id])
      keys.push(["reference-text", projectId, `${change.kind}:${change.id}`])
    }
  }
  await Promise.all([
    client.invalidateQueries({ queryKey: ["ai-chat-sessions", projectId ?? null] }),
    ...keys.map((queryKey) => client.invalidateQueries({ queryKey })),
  ])
}

interface TurnOptions {
  client: QueryClient
  fromComposer: boolean
  history: AgentMessage[]
  onLegacyChanges: (sessionId: string | null, receipt: AiReceipt) => void
  request: AiStreamRequest
}

function initialMessages(history: AgentMessage[], content: string): AgentMessage[] {
  return [
    ...history,
    { id: crypto.randomUUID(), content, role: "user", timestamp: new Date() },
    {
      id: crypto.randomUUID(),
      content: "",
      role: "assistant",
      timestamp: new Date(),
      status: "running",
      activity: [preparing],
      steps: [],
    },
  ]
}

export async function sendAgentTurn(options: TurnOptions) {
  const { client, history, fromComposer, request } = options
  const workspace = agentWorkspace(request.projectId)
  const before = workspace.getSnapshot()
  if (before.turn || before.sessionId !== (request.sessionId ?? null) || !request.message.trim()) {
    return
  }
  // Reserve the turn synchronously. A second view may mount while a pending
  // chapter save is still in flight, before any network request is made.
  const controller = new AbortController()
  const messages = initialMessages(history, request.message)
  workspace.set({
    ...before,
    turn: { controller, messages, request },
    input: fromComposer ? "" : cancelSkillDraft(before).input,
    skillDraft: null,
    errorText: null,
    needsProvider: false,
  })
  let receivedSession: SessionEvent | undefined
  let mutations: AiProjectMutation[] = []
  let edits: BookEdit[] = []
  const onEvent = (event: AiStreamEvent) => {
    const current = workspace.getSnapshot()
    if (current.turn?.controller !== controller || controller.signal.aborted) {
      return
    }
    if (event.type === "session") {
      receivedSession = event
      client.invalidateQueries({ queryKey: ["ai-chat-sessions", request.projectId ?? null] })
    }
    if (event.type === "changes" || event.type === "done") {
      mutations = event.mutations
      edits = event.edits?.filter((edit) => edit.saved) ?? []
      if (event.type === "done" && !event.messageId && !receivedSession?.messageId) {
        options.onLegacyChanges(current.sessionId, event)
      }
    }
    const next = [...current.turn.messages]
    const last = next.length - 1
    next[last] = applyEvent(next[last], event)
    workspace.set({
      ...current,
      sessionId: receivedSession?.sessionId ?? current.sessionId,
      turn: { ...current.turn, messages: next },
    })
  }
  try {
    if (!(await flushPendingWrites())) {
      throw new Error("还有修改没有保存，请先处理保存提示。")
    }
    controller.signal.throwIfAborted()
    await aiApi.streamChat(request, onEvent, controller.signal)
  } catch (error) {
    const stopped = controller.signal.aborted
    const needsProvider = !stopped && error instanceof ApiError && error.code === "no_provider"
    const problem = error instanceof Error ? error.message : "出现了一些问题，请稍后重试"
    workspace.update((current) => ({
      ...current,
      ...(!receivedSession &&
        fromComposer && { input: before.input, skillDraft: before.skillDraft }),
      errorText: stopped || needsProvider ? null : problem,
      needsProvider,
    }))
  } finally {
    try {
      const current = workspace.getSnapshot()
      if (receivedSession && current.turn?.controller === controller) {
        cacheTurn(client, receivedSession, current.turn.messages)
      }
      if (receivedSession || controller.signal.aborted) {
        await refreshAgentQueries(client, request.projectId, current.sessionId, mutations, edits)
      }
    } finally {
      workspace.update((current) => ({ ...current, turn: null }))
    }
  }
}
