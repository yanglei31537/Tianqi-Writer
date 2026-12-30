import { GripVertical } from "lucide-react"
import { Separator } from "react-resizable-panels"
import { cn } from "@/lib/utils"

interface WorkspaceResizeHandleProps {
  /** Hides the handle together with the panel beside it. */
  hidden?: boolean
  id: string
  label: string
}

export function WorkspaceResizeHandle({ hidden = false, id, label }: WorkspaceResizeHandleProps) {
  return (
    <Separator
      aria-label={label}
      className={cn(
        "group relative z-10 w-2 bg-border/50 outline-none transition-colors hover:bg-primary/25 focus-visible:bg-primary/25 focus-visible:ring-2 focus-visible:ring-primary",
        hidden && "hidden"
      )}
      id={id}
    >
      <span className="pointer-events-none absolute top-1/2 left-1/2 flex h-10 w-4 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border bg-background text-muted-foreground opacity-0 shadow-sm transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
        <GripVertical className="h-3 w-3" />
      </span>
    </Separator>
  )
}
