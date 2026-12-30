import { useMutation, useQueryClient } from "@tanstack/react-query"
import {
  ArrowLeft,
  LibraryBig,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Search,
  Sparkles,
  Upload,
} from "lucide-react"
import { useState } from "react"
import { AgentSkillEditor, type EditorMode, SkillSwitch } from "@/components/agent-skill-editor"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { type AgentPreferenceControls, MAX_PINNED_SKILLS } from "@/lib/agent-preferences"
import { type AgentSkill, agentToolsApi } from "@/lib/api/agent-tools"
import { cn } from "@/lib/utils"

interface LibraryProps extends AgentPreferenceControls {
  onDraftSkill?: () => void
  onOpenChange: (open: boolean) => void
  open: boolean
  projectId?: string
}

const filters = ["全部", "内置", "我的", "已固定", "已停用"] as const
type Filter = (typeof filters)[number]

function matchesFilter(skill: AgentSkill, filter: Filter, pinned: string[]) {
  switch (filter) {
    case "内置":
      return skill.builtIn
    case "我的":
      return !skill.builtIn
    case "已固定":
      return pinned.includes(skill.id)
    case "已停用":
      return !skill.isEnabled
    default:
      return true
  }
}

function source(skill: AgentSkill) {
  if (skill.builtIn) {
    return "内置"
  }
  return skill.projectId ? "本书" : "所有作品"
}

function policy(skill: AgentSkill) {
  if (!skill.isEnabled) {
    return "已停用"
  }
  return skill.manualOnly ? "仅手动" : "可自动选用"
}

