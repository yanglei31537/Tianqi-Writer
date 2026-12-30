import { LoaderCircle, Mic, RotateCcw, Square, X } from "lucide-react"
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"
import { transcribeVoice } from "@/lib/voice-api"
import { startVoiceRecording, VOICE_LIMIT_SECONDS } from "@/lib/voice-recorder"

interface VoiceInputProps {
  className?: string
  direct?: boolean
  disabled?: boolean
  getTarget?: () => HTMLElement | null
  onBusyChange?: (busy: boolean) => void
  onInsert: (text: string) => true | string
  onStart: () => void
  projectId?: string
  scopeKey: string
}

type Phase =
  | { status: "closed" }
  | { status: "requesting" }
  | { status: "recording" }
  | { status: "processing" }
  | { status: "failed"; message: string; audio?: Uint8Array }
  | { status: "review"; text: string; problem?: string }

interface Session {
  controller: AbortController
  finishing?: boolean
  recorder?: Awaited<ReturnType<typeof startVoiceRecording>>
}

function wavePath(levels: number[]) {
  return levels
    .map((level, i) => {
      const height = Math.round(level * 21) + 1
      return `M${i * 6 + 3} ${24 - height}v${height * 2}`
    })
    .join("")
}

const silence = new Array<number>(44).fill(0)
const silentPath = wavePath(silence)

function useVoiceSession({ projectId, disabled, direct, onInsert }: VoiceInputProps) {
  const latestInsert = useRef(onInsert)
  useLayoutEffect(() => {
    latestInsert.current = onInsert
  }, [onInsert])
  const [phase, setPhase] = useState<Phase>({ status: "closed" })
  const active = useRef<Session | null>(null)
  const wave = useRef<SVGPathElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const release = useCallback(() => {
    const session = active.current
    active.current = null
    session?.controller.abort()
    session?.recorder?.cancel()
  }, [])
  const close = useCallback(() => {
    release()
    setPhase({ status: "closed" })
  }, [release])

  useLayoutEffect(() => release, [release])
  const opened = phase.status !== "closed"
  const working = ["requesting", "recording", "processing"].includes(phase.status)
  useLayoutEffect(() => {
    if (!opened) {
      return
    }
    const checkVisibility = () => {
      if (working && (disabled || document.hidden || document.visibilityState === "hidden")) {
        close()
      }
    }
    // The Agent stays mounted when another writing panel hides its tab.
    const observer = new ResizeObserver(([entry]) => {
      if (entry && !entry.contentRect.width && !entry.contentRect.height) {
        close()
      }
    })
    if (trigger.current) {
      observer.observe(trigger.current)
    }
    document.addEventListener("visibilitychange", checkVisibility)
    window.addEventListener("pagehide", close)
    checkVisibility()
    return () => {
      observer.disconnect()
      document.removeEventListener("visibilitychange", checkVisibility)
      window.removeEventListener("pagehide", close)
    }
  }, [opened, working, close, disabled])

  function begin() {
    release()
    const session: Session = { controller: new AbortController() }
    active.current = session
    return session
  }

  function fail(session: Session, message: string, audio?: Uint8Array) {
    if (active.current === session) {
      release()
      setPhase({ status: "failed", message, audio })
    }
  }

  async function recognize(session: Session, audio: Uint8Array) {
    setPhase({ status: "processing" })
    try {
      const text = await transcribeVoice(audio, projectId, session.controller.signal)
      if (active.current === session) {
        active.current = null
        if (direct) {
          const result = submitText(latestInsert.current, text)
          setPhase(
            result === true ? { status: "closed" } : { status: "review", text, problem: result }
          )
        } else {
          setPhase({ status: "review", text })
        }
      }
    } catch (error) {
      fail(session, error instanceof Error ? error.message : "识别失败，请重试。", audio)
    }
  }

  async function stop(session: Session | null) {
    if (!session?.recorder || active.current !== session || session.finishing) {
      return
    }
    // The user can press Stop at the same instant the recorder reaches its limit.
    session.finishing = true
    setPhase({ status: "processing" })
    try {
      const audio = await session.recorder.stop()
      session.recorder = undefined
      if (active.current === session) {
        await recognize(session, audio)
      }
    } catch (error) {
      fail(session, error instanceof Error ? error.message : "录音失败，请重新录制。")
    }
  }

  async function start() {
    const session = begin()
    const levels = [...silence]
    setPhase({ status: "requesting" })
    try {
      const recorder = await startVoiceRecording({
        signal: session.controller.signal,
        onLevel(level) {
          if (active.current === session && !session.finishing) {
            levels.shift()
            levels.push(level)
            wave.current?.setAttribute("d", wavePath(levels))
          }
        },
        onLimit: () => stop(session),
        onError(message) {
          if (!session.finishing) {
            fail(session, message)
          }
        },
      })
      if (active.current !== session) {
        recorder.cancel()
        return
      }
      session.recorder = recorder
      setPhase({ status: "recording" })
    } catch (error) {
      fail(session, error instanceof Error ? error.message : "无法使用麦克风，请检查权限。")
    }
  }

  return {
    phase,
    disabled,
    trigger,
    wave,
    start,
    close,
    stop: () => stop(active.current),
    retry: (audio: Uint8Array) => recognize(begin(), audio),
  }
}

