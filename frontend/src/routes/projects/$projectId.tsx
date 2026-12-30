import { useQuery } from "@tanstack/react-query"
import { createFileRoute, Link, Outlet, useRouterState } from "@tanstack/react-router"
import {
  Bookmark,
  Bot,
  ChevronLeft,
  LayoutGrid,
  ListTree,
  PanelLeftClose,
  PanelLeftOpen,
  PenLine,
  SlidersHorizontal,
  UserRound,
} from "lucide-react"
import { useEffect, useState } from "react"
import { api } from "@/lib/api"
import { setFocusMode, useFocusMode } from "@/lib/focus-mode"
import { cn } from "@/lib/utils"

export const Route = createFileRoute("/projects/$projectId")({
  component: ProjectWorkspaceLayout,
})

const NAV_ITEM_CLASS =
  "flex h-9 items-center gap-2.5 rounded-[10px] px-2.5 text-sm transition-colors hover:bg-sidebar-accent [&_svg]:size-[18px] [&_svg]:text-primary"
const NAV_ACTIVE_CLASS = "bg-sidebar-accent font-medium"

/** Sections reached from the sidebar; tools keeps its sub-pages highlighted too. */
function activeSection(pathname: string, projectId: string): string {
  const rest = pathname.split(`/projects/${projectId}/`)[1] ?? ""
  const first = rest.split("/")[0]
  return ["distill", "decompose", "rankings", "materials"].includes(first) ? "tools" : first
}

function ProjectWorkspaceLayout() {
  const { projectId } = Route.useParams()
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const focusMode = useFocusMode()
  const [collapsed, setCollapsed] = useState<boolean>()

  // Esc leaves focus mode; leaving the book always restores the full workspace.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setFocusMode(false)
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => {
      window.removeEventListener("keydown", onKeyDown)
      setFocusMode(false)
    }
  }, [])
  const { data: project, isLoading } = useQuery({
    queryKey: ["project", projectId],
    queryFn: async () => await api.projects.get(projectId),
  })

  if (isLoading) {
    return (
      <div className="flex h-screen items-center justify-center bg-background">
        <div className="animate-pulse text-muted-foreground">正在打开这本书…</div>
      </div>
    )
  }

  if (!project) {
    return (
      <div className="flex h-screen items-center justify-center bg-background">
        <div className="text-center">
          <h2 className="mb-2 font-semibold text-2xl">没有找到这本书</h2>
          <Link className="text-primary text-sm" to="/dashboard/projects">
            回书架
          </Link>
        </div>
      </div>
    )
  }

  const section = activeSection(pathname, projectId)
  const compact = collapsed ?? section === "write"
  const itemClass = (name: string) =>
    cn(NAV_ITEM_CLASS, compact && "justify-center px-0", section === name && NAV_ACTIVE_CLASS)
  const toggleLabel = compact ? "展开导航" : "收起导航"
  const current = (name: string) => (section === name ? ("page" as const) : undefined)

  return (
    <div className="flex h-screen min-w-0 overflow-hidden bg-background">
      <aside
        className={cn(
          "m-2.5 mr-0 flex shrink-0 flex-col gap-0.5 rounded-[18px] border bg-sidebar p-2.5 text-sidebar-foreground shadow-md",
          compact ? "w-14 p-2" : "w-52",
          focusMode && "hidden"
        )}
      >
        <div className={cn("flex items-center justify-between", compact && "flex-col gap-1 pb-2")}>
          <Link
            className="flex h-9 w-fit items-center gap-1 rounded-[10px] px-2 text-primary text-sm hover:bg-sidebar-accent"
            title="回到书架"
            to="/dashboard/projects"
          >
            <ChevronLeft className="size-5" />
            <span className={compact ? "sr-only" : undefined}>书架</span>
          </Link>
          <button
            aria-expanded={!compact}
            aria-label={toggleLabel}
            className="grid size-9 place-items-center rounded-[10px] text-muted-foreground hover:bg-sidebar-accent"
            onClick={() => setCollapsed(!compact)}
            title={toggleLabel}
            type="button"
          >
            {compact ? (
              <PanelLeftOpen className="size-[18px]" />
            ) : (
              <PanelLeftClose className="size-[18px]" />
            )}
          </button>
        </div>
        <div
          className={compact ? "sr-only" : "truncate px-2.5 pt-1 pb-2.5 font-bold text-xl"}
          title={project.title}
        >
          {project.title}
        </div>
        <nav aria-label="这本书" className="flex flex-col gap-0.5">
          <Link
            aria-current={current("agent")}
            className={itemClass("agent")}
            params={{ projectId }}
            title="Agent"
            to="/projects/$projectId/agent"
          >
            <Bot />
            <span className={compact ? "sr-only" : undefined}>Agent</span>
          </Link>
          <Link
            aria-current={current("write")}
            className={itemClass("write")}
            params={{ projectId }}
            title="写作"
            to="/projects/$projectId/write"
          >
            <PenLine />
            <span className={compact ? "sr-only" : undefined}>写作</span>
          </Link>
          <Link
            aria-current={current("canvas")}
            className={itemClass("canvas")}
            params={{ projectId }}
            title="构思"
            to="/projects/$projectId/canvas"
          >
            <ListTree />
            <span className={compact ? "sr-only" : undefined}>构思</span>
          </Link>
          <Link
            aria-current={current("codex")}
            className={itemClass("codex")}
            params={{ projectId, type: "characters" }}
            title="设定"
            to="/projects/$projectId/codex/$type"
          >
            <UserRound />
            <span className={compact ? "sr-only" : undefined}>设定</span>
          </Link>
          <Link
            aria-current={current("memory")}
            className={itemClass("memory")}
            params={{ projectId }}
            title="记忆"
            to="/projects/$projectId/memory"
          >
            <Bookmark />
            <span className={compact ? "sr-only" : undefined}>记忆</span>
          </Link>
          <Link
            aria-current={current("tools")}
            className={itemClass("tools")}
            params={{ projectId }}
            title="工具"
            to="/projects/$projectId/tools"
          >
            <LayoutGrid />
            <span className={compact ? "sr-only" : undefined}>工具</span>
          </Link>
        </nav>
        <Link
          className={cn(itemClass("settings"), "mt-auto")}
          title="设置"
          to="/dashboard/settings"
        >
          <SlidersHorizontal />
          <span className={compact ? "sr-only" : undefined}>设置</span>
        </Link>
      </aside>
      <main className="min-h-0 min-w-0 flex-1 overflow-hidden">
        <Outlet />
      </main>
    </div>
  )
}
