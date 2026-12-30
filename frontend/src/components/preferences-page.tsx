import type { ReactNode } from "react"

export function PreferencesPage({
  children,
  title,
  description,
}: {
  children: ReactNode
  title: string
  description: string
}) {
  return (
    <div className="@container/prefs mx-auto flex w-full min-w-0 max-w-4xl flex-col gap-6 px-4 py-6 [overflow-wrap:anywhere] sm:px-8 sm:py-10">
      <header>
        <h1 className="font-bold text-2xl tracking-tight sm:text-3xl">{title}</h1>
        <p className="mt-1.5 text-muted-foreground text-sm leading-6 sm:text-base">{description}</p>
      </header>
      {children}
    </div>
  )
}
