import { ApiError, apiCall, apiFetch } from "./base"

export type WritingWorkflowStage = "planning" | "drafting" | "reviewing" | "revising"

export interface WritingWorkflowRun {
  createdAt: string
  currentStage: WritingWorkflowStage | "completed"
  draft: string | null
  error: string | null
  id: string
  model: string | null
  plan: string | null
  projectId: string
  provider: string | null
  request: string
  review: string | null
  revision: string | null
  status: "running" | "completed" | "failed"
  updatedAt: string
  userId: string
}

export type WritingWorkflowEvent =
  | {
      content?: string
      label: string
      runId: string
      stage: WritingWorkflowStage
      status: "running" | "completed"
      type: "stage"
    }
  | {
      draft: string
      model: string | null
      plan: string
      provider: string
      review: string
      revision: string
      runId: string
      type: "done"
    }

function parseEvent(block: string): { data: string; event: string } | null {
  let event = "message"
  const data: string[] = []
  for (const line of block.split("\n")) {
    if (line.startsWith("event:")) {
      event = line.slice(6).trim()
    }
    if (line.startsWith("data:")) {
      data.push(line.slice(5).trimStart())
    }
  }
  return data.length > 0 ? { event, data: data.join("\n") } : null
}

export const writingWorkflowApi = {
  async list(projectId: string): Promise<WritingWorkflowRun[]> {
    const result = (await apiCall(`/api/projects/${projectId}/writing-workflows`)) as {
      runs: WritingWorkflowRun[]
    }
    return result.runs
  },

  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: SSE framing and four workflow event variants share one reader loop.
  async run(
    projectId: string,
    data: { editorContext?: string; request: string },
    onEvent: (event: WritingWorkflowEvent) => void
  ): Promise<void> {
    const response = await apiFetch(`/api/projects/${projectId}/writing-workflows/stream`, {
      method: "POST",
      body: JSON.stringify(data),
      headers: { Accept: "text/event-stream" },
    })
    if (!response.ok) {
      let message = `写作工作流启动失败（${response.status}）`
      let code: string | null = null
      try {
        const body = (await response.json()) as { code?: string; error?: string }
        message = body.error || message
        code = body.code ?? null
      } catch {
        // Keep the status-based fallback.
      }
      throw new ApiError(message, response.status, code)
    }
    if (!response.body) {
      throw new Error("浏览器无法读取工作流进度")
    }

    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ""
    while (true) {
      const { done, value } = await reader.read()
      buffer += decoder.decode(value, { stream: !done }).replaceAll("\r\n", "\n")
      let boundary = buffer.indexOf("\n\n")
      while (boundary >= 0) {
        const event = parseEvent(buffer.slice(0, boundary))
        buffer = buffer.slice(boundary + 2)
        if (event) {
          const payload = JSON.parse(event.data) as Record<string, unknown>
          if (event.event === "error") {
            throw new ApiError(
              typeof payload.error === "string" ? payload.error : "写作工作流中断",
              502,
              typeof payload.code === "string" ? payload.code : null
            )
          }
          if (event.event === "stage") {
            onEvent({
              type: "stage",
              runId: String(payload.runId),
              stage: payload.stage as WritingWorkflowStage,
              label: String(payload.label),
              status: payload.status as "running" | "completed",
              content: typeof payload.content === "string" ? payload.content : undefined,
            })
          } else if (event.event === "done") {
            onEvent({
              type: "done",
              runId: String(payload.runId),
              plan: String(payload.plan),
              draft: String(payload.draft),
              review: String(payload.review),
              revision: String(payload.revision),
              provider: String(payload.provider),
              model: typeof payload.model === "string" ? payload.model : null,
            })
          }
        }
        boundary = buffer.indexOf("\n\n")
      }
      if (done) {
        break
      }
    }
  },
}
