import { describe, expect, it } from "vitest"
import {
  anthropicDelta,
  anthropicMessageStopped,
  anthropicStopReason,
  anthropicThinkingDelta,
  openAiDelta,
  openAiFinishReason,
  openAiReasoningDelta,
  readSseData,
} from "./sse"

function streamOf(...chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder()
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk))
      }
      controller.close()
    },
  })
}

describe("readSseData", () => {
  it("handles CRLF delimiters split between the carriage return and newline", async () => {
    const input = streamOf("data: 甲\r", "\n\r", "\ndata: 乙\r", "\n\r", "\n")
    const values: string[] = []
    for await (const item of readSseData(input)) {
      values.push(item)
    }
    expect(values).toEqual(["甲", "乙"])
  })

  it("cancels a live upstream body when the consumer finishes early", async () => {
    let cancelled = false
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("data: [DONE]\n\n"))
      },
      cancel() {
        cancelled = true
      },
    })
    for await (const message of readSseData(stream)) {
      if (message === "[DONE]") {
        break
      }
    }
    expect(cancelled).toBe(true)
  })

  it("preserves events split across transport chunks", async () => {
    const values: string[] = []
    for await (const value of readSseData(
      streamOf('data: {"one":', "1}\r\n\r\n", "data: [DONE]\n\n")
    )) {
      values.push(value)
    }
    expect(values).toEqual(['{"one":1}', "[DONE]"])
  })
})

describe("provider deltas", () => {
  it("extracts OpenAI-compatible text", () => {
    expect(openAiDelta('{"choices":[{"delta":{"content":"你好"}}]}')).toBe("你好")
    expect(openAiDelta("[DONE]")).toBe("")
  })

  it("extracts Anthropic text deltas", () => {
    expect(
      anthropicDelta('{"type":"content_block_delta","delta":{"type":"text_delta","text":"世界"}}')
    ).toBe("世界")
  })

  it("extracts provider reasoning summaries separately from final text", () => {
    expect(openAiReasoningDelta('{"choices":[{"delta":{"reasoning_content":"先核对设定"}}]}')).toBe(
      "先核对设定"
    )
    expect(
      anthropicThinkingDelta(
        '{"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"分析人物动机"}}'
      )
    ).toBe("分析人物动机")
  })

  it("detects normal and length-limited provider endings", () => {
    expect(openAiFinishReason('{"choices":[{"finish_reason":"length"}]}')).toBe("length")
    expect(
      anthropicStopReason('{"type":"message_delta","delta":{"stop_reason":"max_tokens"}}')
    ).toBe("max_tokens")
    expect(anthropicMessageStopped('{"type":"message_stop"}')).toBe(true)
  })
})
