import { useMutation } from "@tanstack/react-query"
import {
  Copy,
  Gem,
  Landmark,
  LoaderCircle,
  MapPin,
  Mars,
  MessageSquarePlus,
  Sparkles,
  Sword,
  Venus,
  WandSparkles,
} from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"
import { AiModelSelect, type AiModelSelection } from "@/components/ai-model-select"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Textarea } from "@/components/ui/textarea"
import { api, type GeneratedName, type NamingCategory, type NamingResult } from "@/lib/api"
import { cn } from "@/lib/utils"

interface NamingToolDialogProps {
  model: AiModelSelection | null
  onModelChange: (selection: AiModelSelection) => void
  onOpenChange: (open: boolean) => void
  onUseName: (name: string) => void
  open: boolean
  projectId: string
}

const CATEGORY_OPTIONS: Array<{
  icon: typeof Mars
  id: NamingCategory
  label: string
  placeholder: string
}> = [
  {
    id: "male",
    label: "男性名字",
    icon: Mars,
    placeholder: "例如：古风、沉稳、出身寒门、带有剑修气质…",
  },
  { id: "female", label: "女性名字", icon: Venus, placeholder: "例如：清冷、世家小姐、不要叠字…" },
  {
    id: "technique",
    label: "功法名称",
    icon: WandSparkles,
    placeholder: "例如：雷属性、残缺传承、适合体修…",
  },
  {
    id: "place",
    label: "地名",
    icon: MapPin,
    placeholder: "例如：北境边城、常年落雪、名字要苍凉…",
  },
  {
    id: "sect",
    label: "门派名称",
    icon: Landmark,
    placeholder: "例如：正道剑宗、传承万年、名字不要俗套…",
  },
  {
    id: "weapon",
    label: "兵器名称",
    icon: Sword,
    placeholder: "例如：女主佩剑、冰属性、两到四个字…",
  },
  {
    id: "artifact",
    label: "法宝名称",
    icon: Gem,
    placeholder: "例如：空间类法宝、上古残器、外形像铜镜…",
  },
]

async function copyText(value: string, successMessage: string) {
  try {
    await navigator.clipboard.writeText(value)
    toast.success(successMessage)
  } catch {
    toast.error("复制失败，请手动选择文本")
  }
}

function NameResultCard({
  item,
  onUseName,
}: {
  item: GeneratedName
  onUseName: (name: string) => void
}) {
  return (
    <div className="group rounded-xl border bg-card p-4 transition-colors hover:border-primary/40">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold text-lg">{item.name}</p>
          <p className="mt-1 text-muted-foreground text-sm leading-6">{item.meaning}</p>
        </div>
        <Button
          aria-label={`复制 ${item.name}`}
          onClick={() => copyText(item.name, `已复制“${item.name}”`)}
          size="icon"
          type="button"
          variant="ghost"
        >
          <Copy className="h-4 w-4" />
        </Button>
      </div>
      <Button
        className="mt-3 w-full opacity-80 group-hover:opacity-100"
        onClick={() => onUseName(item.name)}
        size="sm"
        type="button"
        variant="secondary"
      >
        <MessageSquarePlus className="h-4 w-4" />
        放入对话输入框
      </Button>
    </div>
  )
}

export function NamingToolDialog({
  projectId,
  open,
  onOpenChange,
  model,
  onModelChange,
  onUseName,
}: NamingToolDialogProps) {
  const [category, setCategory] = useState<NamingCategory>("male")
  const [requirements, setRequirements] = useState("")
  const [result, setResult] = useState<NamingResult | null>(null)
  const selectedOption =
    CATEGORY_OPTIONS.find((item) => item.id === category) ?? CATEGORY_OPTIONS[0]

  const mutation = useMutation({
    mutationFn: () => {
      if (!model) {
        throw new Error("请先连接并选择 AI 模型")
      }
      return api.creativeTools.generateNames(projectId, {
        category,
        requirements: requirements.trim(),
        ...model,
      })
    },
    onSuccess: (data) => setResult(data),
    onError: (error) => toast.error(error instanceof Error ? error.message : "生成名字失败"),
  })
  let generateLabel = "生成名字"
  if (result) {
    generateLabel = "重新生成"
  }
  if (mutation.isPending) {
    generateLabel = "正在起名…"
  }

  const chooseCategory = (next: NamingCategory) => {
    setCategory(next)
    setResult(null)
  }

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-3 text-2xl">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <Sparkles className="h-6 w-6" />
            </span>
            起名工具
          </DialogTitle>
          <DialogDescription>
            根据当前项目的书名、题材与简介生成名称，也可以补充更具体的要求。
          </DialogDescription>
        </DialogHeader>

        <section>
          <h3 className="mb-3 font-medium text-muted-foreground text-sm">选择类型</h3>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            {CATEGORY_OPTIONS.map((item) => {
              const Icon = item.icon
              return (
                <button
                  aria-pressed={category === item.id}
                  className={cn(
                    "flex min-h-14 items-center justify-center gap-2 rounded-xl border px-3 font-medium text-sm transition-colors",
                    category === item.id
                      ? "border-primary bg-primary text-primary-foreground"
                      : "bg-card hover:border-primary/50 hover:bg-primary/5"
                  )}
                  key={item.id}
                  onClick={() => chooseCategory(item.id)}
                  type="button"
                >
                  <Icon className="h-5 w-5" />
                  {item.label}
                </button>
              )
            })}
          </div>
        </section>

        <section>
          <h3 className="mb-3 font-medium text-muted-foreground text-sm">补充要求（可选）</h3>
          <Textarea
            className="min-h-28 resize-y"
            maxLength={1200}
            onChange={(event) => setRequirements(event.target.value)}
            placeholder={selectedOption.placeholder}
            value={requirements}
          />
        </section>

        <div className="flex flex-col gap-3 rounded-xl border bg-muted/20 p-4 sm:flex-row sm:items-center">
          <p className="min-w-0 flex-1 text-muted-foreground text-sm">
            每次生成 12 个候选名称，并附带简短命名说明。
          </p>
          <AiModelSelect onChange={onModelChange} value={model} />
          <Button
            className="min-w-36"
            disabled={mutation.isPending || !model}
            onClick={() => mutation.mutate()}
            type="button"
          >
            {mutation.isPending ? (
              <LoaderCircle className="h-4 w-4 animate-spin" />
            ) : (
              <Sparkles className="h-4 w-4" />
            )}
            {generateLabel}
          </Button>
        </div>

        {result && (
          <section className="space-y-3 border-t pt-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="font-semibold text-lg">候选名称</h3>
                <p className="text-muted-foreground text-xs">
                  {result.provider}/{result.model}
                </p>
              </div>
              <Button
                onClick={() =>
                  copyText(
                    result.names.map((item) => `${item.name}：${item.meaning}`).join("\n"),
                    "全部候选名称已复制"
                  )
                }
                size="sm"
                type="button"
                variant="outline"
              >
                <Copy className="h-4 w-4" />
                复制全部
              </Button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {result.names.map((item) => (
                <NameResultCard item={item} key={item.name} onUseName={onUseName} />
              ))}
            </div>
          </section>
        )}
      </DialogContent>
    </Dialog>
  )
}
