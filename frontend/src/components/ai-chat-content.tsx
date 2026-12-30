import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import {
  ArrowUp,
  BarChart3,
  BookOpenText,
  Bot,
  CheckCircle2,
  ChevronDown,
  CircleDashed,
  CircleX,
  FileSearch,
  History,
  Lightbulb,
  LoaderCircle,
  NotebookPen,
  Pencil,
  Plus,
  RotateCcw,
  Sparkles,
  Square,
  Trash2,
  User,
  X,
} from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import { Group, Panel, useDefaultLayout } from "react-resizable-panels"
import { AgentChanges } from "@/components/agent-changes"
import { AgentContextControls } from "@/components/agent-context-controls"
import { AgentReceipts } from "@/components/agent-receipts"
import { AgentToolbox } from "@/components/agent-toolbox"
import type { AiModelSelection } from "@/components/ai-model-select"
import { AssistantProse } from "@/components/assistant-prose"
import { NamingToolDialog } from "@/components/naming-tool-dialog"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { VoiceInput } from "@/components/voice-input"
import { WorkspaceResizeHandle } from "@/components/workspace-resize-handle"
import { getActiveEditor } from "@/lib/active-editor"
import { useAgentPreferences } from "@/lib/agent-preferences"
import {
  CONTINUE_WRITING_PROMPT,
  formatAgentQuestionAnswers,
  NEW_BOOK_START_PROMPT,
} from "@/lib/agent-questions"
import {
  agentWorkspace,
  cancelSkillDraft,
  fromStoredMessage,
  loadAgentMessages,
  type AgentMessage as Message,
  refreshAgentQueries,
  sendAgentTurn,
  startSkillDraft,
} from "@/lib/agent-task"
import { type AiAgentQuestion, type AiAgentStep, type AiChatSession, aiApi } from "@/lib/api"
import type { AgentWriteMode, AiProjectMutation, AiWriteProposal, BookEdit } from "@/lib/api/ai"
import { cn } from "@/lib/utils"
import { useVoiceField } from "@/lib/voice-insert"

const WRITE_MODE_STORAGE_KEY = "openwrite-agent-write-mode"
const CHANGES_STORAGE_PREFIX = "openwrite-agent-changes:"

interface AgentChangeSet {
  mutations: AiProjectMutation[]
  proposals: AiWriteProposal[]
}

const EMPTY_CHANGES: AgentChangeSet = { mutations: [], proposals: [] }

interface AIChatContentProps {
  activeFileId?: string
  activeFilePath?: string
  onInsertText?: (text: string) => void
  onProjectMutations?: (mutations: AiProjectMutation[]) => Promise<void> | void
  projectId?: string
  workspaceMode?: boolean
}

const MAX_EDITOR_CONTEXT_CHARS = 12_000
const INTERNAL_TOOL_MARKER = "[[TOOL_CALLS]]"
const INTERNAL_XML_TOOL_PATTERN = /<tool_call\b/i
const INTERRUPTED_MESSAGE_PREFIXES = ["【本轮中断】", "【上次执行中断】"]

function containsInternalToolProtocol(value: string): boolean {
  return value.includes(INTERNAL_TOOL_MARKER) || INTERNAL_XML_TOOL_PATTERN.test(value)
}

function displayAssistantContent(message: Message): string {
  if (message.role === "assistant" && containsInternalToolProtocol(message.content)) {
    return "这是一条旧版内部工具调用记录，已隐藏且禁止写入正文。请重新发送上一条要求。"
  }
  return message.content
}

function MessageText({ message }: { message: Message }) {
  const text = displayAssistantContent(message)
  return message.role === "assistant" && !message.local ? (
    <AssistantProse text={text} />
  ) : (
    <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</p>
  )
}

function canInsertAssistantContent(message: Message): boolean {
  return Boolean(
    message.role === "assistant" &&
      !message.local &&
      !message.internal &&
      !message.receipt?.additions?.length &&
      !message.receipt?.edits?.length &&
      message.content.trim() &&
      message.status !== "interrupted" &&
      message.status !== "running" &&
      !message.receipt?.mutations?.length &&
      !message.receipt?.proposals?.length &&
      !containsInternalToolProtocol(message.content) &&
      !INTERRUPTED_MESSAGE_PREFIXES.some((prefix) => message.content.startsWith(prefix))
  )
}

function readEditorContext(): string | undefined {
  const text = getActiveEditor()?.getText({ blockSeparator: "\n" }).trim()
  if (!text) {
    return
  }
  if (text.length <= MAX_EDITOR_CONTEXT_CHARS) {
    return text
  }
  const half = Math.floor(MAX_EDITOR_CONTEXT_CHARS / 2)
  return `${text.slice(0, half)}\n\n……中间正文已截断……\n\n${text.slice(-half)}`
}

const PROMPT_SUGGESTIONS = [
  ["完善角色", "帮我完善这个角色"],
  ["设计反转", "为这个场景设计剧情反转"],
  ["调整节奏", "改善这一段的叙事节奏"],
  ["润色对话", "让这段对话更自然"],
  ["补充细节", "补充更多感官细节"],
  ["检查前后矛盾", "检查这段是否与前文矛盾"],
]

const QUICK_ACTION_CLASS =
  "h-8 gap-1 text-xs has-[>svg]:px-1 @md/chat:gap-1.5 @md/chat:has-[>svg]:px-2.5"

