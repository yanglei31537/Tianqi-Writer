import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { Check, Circle, LoaderCircle, Play, Settings, WandSparkles } from "lucide-react"
import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { getActiveEditor } from "@/lib/active-editor"
import { ApiError, api, type WritingWorkflowStage } from "@/lib/api"
import { cn } from "@/lib/utils"

interface AIWorkflowContentProps {
  onInsertText?: (text: string) => void
  projectId: string
}

type StageStatus = "idle" | "running" | "completed"

const STAGES: Array<{ id: WritingWorkflowStage; label: string; description: string }> = [
  { id: "planning", label: "规划", description: "目标、冲突与节奏" },
  { id: "drafting", label: "写作", description: "依据计划完成初稿" },
  { id: "reviewing", label: "审稿", description: "设定、伏笔与文风核对" },
  { id: "revising", label: "修订", description: "吸收意见输出终稿" },
]

function emptyStatuses(): Record<WritingWorkflowStage, StageStatus> {
  return { planning: "idle", drafting: "idle", reviewing: "idle", revising: "idle" }
}

function statusFor(
  output: string | null,
  currentStage: WritingWorkflowStage | "completed",
  stage: WritingWorkflowStage
): StageStatus {
  if (output) {
    return "completed"
  }
  return currentStage === stage ? "running" : "idle"
}

function StageStatusIcon({ status }: { status: StageStatus }) {
  if (status === "completed") {
    return (
      <span className="rounded-full bg-primary p-1 text-primary-foreground">
        <Check className="h-3 w-3" />
      </span>
    )
  }
  if (status === "running") {
    return <LoaderCircle className="h-5 w-5 animate-spin text-primary" />
  }
  return <Circle className="h-5 w-5 text-muted-foreground" />
}

function currentEditorText(): string | undefined {
  const text = getActiveEditor()?.getText({ blockSeparator: "\n" }).trim()
  if (!text) {
    return
  }
  if (text.length <= 12_000) {
    return text
  }
  return `${text.slice(0, 6000)}\n\n……中间正文已截断……\n\n${text.slice(-6000)}`
}

