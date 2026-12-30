import { HelpCircle, History, Maximize2, Minimize2, Moon, Search, Sun } from "lucide-react"
import { useEffect, useState } from "react"
import { useTheme } from "@/components/theme-provider"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"

interface StatusBarProps {
  focusMode?: boolean
  lastSavedText: string
  onShowFind?: () => void
  onShowGuide?: () => void
  onShowHistory?: () => void
  onToggleFocus?: () => void
  wordCount: number
}

export function StatusBar({
  focusMode = false,
  wordCount,
  lastSavedText,
  onShowGuide,
  onShowFind,
  onShowHistory,
  onToggleFocus,
}: StatusBarProps) {
  const { resolvedTheme, setTheme } = useTheme()
  const [currentTime, setCurrentTime] = useState(() =>
    new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })
  )

  // Update time every minute
  useEffect(() => {
    const interval = setInterval(() => {
      setCurrentTime(new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" }))
    }, 60_000) // Update every minute

    return () => clearInterval(interval)
  }, [])

  return (
    <footer className="@container border-t px-3 py-2">
      <div className="flex min-w-0 items-center justify-between gap-2 text-muted-foreground text-xs">
        <div className="flex min-w-0 items-center gap-2">
          <span className="shrink-0">字数：{wordCount.toLocaleString()}</span>
          <Separator className="hidden h-4 sm:block" orientation="vertical" />
          <span aria-live="polite" className="truncate" title={lastSavedText}>
            {lastSavedText}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="@[45rem]:inline hidden">{currentTime}</span>
          <div className="@[45rem]:block hidden h-4 w-px bg-border" />
          {onShowFind && (
            <Button
              className="h-7 gap-1 px-2 text-xs"
              onClick={onShowFind}
              size="sm"
              title="在这一章或全书里查找、替换"
              type="button"
              variant="ghost"
            >
              <Search className="h-3.5 w-3.5" />
              <span className="@max-[30rem]:sr-only">查找替换</span>
            </Button>
          )}
          {onShowHistory && (
            <Button
              className="h-7 gap-1 px-2 text-xs"
              onClick={onShowHistory}
              size="sm"
              title="查看和恢复历史版本"
              type="button"
              variant="ghost"
            >
              <History className="h-3.5 w-3.5" />
              <span className="@max-[30rem]:sr-only">历史版本</span>
            </Button>
          )}
          {onToggleFocus && (
            <Button
              className="h-7 gap-1 px-2 text-xs"
              onClick={onToggleFocus}
              size="sm"
              title={focusMode ? "回到完整界面（Esc）" : "只留正文，其他都收起来"}
              type="button"
              variant="ghost"
            >
              {focusMode ? (
                <Minimize2 className="h-3.5 w-3.5" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" />
              )}
              <span className="@max-[30rem]:sr-only">{focusMode ? "退出专注" : "专注"}</span>
            </Button>
          )}
          {focusMode && (
            <Button
              className="h-7 gap-1 px-2 text-xs"
              onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
              size="sm"
              type="button"
              variant="ghost"
            >
              {resolvedTheme === "dark" ? (
                <Sun className="h-3.5 w-3.5" />
              ) : (
                <Moon className="h-3.5 w-3.5" />
              )}
              {resolvedTheme === "dark" ? "浅色" : "深色"}
            </Button>
          )}
          {onShowGuide && (
            <Button
              className="h-6 w-6 p-0"
              onClick={onShowGuide}
              size="sm"
              title="查看使用引导"
              type="button"
              variant="ghost"
            >
              <HelpCircle className="h-4 w-4" />
            </Button>
          )}
        </div>
      </div>
    </footer>
  )
}
