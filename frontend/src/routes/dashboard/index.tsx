import { useQuery } from "@tanstack/react-query"
import { createFileRoute, Link } from "@tanstack/react-router"
import { ArrowRight, ChevronRight } from "lucide-react"
import { useState } from "react"
import { EmptyShelfArt } from "@/components/book-cover"
import { EditProjectDialog } from "@/components/edit-project-dialog"
import { ProjectCard } from "@/components/project-card"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { api, type Project } from "@/lib/api"
import { type WritingStats, writingStatsApi } from "@/lib/api/writing-stats"

export const Route = createFileRoute("/dashboard/")({
  component: DashboardHome,
})

// The API ends with the server's local calendar day. Use its weekday, even if
// the browser is in a different time zone. Monday starts a new week.
function wordsThisWeek(days: WritingStats["days"]) {
  const today = days.at(-1)
  if (!today) {
    return
  }
  const weekday = new Date(today.date).getUTCDay() || 7
  return days.slice(-weekday).reduce((sum, day) => sum + day.words, 0)
}

function Metric({ label, value, unit }: { label: string; value?: number; unit: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="mt-1 font-semibold text-2xl tabular-nums tracking-tight [overflow-wrap:anywhere]">
        {value?.toLocaleString() ?? "—"}
        <span className="ml-1 font-normal text-muted-foreground text-sm">{unit}</span>
      </dd>
    </div>
  )
}

function OverviewStats({ projects, activeCount }: { projects: Project[]; activeCount: number }) {
  const { data, isError, refetch } = useQuery({
    queryKey: ["writing-stats", 30],
    queryFn: () => writingStatsApi.get(30),
  })
  const totalWords = projects.reduce((sum, book) => sum + book.currentWordCount, 0)
  return (
    <section aria-label="创作统计" className="mt-7 border-y py-5">
      <dl className="grid grid-cols-2 gap-5 sm:grid-cols-4">
        <Metric label={`书架 · ${activeCount} 本在写`} unit="本" value={projects.length} />
        <Metric label="累计字数" unit="字" value={totalWords} />
        <Metric label="本周新增" unit="字" value={data && wordsThisWeek(data.days)} />
        <Metric label="连续写作" unit="天" value={data?.streakDays} />
      </dl>
      {isError && (
        <p className="mt-3 text-muted-foreground text-sm">
          写作统计暂时无法更新。
          <button className="ml-1 text-ai hover:underline" onClick={() => refetch()} type="button">
            重试
          </button>
        </p>
      )}
    </section>
  )
}

function BookProgress({ project, onEdit }: { project: Project; onEdit: (book: Project) => void }) {
  const target = project.targetWordCount
  const value =
    target && target > 0 ? Math.min((project.currentWordCount / target) * 100, 100) : null
  return (
    <li className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <Link
          className="truncate font-medium text-sm hover:text-primary"
          params={{ projectId: project.id }}
          title={project.title}
          to="/projects/$projectId/write"
        >
          {project.title}
        </Link>
        {value === null ? (
          <button
            aria-label={`为《${project.title}》设目标`}
            className="shrink-0 text-ai text-xs hover:underline"
            onClick={() => onEdit(project)}
            type="button"
          >
            设目标
          </button>
        ) : (
          <span className="text-muted-foreground text-sm tabular-nums">{Math.floor(value)}%</span>
        )}
      </div>
      {value !== null && (
        <Progress
          aria-label={`《${project.title}》写作进度`}
          aria-valuenow={Math.floor(value)}
          className="h-1.5 bg-muted"
          value={value}
        />
      )}
      <p className="text-muted-foreground text-xs tabular-nums">
        {project.currentWordCount.toLocaleString()}
        {value !== null && ` / ${target?.toLocaleString()}`} 字
      </p>
    </li>
  )
}

function DashboardHome() {
  const [editingProject, setEditingProject] = useState<Project | null>(null)
  const {
    data: projects,
    isError,
    refetch,
  } = useQuery({
    queryKey: ["projects"],
    queryFn: () => api.projects.list(),
    retry: 2,
    retryDelay: 1000,
  })

  if (!projects) {
    return (
      <div className="flex flex-col items-center gap-4 py-20 text-muted-foreground text-sm">
        {isError ? (
          <>
            <p>暂时无法读取书架</p>
            <Button onClick={() => refetch()} variant="secondary">
              重试
            </Button>
          </>
        ) : (
          "正在读取创作概览…"
        )}
      </div>
    )
  }

  // The shelf endpoint already orders books by their last edit, newest first.
  const active = projects.filter((book) => book.status === "in_progress" || book.status === "draft")
  return (
    <div className="mx-auto max-w-[1160px] px-4 py-5 sm:px-8 sm:pt-6 sm:pb-10 lg:px-12">
      <h1 className="font-bold text-2xl tracking-tight sm:text-3xl">创作概览</h1>
      <OverviewStats activeCount={active.length} projects={projects} />
      {projects.length === 0 ? (
        <div className="flex flex-col items-center py-16">
          <EmptyShelfArt />
          <Button asChild>
            <Link to="/dashboard/projects">
              去书架开第一本书 <ArrowRight />
            </Link>
          </Button>
        </div>
      ) : (
        <div className="mt-9 grid gap-12 xl:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)] xl:gap-16">
          <section className="min-w-0">
            <div className="mb-6 flex items-center justify-between gap-4">
              <h2 className="font-semibold text-xl">最近编辑</h2>
              <Link
                className="flex items-center gap-1 text-ai text-sm hover:underline"
                to="/dashboard/projects"
              >
                查看全部 <ChevronRight className="size-4" />
              </Link>
            </div>
            <div className="space-y-10">
              {projects.slice(0, 3).map((project) => (
                <ProjectCard key={project.id} onEdit={setEditingProject} project={project} />
              ))}
            </div>
          </section>
          <section className="min-w-0">
            <h2 className="mb-6 font-semibold text-xl">写作进度</h2>
            {active.length === 0 ? (
              <p className="text-muted-foreground text-sm">还没有正在写的书</p>
            ) : (
              <ul className="space-y-6">
                {active.map((project) => (
                  <BookProgress key={project.id} onEdit={setEditingProject} project={project} />
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
      {editingProject && (
        <EditProjectDialog
          onOpenChange={(open) => {
            if (!open) {
              setEditingProject(null)
            }
          }}
          open
          project={editingProject}
        />
      )}
    </div>
  )
}
