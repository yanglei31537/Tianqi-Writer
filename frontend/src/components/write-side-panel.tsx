import { type ReactNode, useState } from "react"
import { BeatsPanel } from "@/components/beats-panel"
import { CheckPanel } from "@/components/check-panel"
import { ReferencePanel } from "@/components/reference-panel"
import type { Beat } from "@/lib/api/beats"
import { cn } from "@/lib/utils"

interface WriteSidePanelProps {
  /** The Agent chat. It stays mounted while another tab shows so a running task is not interrupted. */
  agent: ReactNode
  /** The chapter open in the editor, or null when a project document is open instead. */
  chapterId: string | null
  chapterTitle?: string
  onWriteBeat: (beat: Beat) => void
  projectId: string
  /** True while the editor has text that is not saved yet. */
  unsaved: boolean
}

const TABS = [
  { id: "agent", name: "Agent" },
  { id: "beats", name: "细纲" },
  { id: "check", name: "检查" },
  { id: "reference", name: "参考" },
] as const

type TabId = (typeof TABS)[number]["id"]

/** The right-hand column of the writing page: the Agent, and this chapter's beats. */
export function WriteSidePanel({
  agent,
  chapterId,
  chapterTitle,
  onWriteBeat,
  projectId,
  unsaved,
}: WriteSidePanelProps) {
  const [tab, setTab] = useState<TabId>("agent")

  return (
    <section className="flex h-full min-w-0 flex-col" data-tour="agent-workspace">
      <div className="flex shrink-0 justify-center border-b px-3 py-2">
        <div className="flex rounded-full bg-muted p-0.5" role="tablist">
          {TABS.map((item) => (
            <button
              aria-selected={tab === item.id}
              className={cn(
                "h-7 rounded-full px-3.5 text-xs",
                tab === item.id && "bg-background font-medium shadow-sm"
              )}
              key={item.id}
              onClick={() => setTab(item.id)}
              role="tab"
              type="button"
            >
              {item.name}
            </button>
          ))}
        </div>
      </div>
      <div className={cn("min-h-0 flex-1", tab !== "agent" && "hidden")}>{agent}</div>
      {tab === "beats" && (
        <div className="min-h-0 flex-1">
          <BeatsPanel
            chapterId={chapterId}
            chapterTitle={chapterTitle}
            onWriteBeat={onWriteBeat}
            projectId={projectId}
          />
        </div>
      )}
      {tab === "check" && (
        <div className="min-h-0 flex-1">
          <CheckPanel chapterId={chapterId} projectId={projectId} unsaved={unsaved} />
        </div>
      )}
      {tab === "reference" && (
        <div className="min-h-0 flex-1">
          <ReferencePanel chapterId={chapterId} projectId={projectId} />
        </div>
      )}
    </section>
  )
}
