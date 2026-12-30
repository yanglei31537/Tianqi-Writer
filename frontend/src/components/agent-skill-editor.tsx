import { useMutation, useQueryClient } from "@tanstack/react-query"
import { ExternalLink, FileUp } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { type AgentSkill, agentToolsApi } from "@/lib/api/agent-tools"

export type EditorMode = "new" | "import" | AgentSkill

interface EditorProps {
  mode: EditorMode
  onCancel: () => void
  onSaved: (id: string) => void
  projectId?: string
}

export function SkillSwitch({
  checked,
  disabled,
  label,
  note,
  onChange,
}: {
  checked: boolean
  disabled?: boolean
  label: string
  note?: string
  onChange: (value: boolean) => void
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div>
        <p className="font-medium text-sm">{label}</p>
        {note && <p className="mt-0.5 text-muted-foreground text-xs leading-5">{note}</p>}
      </div>
      <Switch aria-label={label} checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </div>
  )
}

function ImportFile({ onChange }: { onChange: (file?: File) => void }) {
  return (
    <div className="space-y-4 text-sm">
      <div className="space-y-2 rounded-2xl border border-dashed p-4">
        <Label className="flex gap-2" htmlFor="skill-file">
          <FileUp className="size-4 text-ai" />
          选择技能文件
        </Label>
        <Input
          accept=".zip,.skill,.md,.txt,.json,.yaml,.yml"
          className="h-auto rounded-xl py-2 file:cursor-pointer file:text-ai"
          id="skill-file"
          onChange={(event) => onChange(event.target.files?.[0])}
          type="file"
        />
        <p className="text-muted-foreground text-xs leading-5">
          支持含 SKILL.md 的 ZIP 或 .skill 包，也支持单个 Markdown、TXT、JSON 和 YAML 文件。
        </p>
      </div>
      <p className="rounded-xl bg-muted/60 p-3 text-[13px] leading-6">
        请先检查来源和使用许可，移除密钥或隐私内容。使用技能时，相关指令和参考资料可能发给模型。不会运行包内脚本。
      </p>
      <div className="flex flex-wrap gap-4 text-ai text-xs">
        <a
          className="inline-flex items-center gap-1 hover:underline"
          href="https://github.com/anthropics/skills"
          rel="noreferrer"
          target="_blank"
        >
          Anthropic Agent Skills <ExternalLink className="size-3" />
        </a>
        <a
          className="inline-flex items-center gap-1 hover:underline"
          href="https://github.com/VoltAgent/awesome-agent-skills"
          rel="noreferrer"
          target="_blank"
        >
          Awesome Agent Skills <ExternalLink className="size-3" />
        </a>
      </div>
    </div>
  )
}

function saveLabel(mode: EditorMode) {
  if (mode === "import") {
    return "确认导入"
  }
  return mode === "new" ? "创建技能" : "保存修改"
}

export function AgentSkillEditor({ mode, onCancel, onSaved, projectId }: EditorProps) {
  const client = useQueryClient()
  const skill = typeof mode === "object" ? mode : undefined
  const [name, setName] = useState(skill?.name ?? "")
  const [description, setDescription] = useState(skill?.description ?? "")
  const [instructions, setInstructions] = useState(skill?.instructions ?? "")
  const [manualOnly, setManualOnly] = useState(skill?.manualOnly ?? false)
  const [globalSkill, setGlobalSkill] = useState(!projectId)
  const [file, setFile] = useState<File>()
  const scope = globalSkill ? undefined : projectId
  const limit = skill ? 100_000 : 12_000
  const ready = mode === "import" ? Boolean(file) : Boolean(name.trim() && instructions.trim())
  const save = useMutation({
    mutationFn: async () => {
      if (mode === "import") {
        if (!file) {
          throw new Error("请先选择技能文件")
        }
        const result = await agentToolsApi.importSkill(file, scope, manualOnly)
        return result.id
      }
      const data = {
        name: name.trim(),
        description: description.trim(),
        instructions: instructions.trim(),
        manualOnly,
      }
      if (skill) {
        await agentToolsApi.updateSkill(skill.id, data)
        return skill.id
      }
      const result = await agentToolsApi.createSkill({ ...data, projectId: scope })
      return result.id
    },
    onSuccess: async (id) => {
      await client.invalidateQueries({ queryKey: ["agent-skills"] })
      onSaved(id)
      toast.success(mode === "import" ? "已导入技能库" : "技能已保存", {
        position: "top-center",
        duration: 1800,
      })
    },
  })

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 sm:px-8">
        <fieldset className="mx-auto max-w-2xl space-y-4" disabled={save.isPending}>
          <legend className="mb-4 font-semibold text-base">
            {skill ? "编辑技能" : saveLabel(mode)}
          </legend>
          {mode === "import" ? (
            <ImportFile onChange={setFile} />
          ) : (
            <>
              <div className="space-y-2">
                <Label htmlFor="skill-name">技能名称</Label>
                <Input
                  className="rounded-xl"
                  id="skill-name"
                  maxLength={80}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="冷峻悬疑文风"
                  value={name}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="skill-description">用途说明</Label>
                <Textarea
                  className="min-h-16 rounded-xl"
                  id="skill-description"
                  maxLength={1024}
                  onChange={(event) => setDescription(event.target.value)}
                  placeholder="说明何时使用，方便助手根据需要选用"
                  rows={2}
                  value={description}
                />
              </div>
              <div className="space-y-2">
                <div className="flex justify-between">
                  <Label htmlFor="skill-instructions">技能指令</Label>
                  <span className="text-muted-foreground text-xs tabular-nums">
                    {instructions.length} / {limit}
                  </span>
                </div>
                <Textarea
                  className="min-h-32 rounded-xl leading-6"
                  id="skill-instructions"
                  maxLength={limit}
                  onChange={(event) => setInstructions(event.target.value)}
                  placeholder="写明具体步骤、输出格式和限制…"
                  value={instructions}
                />
              </div>
            </>
          )}
          <div className="space-y-4 rounded-2xl border p-4">
            {!skill && projectId && (
              <SkillSwitch
                checked={globalSkill}
                label="所有作品可用"
                note={globalSkill ? "修改或停用会影响所有作品。" : "仅保存到当前作品。"}
                onChange={setGlobalSkill}
              />
            )}
            <SkillSwitch
              checked={!manualOnly}
              disabled={skill?.manualOnlyLocked}
              label="允许自动选用"
              note={
                mode === "import"
                  ? "如果技能包指定只能手动使用，会遵循包内设置。"
                  : "关闭后，需要你手动选用。"
              }
              onChange={(value) => setManualOnly(!value)}
            />
          </div>
        </fieldset>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 border-t px-5 py-3">
        {save.error && (
          <p className="mr-auto text-destructive text-xs" role="alert">
            {save.error.message}
          </p>
        )}
        <Button disabled={save.isPending} onClick={onCancel} type="button" variant="ghost">
          取消
        </Button>
        <Button disabled={!ready || save.isPending} onClick={() => save.mutate()} type="button">
          {save.isPending ? "保存中…" : saveLabel(mode)}
        </Button>
      </div>
    </div>
  )
}
