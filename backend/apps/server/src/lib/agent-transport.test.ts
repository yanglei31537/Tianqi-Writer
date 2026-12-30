import { afterEach, describe, expect, it, vi } from "vitest"
import { AgentGateway, type OpenRequest } from "./agent-gateway"
import { feedbackMessages, readAgentRound } from "./agent-wire"
import { searchWeb } from "./web-search"

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function response() {
  return {
    currentUsage: 0,
    model: "fixture",
    protocol: "openai" as const,
    provider: "fixture",
    providerId: "fixture",
    response: new Response("ok"),
  }
}
const noop = () => Promise.resolve()
const direct = (protocol: "openai" | "anthropic", data: unknown) =>
  readAgentRound({
    protocol,
    project: true,
    signal: new AbortController().signal,
    onText: noop,
    response: new Response(JSON.stringify(data, null, 2), {
      headers: { "Content-Type": "application/json; charset=utf-8" },
    }),
  })
describe("assistant provider boundary", () => {
  it("uses the provider default after a rejected thinking field without losing native tools", async () => {
    const seen: OpenRequest[] = []
    const gateway = new AgentGateway(
      (req) => {
        seen.push(req)
        if (seen.length === 1) {
          return Promise.resolve({
            status: 502 as const,
            error: "unsupported parameter enable_thinking",
            upstreamStatus: 400,
          })
        }
        return Promise.resolve(response())
      },
      new AbortController().signal,
      true
    )
    await gateway.open()
    await gateway.next()
    expect(seen).toHaveLength(3)
    expect(seen[0].tokens.providerDefault).toBeUndefined()
    for (const req of seen.slice(1)) {
      expect(req.native).toBe(true)
      expect(req.tokens.providerDefault).toBe(true)
    }
    expect(gateway.takeNotes()).toEqual(["模型不接受思考参数，已按服务默认模式继续"])
  })
  it("stops the initial deadline at headers, still lets the user abort an active response", async () => {
    const native = AbortSignal.timeout
    vi.useFakeTimers()
    const spy = vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      const c = new AbortController()
      setTimeout(() => c.abort(), ms)
      return c.signal
    })
    const controller = new AbortController()
    const observed: AbortSignal[] = []
    try {
      const gateway = new AgentGateway(
        ({ signal }) => {
          observed.push(signal)
          return Promise.resolve(response())
        },
        controller.signal,
        true
      )
      await gateway.open()
      vi.advanceTimersByTime(190_000)
      expect(observed[0].aborted).toBe(false)
      controller.abort()
      expect(observed[0].aborted).toBe(true)
    } finally {
      spy.mockRestore()
    }
    expect(AbortSignal.timeout).toBe(native)
  })
  it("does not switch the chosen provider on a retry and retains complete tool groups on context overflow", async () => {
    const seen: OpenRequest[] = []
    const gateway = new AgentGateway(
      (req) => {
        seen.push(req)
        if (seen.length === 2) {
          return Promise.resolve({
            status: 502 as const,
            error: "context length exceeded",
            upstreamStatus: 400,
          })
        }
        return Promise.resolve(response())
      },
      new AbortController().signal,
      true
    )
    await gateway.open()
    for (let k = 0; k < 8; k++) {
      gateway.push(
        [
          { role: "assistant", content: null, tool_calls: [{ id: String(k) }] },
          { role: "tool", tool_call_id: String(k), content: "书".repeat(5500) },
        ],
        `读取 ${k}`
      )
    }
    await gateway.next()
    expect(seen).toHaveLength(3)
    expect(seen[2].pinned).toEqual({ providerId: "fixture", model: "fixture" })
    expect(seen[2].history.length).toBeLessThan(seen[1].history.length)
    expect(seen[2].history.at(-1)?.tool_call_id).toBe("7")
    expect(seen[2].history.at(-2)?.tool_calls).toEqual([{ id: "7" }])
  })
  it("supports a provider returning a whole chat completion despite stream=true", async () => {
    const call = {
      id: "r1",
      type: "function",
      function: { name: "file_read", arguments: '{"path":"第三章"}' },
    }
    const round = await direct("openai", {
      choices: [
        {
          message: { role: "assistant", content: null, tool_calls: [call] },
          finish_reason: "tool_calls",
        },
      ],
    })
    expect(round.state).toBe("complete")
    expect(round.calls[0].name).toBe("file_read")
    expect(feedbackMessages(round, [{ content: "书" }]).at(-1)?.tool_call_id).toBe("r1")
    const partial = await direct("openai", { choices: [{ message: { tool_calls: [call] } }] })
    expect(partial.calls).toEqual([])
  })
  it("supports a whole Messages response while rejecting absent or truncated finish states", async () => {
    const packet = {
      type: "message",
      role: "assistant",
      content: [{ type: "tool_use", id: "a1", name: "file_list", input: {} }],
    }
    const round = await direct("anthropic", { ...packet, stop_reason: "tool_use" })
    expect(round.state).toBe("complete")
    expect(round.calls[0].name).toBe("file_list")
    expect(feedbackMessages(round, [{ content: "目录" }]).at(-1)?.content).toMatchObject([
      { tool_use_id: "a1" },
    ])
    expect((await direct("anthropic", packet)).calls).toEqual([])
    expect((await direct("anthropic", { ...packet, stop_reason: "max_tokens" })).calls).toEqual([])
  })
  it("cannot execute tool frames after a refusal, even when followed by a normal finish", async () => {
    const events = [
      { choices: [{ delta: { refusal: "blocked" } }] },
      {
        choices: [
          {
            delta: {
              tool_calls: [
                { index: 0, id: "x", function: { name: "file_write", arguments: "{}" } },
              ],
            },
            finish_reason: "tool_calls",
          },
        ],
      },
    ]
    const r = await readAgentRound({
      protocol: "openai",
      project: true,
      signal: new AbortController().signal,
      onText: noop,
      response: new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("")),
    })
    expect(r.calls).toEqual([])
    expect(r.state).toBe("blocked")
  })
  it("stops all search engines after cancellation and never sends the cancelled query elsewhere", async () => {
    const c = new AbortController()
    const fake = vi.fn((_url: unknown, options?: RequestInit) => {
      c.abort()
      return Promise.reject(new Error(options?.signal?.aborted ? "cancelled" : "request failed"))
    })
    vi.stubGlobal("fetch", fake)
    await expect(
      searchWeb({
        config: { searxngUrl: "http://127.0.0.1:47811" },
        query: "虚构地名",
        signal: c.signal,
      })
    ).rejects.toMatchObject({ name: "AbortError" })
    expect(fake).toHaveBeenCalledTimes(1)
    expect(fake.mock.calls[0][1]?.signal?.aborted).toBe(true)
  })
})
