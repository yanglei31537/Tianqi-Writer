import { afterEach, describe, expect, it, vi } from "vitest"
import { type AiStreamEvent, aiApi } from "@/lib/api/ai"

const request = { projectId: "fiction", message: "帮我核对第一章" }
const delta = { text: "桥上的灯亮了。" }
const change = {
  messageId: "a1",
  mutations: [{ kind: "chapter", id: "c", path: "第一章", revisionId: "r" }],
}
const finished = { ...change, message: "已保存。", status: "completed" }
const event = (name: string, data: unknown) =>
  `event: ${name}\r\ndata: ${JSON.stringify(data)}\r\n\r\n`
function fake(data: string, stride = 6, closed = true) {
  const bytes = new TextEncoder().encode(data)
  const cancelled = vi.fn()
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      for (let i = 0; i < bytes.length; i += stride) {
        c.enqueue(bytes.slice(i, i + stride))
      }
      if (closed) {
        c.close()
      }
    },
    cancel: cancelled,
  })
  const fetchMock = vi.fn((_url: string, _init: RequestInit) =>
    Promise.resolve(new Response(stream))
  )
  vi.stubGlobal("fetch", fetchMock)
  return { cancelled, fetchMock }
}
afterEach(() => vi.unstubAllGlobals())
describe("writing assistant stream", () => {
  it("keeps public text after a closed thinking block in a final snapshot", async () => {
    const message = "潮水<think>内部推理</think>涨了。"
    fake(event("done", { ...finished, message }), 2)
    const ev: AiStreamEvent[] = []
    await aiApi.streamChat(request, (x) => ev.push(x))
    expect(ev).toMatchObject([{ type: "done", message: "潮水涨了。" }])
  })
  it.each([
    "[[TOOL_CALLS]]",
    "<tool_call>",
    "<THINK>",
    "<function=read>",
  ])("does not display split internal marker %s or discard the visible prefix", async (marker) => {
    const frames = [...marker].map((text) => event("delta", { text })).join("")
    const raw = `${delta.text}${marker}内部字段`
    fake(
      event("delta", delta) +
        frames +
        event("delta", { text: "内部字段" }) +
        event("replace", { text: raw }) +
        event("done", { ...finished, message: raw }),
      3
    )
    const ev: AiStreamEvent[] = []
    await aiApi.streamChat(request, (x) => ev.push(x))
    expect(ev).toMatchObject([
      { type: "delta", ...delta },
      { type: "replace", ...delta },
      { type: "done", message: delta.text },
    ])
  })
  it("keeps ordinary brackets and comparisons when the next delta resolves them", async () => {
    const text = "她在[便签]上写道，1 < 2。"
    const frames = [...text].map((part) => event("delta", { text: part })).join("")
    fake(frames + event("done", { ...finished, message: text }), 5)
    let prose = ""
    await aiApi.streamChat(request, (part) => {
      if (part.type === "delta") {
        prose += part.text
      }
    })
    expect(prose).toBe(text)
  })
  it("decodes single-byte fragments including a split CRLF and preserves the live receipt before completion", async () => {
    const ev: AiStreamEvent[] = []
    const first = { sessionId: "s1", messageId: "a1", model: "fixture", provider: "local" }
    fake(
      event("session", first) +
        event("delta", delta) +
        event("changes", change) +
        event("done", finished),
      1
    )
    await aiApi.streamChat(request, (x) => ev.push(x))
    expect(ev).toMatchObject([
      { type: "session", ...first },
      { type: "delta", ...delta },
      { type: "changes", ...change },
      { type: "done", ...finished },
    ])
  })
  it("retains a change receipt if transport fails and refuses a false success when done is missing", async () => {
    const ev: AiStreamEvent[] = []
    fake(event("changes", change), 1024)
    await expect(aiApi.streamChat(request, (x) => ev.push(x))).rejects.toMatchObject({
      code: "stream_connection_interrupted",
    })
    expect(ev).toMatchObject([{ type: "changes", ...change }])
  })
  it("does not discard a complete final event lacking a trailing blank line", async () => {
    const ev: AiStreamEvent[] = []
    fake(event("done", finished).trimEnd(), 256)
    await aiApi.streamChat(request, (x) => ev.push(x))
    expect(ev).toMatchObject([{ type: "done", ...finished }])
  })
  it("surfaces a final error receipt even when the interruption occurs before a changes event", async () => {
    const ev: AiStreamEvent[] = []
    fake(event("error", { ...change, error: "模型暂停了。" }), 1024)
    await expect(aiApi.streamChat(request, (x) => ev.push(x))).rejects.toMatchObject({
      code: "upstream_stream_interrupted",
      message: "模型暂停了。",
    })
    expect(ev).toMatchObject([{ type: "changes", ...change }])
  })
  it("keeps the final error snapshot even if the preceding replace frame is missing", async () => {
    const ev: AiStreamEvent[] = []
    const message = "船已靠岸。\n\n【本轮中断】模型暂停了。"
    fake(event("error", { ...change, error: "模型暂停了。", message }), 2)
    await expect(aiApi.streamChat(request, (x) => ev.push(x))).rejects.toMatchObject({
      code: "upstream_stream_interrupted",
    })
    expect(ev).toMatchObject([
      { type: "replace", text: message },
      { type: "changes", ...change },
    ])
  })
  it("stops at the first done frame and skips unexpected content afterwards", async () => {
    const ev: AiStreamEvent[] = []
    fake(event("done", finished) + event("delta", { text: "多余的内容" }), 1024)
    await aiApi.streamChat(request, (x) => ev.push(x))
    expect(ev).toMatchObject([{ type: "done", ...finished }])
  })
  it("honors an abort before reading or sending a request", async () => {
    const ac = new AbortController()
    ac.abort()
    const { fetchMock } = fake(event("done", finished), 1024)
    await expect(aiApi.streamChat(request, vi.fn(), ac.signal)).rejects.toMatchObject({
      name: "AbortError",
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it("cancels the reader while streaming and never emits a later completion", async () => {
    const ac = new AbortController()
    const ev: AiStreamEvent[] = []
    const { cancelled, fetchMock } = fake(
      event("delta", delta) + event("done", finished),
      1024,
      false
    )
    const run = aiApi.streamChat(
      request,
      (x) => {
        ev.push(x)
        ac.abort()
      },
      ac.signal
    )
    await expect(
      Promise.race([
        run,
        new Promise((_, reject) => setTimeout(() => reject(new Error("unable to cancel")), 400)),
      ])
    ).rejects.toMatchObject({ name: "AbortError" })
    expect(ev).toMatchObject([{ type: "delta", ...delta }])
    expect(fetchMock.mock.calls[0][1].signal).toBe(ac.signal)
    expect(cancelled).toHaveBeenCalledTimes(1)
  })
})
