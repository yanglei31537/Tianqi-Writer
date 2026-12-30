/**
 * In-manuscript AI: continue, rewrite, expand, condense, or write from a beat.
 *
 * The server only streams suggested prose. Nothing is saved until the author
 * adopts a draft, which then goes through the editor's normal save path.
 */
import { decodeSseEvent, localServiceError, responseError } from "./ai"
import { ApiError, apiFetch } from "./base"

export type ComposeAction =
  | "continue"
  | "draft_beat"
  | "rewrite"
  | "expand"
  | "condense"
  | "humanize"
  | "custom"
export type ComposeLength = "short" | "medium" | "long"

export interface ComposeRequest {
  action: ComposeAction
  after?: string
  beatId?: string
  before: string
  chapterId: string
  instruction?: string
  length?: ComposeLength
  model?: string
  projectId: string
  providerId?: string
  selection?: string
  variants?: 1 | 2 | 3
}

export interface ComposeContextItem {
  id: string
  kind: "character" | "location" | "lore" | "fact" | "chapter_summary" | "passage" | string
  title: string
}

export interface ComposeVariant {
  text: string
  wordCount: number
}

export type ComposeEvent =
  | { type: "start"; runId: string; model: string; provider: string }
  | { type: "context"; items: ComposeContextItem[] }
  | { type: "delta"; variant: number; text: string }
  | { type: "done"; variants: ComposeVariant[]; finishReason: string }

function toEvent(name: string, payload: Record<string, unknown>): ComposeEvent | null {
  if (name === "start") {
    return {
      type: "start",
      runId: String(payload.runId ?? ""),
      model: String(payload.model ?? ""),
      provider: String(payload.provider ?? ""),
    }
  }
  if (name === "context") {
    return {
      type: "context",
      items: Array.isArray(payload.items) ? (payload.items as ComposeContextItem[]) : [],
    }
  }
  if (name === "delta") {
    return {
      type: "delta",
      variant: typeof payload.variant === "number" ? payload.variant : 0,
      text: String(payload.text ?? ""),
    }
  }
  if (name === "done") {
    return {
      type: "done",
      variants: Array.isArray(payload.variants) ? (payload.variants as ComposeVariant[]) : [],
      finishReason: String(payload.finishReason ?? ""),
    }
  }
  return null
}

/** Hands one event to the caller; returns true for the final event. Throws on a server error event. */
function deliver(
  block: { data: string; event: string },
  onEvent: (event: ComposeEvent) => void
): boolean {
  const payload = JSON.parse(block.data) as Record<string, unknown>
  if (block.event === "error") {
    throw new ApiError(
      typeof payload.error === "string" ? payload.error : "AI 没有写完，请重试",
      502,
      typeof payload.code === "string" ? payload.code : "compose_failed"
    )
  }
  const event = toEvent(block.event, payload)
  if (event) {
    onEvent(event)
  }
  return event?.type === "done"
}

function unfinishedDraftError(): ApiError {
  return new ApiError("AI 写到一半连接断了，这一稿没有保留，请重试", 0, "compose_interrupted")
}

/** Yields each complete server-sent event; an event may arrive split across network chunks. */
async function* readSseBlocks(
  body: ReadableStream<Uint8Array>
): AsyncGenerator<{ data: string; event: string }> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""
  try {
    while (true) {
      const { done, value } = await reader.read()
      buffer += decoder.decode(value, { stream: !done }).replaceAll("\r\n", "\n")
      let boundary = buffer.indexOf("\n\n")
      while (boundary >= 0) {
        const block = decodeSseEvent(buffer.slice(0, boundary))
        buffer = buffer.slice(boundary + 2)
        if (block) {
          yield block
        }
        boundary = buffer.indexOf("\n\n")
      }
      if (done) {
        return
      }
    }
  } finally {
    reader.releaseLock()
  }
}

export const composeApi = {
  /**
   * Streams a compose run. Rejects with an ApiError when the request is refused
   * or the stream breaks; rejects with an AbortError when `signal` is aborted.
   */
  async stream(
    request: ComposeRequest,
    onEvent: (event: ComposeEvent) => void,
    signal?: AbortSignal
  ): Promise<void> {
    let response: Response
    try {
      response = await apiFetch("/api/ai/compose/stream", {
        method: "POST",
        body: JSON.stringify(request),
        headers: { Accept: "text/event-stream" },
        signal,
      })
    } catch (error) {
      if (signal?.aborted) {
        throw error
      }
      throw localServiceError()
    }
    if (!response.ok) {
      throw await responseError(response)
    }
    if (!response.body) {
      throw new Error("浏览器无法读取流式响应")
    }

    let finished = false
    try {
      for await (const block of readSseBlocks(response.body)) {
        finished = deliver(block, onEvent) || finished
      }
      // A stream that simply ends without its final event was cut off part-way.
      if (!finished) {
        throw unfinishedDraftError()
      }
    } catch (error) {
      if (error instanceof ApiError || signal?.aborted) {
        throw error
      }
      throw unfinishedDraftError()
    }
  },
}
