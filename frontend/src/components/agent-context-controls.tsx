import { useQuery } from "@tanstack/react-query"
import {
  BrainCircuit,
  FileText,
  Globe2,
  LibraryBig,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react"
import { useState } from "react"
import { AgentSkillLibrary } from "@/components/agent-skill-library"
import { AiModelSelect, type AiModelSelection } from "@/components/ai-model-select"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type { AgentPreferenceControls } from "@/lib/agent-preferences"
import { agentToolsApi } from "@/lib/api/agent-tools"
import type { AgentWriteMode } from "@/lib/api/ai"
import { cn } from "@/lib/utils"

const TOOL_BUTTON_CLASS =
  "h-7 min-w-0 gap-1 text-xs shadow-none has-[>svg]:px-1.5 aria-pressed:bg-ai-soft aria-pressed:text-ai @xl/chat:has-[>svg]:px-2"

const WRITE_MODE_OPTIONS: Array<{ mode: AgentWriteMode; name: string; note: string }> = [
  {
    mode: "auto",
    name: "自动写入",
    note: "可写入章节、资料、设定和细纲，按要求编写本书技能。修改原稿前存一版，新建内容不会自动删除。",
  },
  {
    mode: "review",
    name: "先给我看",
    note: "写好的内容先放在对话里，你点“采用”才写进书里。",
  },
  { mode: "read", name: "只读", note: "只读资料、回答问题，不改动任何内容。" },
]

interface AgentContextControlsProps extends AgentPreferenceControls {
  disabled?: boolean
  fileRefs: string[]
  model: AiModelSelection | null
  onDraftSkill?: () => void
  onFileRefsChange: (refs: string[]) => void
  onModelChange: (selection: AiModelSelection) => void
  onWriteModeChange: (mode: AgentWriteMode) => void
  projectId?: string
  toolbox?: React.ReactNode
  writeMode: AgentWriteMode
}

function toggleValue(values: string[], value: string, checked: boolean, max: number): string[] {
  if (!checked) {
    return values.filter((item) => item !== value)
  }
  return values.includes(value) || values.length >= max ? values : [...values, value]
}

const OPTIONS = [
  { key: "autoSkills", name: "自动选用技能", icon: Sparkles },
  { key: "webSearch", name: "联网检索", icon: Globe2 },
  { key: "deepThinking", name: "深度思考", icon: BrainCircuit },
] as const

function AgentOptions({
  disabled,
  projectId,
  preferences,
  updatePreferences,
}: Pick<
  AgentContextControlsProps,
  "disabled" | "projectId" | "preferences" | "updatePreferences"
>) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          aria-label="助手偏好设置"
          className="size-7 text-muted-foreground"
          disabled={disabled}
          size="icon"
          title="助手偏好设置"
          type="button"
          variant="ghost"
        >
          <SlidersHorizontal className="size-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56 rounded-2xl p-1.5" side="top">
        <DropdownMenuLabel className="text-muted-foreground text-xs">
          {projectId ? "本书的助手偏好" : "助手偏好"}
        </DropdownMenuLabel>
        {OPTIONS.map(({ key, name, icon: Icon }) => (
          <DropdownMenuCheckboxItem
            checked={preferences[key]}
            className="cursor-pointer rounded-xl py-2 data-[state=checked]:text-ai"
            key={key}
            onCheckedChange={(checked) => updatePreferences({ [key]: checked })}
            onSelect={(event) => event.preventDefault()}
          >
            <Icon className="size-4" />
            {name}
          </DropdownMenuCheckboxItem>
        ))}
        <DropdownMenuSeparator />
        <p className="px-2 py-1 text-muted-foreground text-xs leading-5">
          需要时才会联网。思考能力取决于所选模型和服务。
        </p>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function AgentContextControls({
  catalog,
  preferences,
  updatePreferences,
  toolbox,
  writeMode,
  projectId,
  fileRefs,
  model,
  disabled,
  onWriteModeChange,
  onDraftSkill,
  onFileRefsChange,
  onModelChange,
}: AgentContextControlsProps) {
  const { skillIds } = preferences
  const skills = catalog.data ?? []
  const [skillDialogOpen, setSkillDialogOpen] = useState(false)
  const [fileDialogOpen, setFileDialogOpen] = useState(false)
  const [permissionDialogOpen, setPermissionDialogOpen] = useState(false)
  const { data: files = [], isLoading: filesLoading } = useQuery({
    queryKey: ["agent-context-files", projectId],
    queryFn: () => agentToolsApi.listContextFiles(projectId as string),
    enabled: Boolean(projectId),
  })

  const selectedSkillNames = skills
    .filter((skill) => skillIds.includes(skill.id))
    .map((skill) => ({ id: skill.id, name: skill.name }))
  const selectedFileNames = files
    .filter((file) => fileRefs.includes(file.ref))
    .map((file) => ({ id: file.ref, name: file.name.split("/").at(-1) || file.name }))

  return (
    <>
      {(selectedSkillNames.length > 0 || selectedFileNames.length > 0) && (
        <div className="flex max-h-20 flex-wrap gap-1 overflow-y-auto px-1">
          {selectedSkillNames.map((item) => (
            <Badge
              className="max-w-full gap-1 bg-ai-soft text-ai text-xs"
              key={item.id}
              variant="secondary"
            >
              <span className="truncate" title={item.name}>
                @{item.name}
              </span>
              <button
                aria-label={`取消固定 ${item.name}`}
                className="shrink-0"
                disabled={disabled}
                onClick={() =>
                  updatePreferences({ skillIds: skillIds.filter((id) => id !== item.id) })
                }
                title="取消固定后，允许自动选用的技能仍可能按需使用"
                type="button"
              >
                <X className="h-3 w-3" />
              </button>
            </Badge>
          ))}
          {selectedFileNames.map((item) => (
            <Badge className="max-w-full gap-1 text-xs" key={item.id} variant="outline">
              <span className="truncate" title={item.name}>
                #{item.name}
              </span>
              <button
                aria-label={`移除 ${item.name}`}
                className="shrink-0"
                onClick={() => onFileRefsChange(fileRefs.filter((ref) => ref !== item.id))}
                type="button"
              >
                <X className="h-3 w-3" />
              </button>
            </Badge>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1">
        <Button
          aria-label="技能库"
          className={TOOL_BUTTON_CLASS}
          disabled={disabled}
          onClick={() => setSkillDialogOpen(true)}
          size="sm"
          title="管理写作技能，固定常用技能"
          type="button"
          variant={skillIds.length > 0 ? "secondary" : "ghost"}
        >
          <LibraryBig className="size-3.5 text-ai" />
          技能库{skillIds.length > 0 ? ` ${skillIds.length}` : ""}
        </Button>
        <Button
          className={TOOL_BUTTON_CLASS}
          disabled={disabled || !projectId}
          onClick={() => setFileDialogOpen(true)}
          size="sm"
          title="引用项目文件"
          type="button"
          variant={fileRefs.length > 0 ? "secondary" : "ghost"}
        >
          <FileText className="@xs/chat:block hidden size-3.5" />
          文件{fileRefs.length > 0 ? ` ${fileRefs.length}` : ""}
        </Button>
        <AgentOptions
          disabled={disabled}
          preferences={preferences}
          projectId={projectId}
          updatePreferences={updatePreferences}
        />
        <div className="@xl/chat:ml-auto flex @xl/chat:w-auto w-full min-w-0 items-center justify-between gap-1 @xl/chat:border-0 border-t @xl/chat:pt-0 pt-1.5">
          <Button
            className="h-7 gap-1 text-xs shadow-none has-[>svg]:px-2"
            disabled={disabled || !projectId}
            onClick={() => setPermissionDialogOpen(true)}
            size="sm"
            title="设置写作助手的读写权限"
            type="button"
            variant={writeMode === "read" ? "ghost" : "secondary"}
          >
            <ShieldCheck className="size-3.5" />
            {WRITE_MODE_OPTIONS.find((option) => option.mode === writeMode)?.name}
          </Button>
          {toolbox}
          <AiModelSelect
            className="h-7 min-w-0 shrink gap-1 text-xs shadow-none has-[>svg]:px-2"
            disabled={disabled}
            onChange={onModelChange}
            value={model}
          />
        </div>
      </div>

      <AgentSkillLibrary
        catalog={catalog}
        onDraftSkill={
          projectId && !disabled && writeMode !== "read" && onDraftSkill
            ? () => {
                setSkillDialogOpen(false)
                onDraftSkill()
              }
            : undefined
        }
        onOpenChange={setSkillDialogOpen}
        open={skillDialogOpen}
        preferences={preferences}
        projectId={projectId}
        updatePreferences={updatePreferences}
      />

      <Dialog onOpenChange={setFileDialogOpen} open={fileDialogOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>引用项目文件</DialogTitle>
            <DialogDescription>
              写作助手会优先参考选中的资料，也会自动查找其他相关内容。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            {filesLoading && <p className="text-muted-foreground text-sm">正在读取项目目录…</p>}
            {files.map((file) => (
              <label
                className="flex cursor-pointer items-start gap-3 rounded-md border p-3 hover:bg-muted/50"
                htmlFor={`context-file-${file.ref}`}
                key={file.ref}
              >
                <Checkbox
                  checked={fileRefs.includes(file.ref)}
                  id={`context-file-${file.ref}`}
                  onCheckedChange={(checked) =>
                    onFileRefsChange(toggleValue(fileRefs, file.ref, checked === true, 12))
                  }
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-sm">{file.name}</span>
                  <span className="mt-1 block text-muted-foreground text-xs">
                    {file.description}
                  </span>
                </span>
              </label>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog onOpenChange={setPermissionDialogOpen} open={permissionDialogOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-primary" />
              读写权限
            </DialogTitle>
            <DialogDescription>
              只作用于当前这本书，不会访问电脑上的其他文件或别的小说。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="rounded-lg border p-3">
              <div className="font-medium text-sm">读取当前小说</div>
              <p className="mt-1 text-muted-foreground text-xs leading-5">
                可列出并读取人物库、世界观、章节摘要、自定义资料和章节正文。始终允许。
              </p>
            </div>
            <fieldset className="space-y-2">
              <legend className="sr-only">写入方式</legend>
              {WRITE_MODE_OPTIONS.map((option) => (
                <button
                  aria-pressed={writeMode === option.mode}
                  className={cn(
                    "flex w-full flex-col gap-1 rounded-2xl border p-3 text-left",
                    writeMode === option.mode && "border-primary bg-ai-soft"
                  )}
                  key={option.mode}
                  onClick={() => onWriteModeChange(option.mode)}
                  type="button"
                >
                  <span className="font-medium text-sm">{option.name}</span>
                  <span className="text-muted-foreground text-xs leading-5">{option.note}</span>
                </button>
              ))}
            </fieldset>
            <div className="rounded-2xl bg-muted p-3 text-muted-foreground text-xs leading-5">
              写作助手不能删除文件，也不会运行脚本。每一步操作都能在执行记录里查看。
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
