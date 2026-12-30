import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, useBlocker } from "@tanstack/react-router"
import { useCallback, useEffect, useRef, useState } from "react"
import { Group, Panel, useDefaultLayout } from "react-resizable-panels"
import { toast } from "sonner"
import { AIChatContent } from "@/components/ai-chat-content"
import { ComposeDock, type ComposeDockHandle } from "@/components/compose-dock"
import { FindReplaceDialog } from "@/components/find-replace-dialog"
import { GuidedTour, type TourStep, useTour } from "@/components/guided-tour"
import { MarkdownDocumentEditor } from "@/components/markdown-document-editor"
import { NovelDirectory, type WorkspaceSelection } from "@/components/novel-directory"
import { ProjectSwitcherDialog } from "@/components/project-switcher-dialog"
import { ProjectWebDavUploadDialog } from "@/components/project-webdav-upload-dialog"
import { RevisionsDialog } from "@/components/revisions-dialog"
import { StatusBar } from "@/components/status-bar"
import TiptapEditor from "@/components/tiptap-editor"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { WorkspaceResizeHandle } from "@/components/workspace-resize-handle"
import { WriteSidePanel } from "@/components/write-side-panel"
import { getActiveEditor } from "@/lib/active-editor"
import { ApiError, api, type Project } from "@/lib/api"
import type { AiProjectMutation } from "@/lib/api/ai"
import type { RevisionTarget } from "@/lib/api/revisions"
import { setFocusMode, useFocusMode } from "@/lib/focus-mode"
import { insertManuscript } from "@/lib/insert-manuscript"
import { parseManuscript } from "@/lib/manuscript"
import { flushPendingWrites, registerPendingWrite } from "@/lib/pending-writes"
import { mostRecentChapter } from "@/lib/resume-chapter"
import { type SaveState, saveStatusText } from "@/lib/save-status"
import {
  AUTO_STORY_IDLE_MS,
  type StoryAnalysisCheckpoint,
  shouldScheduleStoryAnalysis,
} from "@/lib/story-tracking"
import { countWordsInHtml } from "@/lib/word-count"

const AUTOSAVE_DELAY_MS = 1500

const WRITE_TOUR_STEPS: TourStep[] = [
  {
    target: '[data-tour="editor"]',
    title: "你的正文",
    body: "在这里开始创作，输入内容会自动保存；上方工具栏可以设置文字格式。",
  },
  {
    target: '[data-tour="compose"]',
    title: "让 AI 在正文里写",
    body: "点“续写”从光标处往下写；选中一段文字可以改写、扩写、精简。AI 写的先用蓝色给你看，点“采用”才进正文。",
  },
  {
    target: '[data-tour="directory"]',
    title: "目录",
    body: "章节和小说资料都在左边；Agent 会按需读取世界观、人物库和章节摘要。",
  },
  {
    target: '[data-tour="agent-workspace"]',
    title: "Agent",
    body: "把任务交给它，它会自己读资料、动手写。每次写入前都会存一版，随时可以撤销。",
  },
]

/** Focus mode hides the side columns without unmounting them, so their state survives. */
function hiddenWhen(hidden: boolean, visibleClass?: string): string | undefined {
  return hidden ? "hidden" : visibleClass
}

function chapterTarget(chapterId: string | null): RevisionTarget | null {
  return chapterId ? { targetType: "chapter", targetId: chapterId } : null
}

/** Restoring an old version while newer text is still being saved would race the autosave. */
function hasUnsavedText(state: string): boolean {
  return ["dirty", "saving", "error", "conflict"].includes(state)
}

export const Route = createFileRoute("/projects/$projectId/write")({
  component: WriteInterface,
})

