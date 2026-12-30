import { useMutation } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import {
  BookOpenCheck,
  CheckSquare2,
  ExternalLink,
  FileSearch,
  FileUp,
  LoaderCircle,
  Search,
  Square,
} from "lucide-react"
import { useRef, useState } from "react"
import { toast } from "sonner"
import { AiModelSelect, type AiModelSelection } from "@/components/ai-model-select"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { api, type ChapterBreakdown } from "@/lib/api"
import {
  type ImportedNovelChapter,
  readChineseTextFile,
  splitImportedNovel,
} from "@/lib/novel-import"

export const Route = createFileRoute("/projects/$projectId/decompose")({
  component: NovelDecomposePage,
})

const MAX_IMPORT_LENGTH = 6_000_000
const MAX_BATCH_LENGTH = 120_000

function NovelDecomposePage() {
  const { projectId } = Route.useParams()
  const inputRef = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState("")
  const [sourceName, setSourceName] = useState("")
  const [chapters, setChapters] = useState<ImportedNovelChapter[]>([])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [model, setModel] = useState<AiModelSelection | null>(null)
  const [results, setResults] = useState<ChapterBreakdown[]>([])

  const selectedChapters = chapters.filter((chapter) => selected.has(chapter.id))
  const selectedLength = selectedChapters.reduce(
    (total, chapter) => total + chapter.content.length,
    0
  )

  const mutation = useMutation({
    mutationFn: () => {
      if (!model) {
        throw new Error("请先连接并选择 AI 模型")
      }
      if (selectedLength > MAX_BATCH_LENGTH) {
        throw new Error("本批次超过 12 万字，请减少选择的章节")
      }
      return api.creativeTools.decompose(projectId, {
        chapters: selectedChapters.map(({ title, content }) => ({ title, content })),
        ...model,
      })
    },
    onSuccess: (data) => {
      setResults(data.chapters)
      toast.success(`已完成 ${data.chapters.length} 章拆解`)
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "小说拆解失败"),
  })

  const importFile = async (file?: File) => {
    if (!file) {
      return
    }
    try {
      if (!file.name.toLowerCase().endsWith(".txt")) {
        throw new Error("小说拆解目前只接受 TXT 文件")
      }
      const text = await readChineseTextFile(file)
      if (text.length > MAX_IMPORT_LENGTH) {
        throw new Error("单个 TXT 暂时最多导入 600 万字")
      }
      const parsed = splitImportedNovel(text)
      if (parsed.length === 0) {
        throw new Error("没有识别到小说正文")
      }
      setSourceName(file.name)
      setChapters(parsed)
      setSelected(new Set(parsed.slice(0, 3).map((chapter) => chapter.id)))
      setResults([])
      toast.success(`已识别 ${parsed.length} 个章节，共 ${text.length.toLocaleString()} 字`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "TXT 读取失败")
    } finally {
      if (inputRef.current) {
        inputRef.current.value = ""
      }
    }
  }

  const toggleChapter = (id: string) => {
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(id)) {
        next.delete(id)
      } else {
        next.add(id)
      }
      return next
    })
  }

  const openOfficialSearch = (platform: "qidian" | "fanqie") => {
    const name = query.trim()
    if (!name) {
      toast.error("请先输入书名")
      return
    }
    const url =
      platform === "fanqie"
        ? `https://fanqienovel.com/search?keyword=${encodeURIComponent(name)}`
        : `https://www.qidian.com/soushu/${encodeURIComponent(name)}.html`
    window.open(url, "_blank", "noopener,noreferrer")
  }

  return (
    <div className="h-full overflow-y-auto bg-muted/20">
      <div className="mx-auto max-w-7xl space-y-6 px-5 py-8">
        <section>
          <div className="mb-2 flex items-center gap-3">
            <FileSearch className="h-8 w-8 text-primary" />
            <h1 className="font-bold text-3xl tracking-tight">小说拆解</h1>
          </div>
          <p className="text-muted-foreground">
            导入本地 TXT，自动识别章节；选择章节后由 AI 生成剧情摘要、关键节拍、人物和章节钩子。
          </p>
        </section>

        <Card>
          <CardHeader>
            <CardTitle>查找或导入小说</CardTitle>
            <CardDescription>
              书名检索跳转到正版来源；正文请上传你有权使用的 TXT，支持百万字级文件。
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-col gap-2 md:flex-row">
              <div className="relative min-w-0 flex-1">
                <Search className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  className="pl-9"
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      openOfficialSearch("fanqie")
                    }
                  }}
                  placeholder="输入书名"
                  value={query}
                />
              </div>
              <Button onClick={() => openOfficialSearch("fanqie")} variant="secondary">
                番茄搜索 <ExternalLink className="h-4 w-4" />
              </Button>
              <Button onClick={() => openOfficialSearch("qidian")} variant="secondary">
                起点搜索 <ExternalLink className="h-4 w-4" />
              </Button>
              <input
                accept=".txt,text/plain"
                className="hidden"
                onChange={(event) => importFile(event.target.files?.[0])}
                ref={inputRef}
                type="file"
              />
              <Button onClick={() => inputRef.current?.click()}>
                <FileUp className="h-4 w-4" /> 上传 TXT
              </Button>
            </div>
          </CardContent>
        </Card>

        {chapters.length > 0 && (
          <Card>
            <CardHeader>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <CardTitle>{sourceName}</CardTitle>
                  <CardDescription>
                    已识别 {chapters.length} 章 · 当前选中 {selected.size} 章 /{" "}
                    {selectedLength.toLocaleString()} 字
                  </CardDescription>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    onClick={() =>
                      setSelected(
                        selected.size === chapters.length
                          ? new Set()
                          : new Set(chapters.map((chapter) => chapter.id))
                      )
                    }
                    size="sm"
                    variant="outline"
                  >
                    {selected.size === chapters.length ? (
                      <Square className="h-4 w-4" />
                    ) : (
                      <CheckSquare2 className="h-4 w-4" />
                    )}
                    {selected.size === chapters.length ? "取消全选" : "全选"}
                  </Button>
                  <AiModelSelect onChange={setModel} value={model} />
                  <Button
                    disabled={
                      mutation.isPending ||
                      selected.size === 0 ||
                      selectedLength > MAX_BATCH_LENGTH ||
                      !model
                    }
                    onClick={() => mutation.mutate()}
                  >
                    {mutation.isPending ? (
                      <LoaderCircle className="h-4 w-4 animate-spin" />
                    ) : (
                      <BookOpenCheck className="h-4 w-4" />
                    )}
                    {mutation.isPending ? "正在拆解…" : "开始拆解"}
                  </Button>
                </div>
              </div>
              {selectedLength > MAX_BATCH_LENGTH && (
                <p className="mt-2 text-destructive text-xs">
                  本批次超过 12 万字，请分批选择章节。
                </p>
              )}
            </CardHeader>
            <CardContent>
              <div className="max-h-96 divide-y overflow-y-auto rounded-lg border">
                {chapters.map((chapter) => (
                  <button
                    aria-pressed={selected.has(chapter.id)}
                    className="flex w-full cursor-pointer items-start gap-3 px-4 py-3 text-left hover:bg-muted/40"
                    key={chapter.id}
                    onClick={() => toggleChapter(chapter.id)}
                    type="button"
                  >
                    <Checkbox
                      checked={selected.has(chapter.id)}
                      onCheckedChange={() => toggleChapter(chapter.id)}
                      onClick={(event) => event.stopPropagation()}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-sm">{chapter.title}</span>
                      <span className="text-muted-foreground text-xs">
                        {chapter.content.length.toLocaleString()} 字
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            </CardContent>
          </Card>
        )}

        {results.length > 0 && (
          <section className="space-y-4">
            <h2 className="font-semibold text-xl">拆解结果</h2>
            {results.map((chapter) => (
              <Card key={`${chapter.title}-${chapter.summary}`}>
                <CardHeader>
                  <CardTitle>{chapter.title}</CardTitle>
                  <CardDescription>{chapter.summary}</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div>
                    <h3 className="mb-2 font-medium text-sm">剧情节拍</h3>
                    <ol className="space-y-2 pl-5 text-sm">
                      {chapter.plotBeats.map((beat) => (
                        <li className="list-decimal leading-6" key={beat}>
                          {beat}
                        </li>
                      ))}
                    </ol>
                  </div>
                  {chapter.characters.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {chapter.characters.map((character) => (
                        <Badge key={character} variant="secondary">
                          {character}
                        </Badge>
                      ))}
                    </div>
                  )}
                  {chapter.hook && (
                    <div className="rounded-lg bg-primary/5 p-3 text-sm">
                      <span className="font-medium text-primary">章节钩子：</span>
                      {chapter.hook}
                    </div>
                  )}
                </CardContent>
              </Card>
            ))}
          </section>
        )}
      </div>
    </div>
  )
}
