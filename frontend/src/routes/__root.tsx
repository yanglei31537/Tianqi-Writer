import type { QueryClient } from "@tanstack/react-query"
import {
  createRootRouteWithContext,
  HeadContent,
  Outlet,
  useRouterState,
} from "@tanstack/react-router"
import AppHeader from "@/components/app-header"
import { CommandPalette } from "@/components/command-palette"
import Loader from "@/components/loader"
import { ThemeProvider } from "@/components/theme-provider"
import { Toaster } from "@/components/ui/sonner"
import "../index.css"

export interface RouterAppContext {
  queryClient: QueryClient
}

export const Route = createRootRouteWithContext<RouterAppContext>()({
  component: RootComponent,
  head: () => ({
    meta: [
      {
        title: "天启写作助手",
      },
      {
        name: "description",
        content: "面向中文创作者的本地 AI 写作工具",
      },
    ],
    links: [
      {
        rel: "icon",
        href: "/favicon.ico?v=041",
      },
    ],
  }),
})

function RootComponent() {
  const isFetching = useRouterState({
    select: (s) => s.isLoading,
  })

  const location = useRouterState({
    select: (s) => s.location.pathname,
  })

  const isDashboard =
    location.startsWith("/dashboard") ||
    location.startsWith("/write") ||
    location.startsWith("/projects")

  return (
    <>
      <HeadContent />
      <ThemeProvider
        attribute="class"
        defaultTheme="light"
        enableSystem
        storageKey="openwrite-theme-v3"
      >
        {isDashboard ? (
          // Dashboard and write pages use their own layouts with sidebars
          <div className="h-svh">{isFetching ? <Loader /> : <Outlet />}</div>
        ) : (
          // Landing and other pages use the consolidated header layout
          <div className="min-h-svh">
            <AppHeader />
            <main className="flex-1">{isFetching ? <Loader /> : <Outlet />}</main>
          </div>
        )}
        <CommandPalette />
        <Toaster />
      </ThemeProvider>
    </>
  )
}
