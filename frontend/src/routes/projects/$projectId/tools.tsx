import { createFileRoute, Link } from "@tanstack/react-router"
import {
  BarChart3,
  FileSearch,
  LibraryBig,
  ListTree,
  type LucideIcon,
  Sparkles,
  WandSparkles,
} from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"
import type { AiModelSelection } from "@/components/ai-model-select"
import { NamingToolDialog } from "@/components/naming-tool-dialog"
import { OutlineTemplateDialog } from "@/components/outline-template-dialog"

export const Route = createFileRoute("/projects/$projectId/tools")({
  component: ToolsPage,
})

const CARD_CLASS =
  "flex flex-col gap-2 rounded-3xl bg-muted p-6 text-left transition-colors hover:bg-accent"

function ToolCard({ icon: Icon, name, note }: { icon: LucideIcon; name: string; note: string }) {
  return (
    <>
      <Icon className="h-6 w-6 text-primary" />
      <span className="font-semibold text-lg">{name}</span>
      <span className="text-muted-foreground text-sm leading-6">{note}</span>
    </>
  )
}

function ToolsPage() {
  const { projectId } = Route.useParams()
  const [namingOpen, setNamingOpen] = useState(false)
  const [outlineOpen, setOutlineOpen] = useState(false)
  const [model, setModel] = useState<AiModelSelection | null>(null)

  const copyName = async (name: string) => {
    try {
      await navigator.clipboard.writeText(name)
      toast.success(`已复制“${name}”`)
    } catch {
      toast.info(`选中的名字：${name}`)
    }
    setNamingOpen(false)
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex max-w-4xl flex-col gap-6 px-8 py-10">
        <header>
          <h1 className="font-bold text-3xl tracking-tight">工具</h1>
          <p className="mt-1 text-muted-foreground">
            写作之外，帮你搭结构、存素材、学文风、找名字。
          </p>
        </header>
        <div className="grid gap-4 sm:grid-cols-2">
          <button className={CARD_CLASS} onClick={() => setOutlineOpen(true)} type="button">
            <ToolCard
              icon={ListTree}
              name="大纲模板"
              note="三幕式、起承转合、黄金三章……选一种结构，AI 帮你排出分章大纲。"
            />
          </button>
          <Link className={CARD_CLASS} params={{ projectId }} to="/projects/$projectId/materials">
            <ToolCard
              icon={LibraryBig}
              name="素材库"
              note="查到的资料、想到的桥段都放这里，Agent 写作时会来翻。"
            />
          </Link>
          <Link className={CARD_CLASS} params={{ projectId }} to="/projects/$projectId/distill">
            <ToolCard
              icon={WandSparkles}
              name="风格蒸馏"
              note="给它一本书，它学会这种文风，以后写作时可以直接用。"
            />
          </Link>
          <Link className={CARD_CLASS} params={{ projectId }} to="/projects/$projectId/decompose">
            <ToolCard
              icon={FileSearch}
              name="小说拆解"
              note="把一本书拆开看：每章讲了什么、节奏怎么走、钩子埋在哪。"
            />
          </Link>
          <button className={CARD_CLASS} onClick={() => setNamingOpen(true)} type="button">
            <ToolCard
              icon={Sparkles}
              name="起名"
              note="人名、地名、门派、功法都行，每次给十二个。"
            />
          </button>
          <Link className={CARD_CLASS} params={{ projectId }} to="/projects/$projectId/rankings">
            <ToolCard icon={BarChart3} name="网文扫榜" note="看看现在什么题材受欢迎。" />
          </Link>
        </div>
      </div>
      <OutlineTemplateDialog
        onOpenChange={setOutlineOpen}
        open={outlineOpen}
        projectId={projectId}
      />
      <NamingToolDialog
        model={model}
        onModelChange={setModel}
        onOpenChange={setNamingOpen}
        onUseName={copyName}
        open={namingOpen}
        projectId={projectId}
      />
    </div>
  )
}
