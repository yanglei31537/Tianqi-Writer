import { type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query"
import { FileText, LoaderCircle } from "lucide-react"
import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import { toast } from "sonner"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { VoiceInput } from "@/components/voice-input"
import { ApiError, api, type ProjectDocument } from "@/lib/api"
import { registerPendingWrite } from "@/lib/pending-writes"
import { useVoiceField } from "@/lib/voice-insert"

const AUTOSAVE_DELAY_MS = 1500

interface MarkdownDocumentEditorProps {
  documentId: string
  projectId: string
}

interface Draft {
  document: ProjectDocument
  status: "未保存" | "保存中…" | "保存失败" | "版本冲突"
}

// A pending document can outlive its tab. Reopening it while a request is
// running must join that same writer and retain the last unsaved keystrokes.
type Writer = ReturnType<typeof createWriter>
const pending = new WeakMap<QueryClient, Map<string, Writer>>()

function createWriter(client: QueryClient, projectId: string, documentId: string) {
  const queryKey = ["project-document", projectId, documentId]
  const key = JSON.stringify([projectId, documentId])
  const listeners = new Set<() => void>()
  let draft: Draft | null = null
  let timer = 0
  let unregister: (() => void) | undefined
  let inFlight: Promise<boolean> | undefined

  function publish(value: Draft | null) {
    draft = value
    for (const notify of listeners) {
      notify()
    }
  }

  function release() {
    window.clearTimeout(timer)
    unregister?.()
    unregister = undefined
    pending.get(client)?.delete(key)
    publish(null)
  }

  async function saveSnapshot(sent: ProjectDocument) {
    const result = await api.novelWorkspace.saveDocument(
      projectId,
      documentId,
      sent.content,
      sent.updatedAt
    )
    if (!(result.success && result.savedAt)) {
      throw new Error("保存失败")
    }
    // Ignore a stale GET that started before this save completed.
    await client.cancelQueries({ queryKey, exact: true })
    const saved = { ...sent, updatedAt: result.savedAt }
    client.setQueryData<ProjectDocument>(queryKey, (current) =>
      current && current.updatedAt > saved.updatedAt ? current : saved
    )
    return result
  }

  async function drain(): Promise<boolean> {
    while (draft) {
      if (draft.status === "版本冲突") {
        return false
      }
      const sent: ProjectDocument = draft.document
      publish({ document: sent, status: "保存中…" })
      try {
        const result = await saveSnapshot(sent)
        if (draft.document.content === sent.content) {
          release()
          client.invalidateQueries({ queryKey: ["project-documents", projectId] })
          return true
        }
        // A newer edit arrived during this PUT. Rebase only on our own
        // successful save, never on a background fetch or another document.
        publish({ document: { ...draft.document, updatedAt: result.savedAt }, status: "未保存" })
      } catch (error) {
        const conflict = error instanceof ApiError && error.code === "stale_content"
        publish({ document: draft.document, status: conflict ? "版本冲突" : "保存失败" })
        toast.error(`《${sent.title}》未保存`, {
          description: conflict
            ? "其他位置已修改这份资料。请先复制本地修改，再读取新版本。"
            : "本地修改仍保留在当前窗口，请重试。",
        })
        return false
      }
    }
    return true
  }

  function flush(): Promise<boolean> {
    window.clearTimeout(timer)
    if (!draft) {
      return Promise.resolve(true)
    }
    if (!inFlight) {
      inFlight = drain().finally(() => {
        inFlight = undefined
      })
    }
    return inFlight
  }

  function edit(source: ProjectDocument, content: string) {
    if (!unregister) {
      const active = pending.get(client) ?? new Map<string, Writer>()
      active.set(key, writer)
      pending.set(client, active)
      unregister = registerPendingWrite(flush)
    }
    const conflict = draft?.status === "版本冲突"
    publish({
      document: { ...(draft?.document ?? source), content },
      status: conflict ? "版本冲突" : "未保存",
    })
    window.clearTimeout(timer)
    if (!(conflict || inFlight)) {
      timer = window.setTimeout(flush, AUTOSAVE_DELAY_MS)
    }
  }

  async function reload() {
    const before = draft
    try {
      const fresh = await client.fetchQuery({
        queryKey,
        queryFn: () => api.novelWorkspace.getDocument(projectId, documentId),
        staleTime: 0,
      })
      if (before === draft && fresh) {
        release()
      }
    } catch {
      toast.error("未能读取新版本，已保留本地修改。")
    }
  }

  const writer = {
    edit,
    flush,
    reload,
    read: () => draft,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
  return writer
}

export function MarkdownDocumentEditor({ documentId, projectId }: MarkdownDocumentEditorProps) {
  return (
    <DocumentEditor
      documentId={documentId}
      key={JSON.stringify([projectId, documentId])}
      projectId={projectId}
    />
  )
}

function DocumentEditor({ documentId, projectId }: MarkdownDocumentEditorProps) {
  const client = useQueryClient()
  const [writer] = useState(
    () =>
      pending.get(client)?.get(JSON.stringify([projectId, documentId])) ??
      createWriter(client, projectId, documentId)
  )
  const draft = useSyncExternalStore(writer.subscribe, writer.read)
  const { data, isError, refetch } = useQuery({
    queryKey: ["project-document", projectId, documentId],
    queryFn: () => api.novelWorkspace.getDocument(projectId, documentId),
    refetchOnWindowFocus: false,
    staleTime: Number.POSITIVE_INFINITY,
  })
  const document = draft?.document ?? data
  const contentRef = useRef<HTMLTextAreaElement>(null)
  function currentDocument() {
    const latest = writer.read()
    if (latest?.status === "版本冲突") {
      return
    }
    return (
      latest?.document ??
      client.getQueryData<ProjectDocument>(["project-document", projectId, documentId])
    )
  }
  const voice = useVoiceField(
    contentRef,
    JSON.stringify(["document", projectId, documentId]),
    () => currentDocument()?.content,
    (next) => {
      const current = currentDocument()
      if (current) {
        writer.edit(current, next)
      }
    },
    true
  )
  useEffect(
    () => () => {
      writer.flush()
    },
    [writer]
  )

  useEffect(() => {
    const insertText = (event: Event) => {
      const current = writer.read()?.document ?? data
      if (!current) {
        toast.error("资料还未读完，请稍后再插入。")
        return
      }
      const text = (event as CustomEvent<string>).detail
      writer.edit(current, `${current.content}${current.content ? "\n\n" : ""}${text}`)
    }
    window.addEventListener("openwrite:insert-document", insertText)
    return () => window.removeEventListener("openwrite:insert-document", insertText)
  }, [writer, data])

  if (!document) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-muted-foreground">
        {isError ? (
          <>
            资料读取失败
            <Button onClick={() => refetch()} variant="ghost">
              重试
            </Button>
          </>
        ) : (
          <>
            <LoaderCircle className="size-4 animate-spin" />
            正在读取资料文件…
          </>
        )}
      </div>
    )
  }

  return (
    <div className="flex h-full min-w-0 flex-col">
      <div className="flex min-h-14 shrink-0 flex-wrap items-center gap-2 border-b px-4 py-2">
        <FileText className="h-4 w-4 text-primary" />
        <span className="min-w-0 flex-1 truncate font-medium text-sm">{document.title}</span>
        <VoiceInput
          {...voice}
          className="size-8"
          disabled={draft?.status === "版本冲突"}
          projectId={projectId}
        />
        <span aria-live="polite" className="text-muted-foreground text-xs">
          {draft?.status ?? "已保存"}
        </span>
        {draft?.status === "保存失败" && (
          <Button onClick={writer.flush} size="sm" variant="ghost">
            重试
          </Button>
        )}
      </div>
      {draft?.status === "版本冲突" && (
        <div className="flex flex-wrap items-center justify-between gap-2 bg-muted px-4 py-2 text-sm">
          <p className="text-destructive">其他位置已修改这份资料。请先复制下方的本地修改。</p>
          <ConfirmDialog
            cancelText="取消"
            confirmText="重新读取"
            description="重新读取后，此处未保存的修改将丢失。请先复制需要的内容。"
            onConfirm={writer.reload}
            title="重新读取资料？"
            variant="destructive"
          >
            <Button size="sm" variant="outline">
              读取新版本
            </Button>
          </ConfirmDialog>
        </div>
      )}
      <Textarea
        aria-label={`${document.title} 内容`}
        className="min-h-0 flex-1 resize-none rounded-none border-0 bg-transparent p-7 font-mono text-sm leading-7 shadow-none focus-visible:ring-0"
        onChange={(event) => writer.edit(document, event.target.value)}
        ref={contentRef}
        spellCheck={false}
        value={document.content}
      />
    </div>
  )
}
