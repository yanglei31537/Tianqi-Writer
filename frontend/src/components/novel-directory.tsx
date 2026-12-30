import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  CloudUpload,
  FileText,
  Folder,
  FolderOpen,
  Plus,
  RefreshCw,
} from "lucide-react"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import type { Chapter, ProjectDocumentSummary } from "@/lib/api"
import { cn } from "@/lib/utils"

export type WorkspaceSelection = { id: string; type: "chapter" } | { id: string; type: "document" }

interface NovelDirectoryProps {
  chapters: Chapter[]
  documents: ProjectDocumentSummary[]
  isReindexing: boolean
  onCreateChapter: () => void
  onCreateDocument: () => void
  onManageProjects: () => void
  onReindex: () => void
  onSelect: (selection: WorkspaceSelection) => void
  onWebDavUpload: () => void
  projectTitle: string
  selection: WorkspaceSelection | null
}

function selectionMatches(
  selection: WorkspaceSelection | null,
  type: WorkspaceSelection["type"],
  id: string
) {
  return selection?.type === type && selection.id === id
}

export function NovelDirectory({
  chapters,
  documents,
  isReindexing,
  onCreateChapter,
  onCreateDocument,
  onManageProjects,
  onReindex,
  onSelect,
  onWebDavUpload,
  projectTitle,
  selection,
}: NovelDirectoryProps) {
  const [documentsOpen, setDocumentsOpen] = useState(true)
  const [chaptersOpen, setChaptersOpen] = useState(true)

  return (
    <aside className="flex h-full w-full min-w-0 flex-col bg-background" data-tour="directory">
      <div className="flex h-14 items-center gap-2 border-b px-4">
        <Folder className="h-4 w-4 text-primary" />
        <span className="font-semibold text-sm">目录</span>
        <Button
          className="ml-auto"
          onClick={onWebDavUpload}
          size="icon"
          title="上传当前小说到 WebDAV"
          variant="ghost"
        >
          <CloudUpload className="h-4 w-4" />
          <span className="sr-only">上传当前小说到 WebDAV</span>
        </Button>
        <Button
          disabled={isReindexing}
          onClick={onReindex}
          size="icon"
          title="重建百万字检索索引"
          variant="ghost"
        >
          <RefreshCw className={cn("h-4 w-4", isReindexing && "animate-spin")} />
        </Button>
      </div>

      <div className="border-b p-3">
        <button
          aria-label={`切换小说：${projectTitle}`}
          className="flex h-10 w-full items-center gap-2 rounded-md border border-primary/35 bg-primary/5 px-3 text-left text-sm transition-colors hover:bg-primary/10"
          onClick={onManageProjects}
          title="切换、新建、添加、导入或导出小说"
          type="button"
        >
          <BookOpen className="h-4 w-4 text-primary" />
          <span className="min-w-0 flex-1 truncate font-medium text-primary">{projectTitle}</span>
          <ChevronsUpDown className="h-4 w-4 shrink-0 text-primary" />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        <div>
          <div className="flex items-center rounded-md hover:bg-muted/60">
            <button
              className="flex min-w-0 flex-1 items-center gap-2 px-2 py-2 text-left font-semibold text-sm"
              onClick={() => setDocumentsOpen((value) => !value)}
              type="button"
            >
              {documentsOpen ? (
                <ChevronDown className="h-4 w-4" />
              ) : (
                <ChevronRight className="h-4 w-4" />
              )}
              {documentsOpen ? (
                <FolderOpen className="h-4 w-4 text-primary" />
              ) : (
                <Folder className="h-4 w-4 text-primary" />
              )}
              <span className="truncate">小说资料</span>
            </button>
            <Button onClick={onCreateDocument} size="icon" title="新建资料文件" variant="ghost">
              <Plus className="h-4 w-4" />
            </Button>
          </div>
          {documentsOpen && (
            <div className="ml-6 space-y-1 border-l pl-2">
              {documents.map((document) => (
                <button
                  className={cn(
                    "flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm transition-colors",
                    selectionMatches(selection, "document", document.id)
                      ? "bg-primary/12 text-primary"
                      : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                  )}
                  key={document.id}
                  onClick={() => onSelect({ id: document.id, type: "document" })}
                  type="button"
                >
                  <FileText className="h-4 w-4 shrink-0" />
                  <span className="truncate">{document.title}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="mt-1">
          <div className="flex items-center rounded-md hover:bg-muted/60">
            <button
              className="flex min-w-0 flex-1 items-center gap-2 px-2 py-2 text-left font-semibold text-sm"
              onClick={() => setChaptersOpen((value) => !value)}
              type="button"
            >
              {chaptersOpen ? (
                <ChevronDown className="h-4 w-4" />
              ) : (
                <ChevronRight className="h-4 w-4" />
              )}
              {chaptersOpen ? (
                <FolderOpen className="h-4 w-4 text-primary" />
              ) : (
                <Folder className="h-4 w-4 text-primary" />
              )}
              <span className="truncate">章节内容</span>
            </button>
            <Button onClick={onCreateChapter} size="icon" title="新建章节" variant="ghost">
              <Plus className="h-4 w-4" />
            </Button>
          </div>
          {chaptersOpen && (
            <div className="ml-6 space-y-1 border-l pl-2">
              {chapters.map((chapter) => (
                <button
                  className={cn(
                    "flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm transition-colors",
                    selectionMatches(selection, "chapter", chapter.id)
                      ? "bg-primary/12 text-primary"
                      : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                  )}
                  key={chapter.id}
                  onClick={() => onSelect({ id: chapter.id, type: "chapter" })}
                  type="button"
                >
                  <FileText className="h-4 w-4 shrink-0" />
                  <span className="min-w-0 flex-1 truncate">{chapter.title}</span>
                  <span className="shrink-0 text-[10px] opacity-70">{chapter.wordCount || 0}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </aside>
  )
}
