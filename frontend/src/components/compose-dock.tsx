import { Link } from "@tanstack/react-router"
import type { Editor } from "@tiptap/react"
import { LoaderCircle, Square } from "lucide-react"
import {
  type Ref,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"
import { toast } from "sonner"
import { AiModelSelect, type AiModelSelection } from "@/components/ai-model-select"
import { ManuscriptPreview } from "@/components/manuscript-preview"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { VoiceInput } from "@/components/voice-input"
import { getActiveEditor, subscribeActiveEditor } from "@/lib/active-editor"
import type { ComposeAction, ComposeLength } from "@/lib/api/compose"
import { needsSelection, placeDraft, readAnchor } from "@/lib/compose-context"
import { type ComposeInput, composeTask, startCompose, stopCompose } from "@/lib/compose-task"
import { insertManuscript } from "@/lib/insert-manuscript"
import { manuscriptHtml, parseManuscript } from "@/lib/manuscript"
import { cn } from "@/lib/utils"
import { useVoiceField } from "@/lib/voice-insert"
import { countWordsInHtml } from "@/lib/word-count"

export interface ComposeDockHandle {
  /** Starts a run from outside the dock, e.g. "write this beat" from the beats list. */
  run(request: { action: ComposeAction; beatId?: string; label?: string }): void
}

interface ComposeDockProps {
  chapterId: string
  chapterTitle?: string
  projectId: string
  ref?: Ref<ComposeDockHandle>
}

const ACTIONS: Array<{ action: ComposeAction; name: string; hint: string }> = [
  { action: "continue", name: "续写", hint: "从光标处接着往下写" },
  { action: "rewrite", name: "改写", hint: "换个写法，意思不变" },
  { action: "expand", name: "扩写", hint: "把选中的部分写得更细" },
  { action: "condense", name: "精简", hint: "把选中的部分写得更短" },
  { action: "humanize", name: "去 AI 味", hint: "只改说法，让它读起来像人写的，不改情节" },
  { action: "custom", name: "按要求改", hint: "按右边填的要求改选中的部分" },
]

const LENGTHS: Array<{ value: ComposeLength; name: string; hint: string }> = [
  { value: "short", name: "短", hint: "约 150 字" },
  { value: "medium", name: "中", hint: "约 400 字" },
  { value: "long", name: "长", hint: "约 900 字" },
]

const NEXT_VARIANT_COUNT = { 1: 2, 2: 3, 3: 1 } as const

function useActiveEditor(): Editor | null {
  return useSyncExternalStore(subscribeActiveEditor, getActiveEditor, () => null)
}

function useHasSelection(editor: Editor | null): boolean {
  const [hasSelection, setHasSelection] = useState(false)
  useEffect(() => {
    if (!editor) {
      setHasSelection(false)
      return
    }
    const update = () => setHasSelection(!editor.state.selection.empty)
    update()
    editor.on("selectionUpdate", update)
    return () => {
      editor.off("selectionUpdate", update)
    }
  }, [editor])
  return hasSelection
}

export function ComposeDock({ chapterId, chapterTitle, projectId, ref }: ComposeDockProps) {
  const editor = useActiveEditor()
  const hasSelection = useHasSelection(editor)
  const task = composeTask(projectId, chapterId)
  const snapshot = useSyncExternalStore(task.subscribe, task.getSnapshot)
  const problem = snapshot?.problem
  const run = problem ? null : snapshot
  const [instruction, setInstruction] = useState(snapshot?.instruction ?? "")
  const instructionRef = useRef<HTMLInputElement>(null)
  const voice = useVoiceField(
    instructionRef,
    JSON.stringify(["instruction", projectId, chapterId]),
    () => instruction,
    setInstruction
  )
  const [length, setLength] = useState<ComposeLength>(snapshot?.settings.length ?? "medium")
  const [variantCount, setVariantCount] = useState<1 | 2 | 3>(snapshot?.settings.variantCount ?? 1)
  const [model, setModel] = useState<AiModelSelection | null>(snapshot?.settings.model ?? null)

  const execute = useCallback(
    (input: ComposeInput) =>
      startCompose(projectId, chapterId, input, { length, model, variantCount }),
    [chapterId, length, model, projectId, variantCount]
  )

  const start = useCallback(
    (action: ComposeAction, extra: { beatId?: string; label?: string } = {}) => {
      if (task.getSnapshot()?.status === "streaming") {
        toast.info("这一章的草稿还在写。")
        return
      }
      const current = getActiveEditor()
      if (!current || current !== editor || current.isDestroyed) {
        toast.info("先在左边选一章，打开正文。")
        return
      }
      const { from, to } = current.state.selection
      // Continuing and writing a beat both pick up after whatever is selected.
      const anchor = needsSelection(action)
        ? readAnchor(current.state.doc, from, to)
        : readAnchor(current.state.doc, to, to)
      if (needsSelection(action) && !anchor.selection.trim()) {
        toast.info("先在正文里选中要改的那段文字。")
        return
      }
      if (action === "continue" && !anchor.before.trim()) {
        toast.info("先写几句话，AI 才知道往下怎么接。")
        return
      }
      if (action === "custom" && !instruction.trim()) {
        toast.info("先在输入框里写上你的要求。")
        return
      }
      const name = ACTIONS.find((item) => item.action === action)?.name ?? "按细纲写"
      execute({ action, anchor, beatId: extra.beatId, instruction, label: extra.label ?? name })
    },
    [editor, execute, instruction, task]
  )

  useImperativeHandle(ref, () => ({ run: ({ action, ...extra }) => start(action, extra) }), [start])

  const activeText = run?.texts[run.active] ?? ""
  const blocks = parseManuscript(activeText, chapterTitle)
  const canAdopt = Boolean(editor && blocks.length)
  const adopt = (atCursor = false) => {
    const current = getActiveEditor()
    if (!current || current !== editor || current.isDestroyed) {
      return
    }
    if (!run || run !== task.getSnapshot()) {
      return
    }
    const place = atCursor
      ? { kind: "insert" as const, at: current.state.selection.to }
      : placeDraft(current.state.doc, run.action, run.anchor)
    if (place.kind === "moved") {
      toast.error("这段原文已经改过了，没有替换。", {
        description: "草稿还留着，可以点“插到光标处”。",
      })
      return
    }
    if (!insertManuscript(current, blocks, place.kind === "insert" ? place.at : place)) {
      toast.error("没有写入。请检查草稿和正文中的插入位置。")
      return
    }
    task.set(null)
    toast.success("已采用", { description: "不满意可以按 Ctrl+Z 撤销。" })
  }

  const again = () => {
    if (snapshot && snapshot === task.getSnapshot()) {
      execute({
        action: snapshot.action,
        anchor: snapshot.anchor,
        beatId: snapshot.beatId,
        instruction: snapshot.instruction,
        label: snapshot.label,
      })
    }
  }

  const streaming = run?.status === "streaming"

  return (
    <div className="flex max-h-[55%] shrink-0 flex-col">
      {run && (
        <section
          aria-label="AI 草稿"
          aria-live="polite"
          className="mx-3 mb-2 flex min-h-0 flex-col gap-2 overflow-y-auto rounded-2xl bg-ai-soft p-4 text-sm"
        >
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <strong className="font-semibold text-ai">AI 草稿 · {run.label}</strong>
            <span className="text-ai text-xs">
              {streaming && "正在写…"}
              {run.status === "stopped" && "已停下，没有写完"}
              {run.status === "done" &&
                `${countWordsInHtml(manuscriptHtml(blocks)).toLocaleString()} 字`}
            </span>
            {run.texts.length > 1 && (
              <div aria-label="选一个版本" className="ml-auto flex gap-1" role="tablist">
                {run.texts.map((_, index) => (
                  <button
                    aria-selected={index === run.active}
                    className={cn(
                      "h-7 rounded-full px-3 text-xs",
                      index === run.active ? "bg-primary text-primary-foreground" : "text-ai"
                    )}
                    // biome-ignore lint/suspicious/noArrayIndexKey: variants are positional and never reorder.
                    key={index}
                    onClick={() =>
                      task.update((latest) =>
                        latest?.controller === run.controller
                          ? { ...latest, active: index }
                          : latest
                      )
                    }
                    role="tab"
                    type="button"
                  >
                    第 {index + 1} 版
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="min-h-10 flex-1 overflow-y-auto text-[15px] text-ai">
            {blocks.length > 0 && <ManuscriptPreview blocks={blocks} />}
            {!blocks.length && (streaming ? "正在读这本书的资料…" : "这一版没有正文。")}
          </div>
          {run.context.length > 0 && (
            <p className="text-ai text-xs">
              这一段参考了：{run.context.map((item) => item.title).join("、")}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {streaming ? (
              <Button
                onClick={() => stopCompose(task, run.controller)}
                size="sm"
                type="button"
                variant="secondary"
              >
                <Square className="h-3 w-3" />
                停下
              </Button>
            ) : (
              <>
                <Button disabled={!canAdopt} onClick={() => adopt()} size="sm" type="button">
                  采用
                </Button>
                {needsSelection(run.action) && (
                  <Button
                    disabled={!canAdopt}
                    onClick={() => adopt(true)}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    插到光标处
                  </Button>
                )}
                <Button onClick={again} size="sm" type="button" variant="secondary">
                  换一版
                </Button>
                <Button
                  onClick={() => task.update((latest) => (latest === run ? null : latest))}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  不要
                </Button>
              </>
            )}
          </div>
        </section>
      )}

      {problem && (
        <p className="mx-3 mb-2 text-destructive text-sm" role="alert">
          {problem.message}{" "}
          <button className="underline underline-offset-4" onClick={again} type="button">
            重试
          </button>
          {problem.needsProvider && (
            <>
              {" "}
              <Link className="text-primary underline underline-offset-4" to="/dashboard/ai">
                去连接 AI 服务
              </Link>
            </>
          )}
        </p>
      )}

      <div
        className="flex flex-wrap items-center gap-2 border-t px-3 py-2"
        data-tour="compose"
        role="toolbar"
      >
        {ACTIONS.map((item) => {
          const blocked = needsSelection(item.action) && !hasSelection
          return (
            <Button
              className="h-8 px-3 text-xs"
              disabled={!editor || streaming || blocked}
              key={item.action}
              onClick={() => start(item.action)}
              size="sm"
              title={blocked ? "先在正文里选中一段文字" : item.hint}
              type="button"
              variant={item.action === "continue" ? "default" : "secondary"}
            >
              {streaming && run?.action === item.action && (
                <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
              )}
              {item.name}
            </Button>
          )
        })}
        <div className="relative grid min-w-40 flex-1 grid-cols-[minmax(0,1fr)]">
          <Input
            aria-label="给 AI 的补充要求"
            className="col-start-1 row-start-1 h-8 pr-9 text-xs"
            onChange={(event) => setInstruction(event.target.value)}
            placeholder="补充要求（可选）"
            ref={instructionRef}
            value={instruction}
          />
          <VoiceInput
            {...voice}
            className="z-10 col-start-1 row-start-1 mr-0.5 size-7 self-center justify-self-end"
            direct
            disabled={streaming}
            projectId={projectId}
          />
        </div>
        <fieldset className="flex rounded-full bg-muted p-0.5">
          <legend className="sr-only">长度</legend>
          {LENGTHS.map((item) => (
            <button
              aria-pressed={length === item.value}
              className={cn(
                "h-7 rounded-full px-2.5 text-xs",
                length === item.value && "bg-background font-medium shadow-sm"
              )}
              key={item.value}
              onClick={() => setLength(item.value)}
              title={item.hint}
              type="button"
            >
              {item.name}
            </button>
          ))}
        </fieldset>
        <Button
          className="h-8 px-2.5 text-xs"
          onClick={() => setVariantCount(NEXT_VARIANT_COUNT[variantCount])}
          size="sm"
          title="一次写几个版本给你挑"
          type="button"
          variant="ghost"
        >
          {variantCount} 版
        </Button>
        <AiModelSelect
          className="h-8 gap-1 px-2 text-xs"
          disabled={streaming}
          onChange={setModel}
          value={model}
        />
      </div>
    </div>
  )
}
