import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, Link } from "@tanstack/react-router"
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  FileText,
  Link2,
  MessageSquareText,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  UserRound,
} from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import { toast } from "sonner"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { ApiError, api, type StoryFact, type StoryFactCategory } from "@/lib/api"
import {
  AUTO_STORY_GROWTH_WORDS,
  AUTO_STORY_IDLE_MS,
  AUTO_STORY_MIN_WORDS,
} from "@/lib/story-tracking"

export const Route = createFileRoute("/projects/$projectId/memory")({
  component: StoryMemoryPage,
})

const CATEGORY_LABELS: Record<StoryFactCategory, string> = {
  foreshadowing: "伏笔",
  character_state: "人物状态",
  relationship: "人物关系",
  timeline: "时间线",
  world_rule: "世界规则",
  continuity_issue: "前后矛盾",
}

const CATEGORY_ICONS: Record<StoryFactCategory, typeof Sparkles> = {
  foreshadowing: Sparkles,
  character_state: UserRound,
  relationship: Link2,
  timeline: RefreshCw,
  world_rule: CheckCircle2,
  continuity_issue: AlertTriangle,
}

const MEMORY_LAYERS = [
  {
    description: "每次对话单独保存，可以改名或接着聊。临时想法不会自动写进记忆。",
    icon: MessageSquareText,
    title: "对话历史",
  },
  {
    description: "分析一章后，AI 会记下这一章的主要情节和变化。",
    icon: FileText,
    title: "章节摘要",
  },
  {
    description: "从正文中整理人物、伏笔和世界规则，保留原文供你核对。",
    icon: Database,
    title: "长期事实",
  },
  {
    description: "写作时，AI 会按你的要求查找有关的摘要、记忆和原文。",
    icon: Search,
    title: "写作参考",
  },
] as const

function trackingKey(projectId: string) {
  return `openwrite-auto-story-tracking:${projectId}`
}

function needsReview(fact: StoryFact) {
  return (
    fact.status === "warning" || (fact.category === "continuity_issue" && fact.status === "active")
  )
}

function nextFactStatus(fact: StoryFact) {
  if (fact.status !== "resolved") {
    return "resolved"
  }
  return fact.category === "continuity_issue" ? "warning" : "active"
}

function factBadge(isWarning: boolean, fact: StoryFact) {
  if (isWarning) {
    return { label: `需核对 · ${fact.severity}`, variant: "destructive" as const }
  }
  if (fact.status === "resolved") {
    return { label: "已解决", variant: "secondary" as const }
  }
  if (fact.status === "superseded") {
    return { label: "已失效", variant: "outline" as const }
  }
  return { label: "跟踪中", variant: "outline" as const }
}

function StoryFactCard({
  fact,
  onDelete,
  onToggleResolved,
  pending,
}: {
  fact: StoryFact
  onDelete: () => void
  onToggleResolved: () => void
  pending: boolean
}) {
  const Icon = CATEGORY_ICONS[fact.category]
  const isWarning = needsReview(fact)
  const badge = factBadge(isWarning, fact)
  return (
    <article className="min-w-0 space-y-2 py-5 [overflow-wrap:anywhere]">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-semibold text-base">{fact.subject}</h3>
          <p className="mt-1 flex items-center gap-1.5 text-muted-foreground text-xs">
            <Icon className="size-3.5" />
            {CATEGORY_LABELS[fact.category]}
            {fact.firstSeenOrder != null && <span> · 首见于第 {fact.firstSeenOrder} 章</span>}
          </p>
        </div>
        <Badge variant={badge.variant}>{badge.label}</Badge>
      </div>
      <p className="whitespace-pre-wrap text-sm leading-6">{fact.content}</p>
      {fact.evidence && (
        <blockquote className="whitespace-pre-wrap border-l-2 pl-3 text-muted-foreground text-sm leading-6">
          {fact.evidence}
        </blockquote>
      )}
      <div className="flex items-center justify-end gap-1">
        <Button disabled={pending} onClick={onToggleResolved} size="sm" variant="ghost">
          {fact.status === "resolved" ? "恢复跟踪" : "标记已解决"}
        </Button>
        <ConfirmDialog
          cancelText="取消"
          confirmText="删除"
          description="删除后无法恢复这条记忆，正文会保留。"
          disabled={pending}
          onConfirm={onDelete}
          title="删除这条记忆？"
          variant="destructive"
        >
          <Button
            aria-label={`删除记忆 ${fact.subject}`}
            className="text-muted-foreground hover:text-destructive"
            disabled={pending}
            size="icon"
            title="删除记忆"
            variant="ghost"
          >
            <Trash2 />
          </Button>
        </ConfirmDialog>
      </div>
    </article>
  )
}

