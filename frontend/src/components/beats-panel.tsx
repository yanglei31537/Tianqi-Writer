import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import {
  ArrowDown,
  ArrowUp,
  CircleCheck,
  CircleDashed,
  CircleDot,
  type LucideIcon,
  Pencil,
  Trash2,
} from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { type Beat, type BeatDraft, type BeatStatus, beatsApi } from "@/lib/api/beats"
import { cn } from "@/lib/utils"

interface BeatsPanelProps {
  chapterId: string | null
  chapterTitle?: string
  /** Asks the manuscript's compose dock to write this beat at the cursor. */
  onWriteBeat: (beat: Beat) => void
  projectId: string
}

const STATUS: Record<BeatStatus, { icon: LucideIcon; name: string; next: BeatStatus }> = {
  planned: { icon: CircleDashed, name: "还没写", next: "in_progress" },
  in_progress: { icon: CircleDot, name: "正在写", next: "completed" },
  completed: { icon: CircleCheck, name: "写完了", next: "planned" },
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback
}

function BeatForm({
  busy,
  initial,
  onCancel,
  onSubmit,
  submitText,
}: {
  busy: boolean
  initial?: BeatDraft
  onCancel?: () => void
  onSubmit: (draft: BeatDraft) => void
  submitText: string
}) {
  const [title, setTitle] = useState(initial?.title ?? "")
  const [description, setDescription] = useState(initial?.description ?? "")
  const submit = () => {
    if (title.trim()) {
      onSubmit({ title: title.trim(), description: description.trim() })
      if (!initial) {
        setTitle("")
        setDescription("")
      }
    }
  }
  return (
    <div className="flex flex-col gap-2">
      <Input
        aria-label="这一条要写什么"
        onChange={(event) => setTitle(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            submit()
          }
        }}
        placeholder="这一条要写什么，例如：罗守信突然回站"
        value={title}
      />
      <Textarea
        aria-label="细节"
        className="min-h-16 text-sm"
        onChange={(event) => setDescription(event.target.value)}
        placeholder="细节，可不填。谁在场、发生什么、要埋什么"
        value={description}
      />
      <div className="flex gap-2">
        <Button disabled={busy || !title.trim()} onClick={submit} size="sm" type="button">
          {submitText}
        </Button>
        {onCancel && (
          <Button onClick={onCancel} size="sm" type="button" variant="ghost">
            取消
          </Button>
        )}
      </div>
    </div>
  )
}

