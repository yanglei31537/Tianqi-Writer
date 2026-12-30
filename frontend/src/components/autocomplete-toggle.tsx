import { Loader2, Sparkles, WandSparkles } from "lucide-react"
import { useState } from "react"
import { AiModelSelect, type AiModelSelection, useAiModels } from "@/components/ai-model-select"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

interface AutocompleteToggleProps {
  isContinuing?: boolean
  isEnabled?: boolean
  onContinue?: () => void
  onModelChange?: (selection: AiModelSelection) => void
  onToggle?: (enabled: boolean) => void
  selectedModel?: AiModelSelection | null
}

export function AutocompleteToggle({
  isEnabled = false,
  onToggle,
  selectedModel,
  onModelChange,
  onContinue,
  isContinuing = false,
}: AutocompleteToggleProps) {
  const [autocompleteEnabled, setAutocompleteEnabled] = useState(isEnabled)
  const { data: models = [], isLoading } = useAiModels()
  const hasActiveProviders = models.length > 0

  const handleToggle = (enabled: boolean) => {
    setAutocompleteEnabled(enabled)
    onToggle?.(enabled)
  }

  const tooltip = hasActiveProviders
    ? "启用后可让 AI 从当前光标位置续写一段，并直接插入正文"
    : "连接 AI 服务后即可启用智能续写"

  return (
    <div className="flex flex-row items-center justify-center gap-2">
      <div className="flex flex-row items-center gap-2">
        <Sparkles className="h-4 w-4 text-muted-foreground" />
        <span className="text-muted-foreground text-sm">智能续写</span>
        <Tooltip>
          <TooltipTrigger asChild>
            <Switch
              checked={autocompleteEnabled}
              disabled={!hasActiveProviders || isLoading}
              onCheckedChange={handleToggle}
            />
          </TooltipTrigger>
          <TooltipContent side="top">{tooltip}</TooltipContent>
        </Tooltip>
      </div>

      {autocompleteEnabled && hasActiveProviders && (
        <>
          <AiModelSelect
            className="h-8 gap-1 px-2 text-xs"
            disabled={isContinuing}
            onChange={(selection) => onModelChange?.(selection)}
            value={selectedModel}
          />
          <Button
            className="h-8 gap-1 px-2 text-xs"
            disabled={isContinuing || !selectedModel}
            onClick={onContinue}
            size="sm"
            title="从当前光标位置生成并插入下一段"
            type="button"
          >
            {isContinuing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <WandSparkles className="h-3.5 w-3.5" />
            )}
            {isContinuing ? "续写中" : "续写一段"}
          </Button>
        </>
      )}
    </div>
  )
}
