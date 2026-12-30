import { MessageSquare, WandSparkles } from "lucide-react"
import { useState } from "react"
import { AIChatContent } from "@/components/ai-chat-content"
import { AIWorkflowContent } from "@/components/ai-workflow-content"
import { Button } from "@/components/ui/button"

interface AIAssistantContentProps {
  onInsertText?: (text: string) => void
  projectId: string
}

export function AIAssistantContent({ projectId, onInsertText }: AIAssistantContentProps) {
  const [mode, setMode] = useState<"chat" | "workflow">("chat")
  return (
    <div className="flex h-full flex-col">
      <div className="grid grid-cols-2 gap-1 border-b p-2">
        <Button
          onClick={() => setMode("chat")}
          size="sm"
          variant={mode === "chat" ? "secondary" : "ghost"}
        >
          <MessageSquare className="h-4 w-4" /> 对话
        </Button>
        <Button
          onClick={() => setMode("workflow")}
          size="sm"
          variant={mode === "workflow" ? "secondary" : "ghost"}
        >
          <WandSparkles className="h-4 w-4" /> 写作循环
        </Button>
      </div>
      <div className="min-h-0 flex-1">
        {mode === "chat" ? (
          <AIChatContent onInsertText={onInsertText} projectId={projectId} />
        ) : (
          <AIWorkflowContent onInsertText={onInsertText} projectId={projectId} />
        )}
      </div>
    </div>
  )
}
