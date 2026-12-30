import { createFileRoute, Link, Outlet, useRouterState } from "@tanstack/react-router"
import {
  BookOpen,
  ChartNoAxesColumn,
  Cpu,
  HardDrive,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react"
import type { CSSProperties } from "react"
import DashboardHeader from "@/components/dashboard-header"
import { Sidebar, SidebarProvider, SidebarTrigger, useSidebar } from "@/components/ui/sidebar"
import { cn } from "@/lib/utils"
import { version } from "../../package.json"

export const Route = createFileRoute("/dashboard")({
  component: DashboardLayout,
})

const sections = [
  { to: "/dashboard/projects", name: "书架", icon: BookOpen },
  { to: "/dashboard", name: "创作概览", icon: ChartNoAxesColumn },
  { to: "/dashboard/ai", name: "AI 服务", icon: Sparkles },
  { to: "/dashboard/local-models", name: "本地模型", icon: Cpu },
  { to: "/dashboard/settings", name: "设置", icon: SlidersHorizontal },
] as const

function DashboardSidebar() {
  const { setOpenMobile } = useSidebar()
  const closeMenu = () => setOpenMobile(false)
  return (
    <Sidebar
      className="p-2.5 pr-0 [&_[data-slot=sidebar-inner]]:rounded-[18px] [&_[data-slot=sidebar-inner]]:shadow-md"
      variant="floating"
    >
      <div className="flex h-full flex-col overflow-y-auto p-2.5">
        <div className="mb-6 flex items-center justify-between gap-1 pt-2 pl-1">
          <Link
            className="flex min-w-0 items-center gap-2"
            onClick={closeMenu}
            to="/dashboard/projects"
          >
            <img
              alt=""
              className="size-8 shrink-0 rounded-[9px] shadow-sm"
              height="32"
              src="/openwrite.svg"
              width="32"
            />
            <span className="flex min-w-0 flex-col">
              <span className="truncate font-semibold text-[15px] leading-5">天启写作助手</span>
              <span className="text-muted-foreground text-xs tabular-nums leading-4">
                v{version}
              </span>
            </span>
          </Link>
          <SidebarTrigger
            aria-label="收起侧边栏"
            className="size-8 shrink-0 text-muted-foreground"
          />
        </div>
        <nav aria-label="主导航" className="flex flex-col gap-1">
          {sections.map(({ to, name, icon: Icon }) => (
            <Link
              activeOptions={{ exact: to === "/dashboard" }}
              activeProps={{ className: "bg-sidebar-accent font-medium" }}
              className={cn(
                "flex h-9 items-center gap-2.5 rounded-[10px] px-2.5 text-sm transition-colors hover:bg-sidebar-accent",
                to === "/dashboard/ai" && "mt-3"
              )}
              key={to}
              onClick={closeMenu}
              to={to}
            >
              <Icon className="size-[18px] text-primary" strokeWidth={1.8} />
              {name}
            </Link>
          ))}
        </nav>
        <div className="mt-auto flex items-center gap-2 px-3 pt-8 pb-2 text-muted-foreground text-xs">
          <HardDrive className="size-4" /> 本地创作模式
        </div>
      </div>
    </Sidebar>
  )
}

function DashboardLayout() {
  const shelf = useRouterState({
    select: (state) => state.matches.some((match) => match.routeId === "/dashboard/projects"),
  })
  return (
    <SidebarProvider
      className="h-dvh overflow-hidden"
      style={{ "--sidebar-width": "13.625rem" } as CSSProperties}
    >
      <DashboardSidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        {!shelf && <DashboardHeader />}
        <main className="min-h-0 min-w-0 flex-1 overflow-auto">
          <Outlet />
        </main>
      </div>
    </SidebarProvider>
  )
}