export function AIWorkflowContent({ projectId, onInsertText }: AIWorkflowContentProps) {
  const queryClient = useQueryClient()
  const [request, setRequest] = useState("")
  const [selectedRunId, setSelectedRunId] = useState("")
  const [isRunning, setIsRunning] = useState(false)
  const [needsProvider, setNeedsProvider] = useState(false)
  const [errorText, setErrorText] = useState<string | null>(null)
  const [statuses, setStatuses] = useState(emptyStatuses)
  const [outputs, setOutputs] = useState<Record<WritingWorkflowStage, string>>({
    planning: "",
    drafting: "",
    reviewing: "",
    revising: "",
  })

  const { data: runs = [] } = useQuery({
    queryKey: ["writing-workflows", projectId],
    queryFn: async () => await api.writingWorkflow.list(projectId),
  })

  useEffect(() => {
    if (isRunning || selectedRunId || runs.length === 0) {
      return
    }
    setSelectedRunId(runs[0].id)
  }, [isRunning, runs, selectedRunId])

  useEffect(() => {
    if (isRunning || !selectedRunId) {
      return
    }
    const run = runs.find((item) => item.id === selectedRunId)
    if (!run) {
      return
    }
    setRequest(run.request)
    setOutputs({
      planning: run.plan ?? "",
      drafting: run.draft ?? "",
      reviewing: run.review ?? "",
      revising: run.revision ?? "",
    })
    setStatuses({
      planning: statusFor(run.plan, run.currentStage, "planning"),
      drafting: statusFor(run.draft, run.currentStage, "drafting"),
      reviewing: statusFor(run.review, run.currentStage, "reviewing"),
      revising: statusFor(run.revision, run.currentStage, "revising"),
    })
    setErrorText(run.error)
  }, [isRunning, runs, selectedRunId])

  const startNew = () => {
    if (isRunning) {
      return
    }
    setSelectedRunId("")
    setRequest("")
    setOutputs({ planning: "", drafting: "", reviewing: "", revising: "" })
    setStatuses(emptyStatuses())
    setErrorText(null)
  }

  const runWorkflow = async () => {
    if (!request.trim() || isRunning) {
      return
    }
    setIsRunning(true)
    setNeedsProvider(false)
    setErrorText(null)
    setStatuses(emptyStatuses())
    setOutputs({ planning: "", drafting: "", reviewing: "", revising: "" })
    try {
      await api.writingWorkflow.run(
        projectId,
        { request: request.trim(), editorContext: currentEditorText() },
        (event) => {
          if (event.type === "stage") {
            setSelectedRunId(event.runId)
            setStatuses((previous) => ({ ...previous, [event.stage]: event.status }))
            if (event.content) {
              setOutputs((previous) => ({ ...previous, [event.stage]: event.content ?? "" }))
            }
            return
          }
          setSelectedRunId(event.runId)
          setOutputs({
            planning: event.plan,
            drafting: event.draft,
            reviewing: event.review,
            revising: event.revision,
          })
          setStatuses({
            planning: "completed",
            drafting: "completed",
            reviewing: "completed",
            revising: "completed",
          })
        }
      )
      await queryClient.invalidateQueries({ queryKey: ["writing-workflows", projectId] })
    } catch (error) {
      if (error instanceof ApiError && error.code === "no_provider") {
        setNeedsProvider(true)
      }
      setErrorText(error instanceof Error ? error.message : "多阶段写作失败")
      await queryClient.invalidateQueries({ queryKey: ["writing-workflows", projectId] })
    } finally {
      setIsRunning(false)
    }
  }

  if (needsProvider) {
    return (
      <div className="flex h-full flex-col items-center justify-center p-6 text-center">
        <Settings className="mb-3 h-7 w-7 text-muted-foreground" />
        <p className="mb-4 text-muted-foreground text-sm">
          运行写作工作流前，请先连接一个 AI 服务。
        </p>
        <Button asChild size="sm">
          <Link to="/dashboard/ai">设置 AI 服务</Link>
        </Button>
      </div>
    )
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b p-2">
        <select
          aria-label="历史写作工作流"
          className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-xs"
          disabled={isRunning}
          onChange={(event) => {
            if (event.target.value) {
              setSelectedRunId(event.target.value)
            } else {
              startNew()
            }
          }}
          value={selectedRunId}
        >
          <option value="">新工作流</option>
          {runs.map((run) => (
            <option key={run.id} value={run.id}>
              {run.request.slice(0, 28)}
            </option>
          ))}
        </select>
        <Button disabled={isRunning} onClick={startNew} size="sm" variant="ghost">
          新建
        </Button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        <div>
          <div className="mb-2 flex items-center gap-2 font-medium text-sm">
            <WandSparkles className="h-4 w-4" />
            写作任务
          </div>
          <Textarea
            className="min-h-24 resize-none"
            disabled={isRunning}
            onChange={(event) => setRequest(event.target.value)}
            placeholder="例如：续写当前场景。主角发现密信，但暂时不能让读者知道寄信人；结尾留下追兵逼近的钩子。"
            value={request}
          />
          <Button
            className="mt-2 w-full"
            disabled={!request.trim() || isRunning}
            onClick={runWorkflow}
          >
            {isRunning ? <LoaderCircle className="animate-spin" /> : <Play />}
            {isRunning ? "工作流运行中…" : "运行：规划 → 写作 → 审稿 → 修订"}
          </Button>
          <p className="mt-2 text-muted-foreground text-xs">一次完整运行会调用模型 4 次。</p>
        </div>

        {errorText && (
          <p className="rounded-md bg-destructive/10 p-3 text-destructive text-xs">{errorText}</p>
        )}

        <div className="space-y-3">
          {STAGES.map((stage) => {
            const status = statuses[stage.id]
            const output = outputs[stage.id]
            return (
              <div
                className={cn(
                  "rounded-lg border p-3",
                  status === "running" && "border-primary/60 bg-primary/5"
                )}
                key={stage.id}
              >
                <div className="flex items-center gap-3">
                  <StageStatusIcon status={status} />
                  <div>
                    <p className="font-medium text-sm">{stage.label}</p>
                    <p className="text-muted-foreground text-xs">{stage.description}</p>
                  </div>
                </div>
                {output && (
                  <div className="mt-3 max-h-64 overflow-y-auto border-t pt-3 text-sm leading-6">
                    <p className="whitespace-pre-wrap">{output}</p>
                    {stage.id === "revising" && (
                      <Button
                        className="mt-3"
                        onClick={() => onInsertText?.(output)}
                        size="sm"
                        variant="secondary"
                      >
                        插入最终正文
                      </Button>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
