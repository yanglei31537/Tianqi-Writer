import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import {
  BookOpen,
  CheckCircle2,
  Download,
  FilePlus2,
  FolderInput,
  Pencil,
  Plus,
  Trash2,
  Upload,
} from "lucide-react"
import { useRef, useState } from "react"
import { toast } from "sonner"
import { ProjectDeleteDialog } from "@/components/project-trash"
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
import { api, type Project } from "@/lib/api"
import { cn } from "@/lib/utils"

interface ProjectBackup {
  chapters: Array<{ content: string; summary: string | null; title: string }>
  documents: Array<{ content: string; title: string }>
  exportedAt: string
  format: "openwrite-project"
  project: {
    description: string | null
    genre: string | null
    targetWordCount: number | null
    title: string
    type: Project["type"]
    visibility: Project["visibility"]
  }
  version: 1
}

interface ProjectSwitcherDialogProps {
  currentProjectId: string
  currentProjectTitle: string
  onOpenChange: (open: boolean) => void
  open: boolean
}

const HTML_ESCAPE_PATTERN = /[&<>"']/g
const MANUSCRIPT_PARAGRAPH_PATTERN = /\r?\n\s*\r?\n/
const PROJECT_FILE_EXTENSION_PATTERN = /\.(?:txt|md|markdown|json|openwrite)$/i
const WINDOWS_INVALID_FILENAME_PATTERN = /[\\/:*?"<>|]/g
const HTML_ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
}

function manuscriptHtml(text: string): string {
  return text
    .trim()
    .split(MANUSCRIPT_PARAGRAPH_PATTERN)
    .map(
      (paragraph) =>
        `<p>${paragraph
          .replace(HTML_ESCAPE_PATTERN, (character) => HTML_ENTITIES[character] ?? character)
          .replaceAll("\n", "<br>")}</p>`
    )
    .join("")
}

function fileTitle(filename: string): string {
  return filename.replace(PROJECT_FILE_EXTENSION_PATTERN, "").trim() || "导入的小说"
}

function downloadJson(filename: string, value: unknown) {
  const blob = new Blob([JSON.stringify(value, null, 2)], {
    type: "application/json;charset=utf-8",
  })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
}

function projectIdFrom(result: Project | { id: string; success: boolean }): string {
  return result.id
}

export function ProjectSwitcherDialog({
  currentProjectId,
  currentProjectTitle,
  open,
  onOpenChange,
}: ProjectSwitcherDialogProps) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const manuscriptInputRef = useRef<HTMLInputElement>(null)
  const backupInputRef = useRef<HTMLInputElement>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [newTitle, setNewTitle] = useState("")
  const [renameTarget, setRenameTarget] = useState<Project | null>(null)
  const [renameTitle, setRenameTitle] = useState("")
  const [deleteTarget, setDeleteTarget] = useState<Project | null>(null)

  const { data: projects = [], isLoading } = useQuery({
    queryKey: ["projects"],
    queryFn: () => api.projects.list(),
    enabled: open,
  })

  const openProject = async (projectId: string) => {
    onOpenChange(false)
    await navigate({ to: "/projects/$projectId/write", params: { projectId } })
  }

  const createProject = useMutation({
    mutationFn: async (title: string) =>
      projectIdFrom(await api.projects.create({ title, type: "novel", visibility: "private" })),
    onSuccess: async (projectId) => {
      await queryClient.invalidateQueries({ queryKey: ["projects"] })
      setNewTitle("")
      setCreateOpen(false)
      toast.success("新小说已创建")
      await openProject(projectId)
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "创建小说失败"),
  })

  const renameProject = useMutation({
    mutationFn: async ({ id, title }: { id: string; title: string }) => {
      if (!api.projects.update) {
        throw new Error("当前版本不支持小说改名")
      }
      await api.projects.update(id, { title })
      return { id, title }
    },
    onSuccess: async ({ id, title }) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["projects"] }),
        queryClient.invalidateQueries({ queryKey: ["project", id] }),
      ])
      setRenameTarget(null)
      setRenameTitle("")
      toast.success(`小说已改名为《${title}》`)
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "小说改名失败"),
  })

  const addManuscript = useMutation({
    mutationFn: async (file: File) => {
      if (file.size > 8 * 1024 * 1024) {
        throw new Error("小说文件不能超过 8MB")
      }
      const text = await file.text()
      if (!text.trim()) {
        throw new Error("文件中没有可导入的正文")
      }
      const projectId = projectIdFrom(
        await api.projects.create({ title: fileTitle(file.name), type: "novel" })
      )
      const chapter = await api.chapters.create(projectId, "第 1 章")
      await api.chapters.saveContent(projectId, chapter.id, manuscriptHtml(text))
      await api.novelWorkspace.reindex(projectId)
      return projectId
    },
    onSuccess: async (projectId) => {
      await queryClient.invalidateQueries({ queryKey: ["projects"] })
      toast.success("本地小说已添加", { description: "正文已写入第一章并建立检索索引。" })
      await openProject(projectId)
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "添加小说失败"),
  })

  const importBackup = useMutation({
    mutationFn: async (file: File) => {
      if (file.size > 20 * 1024 * 1024) {
        throw new Error("备份文件不能超过 20MB")
      }
      const backup = JSON.parse(await file.text()) as Partial<ProjectBackup>
      if (
        backup.format !== "openwrite-project" ||
        backup.version !== 1 ||
        !backup.project?.title ||
        !Array.isArray(backup.chapters) ||
        !Array.isArray(backup.documents)
      ) {
        throw new Error("天启写作助手无法识别此小说备份")
      }
      const projectId = projectIdFrom(
        await api.projects.create({
          title: backup.project.title,
          description: backup.project.description,
          genre: backup.project.genre,
          targetWordCount: backup.project.targetWordCount,
          type: backup.project.type,
          visibility: backup.project.visibility,
        })
      )

      for (const source of backup.chapters) {
        const created = await api.chapters.create(projectId, source.title)
        await api.chapters.saveContent(projectId, created.id, source.content)
        if (source.summary) {
          await api.chapters.update(projectId, created.id, { summary: source.summary })
        }
      }

      const coreDocuments = await api.novelWorkspace.listDocuments(projectId)
      for (const source of backup.documents) {
        const existing = coreDocuments.find((document) => document.title === source.title)
        if (existing) {
          const current = await api.novelWorkspace.getDocument(projectId, existing.id)
          await api.novelWorkspace.saveDocument(
            projectId,
            existing.id,
            source.content,
            current.updatedAt
          )
        } else {
          const created = await api.novelWorkspace.createDocument(projectId, source.title)
          await api.novelWorkspace.saveDocument(projectId, created.id, source.content)
        }
      }
      await api.novelWorkspace.reindex(projectId)
      return projectId
    },
    onSuccess: async (projectId) => {
      await queryClient.invalidateQueries({ queryKey: ["projects"] })
      toast.success("小说备份已完整导入")
      await openProject(projectId)
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "导入备份失败"),
  })

  const exportBackup = useMutation({
    mutationFn: async () => {
      const project = await api.projects.get(currentProjectId)
      const [chapters, documentSummaries] = await Promise.all([
        api.chapters.list(currentProjectId),
        api.novelWorkspace.listDocuments(currentProjectId),
      ])
      const [chapterContents, documents] = await Promise.all([
        Promise.all(
          chapters.map(async (chapter) => ({
            title: chapter.title,
            summary: chapter.summary,
            content: (await api.chapters.getContent(currentProjectId, chapter.id)).content,
          }))
        ),
        Promise.all(
          documentSummaries.map(async (document) => {
            const full = await api.novelWorkspace.getDocument(currentProjectId, document.id)
            return { title: document.title, content: full.content }
          })
        ),
      ])
      const backup: ProjectBackup = {
        format: "openwrite-project",
        version: 1,
        exportedAt: new Date().toISOString(),
        project: {
          title: project.title,
          description: project.description,
          type: project.type,
          genre: project.genre,
          targetWordCount: project.targetWordCount,
          visibility: project.visibility,
        },
        chapters: chapterContents,
        documents,
      }
      downloadJson(
        `${project.title.replace(WINDOWS_INVALID_FILENAME_PATTERN, "-")}.openwrite.json`,
        backup
      )
    },
    onSuccess: () => toast.success("当前小说已导出为完整备份"),
    onError: (error) => toast.error(error instanceof Error ? error.message : "导出小说失败"),
  })

  const busy =
    createProject.isPending ||
    addManuscript.isPending ||
    importBackup.isPending ||
    exportBackup.isPending ||
    renameProject.isPending ||
    deleteTarget !== null

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-xl">
            <FolderInput className="h-5 w-5 text-primary" />
            切换小说项目
          </DialogTitle>
          <DialogDescription>
            {`当前为《${currentProjectTitle}》。可创建、添加、备份或切换小说；项目之间的章节和记忆完全隔离。`}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3 sm:grid-cols-2">
          <Button
            className="h-12 gap-2 border-primary/50 text-primary"
            disabled={busy}
            onClick={() => setCreateOpen((value) => !value)}
            variant="outline"
          >
            <Plus className="h-4 w-4" />
            新建小说
          </Button>
          <Button
            className="h-12 gap-2 border-primary/50 text-primary"
            disabled={busy}
            onClick={() => manuscriptInputRef.current?.click()}
            variant="outline"
          >
            <FilePlus2 className="h-4 w-4" />
            添加小说（TXT/MD）
          </Button>
          <Button
            className="h-12 gap-2 border-blue-500/50 text-blue-600 dark:text-blue-400"
            disabled={busy}
            onClick={() => backupInputRef.current?.click()}
            variant="outline"
          >
            <Upload className="h-4 w-4" />
            导入备份
          </Button>
          <Button
            className="h-12 gap-2 border-emerald-500/50 text-emerald-600 dark:text-emerald-400"
            disabled={busy}
            onClick={() => exportBackup.mutate()}
            variant="outline"
          >
            <Download className="h-4 w-4" />
            {exportBackup.isPending ? "正在导出…" : "导出当前小说"}
          </Button>
          <input
            accept=".txt,.md,.markdown,text/plain,text/markdown"
            className="sr-only"
            onChange={(event) => {
              const file = event.target.files?.[0]
              if (file) {
                addManuscript.mutate(file)
              }
              event.target.value = ""
            }}
            ref={manuscriptInputRef}
            type="file"
          />
          <input
            accept=".json,.openwrite,application/json"
            className="sr-only"
            onChange={(event) => {
              const file = event.target.files?.[0]
              if (file) {
                importBackup.mutate(file)
              }
              event.target.value = ""
            }}
            ref={backupInputRef}
            type="file"
          />
        </div>

        {createOpen && (
          <form
            className="flex gap-2 rounded-lg border bg-muted/20 p-3"
            onSubmit={(event) => {
              event.preventDefault()
              if (newTitle.trim()) {
                createProject.mutate(newTitle.trim())
              }
            }}
          >
            <Input
              aria-label="新小说名称"
              autoFocus
              onChange={(event) => setNewTitle(event.target.value)}
              placeholder="输入小说名称"
              value={newTitle}
            />
            <Button disabled={!newTitle.trim() || createProject.isPending} type="submit">
              创建
            </Button>
          </form>
        )}

        <div className="space-y-2 border-t pt-4">
          <div className="font-medium text-sm">已经存在的小说</div>
          {isLoading && <p className="py-6 text-center text-muted-foreground">正在读取小说…</p>}
          {!isLoading && projects.length === 0 && (
            <p className="py-6 text-center text-muted-foreground">还没有小说项目</p>
          )}
          {projects.map((project) => {
            const current = project.id === currentProjectId
            return (
              <div
                className={cn(
                  "flex w-full items-center gap-3 rounded-lg border p-3 text-left transition-colors hover:bg-muted/60",
                  current && "border-primary/50 bg-primary/8"
                )}
                key={project.id}
              >
                <button
                  className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  onClick={() => openProject(project.id)}
                  type="button"
                >
                  {current ? (
                    <CheckCircle2 className="h-5 w-5 shrink-0 text-primary" />
                  ) : (
                    <BookOpen className="h-5 w-5 shrink-0 text-muted-foreground" />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className={cn("block truncate font-medium", current && "text-primary")}>
                      {project.title}
                    </span>
                    <span className="block truncate text-muted-foreground text-xs">
                      {project.description || `${project.currentWordCount.toLocaleString()} 字`}
                    </span>
                  </span>
                  {current && (
                    <span className="rounded bg-primary px-2 py-1 text-[10px] text-primary-foreground">
                      当前
                    </span>
                  )}
                </button>
                <Button
                  aria-label={`重命名小说《${project.title}》`}
                  className="shrink-0"
                  disabled={busy}
                  onClick={() => {
                    setRenameTarget(project)
                    setRenameTitle(project.title)
                  }}
                  size="icon"
                  title="重命名"
                  variant="ghost"
                >
                  <Pencil className="h-4 w-4" />
                </Button>
                <Button
                  aria-label={`删除小说《${project.title}》`}
                  className="shrink-0 text-destructive hover:text-destructive"
                  disabled={busy}
                  onClick={() => setDeleteTarget(project)}
                  size="icon"
                  title="删除"
                  variant="ghost"
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            )
          })}
        </div>

        <DialogFooter>
          <Button onClick={() => onOpenChange(false)} variant="ghost">
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>

      <Dialog
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setRenameTarget(null)
          }
        }}
        open={Boolean(renameTarget)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>重命名小说</DialogTitle>
            <DialogDescription>修改项目名称不会改变章节、资料和记忆。</DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault()
              const title = renameTitle.trim()
              if (renameTarget && title) {
                renameProject.mutate({ id: renameTarget.id, title })
              }
            }}
          >
            <Input
              aria-label="新的小说名称"
              autoFocus
              maxLength={120}
              onChange={(event) => setRenameTitle(event.target.value)}
              value={renameTitle}
            />
            <DialogFooter>
              <Button onClick={() => setRenameTarget(null)} type="button" variant="outline">
                取消
              </Button>
              <Button disabled={!renameTitle.trim() || renameProject.isPending} type="submit">
                {renameProject.isPending ? "保存中…" : "保存名称"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {deleteTarget && (
        <ProjectDeleteDialog
          onClose={() => setDeleteTarget(null)}
          onDeleted={() => {
            if (deleteTarget.id === currentProjectId) {
              onOpenChange(false)
              navigate({ to: "/dashboard/projects", replace: true })
            }
          }}
          project={deleteTarget}
        />
      )}
    </Dialog>
  )
}