function WriteInterface() {
  const { projectId } = Route.useParams()
  const queryClient = useQueryClient()
  const tour = useTour("openwrite-tour-write-v2")
  const workspaceLayout = useDefaultLayout({
    id: `openwrite-writing-workspace-v3:${projectId}`,
    panelIds: ["directory", "editor", "agent"],
    storage: typeof window === "undefined" ? undefined : window.localStorage,
  })

  const { data: project } = useQuery({
    queryKey: ["project", projectId],
    queryFn: async () => await api.projects.get(projectId),
  })

  const { data: chapters = [], isLoading: chaptersLoading } = useQuery({
    queryKey: ["chapters", projectId],
    queryFn: async () => await api.chapters.list(projectId),
  })

  const { data: documents = [], isLoading: documentsLoading } = useQuery({
    queryKey: ["project-documents", projectId],
    queryFn: async () => await api.novelWorkspace.listDocuments(projectId),
  })

  const [selection, setSelection] = useState<WorkspaceSelection | null>(null)
  const [newDocumentOpen, setNewDocumentOpen] = useState(false)
  const [projectSwitcherOpen, setProjectSwitcherOpen] = useState(false)
  const [webDavUploadOpen, setWebDavUploadOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [findOpen, setFindOpen] = useState(false)
  const focusMode = useFocusMode()
  const composeRef = useRef<ComposeDockHandle>(null)
  const [newDocumentTitle, setNewDocumentTitle] = useState("")
  const selectedChapterId = selection?.type === "chapter" ? selection.id : null

  // Resume the last edited chapter. Never jump while the writer has an open file.
  useEffect(() => {
    if (chaptersLoading || documentsLoading) {
      return
    }
    const selectionExists =
      selection?.type === "chapter"
        ? chapters.some((chapter) => chapter.id === selection.id)
        : documents.some((document) => document.id === selection?.id)
    if (selectionExists) {
      return
    }
    const shelf = queryClient.getQueryData<Project[]>(["projects"])
    const latest = mostRecentChapter(
      chapters,
      shelf?.find((item) => item.id === projectId)?.lastChapterId
    )
    if (latest) {
      setSelection({ id: latest.id, type: "chapter" })
    } else if (documents[0]) {
      setSelection({ id: documents[0].id, type: "document" })
    } else {
      setSelection(null)
    }
  }, [chapters, chaptersLoading, documents, documentsLoading, selection, queryClient, projectId])

  const [wordCount, setWordCount] = useState(0)
  const [saveState, setSaveState] = useState<SaveState>("idle")
  const [savedAt, setSavedAt] = useState<string | null>(null)

  const pendingRef = useRef({ chapterId: "", content: "", dirty: false })
  const timerRef = useRef(0)
  const analysisTimerRef = useRef(0)
  const analysisInFlightRef = useRef(false)
  // The `updatedAt` token last seen from the server; echoed back on save so the
  // server can reject a write that would clobber an edit made elsewhere.
  const baseUpdatedAtRef = useRef<string | null>(null)
  // While true, the chapter changed under us — stop autosaving until the writer
  // reloads, so we never overwrite the newer version.
  const conflictRef = useRef(false)
  const flight = useRef<Promise<boolean> | null>(null)

  const { data: doc, isLoading: contentLoading } = useQuery({
    queryKey: ["chapter-content", projectId, selectedChapterId],
    queryFn: async () => {
      if (!selectedChapterId) {
        throw new Error("尚未选择章节")
      }
      const version = baseUpdatedAtRef.current
      const fresh = await api.chapters.getContent(projectId, selectedChapterId)
      // A background Agent may finish while the author is typing, saving, or
      // resolving a conflict. A new doc.updatedAt would remount the editor.
      if (
        pendingRef.current.dirty ||
        flight.current ||
        conflictRef.current ||
        version !== baseUpdatedAtRef.current
      ) {
        const key = ["chapter-content", projectId, selectedChapterId]
        return queryClient.getQueryData<typeof fresh>(key) ?? fresh
      }
      return fresh
    },
    enabled: Boolean(selectedChapterId),
    // The editor is keyed on `doc.updatedAt`; only refetch when we explicitly
    // invalidate (chapter switch or conflict reload) so a background refetch
    // never remounts the editor and drops in-progress edits.
    refetchOnWindowFocus: false,
    gcTime: 0,
    staleTime: Number.POSITIVE_INFINITY,
  })

  const scheduleAutomaticStoryTracking = useCallback(
    (chapterId: string, nextWordCount: number, savedAtToken: string) => {
      window.clearTimeout(analysisTimerRef.current)
      if (window.localStorage.getItem(`openwrite-auto-story-tracking:${projectId}`) !== "true") {
        return
      }
      let checkpoint: StoryAnalysisCheckpoint = {}
      try {
        checkpoint = JSON.parse(
          window.localStorage.getItem(`openwrite-story-analysis:${chapterId}`) || "{}"
        ) as StoryAnalysisCheckpoint
      } catch {
        checkpoint = {}
      }
      if (!shouldScheduleStoryAnalysis(nextWordCount, checkpoint)) {
        return
      }
      analysisTimerRef.current = window.setTimeout(async () => {
        if (
          analysisInFlightRef.current ||
          window.localStorage.getItem(`openwrite-auto-story-tracking:${projectId}`) !== "true"
        ) {
          return
        }
        analysisInFlightRef.current = true
        try {
          const result = await api.storyIntelligence.analyzeChapter(projectId, chapterId)
          window.localStorage.setItem(
            `openwrite-story-analysis:${chapterId}`,
            JSON.stringify({
              wordCount: nextWordCount,
              savedAt: savedAtToken,
              analyzedAt: new Date().toISOString(),
            })
          )
          queryClient.setQueryData(["story-facts", projectId], result.facts)
          queryClient.invalidateQueries({ queryKey: ["chapters", projectId] })
          const warnings = result.facts.filter(
            (fact) => fact.category === "continuity_issue" && fact.status === "warning"
          ).length
          if (warnings > 0) {
            toast.warning(`发现 ${warnings} 个一致性问题待确认`, {
              description: "故事记忆已在后台同步，请到“故事记忆”页面核对。",
            })
          }
        } catch {
          // Automatic tracking is best-effort and must never interrupt writing.
        } finally {
          analysisInFlightRef.current = false
        }
      }, AUTO_STORY_IDLE_MS)
    },
    [projectId, queryClient]
  )

  // Seed word count and last-saved time from the loaded chapter
  useEffect(() => {
    if (doc) {
      setWordCount(doc.wordCount)
      setSavedAt(doc.updatedAt)
      setSaveState("idle")
      baseUpdatedAtRef.current = doc.updatedAt
      conflictRef.current = false
    }
  }, [doc])

  // Discard local edits and pull the latest server version of the chapter.
  const reloadChapter = useCallback(() => {
    conflictRef.current = false
    pendingRef.current.dirty = false
    window.clearTimeout(timerRef.current)
    toast.dismiss()
    queryClient.invalidateQueries({
      queryKey: ["chapter-content", projectId, selectedChapterId],
    })
  }, [projectId, selectedChapterId, queryClient])

  const { mutateAsync: saveContent } = useMutation({
    mutationFn: async ({ chapterId, content }: { chapterId: string; content: string }) =>
      await api.chapters.saveContent(
        projectId,
        chapterId,
        content,
        baseUpdatedAtRef.current ?? undefined
      ),
    onSuccess: (result, variables) => {
      baseUpdatedAtRef.current = result.savedAt
      setSavedAt(result.savedAt)
      setSaveState(pendingRef.current.dirty ? "dirty" : "saved")
      queryClient.invalidateQueries({ queryKey: ["chapters", projectId] })
      queryClient.invalidateQueries({ queryKey: ["project", projectId] })
      queryClient.invalidateQueries({ queryKey: ["projects"] })
      queryClient.invalidateQueries({ queryKey: ["mentions", projectId, variables.chapterId] })
      scheduleAutomaticStoryTracking(variables.chapterId, result.wordCount, result.savedAt)
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === "stale_content") {
        conflictRef.current = true
        pendingRef.current.dirty = false
        setSaveState("conflict")
        toast.error("此章节已在其他位置修改。", {
          description: "刷新后可获取最新版本，本地未保存的更改将会丢失。",
          action: { label: "刷新", onClick: reloadChapter },
          duration: Number.POSITIVE_INFINITY,
        })
        return
      }
      pendingRef.current.dirty = true
      setSaveState("error")
    },
  })

  // A later edit must use the revision token returned by the previous save.
  // Timers, navigation and the native close request share a single writer.
  const flushChapter = useCallback(async (): Promise<boolean> => {
    window.clearTimeout(timerRef.current)
    while (flight.current || pendingRef.current.dirty) {
      if (conflictRef.current) {
        return false
      }
      if (!flight.current) {
        const { chapterId, content } = pendingRef.current
        pendingRef.current.dirty = false
        setSaveState("saving")
        flight.current = saveContent({ chapterId, content })
          .then(
            () => true,
            () => false
          )
          .finally(() => {
            flight.current = null
          })
      }
      if (!(await flight.current)) {
        return false
      }
    }
    return !conflictRef.current
  }, [saveContent])

  useEffect(() => registerPendingWrite(flushChapter), [flushChapter])
  useBlocker({
    shouldBlockFn: async () => !(await flushPendingWrites()),
    enableBeforeUnload: () =>
      Boolean(flight.current || pendingRef.current.dirty || conflictRef.current),
  })
  const chooseFile = useCallback(async (next: WorkspaceSelection) => {
    if (await flushPendingWrites()) {
      setSelection(next)
    } else {
      toast.error("有修改还没存好，请先处理保存提示。")
    }
  }, [])

  const handleEditorUpdate = useCallback(
    (content: string) => {
      if (!selectedChapterId) {
        return
      }
      setWordCount(countWordsInHtml(content))
      // A reload is required to resolve a conflict; don't keep retrying saves
      // that would just be rejected (or clobber the newer version).
      if (conflictRef.current) {
        return
      }
      pendingRef.current = { chapterId: selectedChapterId, content, dirty: true }
      setSaveState("dirty")
      window.clearTimeout(timerRef.current)
      timerRef.current = window.setTimeout(() => {
        flushChapter().catch(() => setSaveState("error"))
      }, AUTOSAVE_DELAY_MS)
    },
    [selectedChapterId, flushChapter]
  )

  useEffect(
    () => () => {
      flushChapter().catch(() => undefined)
    },
    [flushChapter]
  )

  useEffect(
    () => () => {
      window.clearTimeout(analysisTimerRef.current)
    },
    []
  )

  const createFirstChapter = useMutation({
    mutationFn: async () => await api.chapters.create(projectId),
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: ["chapters", projectId] })
      await chooseFile({ id: result.id, type: "chapter" })
    },
  })
  const { mutate: createFirstChapterMutate } = createFirstChapter

  // A brand-new project has no chapters; create Chapter 1 automatically so the
  // writer lands in an editor, not in front of another button. The ref makes
  // this a single attempt — on failure the manual button below takes over.
  const autoCreateAttemptedRef = useRef(false)
  useEffect(() => {
    if (chaptersLoading || chapters.length > 0 || autoCreateAttemptedRef.current) {
      return
    }
    autoCreateAttemptedRef.current = true
    createFirstChapterMutate()
  }, [chaptersLoading, chapters.length, createFirstChapterMutate])

  const createDocument = useMutation({
    mutationFn: async (title: string) => await api.novelWorkspace.createDocument(projectId, title),
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ["project-documents", projectId] })
      chooseFile({ id: result.id, type: "document" })
      setNewDocumentOpen(false)
      setNewDocumentTitle("")
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "新建资料文件失败"),
  })

  const reindex = useMutation({
    mutationFn: async () => await api.novelWorkspace.reindex(projectId),
    onSuccess: (result) =>
      toast.success("长篇检索索引已重建", {
        description: `已生成 ${result.chunks} 个可召回文本片段。`,
      }),
    onError: () => toast.error("索引重建失败，请稍后重试。"),
  })

  const handleInsertText = (text: string) => {
    if (selection?.type === "document") {
      window.dispatchEvent(new CustomEvent("openwrite:insert-document", { detail: text }))
      return
    }
    const editor = getActiveEditor()
    if (!(editor && selectedChapter) || editor.isDestroyed) {
      return
    }
    const blocks = parseManuscript(text, selectedChapter.title)
    const { to } = editor.state.selection
    // “插入正文” never replaces a selection. Only a requested rewrite does.
    const target = blocks.length === 1 ? { from: to, to } : to
    if (!insertManuscript(editor, blocks, target)) {
      toast.error("没有写入。请检查正文和插入位置。")
    }
  }

  const selectedChapter =
    selection?.type === "chapter"
      ? chapters.find((chapter) => chapter.id === selection.id)
      : undefined
  const selectedDocument =
    selection?.type === "document"
      ? documents.find((document) => document.id === selection.id)
      : undefined
  const activeFilePath = selectedChapter
    ? `章节内容/${String(selectedChapter.order).padStart(3, "0")}-${selectedChapter.title}.md`
    : selectedDocument?.path

  const handleProjectMutations = useCallback(
    async (mutations: AiProjectMutation[]) => {
      if (mutations.length === 0 || !(await flushPendingWrites())) {
        return
      }
      window.clearTimeout(timerRef.current)
      pendingRef.current.dirty = false
      conflictRef.current = false
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["project", projectId] }),
        queryClient.invalidateQueries({ queryKey: ["chapters", projectId] }),
        queryClient.invalidateQueries({ queryKey: ["project-documents", projectId] }),
        queryClient.invalidateQueries({ queryKey: ["chapter-content", projectId] }),
        queryClient.invalidateQueries({ queryKey: ["project-document", projectId] }),
      ])
      const latest = mutations.at(-1)
      if (latest) {
        setSelection({ id: latest.id, type: latest.kind })
        toast.success(`已同步 ${latest.path}`, { position: "top-center" })
      }
    },
    [projectId, queryClient]
  )

  // After a restore or a replace the server holds the truth: drop local draft state and reload.
  const reloadFromServer = () => {
    window.clearTimeout(timerRef.current)
    pendingRef.current.dirty = false
    conflictRef.current = false
    queryClient.invalidateQueries({ queryKey: ["chapter-content", projectId] })
    queryClient.invalidateQueries({ queryKey: ["chapters", projectId] })
    queryClient.invalidateQueries({ queryKey: ["project", projectId] })
    queryClient.invalidateQueries({ queryKey: ["mentions", projectId] })
  }

  if (chaptersLoading || documentsLoading) {
    return (
      <div className="flex h-full items-center justify-center">
        <div className="animate-pulse text-muted-foreground">正在加载你的作品…</div>
      </div>
    )
  }

  return (
    <div className="h-full overflow-x-auto bg-background">
      <Group
        className="h-full min-w-[52rem]"
        defaultLayout={workspaceLayout.defaultLayout}
        id={`openwrite-writing-workspace-v3:${projectId}`}
        onLayoutChanged={workspaceLayout.onLayoutChanged}
        orientation="horizontal"
      >
        <Panel
          className={hiddenWhen(focusMode)}
          defaultSize="18%"
          id="directory"
          maxSize="30rem"
          minSize="12rem"
        >
          <NovelDirectory
            chapters={chapters}
            documents={documents}
            isReindexing={reindex.isPending}
            onCreateChapter={() => createFirstChapter.mutate()}
            onCreateDocument={() => setNewDocumentOpen(true)}
            onManageProjects={() => setProjectSwitcherOpen(true)}
            onReindex={() => reindex.mutate()}
            onSelect={chooseFile}
            onWebDavUpload={() => setWebDavUploadOpen(true)}
            projectTitle={project?.title || "当前小说"}
            selection={selection}
          />
        </Panel>
        <WorkspaceResizeHandle
          hidden={focusMode}
          id="directory-editor-resize"
          label="调整目录与正文宽度"
        />

        <Panel defaultSize="50%" id="editor" minSize="16rem">
          <section className="flex h-full min-w-0 flex-col bg-background">
            {selection?.type === "document" && (
              <MarkdownDocumentEditor documentId={selection.id} projectId={projectId} />
            )}

            {!selection && chapters.length === 0 && (
              <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
                {createFirstChapter.isError ? (
                  <>
                    <p className="text-muted-foreground">每个故事都从第一章开始。</p>
                    <Button
                      disabled={createFirstChapter.isPending}
                      onClick={() => createFirstChapter.mutate()}
                      type="button"
                    >
                      创建第一章
                    </Button>
                  </>
                ) : (
                  <p className="animate-pulse text-muted-foreground">正在准备第一章…</p>
                )}
              </div>
            )}

            {selection?.type === "chapter" && selectedChapterId && (
              <>
                <div className="flex-1 overflow-auto" data-tour="editor">
                  {contentLoading || !doc ? (
                    <div className="flex h-full items-center justify-center">
                      <div className="animate-pulse text-muted-foreground">章节加载中…</div>
                    </div>
                  ) : (
                    <TiptapEditor
                      chapterId={selectedChapterId}
                      content={doc.content}
                      key={`${projectId}:${selectedChapterId}:${doc.updatedAt}`}
                      onUpdate={handleEditorUpdate}
                      placeholder="从这里开始你的故事…"
                      projectId={projectId}
                      voiceDisabled={saveState === "conflict"}
                    />
                  )}
                </div>
                <div className={hiddenWhen(focusMode, "contents")}>
                  <ComposeDock
                    chapterId={selectedChapterId}
                    chapterTitle={selectedChapter?.title}
                    key={`${projectId}:${selectedChapterId}`}
                    projectId={projectId}
                    ref={composeRef}
                  />
                </div>
                <StatusBar
                  focusMode={focusMode}
                  lastSavedText={saveStatusText(saveState, savedAt)}
                  onShowFind={() => setFindOpen(true)}
                  onShowGuide={tour.start}
                  onShowHistory={() => setHistoryOpen(true)}
                  onToggleFocus={() => setFocusMode(!focusMode)}
                  wordCount={wordCount}
                />
              </>
            )}
          </section>
        </Panel>

        <WorkspaceResizeHandle
          hidden={focusMode}
          id="editor-agent-resize"
          label="调整正文与 Agent 宽度"
        />

        <Panel
          className={hiddenWhen(focusMode)}
          defaultSize="32%"
          id="agent"
          maxSize="62rem"
          minSize="22rem"
        >
          <WriteSidePanel
            agent={
              <AIChatContent
                activeFileId={JSON.stringify([selection?.type, selection?.id])}
                activeFilePath={activeFilePath}
                onInsertText={handleInsertText}
                onProjectMutations={handleProjectMutations}
                projectId={projectId}
                workspaceMode
              />
            }
            chapterId={selectedChapterId}
            chapterTitle={selectedChapter?.title}
            onWriteBeat={(beat) =>
              composeRef.current?.run({
                action: "draft_beat",
                beatId: beat.id,
                label: `按细纲写：${beat.title}`,
              })
            }
            projectId={projectId}
            unsaved={hasUnsavedText(saveState)}
          />
        </Panel>
      </Group>

      <Dialog onOpenChange={setNewDocumentOpen} open={newDocumentOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>新建小说资料</DialogTitle>
            <DialogDescription>
              文件会保存在“小说资料”目录，并可被 Agent 检索和引用。
            </DialogDescription>
          </DialogHeader>
          <Input
            autoFocus
            onChange={(event) => setNewDocumentTitle(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && newDocumentTitle.trim()) {
                createDocument.mutate(newDocumentTitle.trim())
              }
            }}
            placeholder="例如：势力与组织"
            value={newDocumentTitle}
          />
          <DialogFooter>
            <Button onClick={() => setNewDocumentOpen(false)} variant="outline">
              取消
            </Button>
            <Button
              disabled={!newDocumentTitle.trim() || createDocument.isPending}
              onClick={() => createDocument.mutate(newDocumentTitle.trim())}
            >
              {createDocument.isPending ? "创建中…" : "创建文件"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ProjectSwitcherDialog
        currentProjectId={projectId}
        currentProjectTitle={project?.title || "当前小说"}
        onOpenChange={setProjectSwitcherOpen}
        open={projectSwitcherOpen}
      />

      <ProjectWebDavUploadDialog
        onOpenChange={setWebDavUploadOpen}
        open={webDavUploadOpen}
        projectId={projectId}
        projectTitle={project?.title || "当前小说"}
      />

      <FindReplaceDialog
        chapterId={selectedChapterId}
        onOpenChange={setFindOpen}
        onReplaced={reloadFromServer}
        open={findOpen}
        projectId={projectId}
        unsaved={hasUnsavedText(saveState)}
      />

      <RevisionsDialog
        busy={hasUnsavedText(saveState)}
        getBaseUpdatedAt={() => baseUpdatedAtRef.current}
        onOpenChange={setHistoryOpen}
        onRestored={reloadFromServer}
        open={historyOpen}
        projectId={projectId}
        target={chapterTarget(selectedChapterId)}
        title={selectedChapter?.title ?? "当前章节"}
      />

      <GuidedTour
        onFinish={tour.finish}
        open={tour.open && chapters.length > 0 && Boolean(doc)}
        steps={WRITE_TOUR_STEPS}
      />
    </div>
  )
}
