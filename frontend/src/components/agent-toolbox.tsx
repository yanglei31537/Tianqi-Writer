import { useQuery } from "@tanstack/react-query"
import {
  BookOpen,
  BookText,
  ChartNoAxesColumn,
  FileCheck2,
  FileClock,
  FileText,
  FolderOpen,
  Globe2,
  LibraryBig,
  Lightbulb,
  Map as MapIcon,
  NotebookText,
  ScrollText,
  Search,
  Shapes,
  Users,
  Wrench,
} from "lucide-react"
import { useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { type AgentWriteMode, aiApi } from "@/lib/api/ai"

interface ToolboxProps {
  disabled?: boolean
  mode: AgentWriteMode
  onPrepare: (text: string) => void
  onRun: (text: string) => void
  web: boolean
}
const quick = [
  { label: "书中目录", icon: FolderOpen, command: "/目录" },
  { label: "人物和别名", icon: Users, command: "/人物" },
  { label: "章节细纲", icon: BookText, command: "/细纲" },
  { label: "素材库", icon: LibraryBig, command: "/素材" },
  { label: "记忆", icon: BookOpen, command: "/记忆" },
  { label: "字数统计", icon: ChartNoAxesColumn, command: "/统计" },
  { label: "搜索全书", icon: Search, command: "/搜索 ", input: true },
  { label: "查看版本", icon: FileClock, command: "/版本 ", input: true },
  { label: "检查章节", icon: FileCheck2, command: "/检查 ", input: true },
  { label: "地点", icon: MapIcon, command: "/地点" },
  { label: "构思", icon: Shapes, command: "/构思" },
  { label: "大纲模板", icon: ScrollText, command: "/模板" },
  { label: "阅读原文", icon: FileText, command: "/阅读 ", input: true },
  { label: "世界观", icon: Globe2, command: "/世界观" },
  { label: "写作技能", icon: Lightbulb, command: "/技能" },
  { label: "全部设定", icon: NotebookText, command: "/设定" },
]
const examples: Record<string, string> = {
  file_list: "按顺序列出最近五章，说明剧情推进到哪里了。",
  file_read: "读一下第一章，帮我梳理出场人物和场景。",
  story_search: "找出全书中提到这件事的段落，列出章节和原句。",
  story_lookup: "核对人物设定、别名和最近三章，找出前后矛盾的地方。",
  chapter_check: "检查第一章的重复段落、人物别名和词库命中，按原文说明理由。",
  writing_guide: "查一下三幕式大纲模板，把当前剧情按三个阶段整理给我看。",
  skill_save:
    "帮我编写一个「对白检查」技能，保存到本书技能库。检查人物口吻、称呼和重复，将原句和修改建议并排列出。",
  skill_view: "查看适合润色对话的写作技能，告诉我具体会怎样用在第一章。",
  version_read: "把第一章与上一次保存的版本对照，列出关键变化，先不要修改。",
  file_patch: "只改第一章中的一句话，其他内容和格式保留。把“原句”改成“新句”。",
  file_write: "读最后一章和细纲，再续写下一场戏。只追加新段落。",
  file_format: "把第一章的第一段加粗并居中，保留原文，其余段落不动。",
  workspace_rename: "把第一章改名为“潮水来信”，保留正文。",
  book_update: "参考前三章，更新本书简介，控制在一百字以内，不透露结局。",
  chapter_reorder: "把第三章移到第二章的位置，保留每章的标题和正文。",
  material_save:
    "在素材库里新增一条“海边声音”，内容是“雾笛响了两声，远处传来铁链碰撞声”，加上“场景”标签。",
  story_add: "读第一章，为出场人物建立设定卡，跳过已经登记的人物。",
  story_edit: "根据第一章，给主角的设定卡补上文中用过的别名，保留已有别名。",
  memory_save: "把第一章中主角许下的承诺记入故事记忆，并附上原句。",
  plot_save: "根据前两章新增一条情节线，记下主角第一次遇到的阻碍和下一步打算。",
  canvas_edit: "在构思画布上新增一个节点“重逢”，写下两人在码头相遇的场景。",
  canvas_link: "在构思画布上，从已有的“失约”节点连到“重逢”节点，标明故事的先后顺序。",
  writing_workflow: "按第一章的细纲起草这一章，先把草稿给我看。",
  ask_user: "先和我确认主人公的核心冲突和视角，再一起构思开场。",
  web_search: "搜索公开资料核实故事发生地的历史背景，附上出处。",
}
const modes = { read: "只读", auto: "自动写入", review: "先审阅" }
export function AgentToolbox({ disabled, mode, web, onRun, onPrepare }: ToolboxProps) {
  const [open, setOpen] = useState(false)
  const [action, setAction] = useState<(typeof quick)[number]>()
  const [query, setQuery] = useState("")
  const [filter, setFilter] = useState("")
  const queryRef = useRef<HTMLInputElement>(null)
  const close = () => {
    setOpen(false)
    setAction(undefined)
    setQuery("")
    setFilter("")
  }
  const execute = () => {
    if (action && query.trim()) {
      close()
      onRun(action.command + query.trim())
    }
  }
  const tools = useQuery({
    queryKey: ["agent-tools", mode, web],
    queryFn: () => aiApi.tools(mode, web),
    enabled: open,
    staleTime: 60_000,
  })
  const keyword = filter.trim().toLowerCase()
  const commands = quick.filter((item) => (item.label + item.command).includes(keyword))
  const matches = tools.data?.filter((tool) =>
    [tool.name, tool.title, tool.description, examples[tool.name]]
      .join(" ")
      .toLowerCase()
      .includes(keyword)
  )
  return (
    <Dialog onOpenChange={(value) => (value ? setOpen(true) : close())} open={open}>
      <DialogTrigger asChild>
        <Button
          className="h-7 gap-1 text-xs shadow-none has-[>svg]:px-2"
          disabled={disabled}
          size="sm"
          title="书内工具"
          type="button"
          variant="ghost"
        >
          <Wrench className="size-3.5" />
          工具
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[88dvh] gap-4 overflow-y-auto rounded-3xl sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>书内工具</DialogTitle>
          <DialogDescription>
            下方的书内查询无需模型。点击示例可把写作任务填入对话框。
          </DialogDescription>
        </DialogHeader>
        <label className="flex h-9 items-center gap-2 rounded-xl border bg-background px-3 focus-within:ring-2 focus-within:ring-ring">
          <Search className="size-4 shrink-0 text-muted-foreground" />
          <input
            aria-label="搜索工具和示例"
            className="min-w-0 flex-1 bg-transparent text-sm outline-none"
            onChange={(event) => {
              setFilter(event.target.value)
              setAction(undefined)
            }}
            placeholder="搜索工具和示例，如改名、画布、格式"
            type="search"
            value={filter}
          />
        </label>
        <div className="grid grid-cols-2 gap-2 empty:hidden sm:grid-cols-4">
          {commands.map((item) => (
            <button
              aria-pressed={item.input ? action === item : undefined}
              className="flex items-center gap-2 rounded-xl bg-muted/60 px-3 py-2.5 text-left text-[13px] transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-ai-soft aria-pressed:text-ai"
              key={item.command}
              onClick={() => {
                if (item.input) {
                  setAction(item)
                  requestAnimationFrame(() => queryRef.current?.focus())
                } else {
                  close()
                  onRun(item.command)
                }
              }}
              type="button"
            >
              <item.icon className="size-4 shrink-0 text-ai" />
              {item.label}
            </button>
          ))}
        </div>
        {action && (
          <div className="flex items-center gap-2">
            <input
              aria-label={`${action.label}查询条件`}
              className="h-9 min-w-0 flex-1 rounded-xl border bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-ring"
              maxLength={action.command === "/搜索 " ? 300 : 240}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  execute()
                }
              }}
              placeholder={
                action.command === "/搜索 "
                  ? "输入要找的文字，例如 灯塔"
                  : "输入章节名或章号，例如 第一章"
              }
              ref={queryRef}
              value={query}
            />
            <Button disabled={!query.trim()} onClick={execute} type="button">
              查询
            </Button>
          </div>
        )}
        <section>
          <div className="mb-1.5 flex items-baseline justify-between gap-2">
            <h3 className="font-medium text-sm">助手可用工具</h3>
            <span className="text-muted-foreground text-xs">
              {modes[mode]} · {web ? "可联网" : "不联网"}
            </span>
          </div>
          {tools.isError && <p className="text-destructive text-sm">工具清单暂时没有载入。</p>}
          {tools.isLoading && <p className="text-muted-foreground text-xs">正在读取工具清单…</p>}
          {matches?.length === 0 && (
            <p className="text-muted-foreground text-xs" role="status">
              当前模式下没有匹配的助手工具。
            </p>
          )}
          <div className="grid gap-x-6 sm:grid-cols-2">
            {matches?.map((tool) => (
              <button
                className="group flex w-full items-start justify-between gap-2 border-t py-3 text-left hover:text-ai"
                key={tool.name}
                onClick={() => {
                  close()
                  onPrepare(examples[tool.name] ?? tool.title)
                }}
                type="button"
              >
                <span className="block w-full">
                  <span className="flex items-center justify-between gap-2 font-medium text-sm">
                    <span>{tool.title}</span>
                    <span className="shrink-0 text-ai text-xs group-hover:underline">填入示例</span>
                  </span>
                  <span className="mt-0.5 block text-muted-foreground text-xs leading-5">
                    {examples[tool.name] ?? tool.description}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </section>
      </DialogContent>
    </Dialog>
  )
}
