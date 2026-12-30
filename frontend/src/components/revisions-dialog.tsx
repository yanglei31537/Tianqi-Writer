import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { History, LoaderCircle } from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { editorHtmlToPlainText } from "@/lib/agent-changes"
import { ApiError } from "@/lib/api"
import {
  REVISION_REASON_LABELS,
  type RestoreResult,
  type RevisionSummary,
  type RevisionTarget,
  revisionsApi,
} from "@/lib/api/revisions"
import { cn } from "@/lib/utils"

interface RevisionsDialogProps {
  /** True while the editor still has unsaved changes; restoring then would race the autosave. */
  busy?: boolean
  getBaseUpdatedAt: () => string | null
  onOpenChange: (open: boolean) => void
  onRestored: (result: RestoreResult) => void
  open: boolean
  projectId: string
  target: RevisionTarget | null
  title: string
}

function formatWhen(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) {
    return ""
  }
  const sameDay = date.toDateString() === new Date().toDateString()
  const time = date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })
  return sameDay
    ? `今天 ${time}`
    : `${date.toLocaleDateString("zh-CN", { month: "long", day: "numeric" })} ${time}`
}

function revisionName(revision: RevisionSummary): string {
  return revision.label?.trim() || REVISION_REASON_LABELS[revision.reason] || "历史版本"
}

export function RevisionsDialog({
  busy = false,
  getBaseUpdatedAt,
  onOpenChange,
  onRestored,
  open,
  projectId,
  target,
  title,
}: RevisionsDialogProps) {
  const queryClient = useQueryClient()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const listKey = useMemo(
    () => ["revisions", projectId, target?.targetType ?? "", target?.targetId ?? ""],
    [projectId, target?.targetId, target?.targetType]
  )

  const { data: revisions = [], isLoading } = useQuery({
    queryKey: listKey,
    queryFn: async () => (target ? await revisionsApi.list(projectId, target) : []),
    enabled: open && Boolean(target),
  })

  useEffect(() => {
    if (!open) {
      setSelectedId(null)
      return
    }
    if (!(selectedId && revisions.some((revision) => revision.id === selectedId))) {
      setSelectedId(revisions[0]?.id ?? null)
    }
  }, [open, revisions, selectedId])

  const { data: selected, isLoading: previewLoading } = useQuery({
    queryKey: ["revision", projectId, selectedId],
    queryFn: async () => (selectedId ? await revisionsApi.get(projectId, selectedId) : null),
    enabled: open && Boolean(selectedId),
  })

  const preview = useMemo(() => {
    if (!selected) {
      return ""
    }
    return target?.targetType === "chapter"
      ? editorHtmlToPlainText(selected.content)
      : selected.content
  }, [selected, target?.targetType])

  const saveNow = useMutation({
    mutationFn: async () => {
      if (!target) {
        throw new Error("没有可保存的内容")
      }
      return await revisionsApi.create(projectId, target)
    },
    onSuccess: async (revision) => {
      await queryClient.invalidateQueries({ queryKey: listKey })
      setSelectedId(revision.id)
      toast.success("已存下当前版本")
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "保存版本失败"),
  })

  const restore = useMutation({
    mutationFn: async (revisionId: string) => {
      const baseUpdatedAt = getBaseUpdatedAt()
      if (!baseUpdatedAt) {
        throw new Error("还没有读到当前内容，请稍后再试")
      }
      return await revisionsApi.restore(projectId, revisionId, baseUpdatedAt)
    },
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: listKey })
      onRestored(result)
      onOpenChange(false)
      toast.success("已恢复到这个版本", { description: "恢复之前的内容也存了一版。" })
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === "stale_content") {
        toast.error("内容刚刚有变化，请关闭后重新打开历史版本")
        return
      }
      toast.error(error instanceof Error ? error.message : "恢复失败")
    },
  })

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="flex max-h-[86vh] flex-col gap-4 sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <History className="h-5 w-5 text-primary" />
            历史版本
          </DialogTitle>
          <DialogDescription>
            {title}。Agent 每次改动之前会自动存一版，你也可以随时手动存。
          </DialogDescription>
        </DialogHeader>

        <div className="flex min-h-0 flex-1 flex-col gap-4 md:flex-row">
          <div className="flex w-full shrink-0 flex-col gap-2 md:w-64">
            <Button
              disabled={saveNow.isPending || !target}
              onClick={() => saveNow.mutate()}
              variant="secondary"
            >
              {saveNow.isPending ? "正在保存…" : "存下当前版本"}
            </Button>
            <div className="min-h-0 flex-1 overflow-y-auto rounded-2xl bg-muted px-3">
              {isLoading && <p className="py-4 text-muted-foreground text-sm">正在读取…</p>}
              {!isLoading && revisions.length === 0 && (
                <p className="py-4 text-muted-foreground text-sm">
                  还没有历史版本。写一会儿，或者让 Agent 改动一次之后，这里就会有记录。
                </p>
              )}
              {revisions.map((revision, index) => (
                <button
                  aria-pressed={revision.id === selectedId}
                  className={cn(
                    "flex w-full flex-col gap-0.5 py-3 text-left text-sm",
                    index > 0 && "border-t",
                    revision.id === selectedId && "text-primary"
                  )}
                  key={revision.id}
                  onClick={() => setSelectedId(revision.id)}
                  type="button"
                >
                  <span className="font-medium">{revisionName(revision)}</span>
                  <span className="text-muted-foreground text-xs">
                    {formatWhen(revision.createdAt)} · {revision.wordCount.toLocaleString()} 字
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="flex min-h-64 min-w-0 flex-1 flex-col gap-3">
            <div className="min-h-0 flex-1 overflow-y-auto rounded-2xl bg-muted p-5">
              {previewLoading && (
                <div className="flex items-center gap-2 text-muted-foreground text-sm">
                  <LoaderCircle className="h-4 w-4 animate-spin" />
                  正在读取这个版本…
                </div>
              )}
              {!(previewLoading || selected) && (
                <p className="text-muted-foreground text-sm">选一个版本，在这里查看内容。</p>
              )}
              {selected && (
                <p className="whitespace-pre-wrap text-[15px] leading-8">
                  {preview || "（这个版本是空的）"}
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-end gap-3">
              {busy && (
                <span className="mr-auto text-muted-foreground text-xs">
                  正在保存你刚写的内容，保存完就可以恢复。
                </span>
              )}
              <Button onClick={() => onOpenChange(false)} variant="ghost">
                关闭
              </Button>
              <Button
                disabled={!selectedId || busy || restore.isPending}
                onClick={() => selectedId && restore.mutate(selectedId)}
              >
                {restore.isPending ? "正在恢复…" : "恢复这个版本"}
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
