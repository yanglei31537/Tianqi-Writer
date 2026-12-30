import { useQueryClient } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { useCallback } from "react"
import { AIChatContent } from "@/components/ai-chat-content"

export const Route = createFileRoute("/projects/$projectId/agent")({
  component: AgentPage,
})

/** The Agent on its own page: long tasks, their steps, and what they changed. */
function AgentPage() {
  const { projectId } = Route.useParams()
  const queryClient = useQueryClient()

  const refreshProject = useCallback(async () => {
    await Promise.all(
      ["project", "chapters", "project-documents", "chapter-content", "project-document"].map(
        (key) => queryClient.invalidateQueries({ queryKey: [key, projectId] })
      )
    )
  }, [projectId, queryClient])

  return (
    <div className="h-full min-w-0">
      <AIChatContent onProjectMutations={refreshProject} projectId={projectId} workspaceMode />
    </div>
  )
}
