import { useQuery } from "@tanstack/react-query"
import { ChevronDown } from "lucide-react"
import { useEffect } from "react"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { type AiModelOption, aiProviderQueryKeys, aiProvidersApi } from "@/lib/api/ai-providers"

export interface AiModelSelection {
  model: string
  providerId: string
}

interface AiModelSelectProps {
  className?: string
  disabled?: boolean
  onChange: (selection: AiModelSelection) => void
  value?: AiModelSelection | null
}

const PROVIDER_LABELS: Record<string, string> = {
  openrouter: "OpenRouter",
  openai: "OpenAI",
  anthropic: "Anthropic",
  ollama: "本地模型（天启写作助手 / Ollama）",
  groq: "Groq",
  gemini: "Google Gemini",
  cohere: "Cohere",
  opencode: "OpenCode Zen",
  kilo: "Kilo 公益模型",
}

export function useAiModels() {
  return useQuery({
    queryKey: aiProviderQueryKeys.models,
    queryFn: () => aiProvidersApi.models(),
    refetchOnMount: true,
    refetchOnWindowFocus: false,
    staleTime: 60_000,
  })
}

export function AiModelSelect({ value, onChange, disabled, className }: AiModelSelectProps) {
  const { data: models = [], isLoading } = useAiModels()
  const discoveredCurrent = models.find(
    (item) => item.providerId === value?.providerId && item.id === value.model
  )
  const current =
    discoveredCurrent ??
    (value
      ? {
          id: value.model,
          providerId: value.providerId,
        }
      : undefined)

  useEffect(() => {
    if (!value && models.length > 0) {
      const initial = models.find((item) => item.isDefault) ?? models[0]
      onChange({ model: initial.id, providerId: initial.providerId })
    }
  }, [models, onChange, value])

  const groups = models.reduce<Record<string, AiModelOption[]>>((result, model) => {
    const label = PROVIDER_LABELS[model.provider] || model.providerLabel
    result[label] ||= []
    result[label].push(model)
    return result
  }, {})

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          className={className}
          disabled={disabled || isLoading || models.length === 0}
          size="sm"
          title={models.length === 0 ? "请先连接 AI 服务" : "选择本次使用的模型"}
          type="button"
          variant="outline"
        >
          <span className="max-w-28 truncate">
            {isLoading
              ? "加载模型…"
              : current?.id || (models.length > 0 ? "选择模型" : "无可用模型")}
          </span>
          <ChevronDown className="h-3 w-3" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel>选择 AI 模型</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {Object.entries(groups).map(([label, items], index) => (
          <div key={label}>
            {index > 0 && <DropdownMenuSeparator />}
            <DropdownMenuLabel className="text-muted-foreground text-xs">{label}</DropdownMenuLabel>
            {items.map((item) => (
              <DropdownMenuItem
                className="cursor-pointer"
                key={`${item.providerId}:${item.id}`}
                onClick={() => onChange({ model: item.id, providerId: item.providerId })}
              >
                <span className="truncate">{item.id}</span>
                {item.isFree && (
                  <span className="ml-auto rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-600">
                    公益
                  </span>
                )}
                {item.isDefault && (
                  <span
                    className={
                      item.isFree
                        ? "text-muted-foreground text-xs"
                        : "ml-auto text-muted-foreground text-xs"
                    }
                  >
                    默认
                  </span>
                )}
              </DropdownMenuItem>
            ))}
          </div>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
