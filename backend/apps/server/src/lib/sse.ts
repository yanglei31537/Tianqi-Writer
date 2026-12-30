/**
 * Parse the `data:` payloads from a Server-Sent Events response.
 * Providers are inconsistent about CRLF and about splitting a JSON payload
 * across network chunks, so parsing is deliberately line-buffered.
 */
export async function* readSseData(
  body: ReadableStream<Uint8Array>,
  options?: { signal: AbortSignal; maxSize: number; idleMs: number; allowJson?: boolean }
): AsyncGenerator<string> {
  options?.signal.throwIfAborted()
  const reader = body.getReader()
  const initial = options?.idleMs
  const decoder = new TextDecoder()
  let buffer = ""
  const jsonBody = () => options?.allowJson && buffer.trimStart().startsWith("{")
  let exhausted = false
  let timedOut = false
  const stop = () => {
    reader.cancel().catch(() => undefined)
  }
  const timerStop = () => {
    timedOut = true
    stop()
  }
  options?.signal.addEventListener("abort", stop, { once: true })

  try {
    const bound = options?.maxSize ?? Number.POSITIVE_INFINITY
    while (true) {
      const timer = idleTimer(initial, timerStop)
      const { done, value } = await reader.read().finally(() => clearTimeout(timer))
      options?.signal.throwIfAborted()
      if (timedOut) {
        throw new Error("流式响应超时。")
      }
      const chunk = decoder.decode(value, { stream: !done })
      buffer = appendSseChunk(buffer, chunk)

      // Some compatible providers ignore stream=true. Accept a bounded,
      // whole JSON object only after EOF, never a partial prefix.
      let boundary = jsonBody() ? -1 : buffer.indexOf("\n\n")
      while (boundary >= 0) {
        const event = buffer.slice(0, boundary)
        buffer = buffer.slice(boundary + 2)
        const data = readEvent(event, bound)
        if (data) {
          yield data
        }
        boundary = buffer.indexOf("\n\n")
      }

      if (buffer.length > bound) {
        throw new Error("流式数据过长。")
      }
      if (done) {
        exhausted = true
        break
      }
    }

    const trailing = jsonBody() ? buffer.trim() : readEvent(buffer, bound)
    if (trailing) {
      yield trailing
    }
  } finally {
    options?.signal.removeEventListener("abort", stop)
    if (!exhausted) {
      // A finish marker can arrive while the HTTP connection is still live.
      await reader.cancel().catch(() => undefined)
    }
    reader.releaseLock()
  }
}

function appendSseChunk(buffer: string, chunk: string) {
  const previous = buffer.endsWith("\r") && chunk.startsWith("\n") ? buffer.slice(0, -1) : buffer
  return previous + chunk.replaceAll("\r\n", "\n")
}
function idleTimer(ms: number | undefined, stop: () => void) {
  return ms ? setTimeout(stop, ms) : undefined
}
function readEvent(event: string, bound: number) {
  if (event.length > bound) {
    throw new Error("流式数据过长。")
  }
  return event
    .split("\n")
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trimStart())
    .join("\n")
}
export function openAiDelta(data: string): string {
  if (data === "[DONE]") {
    return ""
  }
  try {
    const parsed = JSON.parse(data) as {
      choices?: Array<{ delta?: { content?: string | Array<{ text?: string; type?: string }> } }>
    }
    const content = parsed.choices?.at(0)?.delta?.content
    if (typeof content === "string") {
      return content
    }
    if (Array.isArray(content)) {
      return content.map((part) => part.text ?? "").join("")
    }
  } catch {
    // Ignore provider keep-alives and malformed optional events.
  }
  return ""
}

export function openAiReasoningDelta(data: string): string {
  if (data === "[DONE]") {
    return ""
  }
  try {
    const parsed = JSON.parse(data) as {
      choices?: Array<{
        delta?: {
          reasoning?: string
          reasoning_content?: string
          reasoning_text?: string
          reasoning_details?: Array<{
            summary?: string
            text?: string
            type?: string
          }>
        }
      }>
    }
    const delta = parsed.choices?.at(0)?.delta
    const direct = delta?.reasoning ?? delta?.reasoning_content ?? delta?.reasoning_text
    if (typeof direct === "string") {
      return direct
    }
    return (delta?.reasoning_details ?? []).map((item) => item.text ?? item.summary ?? "").join("")
  } catch {
    return ""
  }
}

export function openAiFinishReason(data: string): string | undefined {
  if (data === "[DONE]") {
    return
  }
  try {
    const parsed = JSON.parse(data) as {
      choices?: Array<{ finish_reason?: string | null }>
    }
    return parsed.choices?.at(0)?.finish_reason ?? undefined
  } catch {
    return
  }
}

export function anthropicDelta(data: string): string {
  try {
    const parsed = JSON.parse(data) as {
      delta?: { text?: string; type?: string }
      type?: string
    }
    if (parsed.type === "content_block_delta" && parsed.delta?.type === "text_delta") {
      return parsed.delta.text ?? ""
    }
  } catch {
    // Ignore provider keep-alives and malformed optional events.
  }
  return ""
}

export function anthropicThinkingDelta(data: string): string {
  try {
    const parsed = JSON.parse(data) as {
      delta?: { thinking?: string; type?: string }
      type?: string
    }
    if (parsed.type === "content_block_delta" && parsed.delta?.type === "thinking_delta") {
      return parsed.delta.thinking ?? ""
    }
  } catch {
    // Some models omit visible summaries even when reasoning is enabled.
  }
  return ""
}

export function anthropicStopReason(data: string): string | undefined {
  try {
    const parsed = JSON.parse(data) as {
      delta?: { stop_reason?: string | null }
      type?: string
    }
    if (parsed.type === "message_delta") {
      return parsed.delta?.stop_reason ?? undefined
    }
  } catch {
    // Ignore provider keep-alives and malformed optional events.
  }
  return
}

export function anthropicMessageStopped(data: string): boolean {
  try {
    return (JSON.parse(data) as { type?: string }).type === "message_stop"
  } catch {
    return false
  }
}
