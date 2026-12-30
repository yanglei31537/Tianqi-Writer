import { afterEach, describe, expect, it, vi } from "vitest"
import { type ComposeEvent, composeApi } from "@/lib/api/compose"

const request = {
  projectId: "p",
  chapterId: "c",
  action: "continue",
  before: "潮水退了。",
} as const

function sse(...events: [string, unknown][]): string {
  return events.map(([name, data]) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`).join("")
}

/** A response whose body arrives in the given chunks, to exercise events split across packets. */
function streamed(chunks: string[]): Response {
  const encoder = new TextEncoder()
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk))
      }
      controller.close()
    },
  })
  return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } })
}

afterEach(() => vi.unstubAllGlobals())

describe("composeApi.stream", () => {
  it("delivers events in order, even when one is split across chunks", async () => {
    const text = sse(
      ["start", { runId: "r", model: "m", provider: "p" }],
      ["delta", { variant: 0, text: "他把簿子合上。" }],
      [
        "done",
        { runId: "r", variants: [{ text: "他把簿子合上。", wordCount: 7 }], finishReason: "stop" },
      ]
    )
    const cut = text.indexOf("簿子")
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
      streamed([text.slice(0, cut), text.slice(cut)])
    )
    vi.stubGlobal("fetch", fetchMock)

    const events: ComposeEvent[] = []
    await composeApi.stream(request, (event) => events.push(event))

    expect(events.map((event) => event.type)).toEqual(["start", "delta", "done"])
    const init = fetchMock.mock.calls[0]?.[1]
    expect(init?.headers).toMatchObject({
      "Content-Type": "application/json",
      Accept: "text/event-stream",
    })
  })

  it("fails when the stream ends without its final event", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => streamed([sse(["delta", { variant: 0, text: "他把" }])]))
    )
    await expect(composeApi.stream(request, () => undefined)).rejects.toMatchObject({
      code: "compose_interrupted",
    })
  })

  it("surfaces the server's error event", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        streamed([sse(["error", { error: "模型服务没有回应", code: "stream_error" }])])
      )
    )
    await expect(composeApi.stream(request, () => undefined)).rejects.toMatchObject({
      message: "模型服务没有回应",
      code: "stream_error",
    })
  })

  it("reports a refusal before the stream starts, such as no AI service", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({ error: "没有可用的模型", code: "no_provider" }, { status: 412 })
      )
    )
    await expect(composeApi.stream(request, () => undefined)).rejects.toMatchObject({
      status: 412,
      code: "no_provider",
    })
  })
})