function MemoryGuide() {
  return (
    <details className="text-muted-foreground text-sm">
      <summary className="w-fit cursor-pointer hover:text-foreground">AI 如何使用记忆？</summary>
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        {MEMORY_LAYERS.map(({ icon: Icon, title, description }) => (
          <div key={title}>
            <h3 className="mb-1 flex items-center gap-2 font-medium text-foreground">
              <Icon className="size-4 text-primary" />
              {title}
            </h3>
            <p className="leading-6">{description}</p>
          </div>
        ))}
      </div>
    </details>
  )
}

function StoryMemoryPage() {
  const { projectId } = Route.useParams()
  return <MemoryContent key={projectId} projectId={projectId} />
}

function MemoryContent({ projectId }: { projectId: string }) {
  const queryClient = useQueryClient()
  const [search, setSearch] = useState("")
  const [selectedChapterId, setSelectedChapterId] = useState("")
  const [category, setCategory] = useState<StoryFactCategory | "all">("all")
  const [autoTracking, setAutoTracking] = useState(false)

  useEffect(() => {
    setAutoTracking(window.localStorage.getItem(trackingKey(projectId)) === "true")
  }, [projectId])

  const { data: project } = useQuery({
    queryKey: ["project", projectId],
    queryFn: async () => await api.projects.get(projectId),
  })
  const {
    data: chapters = [],
    isLoading: loadingChapters,
    isError: chapterError,
    refetch: retryChapters,
  } = useQuery({
    queryKey: ["chapters", projectId],
    queryFn: async () => await api.chapters.list(projectId),
  })
  const {
    data: facts = [],
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: ["story-facts", projectId],
    queryFn: async () => await api.storyIntelligence.listFacts(projectId),
  })

  const selectedChapter =
    chapters.find((chapter) => chapter.id === selectedChapterId) ??
    chapters.findLast((chapter) => chapter.wordCount > 0) ??
    chapters.at(-1)
  const chapterId = selectedChapter?.id ?? ""

  const analyzeMutation = useMutation({
    mutationFn: async () => await api.storyIntelligence.analyzeChapter(projectId, chapterId),
    onSuccess: (result) => {
      queryClient.setQueryData(["story-facts", projectId], result.facts)
      queryClient.invalidateQueries({ queryKey: ["chapters", projectId] })
      toast.success(`已同步 ${result.analysis.extractedCount} 条故事记忆`, {
        description: "章节摘要、人物状态、伏笔和前后矛盾已更新。",
      })
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === "no_provider") {
        toast.error("请先连接 AI 服务")
        return
      }
      toast.error(error instanceof Error ? error.message : "章节分析失败")
    },
  })

  const factMutation = useMutation({
    mutationFn: async (action: { fact: StoryFact; type: "delete" | "toggle" }) => {
      if (action.type === "delete") {
        await api.storyIntelligence.deleteFact(projectId, action.fact.id)
      } else {
        await api.storyIntelligence.updateFactStatus(
          projectId,
          action.fact.id,
          nextFactStatus(action.fact)
        )
      }
    },
    onError: () => toast.error("记忆未更新，请重试。"),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["story-facts", projectId] }),
  })

  const visibleFacts = useMemo(() => {
    const query = search.trim().toLowerCase()
    return facts.filter(
      (fact) =>
        (category === "all" || fact.category === category) &&
        (!query ||
          [fact.subject, fact.content, fact.evidence].some((value) =>
            value?.toLowerCase().includes(query)
          ))
    )
  }, [search, category, facts])
  const warningCount = facts.filter(needsReview).length
  const activeForeshadowing = facts.filter(
    (fact) => fact.category === "foreshadowing" && fact.status === "active"
  ).length
  const busy = analyzeMutation.isPending || factMutation.isPending
  const categories: (StoryFactCategory | "all")[] = [
    "all",
    ...(Object.keys(CATEGORY_LABELS) as StoryFactCategory[]),
  ]

  const renderFacts = () => {
    if (isLoading) {
      return <p>正在读取记忆…</p>
    }
    if (isError) {
      return (
        <p>
          读取记忆失败{" "}
          <Button onClick={() => refetch()} variant="ghost">
            重试
          </Button>
        </p>
      )
    }
    if (!visibleFacts.length) {
      return (
        <p className="py-12 text-center text-muted-foreground text-sm">
          {facts.length ? "没有符合条件的记忆。" : "分析一章正文后，伏笔和人物状态会出现在这里。"}
        </p>
      )
    }
    return visibleFacts.map((fact) => (
      <StoryFactCard
        fact={fact}
        key={fact.id}
        onDelete={() => factMutation.mutate({ fact, type: "delete" })}
        onToggleResolved={() => factMutation.mutate({ fact, type: "toggle" })}
        pending={busy}
      />
    ))
  }

  const renderChapter = () => {
    if (loadingChapters) {
      return <p>正在读取章节…</p>
    }
    if (chapterError) {
      return (
        <p>
          读取章节失败{" "}
          <Button onClick={() => retryChapters()} variant="ghost">
            重试
          </Button>
        </p>
      )
    }
    if (!chapters.length) {
      return (
        <p>
          还没有章节。
          <Link className="text-primary" params={{ projectId }} to="/projects/$projectId/write">
            去写第一章
          </Link>
        </p>
      )
    }
    return (
      <>
        <div className="flex flex-wrap gap-3">
          <select
            aria-label="选择要分析的章节"
            className="h-9 min-w-0 max-w-full flex-[1_1_15rem] truncate rounded-xl bg-background px-3 text-sm shadow-xs"
            disabled={busy}
            onChange={(event) => setSelectedChapterId(event.target.value)}
            value={chapterId}
          >
            {chapters.map((chapter) => (
              <option key={chapter.id} value={chapter.id}>
                第 {chapter.order} 章 · {chapter.title}（{chapter.wordCount} 字）
              </option>
            ))}
          </select>
          <Button
            disabled={busy || !chapterId || !selectedChapter?.wordCount}
            onClick={() => analyzeMutation.mutate()}
          >
            <Sparkles className={analyzeMutation.isPending ? "animate-pulse" : undefined} />
            {analyzeMutation.isPending ? "正在分析…" : "分析并同步"}
          </Button>
        </div>
        {!selectedChapter?.wordCount && (
          <p className="text-muted-foreground text-xs">这一章还没有正文，写好再来同步。</p>
        )}
        {selectedChapter?.summary && (
          <details className="text-sm" key={chapterId}>
            <summary className="w-fit cursor-pointer text-primary">本章摘要</summary>
            <p className="mt-2 whitespace-pre-wrap leading-6 [overflow-wrap:anywhere]">
              {selectedChapter.summary}
            </p>
          </details>
        )}
      </>
    )
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-4xl space-y-6 px-4 py-6 sm:px-8 sm:py-10">
        <header>
          <h1 className="font-bold text-3xl tracking-tight">故事记忆</h1>
          <p className="mt-1 text-muted-foreground [overflow-wrap:anywhere]">
            对照《{project?.title ?? "当前作品"}》的正文，跟进伏笔和人物变化。
          </p>
        </header>
        <section className="space-y-4 rounded-3xl bg-muted p-4 text-sm sm:p-5">
          <h2 className="font-semibold text-base">同步章节记忆</h2>
          {renderChapter()}
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="font-medium">自动跟踪</p>
              <p className="mt-1 text-muted-foreground text-xs leading-5">
                本章满 {AUTO_STORY_MIN_WORDS} 字，新增 {AUTO_STORY_GROWTH_WORDS} 字后停笔{" "}
                {AUTO_STORY_IDLE_MS / 60_000} 分钟，AI 会自动分析。
              </p>
            </div>
            <Switch
              aria-label="自动跟踪故事记忆"
              checked={autoTracking}
              onCheckedChange={(checked) => {
                window.localStorage.setItem(trackingKey(projectId), String(checked))
                setAutoTracking(checked)
              }}
            />
          </div>
        </section>
        <section>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
              <span className="font-semibold text-lg">{facts.length} 条记忆</span>
              <span className="text-muted-foreground">待回收伏笔 {activeForeshadowing}</span>
              <span className={warningCount ? "text-destructive" : "text-muted-foreground"}>
                待核对 {warningCount}
              </span>
            </h2>
            <div className="relative w-full max-w-64">
              <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground" />
              <Input
                aria-label="搜索记忆"
                className="rounded-full border-0 bg-muted pl-9 shadow-none"
                onChange={(e) => setSearch(e.target.value)}
                placeholder="搜索记忆、原文"
                type="search"
                value={search}
              />
            </div>
          </div>
          <div className="mt-4 flex flex-wrap gap-1">
            {categories.map((key) => (
              <Button
                aria-pressed={key === category}
                className={key === category ? "" : "text-muted-foreground"}
                key={key}
                onClick={() => setCategory(key)}
                size="sm"
                variant={key === category ? "secondary" : "ghost"}
              >
                {key === "all" ? "全部" : CATEGORY_LABELS[key]}
              </Button>
            ))}
          </div>
          <div className="mt-2 divide-y divide-border/70">{renderFacts()}</div>
        </section>
        <MemoryGuide />
      </div>
    </div>
  )
}
