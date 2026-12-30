import { useMutation } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import {
  CheckCircle2,
  FileText,
  FileUp,
  LoaderCircle,
  ShieldCheck,
  WandSparkles,
} from "lucide-react"
import mammoth from "mammoth"
import { useRef, useState } from "react"
import { toast } from "sonner"
import { AiModelSelect, type AiModelSelection } from "@/components/ai-model-select"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { api, type StyleDistillationResult } from "@/lib/api"

export const Route = createFileRoute("/projects/$projectId/distill")({
  component: StyleDistillationPage,
})

const MAX_TEXT_LENGTH = 100_000
const ACCEPTED_EXTENSIONS = new Set(["txt", "md", "docx"])
const NOVEL_FILE_EXTENSION_PATTERN = /\.(txt|md|docx)$/i

async function readNovelFile(file: File): Promise<string> {
  const extension = file.name.split(".").pop()?.toLowerCase() ?? ""
  if (!ACCEPTED_EXTENSIONS.has(extension)) {
    throw new Error("仅支持 txt、md、docx 文件")
  }
  if (extension === "docx") {
    const result = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })
    return result.value.trim()
  }
  return (await file.text()).trim()
}

function StyleDistillationPage() {
  const { projectId } = Route.useParams()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [styleName, setStyleName] = useState("")
  const [sourceName, setSourceName] = useState("")
  const [text, setText] = useState("")
  const [model, setModel] = useState<AiModelSelection | null>(null)
  const [result, setResult] = useState<StyleDistillationResult | null>(null)

  const mutation = useMutation({
    mutationFn: () => {
      if (!model) {
        throw new Error("请先连接并选择 AI 模型")
      }
      return api.creativeTools.distillStyle(projectId, {
        styleName: styleName.trim(),
        sourceName,
        text,
        ...model,
      })
    },
    onSuccess: (data) => {
      setResult(data)
      toast.success(`风格 Skill“${data.skill.name}”已创建`)
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "风格蒸馏失败"),
  })

  const chooseFile = async (file?: File) => {
    if (!file) {
      return
    }
    try {
      const content = await readNovelFile(file)
      if (!content) {
        throw new Error("文件中没有可读取的小说正文")
      }
      if (content.length > MAX_TEXT_LENGTH) {
        throw new Error(`文件共有 ${content.length.toLocaleString()} 字，单次最多支持 10 万字`)
      }
      setSourceName(file.name)
      setText(content)
      setResult(null)
      if (!styleName.trim()) {
        setStyleName(`${file.name.replace(NOVEL_FILE_EXTENSION_PATTERN, "")}风格`)
      }
      toast.success(`已读取 ${content.length.toLocaleString()} 字`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "文件读取失败")
    } finally {
      if (fileInputRef.current) {
        fileInputRef.current.value = ""
      }
    }
  }

  return (
    <div className="h-full overflow-y-auto bg-muted/20">
      <div className="mx-auto max-w-6xl space-y-6 px-5 py-8">
        <section>
          <div className="mb-2 flex items-center gap-3">
            <WandSparkles className="h-8 w-8 text-primary" />
            <h1 className="font-bold text-3xl tracking-tight">风格蒸馏</h1>
          </div>
          <p className="max-w-3xl text-muted-foreground">
            上传你想学习的外部小说，AI 会分析其写作技法并创建可复用的风格
            Skill；不会把这本小说写进当前项目设定。
          </p>
        </section>

        <Card>
          <CardHeader>
            <CardTitle>创建风格 Skill</CardTitle>
            <CardDescription>支持 txt、md、docx，单次最多 10 万字</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <Input
              aria-label="风格名称"
              onChange={(event) => setStyleName(event.target.value)}
              placeholder="风格名称，例如：快节奏都市悬疑"
              value={styleName}
            />

            <input
              accept=".txt,.md,.docx"
              className="hidden"
              onChange={(event) => chooseFile(event.target.files?.[0])}
              ref={fileInputRef}
              type="file"
            />
            <button
              className="flex min-h-64 w-full flex-col items-center justify-center rounded-xl border-2 border-dashed bg-muted/20 px-6 text-center transition-colors hover:border-primary/50 hover:bg-primary/5"
              onClick={() => fileInputRef.current?.click()}
              type="button"
            >
              {sourceName ? (
                <>
                  <FileText className="mb-4 h-12 w-12 text-primary" />
                  <span className="font-medium text-lg">{sourceName}</span>
                  <span className="mt-2 text-muted-foreground text-sm">
                    已读取 {text.length.toLocaleString()} 字 · 点击可更换文件
                  </span>
                </>
              ) : (
                <>
                  <FileUp className="mb-4 h-12 w-12 text-muted-foreground" />
                  <span className="font-medium text-lg">点击选择小说文件</span>
                  <span className="mt-2 text-muted-foreground text-sm">支持 txt、md、docx</span>
                </>
              )}
            </button>

            <div className="flex flex-col gap-3 rounded-lg border bg-muted/20 p-4 sm:flex-row sm:items-center">
              <div className="flex min-w-0 flex-1 items-start gap-3 text-muted-foreground text-sm">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                <span>
                  原文只发送给你选择的 AI 服务，系统仅保存提炼后的 Skill，不保存上传原文。
                </span>
              </div>
              <AiModelSelect onChange={setModel} value={model} />
              <Button
                className="min-w-36"
                disabled={mutation.isPending || !sourceName || !styleName.trim() || !model}
                onClick={() => mutation.mutate()}
              >
                {mutation.isPending ? (
                  <LoaderCircle className="h-4 w-4 animate-spin" />
                ) : (
                  <WandSparkles className="h-4 w-4" />
                )}
                {mutation.isPending ? "正在分析全书…" : "开始蒸馏"}
              </Button>
            </div>
          </CardContent>
        </Card>

        {result && (
          <Card className="border-primary/30">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                {result.skill.name} 已加入技能库
              </CardTitle>
              <CardDescription>
                在写作对话框点击“@ 技能”即可选择 · {result.provider}/{result.model}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              <p className="leading-7">{result.profile.summary}</p>
              <div className="grid gap-3 md:grid-cols-2">
                {result.profile.dimensions.map((dimension) => (
                  <div className="rounded-lg border bg-muted/20 p-4" key={dimension.name}>
                    <Badge className="mb-2" variant="secondary">
                      {dimension.name}
                    </Badge>
                    <p className="text-sm leading-6">{dimension.finding}</p>
                  </div>
                ))}
              </div>
              <p className="text-muted-foreground text-xs">
                输入 {result.sourceCharCount.toLocaleString()} 字，均匀抽样分析{" "}
                {result.sampledCharCount.toLocaleString()} 字。
              </p>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  )
}
