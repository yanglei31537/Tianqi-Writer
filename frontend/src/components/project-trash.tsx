import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { RotateCcw, Trash2 } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { isAgentWorkingOnBook } from "@/lib/agent-task"
import { ApiError, type Project } from "@/lib/api"
import { projectTrashApi } from "@/lib/api/projects"
import { isComposingBook } from "@/lib/compose-task"
import { flushPendingWrites } from "@/lib/pending-writes"

const trashKey = ["project-trash"]
const shelfKey = ["projects"]

function useBookAction(action: "move" | "restore" | "purge", done?: () => void) {
  const client = useQueryClient()
  return useMutation({
    retry: false,
    mutationFn: async (book: Project) => {
      if (action === "move" && !(await flushPendingWrites())) {
        throw new Error("还有修改没存好，请先处理保存提示。作品仍在书架上。")
      }
      if (isAgentWorkingOnBook(book.id) || isComposingBook(book.id)) {
        throw new Error("这本书的 AI 还在工作，请等它完成或先停止任务。")
      }
      return projectTrashApi[action](book.id)
    },
    onSuccess: (_, book) => {
      const from = action === "move" ? shelfKey : trashKey
      client.setQueryData<Project[]>(from, (books) => books?.filter((b) => b.id !== book.id))
      done?.()
      client.removeQueries({ queryKey: ["project", book.id], type: "inactive" })
      for (const queryKey of [shelfKey, trashKey, ["writing-stats"]]) {
        client.invalidateQueries({ queryKey })
      }
      const result = { move: "已移入书架的回收站", restore: "已恢复到书架", purge: "已彻底删除" }
      toast.success(`《${book.title}》${result[action]}`)
    },
    onError: (error) => {
      if (error instanceof ApiError && [404, 409].includes(error.status)) {
        client.invalidateQueries({ queryKey: shelfKey })
        client.invalidateQueries({ queryKey: trashKey })
      }
    },
  })
}

function BookDetails({ book }: { book: Project }) {
  return (
    <p className="truncate text-muted-foreground text-xs">
      {book.chapterCount != null && `${book.chapterCount} 章 · `}
      {book.currentWordCount.toLocaleString()} 字
      {book.lastChapterTitle && ` · ${book.lastChapterTitle}`}
    </p>
  )
}

function ActionError({ error }: { error: Error | null }) {
  if (!error) {
    return null
  }
  return (
    <p className="text-destructive text-sm" role="alert">
      {error instanceof TypeError ? "未能连接本地书库，请刷新书架后重试。" : error.message}
    </p>
  )
}

export function ProjectDeleteDialog({
  project,
  permanent = false,
  onClose,
  onDeleted,
}: {
  project: Project
  permanent?: boolean
  onClose: () => void
  onDeleted?: () => void
}) {
  const confirmLabel = permanent ? "确认彻底删除" : "移入回收站"
  const action = useBookAction(permanent ? "purge" : "move", () => {
    onClose()
    onDeleted?.()
  })
  return (
    <AlertDialog
      onOpenChange={(open) => {
        if (!(open || action.isPending)) {
          onClose()
        }
      }}
      open
    >
      <AlertDialogContent className="max-h-[90dvh] min-w-0 grid-cols-1 overflow-y-auto rounded-2xl sm:max-w-md">
        <AlertDialogHeader>
          <AlertDialogTitle className="[overflow-wrap:anywhere]">
            {permanent ? "彻底删除" : "删除"}《{project.title}》？
          </AlertDialogTitle>
          <BookDetails book={project} />
          <AlertDialogDescription className="mt-2 leading-relaxed">
            {permanent
              ? "将从本机书库永久删除这本书的正文、历史版本、资料、对话和本书技能，无法撤销。已导出的文件、可读镜像和独立备份会保留。"
              : "这本书会从书架移到回收站。正文、资料、对话和本书技能都会保留，随时可以恢复。"}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <ActionError error={action.error} />
        <AlertDialogFooter>
          <AlertDialogCancel disabled={action.isPending}>取消</AlertDialogCancel>
          <Button
            disabled={action.isPending}
            onClick={() => action.mutate(project)}
            variant={permanent ? "destructive" : "default"}
          >
            {action.isPending ? "处理中…" : confirmLabel}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

function TrashContents() {
  const [target, setTarget] = useState<Project | null>(null)
  const { data, isError, isPending, refetch } = useQuery({
    queryKey: trashKey,
    queryFn: projectTrashApi.list,
    retry: 1,
  })
  const restore = useBookAction("restore")
  if (isPending) {
    return <p className="py-8 text-center text-muted-foreground text-sm">正在读取回收站…</p>
  }
  if (isError) {
    return (
      <div className="flex items-center justify-center gap-3 py-8 text-sm">
        暂时无法读取回收站
        <Button onClick={() => refetch()} size="sm" variant="outline">
          重试
        </Button>
      </div>
    )
  }
  if (!data.length) {
    return (
      <p className="flex flex-col items-center gap-3 py-10 text-muted-foreground text-sm">
        <Trash2 className="size-7" strokeWidth={1.5} /> 回收站是空的
      </p>
    )
  }
  return (
    <>
      <ul className="max-h-[58dvh] min-w-0 divide-y overflow-y-auto">
        {data.map((book) => (
          <li className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center" key={book.id}>
            <div className="min-w-0 flex-1 space-y-1.5">
              <h3 className="font-medium [overflow-wrap:anywhere]">{book.title}</h3>
              <BookDetails book={book} />
              <p className="text-muted-foreground text-xs">
                {book.trashedAt && new Date(book.trashedAt).toLocaleString("zh-CN")} 移入
              </p>
            </div>
            <div className="flex items-center gap-1">
              <Button
                aria-label={`恢复《${book.title}》`}
                disabled={restore.isPending}
                onClick={() => restore.mutate(book)}
                size="sm"
                variant="outline"
              >
                <RotateCcw /> 恢复
              </Button>
              <Button
                aria-label={`彻底删除《${book.title}》`}
                className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                disabled={restore.isPending}
                onClick={() => setTarget(book)}
                size="sm"
                variant="ghost"
              >
                彻底删除
              </Button>
            </div>
          </li>
        ))}
      </ul>
      <ActionError error={restore.error} />
      {target && <ProjectDeleteDialog onClose={() => setTarget(null)} permanent project={target} />}
    </>
  )
}

export function ShelfTrash() {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          aria-label="回收站"
          className="size-9 gap-1.5 text-muted-foreground sm:w-auto"
          title="回收站"
          variant="ghost"
        >
          <Trash2 className="size-[18px]" /> <span className="hidden sm:inline">回收站</span>
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] grid-cols-1 overflow-y-auto rounded-2xl sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>回收站</DialogTitle>
          <DialogDescription>
            这里的书不会自动清空。恢复后，书和原来的内容会一起回到书架。
          </DialogDescription>
        </DialogHeader>
        <TrashContents />
      </DialogContent>
    </Dialog>
  )
}