function clock(seconds: number) {
  return [Math.floor(seconds / 60), seconds % 60].map((n) => String(n).padStart(2, "0")).join(":")
}

function RecordingTime() {
  const [elapsed, setElapsed] = useState(0)
  useEffect(() => {
    const start = performance.now()
    const timer = window.setInterval(() => {
      const seconds = Math.floor((performance.now() - start) / 1000)
      setElapsed(Math.min(VOICE_LIMIT_SECONDS, seconds))
    }, 250)
    return () => window.clearInterval(timer)
  }, [])
  return (
    <div className="flex items-center gap-1 text-xs tabular-nums">
      <span className="size-2 rounded-full bg-primary" />
      <span>正在录音</span>
      <span className="font-medium">{clock(elapsed)}</span>
      <span className="sr-only">/ {clock(VOICE_LIMIT_SECONDS)}</span>
    </div>
  )
}

function submitText(insert: VoiceInputProps["onInsert"], draft: string) {
  if (!draft.trim()) {
    return "请先填写要插入的文字。"
  }
  try {
    return insert(draft)
  } catch {
    return "插入失败，请复制文字后手动粘贴。"
  }
}

function Review({
  phase,
  disabled,
  insert,
  close,
}: {
  phase: Extract<Phase, { status: "review" }>
  disabled?: boolean
  insert: VoiceInputProps["onInsert"]
  close: () => void
}) {
  const [draft, setDraft] = useState(phase.text)
  const [problem, setProblem] = useState(phase.problem)
  const field = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const element = field.current
    element?.focus()
    element?.setSelectionRange(element.value.length, element.value.length)
  }, [])
  return (
    <div className="min-w-0 flex-1">
      <Textarea
        aria-label="识别结果"
        className="field-sizing-content max-h-36 min-h-8 resize-none rounded-lg border-0 bg-transparent px-1 py-1 text-sm leading-relaxed shadow-none focus-visible:ring-0"
        onChange={(e) => {
          setDraft(e.target.value)
          setProblem(phase.problem)
        }}
        onKeyDown={(event) => {
          if (
            event.key !== "Enter" ||
            event.shiftKey ||
            event.nativeEvent.isComposing ||
            event.nativeEvent.keyCode === 229
          ) {
            return
          }
          event.preventDefault()
          event.stopPropagation()
          if (event.repeat || disabled) {
            return
          }
          const result = submitText(insert, draft)
          if (result === true) {
            close()
          } else {
            setProblem(result)
          }
        }}
        ref={field}
        rows={1}
        value={draft}
      />
      {problem ? (
        <p className="text-destructive text-xs" role="alert">
          {problem}
        </p>
      ) : (
        <p className="px-1 text-muted-foreground text-xs">
          Enter 插入 · Shift+Enter 换行 · Esc 取消
        </p>
      )}
    </div>
  )
}