function ChatHistoryMenu({
  disabled,
  loading,
  onSelect,
  selectedId,
  sessions,
}: {
  disabled: boolean
  loading: boolean
  onSelect: (id: string) => void
  selectedId: string | null
  sessions: AiChatSession[]
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          aria-label="历史对话"
          className="gap-1 bg-ai-soft text-ai text-xs shadow-none hover:bg-ai-soft/75"
          disabled={disabled}
          size="sm"
          type="button"
          variant="secondary"
        >
          <History className="size-3.5" />
          历史
          <ChevronDown className="size-3" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="w-72 max-w-[calc(100vw-2rem)] rounded-2xl p-1.5 shadow-lg"
        collisionPadding={12}
      >
        <DropdownMenuLabel className="text-muted-foreground text-xs">对话列表</DropdownMenuLabel>
        {sessions.length === 0 && (
          <p className="px-2 py-3 text-muted-foreground text-sm">
            {loading ? "正在读取对话…" : "暂无历史对话"}
          </p>
        )}
        <DropdownMenuRadioGroup onValueChange={onSelect} value={selectedId ?? ""}>
          {sessions.map((session) => (
            <DropdownMenuRadioItem
              className="cursor-pointer rounded-xl py-2 data-[state=checked]:bg-ai-soft data-[state=checked]:text-ai"
              key={session.id}
              title={session.title}
              value={session.id}
            >
              <span className="truncate">{session.title || "新对话"}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function StreamingDots() {
  return (
    <div className="flex gap-1 py-1">
      <div className="h-2 w-2 animate-bounce rounded-full bg-muted-foreground/60" />
      <div
        className="h-2 w-2 animate-bounce rounded-full bg-muted-foreground/60"
        style={{ animationDelay: "0.1s" }}
      />
      <div
        className="h-2 w-2 animate-bounce rounded-full bg-muted-foreground/60"
        style={{ animationDelay: "0.2s" }}
      />
    </div>
  )
}

function AgentStepIcon({ pending, step }: { pending: boolean; step: AiAgentStep }) {
  if (step.status === "running" || (pending && step.status === "waiting")) {
    return <CircleDashed className="h-4 w-4 animate-spin text-primary" />
  }
  if (step.status === "failed") {
    return <CircleX className="h-4 w-4 text-destructive" />
  }
  if (step.type === "analysis") {
    return <Lightbulb className="h-4 w-4 text-primary" />
  }
  return <CheckCircle2 className="h-4 w-4 text-emerald-500" />
}

function agentStepTone(step: AiAgentStep): string {
  if (step.status === "failed") {
    return "border-destructive/35 bg-destructive/5"
  }
  if (step.type === "confirmation") {
    return "border-violet-500/35 bg-violet-500/5"
  }
  if (step.type === "question") {
    return "border-amber-500/35 bg-amber-500/5"
  }
  if (step.type === "result") {
    return "border-emerald-500/35 bg-emerald-500/5"
  }
  return "border-border/70 bg-background/45"
}

function ProjectToolStep({ step }: { step: AiAgentStep }) {
  const failed = step.status === "failed"
  const hasDetails = Boolean(step.input || step.output || step.detail)
  return (
    <details
      className={cn(
        "rounded-lg border px-3 py-2",
        failed ? "border-destructive/45 bg-destructive/5" : "border-emerald-500/45 bg-emerald-500/5"
      )}
      open={step.status === "running" || failed}
    >
      <summary
        className={cn(
          "flex cursor-pointer list-none items-center gap-2 font-medium",
          failed ? "text-destructive" : "text-emerald-500"
        )}
      >
        <AgentStepIcon pending={step.status === "running"} step={step} />
        <span>{step.title}</span>
      </summary>
      {hasDetails && (
        <div className="mt-2 space-y-2 border-current/15 border-t pt-2 text-xs">
          {step.input && (
            <div>
              <p className="mb-1 text-muted-foreground">命令参数</p>
              <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded bg-background/70 p-2 font-mono text-[11px] text-foreground">
                {step.input}
              </pre>
            </div>
          )}
          {(step.output || step.detail) && (
            <div>
              <p className="mb-1 text-muted-foreground">执行结果</p>
              <pre className="max-h-56 overflow-auto whitespace-pre-wrap rounded bg-background/70 p-2 font-mono text-[11px] text-foreground">
                {step.output ?? step.detail}
              </pre>
            </div>
          )}
        </div>
      )}
    </details>
  )
}

function AgentStepCard({ pending, step }: { pending: boolean; step: AiAgentStep }) {
  if (step.type === "tool") {
    return <ProjectToolStep step={step} />
  }
  return (
    <div className={cn("rounded-lg border px-3 py-2", agentStepTone(step))}>
      <div className="flex items-center gap-2 font-medium text-xs">
        <AgentStepIcon pending={pending} step={step} />
        <span>{step.title}</span>
      </div>
      {step.summary && (
        <p className="mt-2 whitespace-pre-wrap text-muted-foreground text-xs leading-5">
          {step.summary}
        </p>
      )}
    </div>
  )
}

function AgentTrace({ message, pending }: { message: Message; pending: boolean }) {
  const activities = message.activity ?? []
  const steps = message.steps ?? []
  if (steps.length > 0) {
    return (
      <details className="mb-2" open={pending || message.status === "interrupted"}>
        <summary className="cursor-pointer text-muted-foreground text-xs">
          {pending
            ? (steps.findLast((step) => step.status === "running")?.title ?? "正在整理结果")
            : "查看执行过程"}{" "}
          · {steps.filter((step) => step.type === "tool").length} 次工具操作
        </summary>
        <div className="mt-2 space-y-1.5">
          {steps.map((step) => (
            <AgentStepCard key={step.id} pending={pending} step={step} />
          ))}
          {!!activities.length && (
            <div className="space-y-0.5 text-muted-foreground text-xs">
              {activities.map((item, i) => (
                <p key={item + String(i)}>{item}</p>
              ))}
            </div>
          )}
        </div>
      </details>
    )
  }
  if (activities.length === 0) {
    return null
  }

  return (
    <details
      className="mb-2 rounded-md border border-border/60 bg-background/45 px-2 py-1.5 text-xs"
      open={pending}
    >
      <summary className="cursor-pointer font-medium text-muted-foreground">
        {pending ? "Agent 正在执行" : "执行记录"}
      </summary>
      <div className="mt-2 space-y-2 text-muted-foreground">
        {activities.length > 0 && (
          <ul className="list-disc space-y-1 pl-4">
            {activities.map((item) => (
              <li key={`${message.id}-${item}`}>{item}</li>
            ))}
          </ul>
        )}
        <p className="border-t pt-2 text-[10px] opacity-75">旧对话的执行摘要</p>
      </div>
    </details>
  )
}

function AgentQuestions({
  answered,
  disabled,
  messageId,
  onSubmit,
  questions,
}: {
  answered: boolean
  disabled: boolean
  messageId: string
  onSubmit: (answers: Record<string, string>) => void
  questions: AiAgentQuestion[]
}) {
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [customAnswers, setCustomAnswers] = useState<Record<string, string>>({})
  const [questionIndex, setQuestionIndex] = useState(0)
  const currentQuestion = questions[questionIndex] ?? questions[0]

  if (answered) {
    return (
      <div className="mt-3 border-border/60 border-t pt-3">
        <p className="text-muted-foreground text-xs">已按所选设定继续执行。</p>
      </div>
    )
  }

  if (!currentQuestion) {
    return null
  }

  const currentAnswer = answers[currentQuestion.id]?.trim() ?? ""
  const isLastQuestion = questionIndex === questions.length - 1
  const chooseOption = (value: string) => {
    setAnswers((previous) => ({ ...previous, [currentQuestion.id]: value }))
    setCustomAnswers((previous) => ({ ...previous, [currentQuestion.id]: "" }))
  }
  const updateCustomAnswer = (value: string) => {
    setCustomAnswers((previous) => ({ ...previous, [currentQuestion.id]: value }))
    setAnswers((previous) => {
      const next = { ...previous }
      if (value.trim()) {
        next[currentQuestion.id] = value.trim()
      } else {
        delete next[currentQuestion.id]
      }
      return next
    })
  }
  const continueQuestions = () => {
    if (!currentAnswer) {
      return
    }
    if (isLastQuestion) {
      onSubmit(answers)
      return
    }
    setQuestionIndex((current) => Math.min(current + 1, questions.length - 1))
  }

  return (
    <fieldset
      className="mt-3 min-w-0 space-y-3 rounded-xl border border-primary/45 bg-primary/5 p-3"
      disabled={disabled}
    >
      <div className="flex items-center justify-between gap-3">
        <legend className="font-semibold text-primary text-sm">{currentQuestion.question}</legend>
        <span className="shrink-0 rounded-md bg-background/80 px-2 py-1 text-[11px] text-muted-foreground">
          {questionIndex + 1}/{questions.length}
        </span>
      </div>
      <div className="flex flex-wrap gap-2">
        {currentQuestion.options.map((option) => {
          const selected = answers[currentQuestion.id] === option.value
          return (
            <Button
              className="h-auto min-h-9 max-w-full whitespace-normal px-3 py-2 text-left"
              key={`${messageId}-${currentQuestion.id}-${option.value}`}
              onClick={() => chooseOption(option.value)}
              type="button"
              variant={selected ? "default" : "outline"}
            >
              <span>
                <span className="block font-medium">{option.label}</span>
                {option.description && (
                  <span className="block text-[11px] opacity-75">{option.description}</span>
                )}
              </span>
            </Button>
          )
        })}
      </div>
      <Input
        aria-label={`${currentQuestion.question}的自定义答案`}
        onChange={(event) => updateCustomAnswer(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing && currentAnswer) {
            event.preventDefault()
            continueQuestions()
          }
        }}
        placeholder="自定义答案…（Enter 确认）"
        value={customAnswers[currentQuestion.id] ?? ""}
      />
      <div className="flex items-center justify-end gap-2">
        {questionIndex > 0 && (
          <Button
            onClick={() => setQuestionIndex((current) => Math.max(0, current - 1))}
            size="sm"
            type="button"
            variant="ghost"
          >
            上一题
          </Button>
        )}
        <Button
          disabled={!currentAnswer || disabled}
          onClick={continueQuestions}
          size="sm"
          type="button"
        >
          {isLastQuestion ? "提交" : "下一题"}
        </Button>
      </div>
    </fieldset>
  )
}

export function AIChatContent(props: AIChatContentProps) {
  return <ChatView key={props.projectId ?? "global"} {...props} />
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: coordinates chat, tools, attachments, and project context.
function ChatView({
  activeFileId,
  activeFilePath,
  onInsertText,
  onProjectMutations,
  projectId,
  workspaceMode = false,
}: AIChatContentProps) {
  const queryClient = useQueryClient()
  const workspace = agentWorkspace(projectId)
  const {
    sessionId: selectedSessionId,
    input,
    skillDraft,
    errorText,
    needsProvider,
    turn,
  } = useSyncExternalStore(workspace.subscribe, workspace.getSnapshot)
  const isStreaming = !!turn
  const setInput = (next: string | ((current: string) => string)) => {
    workspace.update((state) => ({
      ...state,
      input: typeof next === "function" ? next(state.input) : next,
    }))
  }
  const setErrorText = (text: string | null) => {
    workspace.update((state) => ({ ...state, errorText: text }))
  }
  const selectSession = (sessionId: string | null) => {
    workspace.update((state) =>
      state.turn
        ? state
        : { ...cancelSkillDraft(state), sessionId, errorText: null, needsProvider: false }
    )
  }
  const [isCreatingSession, setIsCreatingSession] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const [isRenamingSession, setIsRenamingSession] = useState(false)
  const [renameTarget, setRenameTarget] = useState<AiChatSession | null>(null)
  const [renameTitle, setRenameTitle] = useState("")
  const modelStorageKey = `openwrite:selected-ai-model:${projectId ?? "global"}`
  const [selectedModel, setSelectedModel] = useState<AiModelSelection | null>(() => {
    if (typeof window === "undefined") {
      return null
    }
    try {
      const stored = window.localStorage.getItem(modelStorageKey)
      return stored ? (JSON.parse(stored) as AiModelSelection) : null
    } catch {
      return null
    }
  })
  const { catalog, preferences, updatePreferences } = useAgentPreferences(projectId)
  const { autoSkills, deepThinking, webSearch, skillIds: selectedSkillIds } = preferences
  const [selectedFileRefs, setSelectedFileRefs] = useState<string[]>([])
  const [writeMode, setWriteMode] = useState<AgentWriteMode>(() => {
    const stored =
      typeof window === "undefined" ? null : window.localStorage.getItem(WRITE_MODE_STORAGE_KEY)
    return stored === "review" || stored === "read" ? stored : "auto"
  })
  const skillAuthoring =
    projectId && writeMode !== "read" && skillDraft?.sessionId === selectedSessionId
  useEffect(() => {
    if (skillDraft && !skillAuthoring) {
      workspace.update(cancelSkillDraft)
    }
  }, [skillAuthoring, skillDraft, workspace])
  const [changes, setChanges] = useState<AgentChangeSet>(EMPTY_CHANGES)
  const changesRef = useRef<AgentChangeSet>(EMPTY_CHANGES)
  const [namingDialogOpen, setNamingDialogOpen] = useState(false)
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const [dictating, setDictating] = useState(false)
  // The writing sidebar has an editor insertion target. Only the standalone
  // workspace should persist a second, resizable column for conversation history.
  const showSessionPane = workspaceMode && !onInsertText
  const layoutId = `openwrite-agent-workspace:${projectId ?? "global"}:${showSessionPane ? "wide" : "compact"}`
  const agentLayout = useDefaultLayout({
    id: layoutId,
    panelIds: showSessionPane ? ["sessions", "chat"] : ["chat"],
    storage: typeof window === "undefined" ? undefined : window.localStorage,
  })

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(modelStorageKey)
      setSelectedModel(stored ? (JSON.parse(stored) as AiModelSelection) : null)
    } catch {
      setSelectedModel(null)
    }
  }, [modelStorageKey])

  // What the Agent changed or proposed in a session, kept across reloads so an
  // unadopted draft is never lost just because the window was closed.
  const rememberChanges = useCallback((sessionId: string | null, next: AgentChangeSet) => {
    changesRef.current = next
    setChanges(next)
    if (!sessionId) {
      return
    }
    const key = `${CHANGES_STORAGE_PREFIX}${sessionId}`
    try {
      if (next.mutations.length === 0 && next.proposals.length === 0) {
        window.localStorage.removeItem(key)
      } else {
        window.localStorage.setItem(key, JSON.stringify(next))
      }
    } catch {
      // Storage being full or unavailable must not interrupt writing.
    }
  }, [])

  useEffect(() => {
    if (isStreaming && !selectedSessionId) {
      return
    }
    let next = EMPTY_CHANGES
    if (selectedSessionId) {
      try {
        const stored = window.localStorage.getItem(`${CHANGES_STORAGE_PREFIX}${selectedSessionId}`)
        const parsed = stored ? (JSON.parse(stored) as Partial<AgentChangeSet>) : null
        next = {
          mutations: Array.isArray(parsed?.mutations) ? parsed.mutations : [],
          proposals: Array.isArray(parsed?.proposals) ? parsed.proposals : [],
        }
      } catch {
        next = EMPTY_CHANGES
      }
    }
    changesRef.current = next
    setChanges(next)
  }, [selectedSessionId, isStreaming])

  const changeWriteMode = useCallback((mode: AgentWriteMode) => {
    setWriteMode(mode)
    window.localStorage.setItem(WRITE_MODE_STORAGE_KEY, mode)
  }, [])

  const handleModelChange = useCallback(
    (selection: AiModelSelection) => {
      setSelectedModel(selection)
      window.localStorage.setItem(modelStorageKey, JSON.stringify(selection))
    },
    [modelStorageKey]
  )

  const { data: sessions = [], isLoading: sessionsLoading } = useQuery({
    queryKey: ["ai-chat-sessions", projectId ?? null],
    queryFn: async () => await aiApi.listSessions(projectId),
  })

  useEffect(() => {
    if (!sessionsLoading && sessions.length && !selectedSessionId && !isStreaming && !skillDraft) {
      workspace.update((state) =>
        state.sessionId || state.turn ? state : { ...state, sessionId: sessions[0].id }
      )
    }
  }, [isStreaming, selectedSessionId, sessions, sessionsLoading, skillDraft, workspace])

  const { data: storedMessages, isLoading: messagesLoading } = useQuery({
    queryKey: ["ai-chat-messages", selectedSessionId],
    queryFn: async () => {
      if (!selectedSessionId) {
        return []
      }
      return await loadAgentMessages(queryClient, selectedSessionId)
    },
    enabled: Boolean(selectedSessionId),
    refetchInterval: (query) =>
      !isStreaming && query.state.data?.at(-1)?.metadata?.status === "running" ? 1500 : false,
  })

  const messages = useMemo(
    () => turn?.messages ?? storedMessages?.map(fromStoredMessage) ?? [],
    [storedMessages, turn]
  )

  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" })
  }, [])

  // Drafts and write records sit below the conversation, so they count as new content too.
  const hasAgentChanges = changes.proposals.length > 0 || changes.mutations.length > 0
  useEffect(() => {
    if (messages.length > 0 || hasAgentChanges) {
      scrollToBottom()
    }
  }, [messages, hasAgentChanges, scrollToBottom])

  const startNewSession = async () => {
    if (isStreaming || isCreatingSession) {
      return
    }
    setIsCreatingSession(true)
    try {
      const session = await aiApi.createSession(projectId)
      queryClient.setQueryData<AiChatSession[]>(
        ["ai-chat-sessions", projectId ?? null],
        (previous = []) => [session, ...previous.filter((item) => item.id !== session.id)]
      )
      selectSession(session.id)
      window.setTimeout(() => inputRef.current?.focus(), 0)
    } catch (error) {
      setErrorText(error instanceof Error ? error.message : "新建对话失败")
    } finally {
      setIsCreatingSession(false)
    }
  }

  const deleteCurrentSession = async () => {
    if (!(selectedSessionId && !isStreaming && !isCreatingSession)) {
      return
    }
    const sessionId = selectedSessionId
    setIsDeleting(true)
    try {
      await aiApi.deleteSession(sessionId)
      queryClient.removeQueries({ queryKey: ["ai-chat-messages", sessionId], exact: true })
      queryClient.setQueryData<AiChatSession[]>(
        ["ai-chat-sessions", projectId ?? null],
        (previous = []) => previous.filter((item) => item.id !== sessionId)
      )
      selectSession(null)
      await queryClient.invalidateQueries({ queryKey: ["ai-chat-sessions", projectId ?? null] })
    } catch (error) {
      setErrorText(error instanceof Error ? error.message : "删除对话失败")
    } finally {
      setIsDeleting(false)
    }
  }

  const openRenameDialog = (session: AiChatSession) => {
    setRenameTarget(session)
    setRenameTitle(session.title)
    setErrorText(null)
  }

  const renameChatSession = async (event: React.FormEvent) => {
    event.preventDefault()
    const title = renameTitle.trim()
    if (!(renameTarget && title) || isRenamingSession) {
      return
    }
    setIsRenamingSession(true)
    try {
      const updated = await aiApi.renameSession(renameTarget.id, title)
      queryClient.setQueryData<AiChatSession[]>(
        ["ai-chat-sessions", projectId ?? null],
        (previous = []) =>
          previous.map((session) => (session.id === updated.id ? updated : session))
      )
      setErrorText(null)
      setRenameTarget(null)
      setRenameTitle("")
    } catch (error) {
      setErrorText(error instanceof Error ? error.message : "重命名对话失败")
    } finally {
      setIsRenamingSession(false)
    }
  }

  const sendMessage = async (requestedContent: string, fromComposer = false) => {
    if (isCreatingSession || isDeleting || isStreaming) {
      return
    }
    await sendAgentTurn({
      client: queryClient,
      history: messages,
      fromComposer,
      request: {
        activeFilePath,
        allowProjectWrites: writeMode === "auto",
        autoSkills,
        writeMode,
        deepThinking,
        editorContext: readEditorContext(),
        fileRefs: selectedFileRefs,
        message: requestedContent.trim(),
        model: selectedModel?.model,
        projectId,
        providerId: selectedModel?.providerId,
        sessionId: selectedSessionId ?? undefined,
        ...(fromComposer && skillAuthoring && { skillAuthoring: true }),
        skillIds: selectedSkillIds,
        webSearch,
      },
      onLegacyChanges: (sessionId, receipt) =>
        rememberChanges(sessionId, {
          mutations: receipt.mutations,
          proposals: [...changesRef.current.proposals, ...receipt.proposals],
        }),
    })
  }

  const refreshAfterAgent = async (
    sessionId: string | null,
    mutation?: AiProjectMutation,
    edit?: BookEdit
  ) => {
    if (mutation) {
      await onProjectMutations?.([mutation])
    }
    await refreshAgentQueries(
      queryClient,
      projectId,
      sessionId,
      mutation ? [mutation] : [],
      edit ? [edit] : []
    )
  }

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!dictating) {
      await sendMessage(input, true)
    }
  }

  const handleSuggestionClick = (suggestion: string) => {
    workspace.update((state) => ({ ...state, input: suggestion, skillDraft: null }))
    inputRef.current?.focus()
  }

  const startNewBook = async () => {
    await sendMessage(NEW_BOOK_START_PROMPT)
  }

  const continueWriting = async () => {
    await sendMessage(CONTINUE_WRITING_PROMPT)
  }

  const lastReply = messages.at(-1)
  const errorInReply =
    lastReply?.status === "interrupted" && errorText && lastReply.content.includes(errorText)
  const lastRequestIndex = messages.findLastIndex((m) => m.role === "user" && !m.local)
  const sessionBusy = isStreaming || isCreatingSession || isDeleting
  const voice = useVoiceField(
    inputRef,
    JSON.stringify(["chat", projectId, selectedSessionId, activeFileId ?? activeFilePath]),
    () => {
      const current = workspace.getSnapshot()
      if (!(sessionBusy || current.turn) && current.sessionId === selectedSessionId) {
        return current.input
      }
    },
    setInput
  )
  const currentSession = sessions.find((session) => session.id === selectedSessionId)
  const switchSession = (id: string) => {
    if (sessionBusy || id === selectedSessionId) {
      return
    }
    selectSession(id)
  }

  return (
    <>
      <Group
        className="h-full"
        defaultLayout={agentLayout.defaultLayout}
        disabled={!showSessionPane}
        id={layoutId}
        onLayoutChanged={showSessionPane ? agentLayout.onLayoutChanged : undefined}
        orientation="horizontal"
      >
        {showSessionPane && (
          <Panel defaultSize="12rem" id="sessions" maxSize="20rem" minSize="8rem">
            <aside className="flex h-full w-full min-w-0 flex-col bg-muted/15">
              <div className="flex h-14 items-center border-b px-3">
                <History className="mr-2 h-4 w-4 text-primary" />
                <span className="font-semibold text-sm">对话列表</span>
                <Button
                  className="ml-auto"
                  disabled={sessionBusy}
                  onClick={() => startNewSession()}
                  size="icon"
                  title="新对话"
                  variant="ghost"
                >
                  {isCreatingSession ? (
                    <LoaderCircle className="h-4 w-4 animate-spin" />
                  ) : (
                    <Plus className="h-4 w-4" />
                  )}
                </Button>
              </div>
              <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
                {sessionsLoading && (
                  <p className="p-3 text-muted-foreground text-xs">正在读取对话…</p>
                )}
                {!sessionsLoading && sessions.length === 0 && (
                  <div className="py-16 text-center text-muted-foreground">
                    <NotebookPen className="mx-auto mb-2 h-7 w-7" />
                    <p className="text-xs">暂无对话</p>
                  </div>
                )}
                {sessions.map((session) => (
                  <div
                    className={cn(
                      "group flex items-center rounded-md",
                      session.id === selectedSessionId && "bg-secondary"
                    )}
                    key={session.id}
                  >
                    <Button
                      className="h-auto min-w-0 flex-1 justify-start px-3 py-2 text-left text-xs"
                      disabled={sessionBusy}
                      onClick={() => switchSession(session.id)}
                      variant="ghost"
                    >
                      <span className="truncate">{session.title}</span>
                    </Button>
                    <Button
                      aria-label={`重命名对话“${session.title}”`}
                      className="mr-1 h-7 w-7 shrink-0 opacity-60 hover:opacity-100"
                      disabled={isRenamingSession}
                      onClick={() => openRenameDialog(session)}
                      size="icon"
                      title="重命名对话"
                      variant="ghost"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                ))}
              </div>
            </aside>
          </Panel>
        )}

        {showSessionPane && (
          <WorkspaceResizeHandle id="sessions-chat-resize" label="调整对话列表与聊天区宽度" />
        )}

        <Panel
          defaultSize={showSessionPane ? "70%" : "100%"}
          disabled={!showSessionPane}
          id="chat"
          minSize={showSessionPane ? "14rem" : undefined}
        >
          <div className="@container/chat flex h-full min-w-0 flex-1 flex-col">
            <div
              className={cn(
                "flex shrink-0 items-center gap-1 px-3",
                showSessionPane ? "h-14 gap-2 border-b" : "pt-2 pb-1"
              )}
            >
              {showSessionPane ? (
                <Bot className="size-4 text-primary" />
              ) : (
                <ChatHistoryMenu
                  disabled={sessionBusy}
                  loading={sessionsLoading}
                  onSelect={switchSession}
                  selectedId={selectedSessionId}
                  sessions={sessions}
                />
              )}
              <span
                className="min-w-0 flex-1 truncate px-1.5 font-semibold text-sm"
                title={currentSession?.title}
              >
                {currentSession?.title || "新对话"}
              </span>
              {(currentSession || showSessionPane) && (
                <>
                  <Button
                    aria-label="重命名当前对话"
                    className="size-8 text-muted-foreground"
                    disabled={!currentSession || isRenamingSession || sessionBusy}
                    onClick={() => currentSession && openRenameDialog(currentSession)}
                    size="icon"
                    title="重命名当前对话"
                    variant="ghost"
                  >
                    <Pencil className="size-3.5" />
                  </Button>
                  <Button
                    aria-label="删除当前对话"
                    className="size-8 text-muted-foreground hover:text-destructive"
                    disabled={!selectedSessionId || sessionBusy}
                    onClick={deleteCurrentSession}
                    size="icon"
                    title="删除当前对话"
                    variant="ghost"
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </>
              )}
              {!showSessionPane && (
                <Button
                  aria-label="新建对话"
                  className="gap-1 text-ai text-xs has-[>svg]:px-2"
                  disabled={sessionBusy}
                  onClick={startNewSession}
                  size="sm"
                  title="新建对话"
                  variant="ghost"
                >
                  {isCreatingSession ? (
                    <LoaderCircle className="size-4 animate-spin" />
                  ) : (
                    <Plus className="size-4" />
                  )}
                  <span className="@xs/chat:inline hidden">新建</span>
                </Button>
              )}
            </div>

            {workspaceMode && (
              <div className="@md/chat:flex grid shrink-0 @min-[21rem]/chat:grid-cols-6 grid-cols-3 items-center @md/chat:gap-1 border-b px-2 py-1">
                <Button
                  className={QUICK_ACTION_CLASS}
                  onClick={() =>
                    handleSuggestionClick("请续写当前章节，推进冲突并保持人物状态一致。")
                  }
                  size="sm"
                  variant="ghost"
                >
                  <NotebookPen className="h-3.5 w-3.5" />
                  续写
                </Button>
                <Button
                  className={QUICK_ACTION_CLASS}
                  onClick={() => setNamingDialogOpen(true)}
                  size="sm"
                  variant="ghost"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  起名
                </Button>
                <Button
                  className={QUICK_ACTION_CLASS}
                  onClick={() =>
                    handleSuggestionClick("检查本章与前文的一致性，核对设定、人物状态和时间线。")
                  }
                  size="sm"
                  variant="ghost"
                >
                  <BookOpenText className="h-3.5 w-3.5" />
                  审稿
                </Button>
                {projectId && (
                  <>
                    <Button asChild className={QUICK_ACTION_CLASS} size="sm" variant="ghost">
                      <Link params={{ projectId }} to="/projects/$projectId/distill">
                        <Sparkles className="h-3.5 w-3.5" />
                        蒸馏
                      </Link>
                    </Button>
                    <Button asChild className={QUICK_ACTION_CLASS} size="sm" variant="ghost">
                      <Link params={{ projectId }} to="/projects/$projectId/decompose">
                        <FileSearch className="h-3.5 w-3.5" />
                        拆解
                      </Link>
                    </Button>
                    <Button asChild className={QUICK_ACTION_CLASS} size="sm" variant="ghost">
                      <Link params={{ projectId }} to="/projects/$projectId/rankings">
                        <BarChart3 className="h-3.5 w-3.5" />
                        扫榜
                      </Link>
                    </Button>
                  </>
                )}
              </div>
            )}

            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 [overflow-wrap:anywhere]">
              <div className="flex min-h-full flex-col gap-4">
                {messagesLoading && selectedSessionId && messages.length === 0 && (
                  <p className="py-8 text-center text-muted-foreground text-sm">
                    正在读取对话记录…
                  </p>
                )}

                {!messagesLoading && messages.length === 0 && (
                  <div className="m-auto w-full max-w-lg py-2 text-center">
                    <div className="mx-auto mb-3 flex @md/chat:size-14 size-12 items-center justify-center rounded-2xl bg-linear-to-br from-[#42abff] to-[#0065d6] text-white shadow-sm">
                      <Sparkles className="@md/chat:size-7 size-6" />
                    </div>
                    <h3 className="font-semibold text-lg">天启写作助手</h3>
                    <p className="mt-1 text-muted-foreground text-sm">想从哪里写起？</p>
                    {projectId && (
                      <div className="mt-5 grid grid-cols-2 gap-2">
                        <Button
                          className="h-auto flex-col gap-1 rounded-2xl py-3 shadow-none"
                          disabled={sessionBusy}
                          onClick={startNewBook}
                          title="逐步设定题材、人物和剧情，确认后写入小说资料"
                          type="button"
                          variant="secondary"
                        >
                          <span className="inline-flex items-center gap-1.5">
                            <BookOpenText className="size-4 text-ai" />
                            新书启航
                          </span>
                          <span className="@xs/chat:block hidden font-normal text-muted-foreground text-xs">
                            一起构思人物和世界
                          </span>
                        </Button>
                        <Button
                          className="h-auto flex-col gap-1 rounded-2xl py-3 shadow-none"
                          disabled={sessionBusy}
                          onClick={continueWriting}
                          title="读一读最近的章节和资料，接着写下去"
                          type="button"
                          variant="secondary"
                        >
                          <span className="inline-flex items-center gap-1.5">
                            <NotebookPen className="size-4 text-ai" />
                            继续写作
                          </span>
                          <span className="@xs/chat:block hidden font-normal text-muted-foreground text-xs">
                            接着已有的故事往下写
                          </span>
                        </Button>
                      </div>
                    )}
                    <div className="mt-5 mb-1.5 flex items-center justify-between">
                      <span className="px-1 text-muted-foreground text-xs">试试这些提问</span>
                      {projectId && (
                        <Button
                          className="h-7 gap-1 text-ai text-xs has-[>svg]:px-1.5"
                          onClick={() =>
                            handleSuggestionClick(
                              "请用简短的步骤，教我怎样结合小说资料、写作技能和对话来写一章。"
                            )
                          }
                          size="sm"
                          type="button"
                          variant="ghost"
                        >
                          <Lightbulb className="size-3.5" />
                          使用教程
                        </Button>
                      )}
                    </div>
                    <div className="grid @lg/chat:grid-cols-2 @xs/chat:grid-cols-3 grid-cols-2 gap-1.5">
                      {PROMPT_SUGGESTIONS.map(([label, suggestion]) => (
                        <Button
                          className="h-8 px-1 text-xs shadow-none"
                          key={suggestion}
                          onClick={() => handleSuggestionClick(suggestion)}
                          size="sm"
                          title={suggestion}
                          type="button"
                          variant="outline"
                        >
                          <span className="@lg/chat:hidden truncate">{label}</span>
                          <span className="@lg/chat:inline hidden truncate">{suggestion}</span>
                        </Button>
                      ))}
                    </div>
                  </div>
                )}

                {messages.map((message, messageIndex) => {
                  const questions = message.questions
                  const answered = messageIndex < lastRequestIndex
                  return (
                    <div
                      className={cn(
                        "flex min-w-0 @md/chat:gap-3 gap-2",
                        message.role === "user" ? "justify-end" : "justify-start"
                      )}
                      key={message.id}
                    >
                      {message.role === "assistant" && (
                        <Avatar className="mt-1 @md/chat:flex hidden size-8 shrink-0">
                          <AvatarFallback className="bg-primary text-primary-foreground">
                            <Bot className="h-4 w-4" />
                          </AvatarFallback>
                        </Avatar>
                      )}

                      <div
                        className={cn(
                          "min-w-0 @md/chat:max-w-[82%] max-w-full rounded-2xl px-3 py-2 text-sm leading-relaxed",
                          message.role === "user"
                            ? "max-w-[90%] bg-primary text-primary-foreground"
                            : "bg-muted"
                        )}
                      >
                        {message.content ? (
                          <>
                            {message.role === "assistant" &&
                              !containsInternalToolProtocol(message.content) && (
                                <AgentTrace message={message} pending={false} />
                              )}
                            <MessageText message={message} />
                          </>
                        ) : (
                          <div className="space-y-2">
                            {message.role === "assistant" && (
                              <AgentTrace message={message} pending />
                            )}
                            <StreamingDots />
                          </div>
                        )}
                        {message.role === "assistant" && questions?.length ? (
                          <AgentQuestions
                            answered={answered}
                            disabled={isStreaming || isCreatingSession}
                            messageId={message.id}
                            onSubmit={(answers) =>
                              sendMessage(formatAgentQuestionAnswers(questions, answers))
                            }
                            questions={questions}
                          />
                        ) : null}
                        {message.storedId && message.receipt && selectedSessionId && projectId && (
                          <AgentReceipts
                            busy={sessionBusy}
                            messageId={message.storedId}
                            onUpdate={(mutation, edit) =>
                              refreshAfterAgent(selectedSessionId, mutation, edit)
                            }
                            receipt={message.receipt}
                            sessionId={selectedSessionId}
                          />
                        )}
                        {message.receipt?.canPage &&
                          messageIndex === messages.length - 1 &&
                          !isStreaming && (
                            <Button
                              className="mt-2"
                              disabled={sessionBusy}
                              onClick={() => sendMessage("/下一页")}
                              size="sm"
                              type="button"
                              variant="outline"
                            >
                              下一页
                            </Button>
                          )}
                        {message.status === "interrupted" && !answered && !isStreaming && (
                          <Button
                            className="mt-2 gap-1.5"
                            disabled={sessionBusy}
                            onClick={() => sendMessage("继续")}
                            size="sm"
                            type="button"
                            variant="outline"
                          >
                            <RotateCcw className="size-3.5" />
                            从上次进度继续
                          </Button>
                        )}
                        {onInsertText &&
                          canInsertAssistantContent(message) &&
                          !message.questions?.length && (
                            <div className="mt-2 border-border/50 border-t pt-2">
                              <Button
                                className="h-6 p-1 text-xs"
                                onClick={() => onInsertText?.(message.content)}
                                size="sm"
                                variant="ghost"
                              >
                                插入正文
                              </Button>
                            </div>
                          )}
                      </div>

                      {message.role === "user" && (
                        <Avatar className="mt-1 @md/chat:flex hidden size-8 shrink-0">
                          <AvatarFallback className="bg-secondary">
                            <User className="h-4 w-4" />
                          </AvatarFallback>
                        </Avatar>
                      )}
                    </div>
                  )
                })}

                {projectId && (
                  <AgentChanges
                    mutations={changes.mutations}
                    onChanged={(mutation) => onProjectMutations?.([mutation])}
                    onProposalSettled={(index, adopted) =>
                      rememberChanges(selectedSessionId, {
                        mutations: adopted ? [...changes.mutations, adopted] : changes.mutations,
                        proposals: changes.proposals.filter((_, item) => item !== index),
                      })
                    }
                    onUndone={(index) =>
                      rememberChanges(selectedSessionId, {
                        mutations: changes.mutations.filter((_, item) => item !== index),
                        proposals: changes.proposals,
                      })
                    }
                    projectId={projectId}
                    proposals={changes.proposals}
                  />
                )}

                <div ref={messagesEndRef} />
              </div>
            </div>

            <div className="max-h-[55vh] shrink-0 overflow-y-auto @md/chat:px-4 px-3 pt-1 @md/chat:pb-4 pb-3">
              {needsProvider && (
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted px-3 py-2 text-xs">
                  <span>对话需连接 AI 服务。书内查询可以直接用。</span>
                  <Button asChild size="sm" variant="outline">
                    <Link to="/dashboard/ai">设置 AI 服务</Link>
                  </Button>
                </div>
              )}
              {errorText && !errorInReply && (
                <p className="mb-2 text-destructive text-xs [overflow-wrap:anywhere]" role="alert">
                  {errorText}
                </p>
              )}
              <form
                className="space-y-1.5 rounded-2xl border border-input bg-card p-2 shadow-sm transition-shadow focus-within:border-ring/60 focus-within:ring-2 focus-within:ring-ring/10"
                onSubmit={handleSubmit}
              >
                {skillAuthoring && (
                  <Button
                    aria-label="取消编写本书技能"
                    className="h-7 gap-1 bg-ai-soft text-ai text-xs shadow-none hover:bg-ai-soft/75"
                    onClick={() => {
                      workspace.update(cancelSkillDraft)
                      inputRef.current?.focus()
                    }}
                    size="sm"
                    title="取消本次编写，保留已输入的内容"
                    type="button"
                    variant="secondary"
                  >
                    <Sparkles className="size-3.5" />
                    编写本书技能
                    <X className="size-3.5" />
                  </Button>
                )}
                <div className="relative grid grid-cols-[minmax(0,1fr)]">
                  <Textarea
                    aria-description="Enter 发送，Shift+Enter 换行"
                    aria-label="写作需求"
                    className="field-sizing-content col-start-1 row-start-1 max-h-40 min-h-16 resize-none border-none bg-transparent py-1.5 pr-20 pl-1.5 leading-relaxed focus-visible:ring-0 focus-visible:ring-offset-0"
                    disabled={sessionBusy}
                    onChange={(event) => setInput(event.target.value)}
                    onKeyDown={(event) => {
                      if (
                        event.key === "Enter" &&
                        !event.shiftKey &&
                        !event.repeat &&
                        event.nativeEvent.keyCode !== 229 &&
                        !event.nativeEvent.isComposing
                      ) {
                        event.preventDefault()
                        event.currentTarget.form?.requestSubmit()
                      }
                    }}
                    placeholder={isStreaming ? "正在写作…" : "想写什么，或想改哪一段？"}
                    ref={inputRef}
                    rows={2}
                    title="Enter 发送，Shift+Enter 换行"
                    value={input}
                  />
                  <VoiceInput
                    {...voice}
                    className="z-10 col-start-1 row-start-1 mr-10 mb-1 size-8 self-end justify-self-end"
                    direct
                    disabled={sessionBusy || sessionsLoading}
                    onBusyChange={setDictating}
                    projectId={projectId}
                  />
                  {isStreaming ? (
                    <Button
                      aria-label="停止执行"
                      className="z-10 col-start-1 row-start-1 mr-1 mb-1 size-8 self-end justify-self-end rounded-full"
                      onClick={() => turn?.controller.abort()}
                      size="icon"
                      title="停止执行，保留已完成的步骤"
                      type="button"
                    >
                      <Square className="size-3.5 fill-current" />
                    </Button>
                  ) : (
                    <Button
                      aria-label="发送"
                      className="z-10 col-start-1 row-start-1 mr-1 mb-1 size-8 self-end justify-self-end"
                      disabled={!input.trim() || sessionBusy || dictating}
                      size="icon"
                      title="发送 (Enter)"
                      type="submit"
                    >
                      <ArrowUp className="size-4.5" strokeWidth={2.5} />
                    </Button>
                  )}
                </div>
                <AgentContextControls
                  catalog={catalog}
                  disabled={sessionBusy}
                  fileRefs={turn?.request.fileRefs ?? selectedFileRefs}
                  model={selectedModel}
                  onDraftSkill={() => {
                    workspace.update(startSkillDraft)
                    window.setTimeout(() => {
                      const field = inputRef.current
                      if (field) {
                        field.focus()
                        field.setSelectionRange(field.value.length, field.value.length)
                      }
                    }, 80)
                  }}
                  onFileRefsChange={setSelectedFileRefs}
                  onModelChange={handleModelChange}
                  onWriteModeChange={changeWriteMode}
                  preferences={{
                    autoSkills: turn?.request.autoSkills ?? autoSkills,
                    deepThinking: turn?.request.deepThinking ?? deepThinking,
                    skillIds: turn?.request.skillIds ?? selectedSkillIds,
                    webSearch: turn?.request.webSearch ?? webSearch,
                  }}
                  projectId={projectId}
                  toolbox={
                    projectId ? (
                      <AgentToolbox
                        disabled={sessionBusy}
                        mode={
                          selectedSkillIds.includes("builtin:humanize") && writeMode === "auto"
                            ? "review"
                            : writeMode
                        }
                        onPrepare={(text) => {
                          workspace.update(cancelSkillDraft)
                          setInput((current) =>
                            current.trim() ? `${current.trimEnd()}\n${text}` : text
                          )
                          window.setTimeout(() => inputRef.current?.focus(), 80)
                        }}
                        onRun={(text) => sendMessage(text)}
                        web={webSearch}
                      />
                    ) : undefined
                  }
                  updatePreferences={updatePreferences}
                  writeMode={turn?.request.writeMode ?? writeMode}
                />
              </form>
            </div>
          </div>
        </Panel>
      </Group>
      <Dialog
        onOpenChange={(open) => {
          if (!(open || isRenamingSession)) {
            setRenameTarget(null)
            setRenameTitle("")
          }
        }}
        open={Boolean(renameTarget)}
      >
        <DialogContent>
          <form className="space-y-4" onSubmit={renameChatSession}>
            <DialogHeader>
              <DialogTitle>重命名对话</DialogTitle>
              <DialogDescription>用主题、章节或任务命名，稍后更容易找到。</DialogDescription>
            </DialogHeader>
            <Input
              aria-label="对话名称"
              autoFocus
              maxLength={120}
              onChange={(event) => setRenameTitle(event.target.value)}
              placeholder="例如：第三章伏笔梳理"
              value={renameTitle}
            />
            <DialogFooter>
              <Button
                disabled={isRenamingSession}
                onClick={() => {
                  setRenameTarget(null)
                  setRenameTitle("")
                }}
                type="button"
                variant="outline"
              >
                取消
              </Button>
              <Button disabled={!renameTitle.trim() || isRenamingSession} type="submit">
                {isRenamingSession ? "保存中…" : "保存名称"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {projectId && (
        <NamingToolDialog
          model={selectedModel}
          onModelChange={handleModelChange}
          onOpenChange={setNamingDialogOpen}
          onUseName={(name) => {
            setInput((current) => (current.trim() ? `${current.trim()} ${name}` : name))
            setNamingDialogOpen(false)
            window.setTimeout(() => inputRef.current?.focus(), 0)
          }}
          open={namingDialogOpen}
          projectId={projectId}
        />
      )}
    </>
  )
}
