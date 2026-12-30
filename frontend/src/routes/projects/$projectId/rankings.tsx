import { createFileRoute } from "@tanstack/react-router"
import { BarChart3, ExternalLink, Lightbulb, MessageSquareText, ShieldCheck } from "lucide-react"
import { useEffect, useState } from "react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent } from "@/components/ui/card"
import { Switch } from "@/components/ui/switch"

export const Route = createFileRoute("/projects/$projectId/rankings")({
  component: RankingsPage,
})

const RANKING_PRESETS = [
  {
    label: "番茄小说当前总榜",
    source: "番茄官方",
    url: "https://fanqienovel.com/rank/all",
  },
  {
    label: "番茄都市高武阅读榜",
    source: "番茄官方",
    url: "https://fanqienovel.com/rank/1_2_1014",
  },
  {
    label: "番茄都市高武新书榜",
    source: "番茄官方",
    url: "https://fanqienovel.com/rank/1_1_1014",
  },
  {
    label: "起点畅销榜 Top10",
    source: "起点官方",
    url: "https://www.qidian.com/rank/hotsales/",
  },
  {
    label: "起点月票榜 Top10",
    source: "起点官方",
    url: "https://www.qidian.com/rank/yuepiao/",
  },
  {
    label: "起点新书榜 Top10",
    source: "起点官方",
    url: "https://www.qidian.com/rank/newbook/",
  },
  {
    label: "起点仙侠分类榜",
    source: "起点官方",
    url: "https://www.qidian.com/rank/yuepiao/catid22/",
  },
  {
    label: "起点玄幻分类榜",
    source: "起点官方",
    url: "https://www.qidian.com/rank/yuepiao/catid21/",
  },
] as const

function enabledKey(projectId: string) {
  return `openwrite-ranking-enabled:${projectId}`
}

function RankingsPage() {
  const { projectId } = Route.useParams()
  const [enabled, setEnabled] = useState(false)

  useEffect(() => {
    setEnabled(localStorage.getItem(enabledKey(projectId)) === "true")
  }, [projectId])

  const updateEnabled = (next: boolean) => {
    setEnabled(next)
    localStorage.setItem(enabledKey(projectId), String(next))
    toast.success(next ? "扫榜入口已开启" : "扫榜入口已关闭")
  }

  const openRanking = (url: string) => {
    if (!enabled) {
      toast.info("请先打开扫榜开关")
      return
    }
    window.open(url, "_blank", "noopener,noreferrer")
  }

  return (
    <div className="h-full overflow-y-auto bg-muted/20">
      <div className="mx-auto max-w-6xl space-y-7 px-5 py-8">
        <section>
          <div className="mb-2 flex items-center gap-3">
            <BarChart3 className="h-8 w-8 text-primary" />
            <h1 className="font-bold text-3xl tracking-tight">网文扫榜</h1>
          </div>
          <p className="text-muted-foreground">
            直接查看番茄小说、起点中文网的公开榜单，辅助判断题材热度与新书方向。
          </p>
        </section>

        <Card>
          <CardContent className="flex flex-col gap-4 p-6 sm:flex-row sm:items-center">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-muted">
              <BarChart3
                className={enabled ? "h-6 w-6 text-primary" : "h-6 w-6 text-muted-foreground"}
              />
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="font-semibold text-lg">{enabled ? "扫榜已开启" : "扫榜未开启"}</h2>
              <p className="text-muted-foreground text-sm">
                {enabled ? "点击下方查询即可打开对应官方实时榜单" : "打开开关以启用扫榜入口"}
              </p>
            </div>
            <Switch aria-label="开启或关闭扫榜" checked={enabled} onCheckedChange={updateEnabled} />
          </CardContent>
        </Card>

        <section>
          <h2 className="mb-4 flex items-center gap-2 font-semibold text-xl">
            <Lightbulb className="h-5 w-5 text-primary" />
            使用案例
          </h2>
          <div className="grid gap-3">
            {RANKING_PRESETS.map((preset) => (
              <button
                className="group flex w-full items-center gap-3 rounded-xl border bg-card px-5 py-5 text-left transition-colors hover:border-primary/40 hover:bg-primary/5 disabled:cursor-not-allowed disabled:opacity-50"
                disabled={!enabled}
                key={preset.label}
                onClick={() => openRanking(preset.url)}
                type="button"
              >
                <MessageSquareText className="h-5 w-5 shrink-0 text-primary" />
                <span className="min-w-0 flex-1 font-medium">{preset.label}</span>
                <Badge variant="secondary">{preset.source}</Badge>
                <ExternalLink className="h-4 w-4 text-muted-foreground transition-colors group-hover:text-primary" />
              </button>
            ))}
          </div>
        </section>

        <div className="flex items-start gap-3 rounded-xl border bg-card p-4 text-muted-foreground text-sm">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
          <p>
            当前版本只打开官方公开榜单，不伪造榜单数据，也不绕过平台登录或反爬机制。后续可以在各平台提供稳定开放接口后加入站内趋势对比与历史快照。
          </p>
        </div>
      </div>
    </div>
  )
}