function SkillDetails({
  preferences,
  updatePreferences,
  skill,
  onEdit,
  onBack,
}: Pick<LibraryProps, "preferences" | "updatePreferences"> & {
  skill: AgentSkill
  onEdit: () => void
  onBack: () => void
}) {
  const client = useQueryClient()
  const { skillIds } = preferences
  const pinned = skillIds.includes(skill.id)
  const full = !pinned && skillIds.length >= MAX_PINNED_SKILLS
  const unpin = () => updatePreferences({ skillIds: skillIds.filter((id) => id !== skill.id) })
  const update = useMutation({
    mutationFn: (data: { isEnabled?: boolean; manualOnly?: boolean }) =>
      agentToolsApi.updateSkill(skill.id, data),
    onSuccess: async (_, patch) => {
      if (pinned && patch.isEnabled === false) {
        unpin()
      }
      await client.invalidateQueries({ queryKey: ["agent-skills"] })
    },
  })
  const resources = skill.resourcePaths ?? []
  return (
    <section className="min-w-0 space-y-5 overflow-y-auto p-5 [overflow-wrap:anywhere] sm:p-6">
      <Button className="sm:hidden" onClick={onBack} size="sm" type="button" variant="ghost">
        <ArrowLeft />
        返回列表
      </Button>
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary">{source(skill)}</Badge>
          <span className="text-muted-foreground text-xs">{policy(skill)}</span>
          {skill.category === "imported" && (
            <span className="text-muted-foreground text-xs">已导入 {skill.fileCount} 个文件</span>
          )}
        </div>
        <h3 className="font-semibold text-xl">{skill.name}</h3>
        <p className="text-muted-foreground text-sm leading-6">{skill.description}</p>
        {Boolean(skill.triggers?.length) && (
          <p className="text-muted-foreground text-xs leading-5">
            关键词 · {skill.triggers?.join("、")}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            aria-pressed={pinned}
            disabled={!skill.isEnabled || full || update.isPending}
            onClick={() =>
              pinned ? unpin() : updatePreferences({ skillIds: [...skillIds, skill.id] })
            }
            size="sm"
            type="button"
            variant={pinned ? "secondary" : "default"}
          >
            {pinned ? <PinOff /> : <Pin />}
            {pinned ? "取消固定" : "固定使用"}
          </Button>
          {!skill.builtIn && (
            <Button
              disabled={update.isPending}
              onClick={onEdit}
              size="sm"
              type="button"
              variant="outline"
            >
              <Pencil />
              编辑
            </Button>
          )}
        </div>
        {full && (
          <p className="text-muted-foreground text-xs">
            最多固定 {MAX_PINNED_SKILLS} 个技能，请先取消一个。
          </p>
        )}
        {pinned && preferences.autoSkills && !skill.manualOnly && (
          <p className="text-muted-foreground text-xs">取消固定后，助手仍可按需选用此技能。</p>
        )}
      </div>
      {!skill.builtIn && (
        <div className="space-y-4 rounded-2xl border p-4">
          <SkillSwitch
            checked={skill.isEnabled}
            disabled={update.isPending}
            label="启用技能"
            note={skill.projectId ? "停用会取消固定。" : "修改或停用会影响所有作品。"}
            onChange={(isEnabled) => update.mutate({ isEnabled })}
          />
          <SkillSwitch
            checked={!skill.manualOnly}
            disabled={update.isPending || skill.manualOnlyLocked || !skill.isEnabled}
            label="允许自动选用"
            note={skill.manualOnlyLocked ? "技能包指定只能手动使用。" : "关闭后，需要你手动选用。"}
            onChange={(enabled) => update.mutate({ manualOnly: !enabled })}
          />
          {update.error && (
            <p className="text-destructive text-xs" role="alert">
              {update.error.message}
            </p>
          )}
        </div>
      )}
      <div className="space-y-2.5 border-t pt-4">
        <h4 className="font-medium text-sm">技能指令</h4>
        <p className="whitespace-pre-wrap rounded-2xl bg-muted/50 px-4 py-3 text-[13px] leading-6">
          {skill.instructions || "暂无指令"}
        </p>
      </div>
      {Boolean(skill.capabilities?.length) && (
        <div className="flex flex-wrap gap-1.5">
          {[...new Set(skill.capabilities)].map((item) => (
            <Badge className="max-w-full whitespace-normal" key={item} variant="outline">
              {item}
            </Badge>
          ))}
        </div>
      )}
      {resources.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer">参考资料（{resources.length}）</summary>
          <ul className="mt-2 space-y-1 text-muted-foreground text-xs">
            {resources.map((path) => (
              <li key={path}>{path}</li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}

function LibraryBody({
  catalog,
  preferences,
  updatePreferences,
  projectId,
  onDraftSkill,
}: Omit<LibraryProps, "onOpenChange" | "open">) {
  const [editor, setEditor] = useState<EditorMode>()
  const [filter, setFilter] = useState<Filter>("全部")
  const [search, setSearch] = useState("")
  const [selectedId, setSelectedId] = useState<string>()
  const [showDetails, setShowDetails] = useState(false)
  const { skillIds, autoSkills } = preferences
  const term = search.trim().toLowerCase()
  const visible = (catalog.data ?? []).filter(
    (skill) =>
      matchesFilter(skill, filter, skillIds) &&
      [
        skill.name,
        skill.description,
        source(skill),
        ...(skill.triggers ?? []),
        ...(skill.capabilities ?? []),
      ]
        .join(" ")
        .toLowerCase()
        .includes(term)
  )
  const selected = visible.find((skill) => skill.id === selectedId) ?? visible.at(0)
  const select = (id: string) => {
    setSelectedId(id)
    setShowDetails(true)
  }

  return (
    <>
      <DialogHeader className="flex-row flex-wrap items-center justify-between gap-3 border-b px-5 py-4 pr-12">
        <DialogTitle className="flex items-center gap-2">
          <LibraryBig className="size-5 text-ai" />
          技能库
        </DialogTitle>
        <DialogDescription className="sr-only">
          查看写作技能，设置自动选用和手动固定。
        </DialogDescription>
        {!editor && (
          <div className="flex flex-wrap gap-2">
            {onDraftSkill && (
              <Button onClick={onDraftSkill} size="sm" type="button" variant="outline">
                <Sparkles className="text-ai" />
                让助手编写
              </Button>
            )}
            <Button onClick={() => setEditor("import")} size="sm" type="button" variant="outline">
              <Upload />
              导入技能
            </Button>
            <Button onClick={() => setEditor("new")} size="sm" type="button">
              <Plus />
              新建技能
            </Button>
          </div>
        )}
      </DialogHeader>
      {editor ? (
        <AgentSkillEditor
          mode={editor}
          onCancel={() => setEditor(undefined)}
          onSaved={(id) => {
            setEditor(undefined)
            setSearch("")
            setFilter("全部")
            select(id)
          }}
          projectId={projectId}
        />
      ) : (
        <>
          <div className="flex items-center gap-3 border-b bg-ai-soft/50 px-5 py-3">
            <Sparkles className="hidden size-4 shrink-0 text-ai sm:block" />
            <div className="flex-1">
              <div className="flex flex-wrap items-center gap-2 font-medium text-sm">
                自动选用技能
                <span className="font-normal text-muted-foreground text-xs">
                  已固定 {skillIds.length} / {MAX_PINNED_SKILLS}
                </span>
              </div>
              <p className="mt-0.5 text-muted-foreground text-xs leading-5">
                {autoSkills ? "助手会按需选用技能。" : "助手只使用你指定的技能。"}
                {projectId ? "本书固定的技能会随每次对话发送。" : "固定的技能会随每次对话发送。"}
              </p>
            </div>
            <Switch
              aria-label="自动选用技能"
              checked={autoSkills}
              onCheckedChange={(value) => updatePreferences({ autoSkills: value })}
            />
          </div>
          <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-1 sm:grid-cols-[17rem_minmax(0,1fr)]">
            <div
              className={cn(
                "flex min-h-0 flex-col bg-muted/25 sm:flex sm:border-r",
                showDetails && selected && "hidden"
              )}
            >
              <div className="space-y-2 px-3 pt-4 pb-2">
                <div className="relative">
                  <Search className="absolute top-2.5 left-3 size-4 text-muted-foreground" />
                  <Input
                    aria-label="搜索技能"
                    className="rounded-xl bg-background pl-9"
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="搜索名称或用途"
                    type="search"
                    value={search}
                  />
                </div>
                <div className="flex flex-wrap justify-between">
                  {filters.map((item) => (
                    <button
                      aria-pressed={filter === item}
                      className="rounded-lg px-1.5 py-1.5 text-muted-foreground text-xs hover:bg-muted aria-pressed:bg-ai-soft aria-pressed:font-medium aria-pressed:text-ai"
                      key={item}
                      onClick={() => setFilter(item)}
                      type="button"
                    >
                      {item}
                    </button>
                  ))}
                </div>
              </div>
              <div className="min-h-0 flex-1 space-y-1 overflow-y-auto px-2 pb-3">
                {catalog.isLoading && (
                  <p className="p-3 text-muted-foreground text-sm">正在读取技能…</p>
                )}
                {catalog.isError && (
                  <Button onClick={() => catalog.refetch()} type="button" variant="ghost">
                    读取失败，重新加载
                  </Button>
                )}
                {catalog.isSuccess && !visible.length && (
                  <p className="p-3 text-muted-foreground text-sm">没有符合条件的技能</p>
                )}
                {visible.map((skill) => (
                  <button
                    aria-label={skill.name}
                    aria-pressed={selected?.id === skill.id}
                    className="block w-full rounded-xl border border-transparent px-3 py-2.5 text-left hover:bg-muted aria-pressed:border-primary/15 aria-pressed:bg-ai-soft"
                    key={skill.id}
                    onClick={() => select(skill.id)}
                    type="button"
                  >
                    <span className="flex items-center gap-2 font-medium text-sm">
                      <span className="truncate">{skill.name}</span>
                      {skillIds.includes(skill.id) && (
                        <Pin className="size-3.5 shrink-0 fill-current text-ai" />
                      )}
                    </span>
                    <span className="mt-1 block truncate text-muted-foreground text-xs">
                      {source(skill)} · {policy(skill)}
                    </span>
                  </button>
                ))}
              </div>
            </div>
            {selected ? (
              <div className={cn("min-w-0 flex-col sm:flex", showDetails ? "flex" : "hidden")}>
                <SkillDetails
                  key={selected.id}
                  onBack={() => setShowDetails(false)}
                  onEdit={() => setEditor(selected)}
                  preferences={preferences}
                  skill={selected}
                  updatePreferences={updatePreferences}
                />
              </div>
            ) : (
              <div className="hidden items-center justify-center text-muted-foreground text-sm sm:flex">
                选择技能以查看详情
              </div>
            )}
          </div>
        </>
      )}
    </>
  )
}

export function AgentSkillLibrary({ open, onOpenChange, ...props }: LibraryProps) {
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="flex h-[min(84dvh,43rem)] min-h-0 flex-col gap-0 overflow-hidden rounded-3xl p-0 sm:max-w-4xl">
        <LibraryBody {...props} />
      </DialogContent>
    </Dialog>
  )
}