export function BeatsPanel({ chapterId, chapterTitle, onWriteBeat, projectId }: BeatsPanelProps) {
  const queryClient = useQueryClient()
  const [editingId, setEditingId] = useState<string | null>(null)
  const [ideas, setIdeas] = useState<BeatDraft[]>([])
  const queryKey = ["beats", projectId, chapterId]

  const { data: beats = [], isLoading } = useQuery({
    queryKey,
    queryFn: async () => (chapterId ? await beatsApi.list(projectId, chapterId) : []),
    enabled: Boolean(chapterId),
  })

  const refresh = () => queryClient.invalidateQueries({ queryKey })

  const create = useMutation({
    mutationFn: async (draft: BeatDraft) =>
      await beatsApi.create(projectId, chapterId as string, draft),
    onSuccess: refresh,
    onError: (error) => toast.error(errorText(error, "没有加上，请重试")),
  })

  const update = useMutation({
    mutationFn: async (input: {
      id: string
      changes: Partial<BeatDraft> & { status?: BeatStatus }
    }) => await beatsApi.update(projectId, chapterId as string, input.id, input.changes),
    onSuccess: () => {
      setEditingId(null)
      refresh()
    },
    onError: (error) => toast.error(errorText(error, "没有改成，请重试")),
  })

  const remove = useMutation({
    mutationFn: async (id: string) => await beatsApi.remove(projectId, chapterId as string, id),
    onSuccess: refresh,
    onError: (error) => toast.error(errorText(error, "没有删掉，请重试")),
  })

  const reorder = useMutation({
    mutationFn: async (ids: string[]) =>
      await beatsApi.reorder(projectId, chapterId as string, ids),
    onSuccess: (next) => queryClient.setQueryData(queryKey, next),
    onError: (error) => toast.error(errorText(error, "没有排好，请重试")),
  })

  const suggest = useMutation({
    mutationFn: async () => await beatsApi.suggest(projectId, chapterId as string, { count: 3 }),
    onSuccess: setIdeas,
    onError: (error) => toast.error(errorText(error, "AI 没有给出建议，请重试")),
  })

  if (!chapterId) {
    return <p className="p-6 text-muted-foreground text-sm">细纲是按章排的。先在左边选一章。</p>
  }

  const move = (index: number, step: -1 | 1) => {
    const ids = beats.map((beat) => beat.id)
    const target = index + step
    if (target < 0 || target >= ids.length) {
      return
    }
    ;[ids[index], ids[target]] = [ids[target], ids[index]]
    reorder.mutate(ids)
  }

  const adoptIdea = (idea: BeatDraft) => {
    create.mutate(idea, {
      onSuccess: () => setIdeas((current) => current.filter((item) => item !== idea)),
    })
  }

  const busy = reorder.isPending || remove.isPending

  return (
    <div className="flex h-full flex-col gap-4 overflow-y-auto p-4">
      <header>
        <h2 className="font-semibold text-base">这一章的细纲</h2>
        <p className="text-muted-foreground text-xs">
          {chapterTitle ? `${chapterTitle} · ` : ""}
          先列出这一章要写的几件事，再一条一条写。
        </p>
      </header>

      {isLoading && <p className="text-muted-foreground text-sm">正在读取…</p>}

      {!isLoading && beats.length === 0 && ideas.length === 0 && (
        <p className="rounded-2xl bg-muted p-4 text-muted-foreground text-sm leading-6">
          这一章还没有细纲。自己写一条，或者让 AI 先排几条给你改。
        </p>
      )}

      {beats.length > 0 && (
        <ol className="flex flex-col rounded-2xl bg-muted px-4">
          {beats.map((beat, index) => {
            const status = STATUS[beat.status] ?? STATUS.planned
            const StatusIcon = status.icon
            return (
              <li className={cn("flex flex-col gap-2 py-3", index > 0 && "border-t")} key={beat.id}>
                {editingId === beat.id ? (
                  <BeatForm
                    busy={update.isPending}
                    initial={beat}
                    onCancel={() => setEditingId(null)}
                    onSubmit={(changes) => update.mutate({ id: beat.id, changes })}
                    submitText="保存"
                  />
                ) : (
                  <>
                    <div className="flex items-start gap-2">
                      <button
                        aria-label={`${status.name}，点一下换状态`}
                        className="mt-0.5 shrink-0 text-primary"
                        onClick={() =>
                          update.mutate({ id: beat.id, changes: { status: status.next } })
                        }
                        title={`${status.name}，点一下换状态`}
                        type="button"
                      >
                        <StatusIcon className="size-[18px]" />
                      </button>
                      <div className="min-w-0 flex-1">
                        <p
                          className={cn(
                            "font-medium text-sm",
                            beat.status === "completed" && "text-muted-foreground line-through"
                          )}
                        >
                          {beat.title}
                        </p>
                        {beat.description && (
                          <p className="mt-0.5 whitespace-pre-wrap text-muted-foreground text-xs leading-5">
                            {beat.description}
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 pl-7">
                      <Button
                        className="h-7 px-3 text-xs"
                        onClick={() => onWriteBeat(beat)}
                        size="sm"
                        title="让 AI 按这一条，从正文光标处往下写"
                        type="button"
                        variant="secondary"
                      >
                        按这条写
                      </Button>
                      <span className="flex-1" />
                      <Button
                        aria-label="上移"
                        className="h-7 w-7 p-0"
                        disabled={busy || index === 0}
                        onClick={() => move(index, -1)}
                        size="sm"
                        type="button"
                        variant="ghost"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        aria-label="下移"
                        className="h-7 w-7 p-0"
                        disabled={busy || index === beats.length - 1}
                        onClick={() => move(index, 1)}
                        size="sm"
                        type="button"
                        variant="ghost"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        aria-label="修改"
                        className="h-7 w-7 p-0"
                        onClick={() => setEditingId(beat.id)}
                        size="sm"
                        type="button"
                        variant="ghost"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <ConfirmDialog
                        cancelText="取消"
                        confirmText="删除"
                        description={`“${beat.title}”会从这一章的细纲里删掉。已经写进正文的内容不受影响。`}
                        onConfirm={() => remove.mutate(beat.id)}
                        title="删掉这一条？"
                        variant="destructive"
                      >
                        <Button
                          aria-label="删除"
                          className="h-7 w-7 p-0"
                          disabled={busy}
                          size="sm"
                          type="button"
                          variant="ghost"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </ConfirmDialog>
                    </div>
                  </>
                )}
              </li>
            )
          })}
        </ol>
      )}

      {ideas.length > 0 && (
        <section aria-label="AI 的建议" className="flex flex-col gap-2">
          <h3 className="pl-1 text-muted-foreground text-xs">AI 的建议（采用了才会加进细纲）</h3>
          {ideas.map((idea) => (
            <div className="flex flex-col gap-1 rounded-2xl bg-ai-soft p-3" key={idea.title}>
              <p className="font-medium text-ai text-sm">{idea.title}</p>
              <p className="whitespace-pre-wrap text-ai text-xs leading-5">{idea.description}</p>
              <div className="flex gap-2 pt-1">
                <Button
                  className="h-7 px-3 text-xs"
                  disabled={create.isPending}
                  onClick={() => adoptIdea(idea)}
                  size="sm"
                  type="button"
                >
                  采用
                </Button>
                <Button
                  className="h-7 px-3 text-xs"
                  onClick={() => setIdeas((current) => current.filter((item) => item !== idea))}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  不要
                </Button>
              </div>
            </div>
          ))}
        </section>
      )}

      <section aria-label="加一条" className="flex flex-col gap-2">
        <BeatForm
          busy={create.isPending}
          onSubmit={(draft) => create.mutate(draft)}
          submitText="加一条"
        />
        <Button
          className="self-start"
          disabled={suggest.isPending}
          onClick={() => suggest.mutate()}
          size="sm"
          type="button"
          variant="ghost"
        >
          {suggest.isPending ? "AI 正在想…" : "让 AI 排几条"}
        </Button>
      </section>
    </div>
  )
}