type Controls = ReturnType<typeof useVoiceSession>
function Progress({ session }: { session: Controls }) {
  const { phase, start, retry, wave, disabled } = session
  if (phase.status === "failed") {
    const audio = phase.audio
    return (
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1 text-xs">
        <span className="w-full text-destructive" role="alert">
          {phase.message}
        </span>
        {audio && (
          <Button
            className="h-7 px-2 text-xs"
            disabled={disabled}
            onClick={() => retry(audio)}
            type="button"
          >
            <RotateCcw className="size-3" />
            重新识别
          </Button>
        )}
        <Button
          className="h-7 px-2 text-xs"
          disabled={disabled}
          onClick={start}
          type="button"
          variant="ghost"
        >
          {audio ? "重新录音" : "重试录音"}
        </Button>
      </div>
    )
  }
  if (phase.status === "recording") {
    return (
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5">
        <RecordingTime />
        <svg
          aria-hidden="true"
          className="h-6 min-w-8 max-w-32 flex-1 text-ai"
          preserveAspectRatio="none"
          viewBox="0 0 264 48"
        >
          <path
            d={silentPath}
            ref={wave}
            stroke="currentColor"
            strokeLinecap="round"
            strokeWidth="3"
          />
        </svg>
        <span className="text-muted-foreground text-xs">停顿 4 秒自动识别 · Enter 结束</span>
      </div>
    )
  }
  return (
    <span className="min-w-0 flex-1 text-muted-foreground text-xs" role="status">
      {phase.status === "requesting" ? "请允许访问麦克风" : "正在本机识别…"}
    </span>
  )
}

// Only the owner may react to stop/cancel keys. One page can have a chapter,
// an instruction field and a separate Agent draft mounted at the same time.
let owner: HTMLButtonElement | null = null

function isShortcut(event: KeyboardEvent) {
  if (event.altKey || event.metaKey) {
    return false
  }
  return (
    (event.key === "F8" && !event.ctrlKey && !event.shiftKey) ||
    (event.ctrlKey && event.shiftKey && (event.code === "Space" || event.key === " "))
  )
}

function hasKeyboardTarget(target: HTMLElement | null, button: HTMLButtonElement) {
  if (
    document.hidden ||
    document.querySelector("[role=dialog],[role=alertdialog],[role=menu]") ||
    button.closest(".hidden,[hidden],[inert]")
  ) {
    return false
  }
  const active = document.activeElement
  if (active === button || (target && (active === target || target.contains(active)))) {
    return true
  }
  // After navigation, focus can still be on a link. Prefer the visible manuscript
  // on the writing page, or the single visible Agent on its own page.
  if (active?.closest("input,textarea,select,[contenteditable=true],[role=textbox]")) {
    return false
  }
  const visible = Array.from(
    document.querySelectorAll<HTMLButtonElement>("[data-dictation]")
  ).filter((item) => !item.disabled && item.getClientRects().length)
  return (visible.find((item) => item.dataset.dictation === "editor") ?? visible[0]) === button
}

function matchesEndKey(
  event: KeyboardEvent,
  button: HTMLButtonElement,
  bar: HTMLElement | null,
  field?: HTMLElement | null
) {
  const plainEnter =
    event.key === "Enter" && !(event.shiftKey || event.ctrlKey || event.altKey || event.metaKey)
  if (!(plainEnter || isShortcut(event))) {
    return false
  }
  const node = event.target
  if (!(node instanceof HTMLElement)) {
    return true
  }
  if (bar?.contains(node)) {
    return false
  }
  return (
    node === document.body ||
    node === button ||
    field?.contains(node) ||
    !node.closest("input,textarea,[contenteditable=true],button,[role=dialog],[role=menu]")
  )
}

function preventShortcut(event: KeyboardEvent) {
  event.preventDefault()
  event.stopPropagation()
  return !event.repeat
}

function MicIcon({ recording, waiting }: { recording: boolean; waiting: boolean }) {
  if (recording) {
    return <Square className="size-3 fill-current" />
  }
  return waiting ? (
    <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" />
  ) : (
    <Mic />
  )
}

