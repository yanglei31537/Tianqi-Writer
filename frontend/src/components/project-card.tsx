import { Link } from "@tanstack/react-router"
import { ArrowRight, ImageIcon, Pencil, Trash2 } from "lucide-react"
import { useState } from "react"
import { BookCover, editionLabel } from "@/components/book-cover"
import { ShelfCoverDialog } from "@/components/cover-dialog"
import { ProjectDeleteDialog } from "@/components/project-trash"
import { Button } from "@/components/ui/button"
import type { Project } from "@/lib/api"
import { chapterLabel } from "@/lib/chapter-label"
import { cn } from "@/lib/utils"

interface ProjectCardProps {
  featured?: boolean
  onEdit?: (project: Project) => void
  project: Project
}

const projectStatusLabels: Record<string, string> = {
  draft: "草稿",
  in_progress: "创作中",
  completed: "已完成",
  published: "已发布",
  archived: "已归档",
}

function lastChapterText(project: Project): string {
  if (project.lastChapterTitle && project.lastChapterOrder != null) {
    return `写到 ${chapterLabel(project.lastChapterOrder, project.lastChapterTitle)}`
  }
  return "还没有开始写"
}

export function ProjectCard({ project, onEdit, featured }: ProjectCardProps) {
  const target = project.targetWordCount
  const percent = target
    ? Math.min(Math.round((project.currentWordCount / target) * 100), 100)
    : null

  const [deleteOpen, setDeleteOpen] = useState(false)
  const [coverOpen, setCoverOpen] = useState(false)
  const edition = editionLabel(project.type)
  return (
    <article className="@container min-w-0">
      <div className="flex items-start gap-[5cqw]">
        <div className={cn("w-[32%] shrink-0", featured ? "max-w-48" : "max-w-36")}>
          <Link
            aria-label={`打开《${project.title}》`}
            className="block rounded-md outline-offset-4 motion-safe:transition-transform motion-safe:hover:-translate-y-1"
            params={{ projectId: project.id }}
            to="/projects/$projectId/write"
          >
            <BookCover edition={edition} image={project.coverImage} title={project.title} />
          </Link>
          {onEdit && (
            <Button
              aria-label={`更换《${project.title}》的封面`}
              className="mx-auto mt-3 flex h-7 gap-1.5 px-2 text-muted-foreground text-xs hover:text-ai"
              onClick={() => setCoverOpen(true)}
              size="sm"
              type="button"
              variant="ghost"
            >
              <ImageIcon className="size-3.5" /> 换封面
            </Button>
          )}
        </div>
        {deleteOpen && (
          <ProjectDeleteDialog onClose={() => setDeleteOpen(false)} project={project} />
        )}
        {coverOpen && <ShelfCoverDialog onClose={() => setCoverOpen(false)} project={project} />}
        <div
          className={cn(
            "flex min-w-0 flex-1 flex-col @sm:gap-2 gap-1.5 self-stretch",
            featured && "@xl:justify-center @xl:gap-3"
          )}
        >
          <div className="flex items-center gap-1">
            <h2
              className={cn(
                "min-w-0 flex-1 truncate font-semibold text-lg",
                featured ? "@lg:text-2xl" : "@sm:text-xl"
              )}
              title={project.title}
            >
              <Link
                className="hover:text-primary"
                params={{ projectId: project.id }}
                to="/projects/$projectId/write"
              >
                {project.title}
              </Link>
            </h2>
            {onEdit && (
              <Button
                aria-label={`修改《${project.title}》的资料`}
                className="size-8 text-muted-foreground"
                onClick={() => onEdit(project)}
                size="icon"
                title="修改资料"
                variant="ghost"
              >
                <Pencil className="size-3.5" />
              </Button>
            )}
            {onEdit && (
              <Button
                aria-label={`删除《${project.title}》`}
                className="size-8 @lg:w-auto gap-1 @lg:px-2 text-muted-foreground text-xs hover:bg-destructive/10 hover:text-destructive"
                onClick={() => setDeleteOpen(true)}
                size="icon"
                title="删除"
                type="button"
                variant="ghost"
              >
                <Trash2 className="size-4" />
                <span className="@lg:inline hidden">删除</span>
              </Button>
            )}
          </div>
          <p className="truncate text-muted-foreground text-xs">
            {[edition, project.genre, projectStatusLabels[project.status] ?? project.status]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {project.description && (
            <p className="line-clamp-2 break-words text-foreground/75 text-sm leading-relaxed [overflow-wrap:anywhere]">
              {project.description}
            </p>
          )}
          <div className={cn("pt-1 text-[13px] tabular-nums", !featured && "mt-auto")}>
            {project.chapterCount != null && `${project.chapterCount} 章 · `}
            {project.currentWordCount.toLocaleString()} 字
            {target ? ` / ${target.toLocaleString()} 字（${percent}%）` : ""}
          </div>
          <p className="truncate text-muted-foreground text-xs" title={lastChapterText(project)}>
            {lastChapterText(project)}
          </p>
          <Button
            asChild
            className={cn(
              "mt-1 self-start",
              !featured && "bg-primary/10 text-ai shadow-none hover:bg-primary/15"
            )}
            size={featured ? "default" : "sm"}
          >
            <Link params={{ projectId: project.id }} to="/projects/$projectId/write">
              {project.currentWordCount > 0 ? "接着写" : "开始写"}
              <ArrowRight className="size-3.5" />
            </Link>
          </Button>
        </div>
      </div>
    </article>
  )
}