function VoiceControl(props: VoiceInputProps) {
  const { disabled, className, onStart, onInsert, getTarget, direct } = props
  const session = useVoiceSession(props)
  const { phase, close, start, trigger, stop } = session
  const bar = useRef<HTMLDivElement>(null)
  const idle = phase.status === "closed"
  const { onBusyChange } = props
  useLayoutEffect(() => {
    if (idle || !onBusyChange) {
      return
    }
    onBusyChange(true)
    return () => onBusyChange(false)
  }, [idle, onBusyChange])
  const recording = phase.status === "recording"
  const waiting = phase.status === "requesting" || phase.status === "processing"
  const cancel = () => {
    close()
    const target = getTarget?.() ?? trigger.current
    if (target?.isConnected) {
      target.focus({ preventScroll: true })
    }
  }

  const toggle = () => {
    const button = trigger.current
    if (disabled || !button || waiting || (owner && owner !== button)) {
      return
    }
    if (recording) {
      stop()
    } else if (idle) {
      owner = button
      onStart()
      getTarget?.()?.focus({ preventScroll: true })
      start()
    } else {
      cancel()
    }
  }

  useLayoutEffect(() => {
    const button = trigger.current
    if (idle && owner === button) {
      owner = null
    }
    if (!idle && button) {
      owner = button
    }
    return () => {
      if (owner === button) {
        owner = null
      }
    }
  }, [idle, trigger])

  useLayoutEffect(() => {
    const startWithKeyboard = (event: KeyboardEvent, button: HTMLButtonElement) => {
      if (
        !isShortcut(event) ||
        disabled ||
        owner ||
        !hasKeyboardTarget(getTarget?.() ?? null, button)
      ) {
        return
      }
      if (preventShortcut(event)) {
        toggle()
      }
    }
    const keyDown = (event: KeyboardEvent) => {
      const button = trigger.current
      if (!button || event.defaultPrevented || event.isComposing || event.keyCode === 229) {
        return
      }
      if (idle) {
        startWithKeyboard(event, button)
        return
      }
      if (owner !== button) {
        return
      }
      if (event.key === "Escape") {
        preventShortcut(event)
        cancel()
        return
      }
      // Stop on the first Enter, consume repeats during transcription, and leave
      // the next fresh Enter to the field that receives the resulting draft.
      if (
        (recording || waiting) &&
        matchesEndKey(event, button, bar.current, getTarget?.()) &&
        preventShortcut(event) &&
        recording
      ) {
        stop()
      }
    }
    window.addEventListener("keydown", keyDown, true)
    return () => window.removeEventListener("keydown", keyDown, true)
  })
  const name = recording ? "停止并识别" : "语音输入"
  return (
    <>
      <Button
        aria-keyshortcuts="F8 Control+Shift+Space"
        aria-label={name}
        aria-pressed={recording}
        className={cn(
          "size-8 p-0 hover:text-ai",
          className,
          recording && "bg-ai text-white hover:bg-ai/90 hover:text-white"
        )}
        data-dictation={direct ? "draft" : "editor"}
        disabled={disabled || waiting || !(recording || idle)}
        onClick={toggle}
        onPointerDown={(event) => event.preventDefault()}
        ref={trigger}
        size="icon"
        title={recording ? "停止并识别 (Enter)" : "语音输入 (F8 / Ctrl+Shift+空格)"}
        type="button"
        variant="ghost"
      >
        <MicIcon recording={recording} waiting={waiting} />
      </Button>
      {!idle && (
        <div
          className={cn(
            "flex min-w-0 items-center gap-1.5 rounded-lg bg-ai-soft/60 px-2 py-1.5 [overflow-wrap:anywhere]",
            direct ? "col-start-1 row-start-2 mt-1" : "order-last my-1 w-full basis-full"
          )}
          data-voice-status={phase.status}
          ref={bar}
        >
          {phase.status === "review" ? (
            <Review close={close} disabled={disabled} insert={onInsert} phase={phase} />
          ) : (
            <Progress session={session} />
          )}
          <Button
            aria-label="取消"
            className="size-6 shrink-0"
            onClick={cancel}
            size="icon"
            title="取消 (Esc)"
            type="button"
            variant="ghost"
          >
            <X className="size-3.5" />
          </Button>
        </div>
      )}
    </>
  )
}

export function VoiceInput(props: VoiceInputProps) {
  // A different destination must never inherit a recording or an editable transcript.
  const key = JSON.stringify([props.projectId, props.scopeKey])
  return <VoiceControl key={key} {...props} />
}
