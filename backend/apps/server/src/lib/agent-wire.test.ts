import { describe, expect, it } from "vitest"
import { checkCall, providerTools } from "./agent-catalog"
import { feedbackMessages, readAgentRound } from "./agent-wire"

async function round(events: unknown[], protocol: "anthropic" | "openai" = "anthropic") {
  const data = events
    .map((item) => `data: ${typeof item === "string" ? item : JSON.stringify(item)}\r\n\r\n`)
    .join("")
  const utf8 = new TextEncoder().encode(data)
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i = 0; i < utf8.length; i += 5) {
        controller.enqueue(utf8.slice(i, i + 5))
      }
      controller.close()
    },
  })
  let output = ""
  const r = await readAgentRound({
    response: new Response(stream),
    protocol,
    project: true,
    signal: new AbortController().signal,
    onText: (chunk) => {
      output += chunk
      return Promise.resolve()
    },
  })
  return { r, output }
}
const start = {
  type: "content_block_start",
  index: 1,
  content_block: { type: "tool_use", name: "file_read", id: "tool_read", input: {} },
}
const end = { type: "content_block_stop", index: 1 }
const reason = { type: "message_delta", delta: { stop_reason: "tool_use" } }
const stop = { type: "message_stop" }
const input = (partial_json: string) => ({
  type: "content_block_delta",
  index: 1,
  delta: { type: "input_json_delta", partial_json },
})
describe("provider tools and streaming", () => {
  it("matches Anthropic tool_use with tool_result and preserves signed provider blocks only on the wire", async () => {
    const { r, output } = await round([
      { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "" } },
      {
        type: "content_block_delta",
        index: 0,
        delta: { type: "thinking_delta", thinking: "provider-only" },
      },
      {
        type: "content_block_delta",
        index: 0,
        delta: { type: "signature_delta", signature: "fixture" },
      },
      { type: "content_block_stop", index: 0 },
      start,
      input('{"pa'),
      input('th":"第一章"}'),
      end,
      reason,
      stop,
    ])
    expect(output).toBe("")
    expect(r.state).toBe("complete")
    const messages = feedbackMessages(r, [{ content: "河岸" }])
    expect(messages).toMatchObject([
      {
        role: "assistant",
        content: [
          { type: "thinking", signature: "fixture" },
          { type: "tool_use", id: "tool_read", input: { path: "第一章" } },
        ],
      },
      {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: "tool_read", content: "河岸", is_error: false },
        ],
      },
    ])
  })
  it("rejects an incomplete block, missed message_stop, or interrupted frame", async () => {
    for (const events of [
      [start, input("{}"), reason, stop],
      [start, input("{}"), end, reason],
      [start, input("{}"), end, "bad", reason, stop],
    ]) {
      const { r } = await round(events)
      expect(r.calls).toEqual([])
      expect(r.state).toBe("incomplete")
    }
  })
  it("rejects incomplete legacy arrays even after a correct first line", async () => {
    const data = '[[TOOL_CALLS]]\n[{"name":"file_list"}]\n[{"name":"file_read",'
    const { r, output } = await round(
      [
        { choices: [{ delta: { content: data.slice(0, 6) } }] },
        { choices: [{ delta: { content: data.slice(6) }, finish_reason: "stop" }] },
        "[DONE]",
      ],
      "openai"
    )
    expect(r.state).toBe("malformed")
    expect(output).toBe("")
  })
  it("supports tool deltas with object arguments and does not display continuation data", async () => {
    const { r, output } = await round(
      [
        {
          choices: [
            {
              delta: {
                reasoning_content: "wire-only",
                tool_calls: [{ id: "f", function: { name: "file_list", arguments: {} } }],
              },
              finish_reason: "tool_calls",
            },
          ],
        },
        "[DONE]",
      ],
      "openai"
    )
    expect(output).toBe("")
    expect(r.calls).toEqual([{ name: "file_list", arguments: "{}" }])
    expect(r.native?.request.reasoning_content).toBe("wire-only")
  })
  it("shares the permission filter and validation rules for both provider formats", () => {
    const read = { network: false, write: false }
    expect(providerTools(read, false)).toHaveLength(10)
    expect(providerTools({ network: true, write: true }, true)).toHaveLength(25)
    for (const name of [
      "shell",
      "constructor",
      "__proto__",
      "file_write",
      "story_add",
      "skill_save",
      "file_format",
      "workspace_rename",
      "chapter_reorder",
      "material_save",
      "story_edit",
      "canvas_link",
      "web_search",
    ]) {
      expect(checkCall({ name, arguments: {} }, read).ok).toBe(false)
    }
    expect(
      checkCall({ name: "file_read", arguments: { file: "远渡", limit: "5" } }, read)
    ).toMatchObject({ ok: true, call: { arguments: { path: "远渡", limit: 5 } } })
  })
})

describe("legacy adapters", () => {
  async function compat(content: string) {
    return await round([{ choices: [{ delta: { content }, finish_reason: "stop" }] }], "openai")
  }
  it.each([
    '<tool_call>{"name":"file_read","arguments":{"path":"第一章"}}</tool_call>',
    "<tool_call><function=file_read>\n<parameter=path>第一章</parameter>\n</function></tool_call>",
    "<tool_call><tool><name>file_read</name><parameter=path>第一章</parameter></tool></tool_call>",
    '[[TOOL_CALLS]]\n[{"name":"file_read","arguments":{"path":"第一章"}}]\n[[/TOOL_CALLS]]',
  ])("adapts a complete tagged call %s", async (fixture) => {
    const { r, output } = await compat(fixture)
    expect(output).toBe("")
    expect(r.state).toBe("complete")
    expect(r.calls).toEqual([{ name: "file_read", arguments: { path: "第一章" } }])
  })
  const change =
    '[[TOOL_CALLS]]\n[{"name":"file_write","arguments":{"path":"第一章","mode":"append","content":"雾。"}}]\n[[/TOOL_CALLS]]'
  it.each([
    `这是调用示例，请不要执行。\n${change}`,
    `${change}\n只演示这个写法。`,
    `${change}\n[[/TOOL_CALLS]]`,
    `\`\`\`json\n${change}\n\`\`\``,
  ])("will not run an example or malformed wrapper %s", async (fixture) => {
    const { r } = await compat(fixture)
    expect(r.calls).toEqual([])
  })
  it("will not run a legacy effect if the generation termination reason is unknown", async () => {
    const { r } = await round([{ choices: [{ delta: { content: change } }] }, "[DONE]"], "openai")
    expect(r.calls).toEqual([])
  })
  it("rejects duplicate parameter names in an XML action", async () => {
    const { r } = await compat(
      "<tool_call><name>file_write</name><parameter=path>第一章</parameter><parameter=mode>append</parameter><parameter=path>第二章</parameter><parameter=content>潮起。</parameter></tool_call>"
    )
    expect(r.calls).toEqual([])
  })
  it("keeps legacy reading compatible with a leading plan and a missing outer closing marker", async () => {
    const { r } = await compat('先读一下。[[TOOL_CALLS]]\n[{"name":"file_list"}]')
    expect(r.calls[0].name).toBe("file_list")
  })
})

describe("wire-only model continuity", () => {
  it("round-trips a function signature at its original position without leaking the opaque field to the tool", async () => {
    const signed = { google: { thought_signature: "test-only-signature" } }
    const tool = {
      index: 0,
      id: "call_x",
      extra_content: signed,
      type: "function",
      function: { name: "file_list", arguments: "{}" },
    }
    const { r, output } = await round(
      [{ choices: [{ delta: { tool_calls: [tool] }, finish_reason: "tool_calls" }] }],
      "openai"
    )
    const feedback = feedbackMessages(r, [{ content: "书内目录" }])
    expect(feedback[0].tool_calls).toMatchObject([{ id: "call_x", extra_content: signed }])
    expect(feedback[1]).toMatchObject({ role: "tool", tool_call_id: "call_x" })
    expect(JSON.stringify(r.calls) + output).not.toContain("test-only-signature")
  })
  it("reassembles indexed provider details, preserving order and keeping them out of tool input and text", async () => {
    const a = {
      type: "reasoning.text",
      id: "opaque_1",
      index: 0,
      text: "fixture-A",
      format: "test",
      signature: null,
    }
    const b = { ...a, text: "fixture-B", signature: "test-only-signature" }
    const c = { type: "reasoning.encrypted", index: 1, data: "test-only-data" }
    const tool = { index: 0, id: "call_x", function: { name: "file_list", arguments: "{}" } }
    const { r, output } = await round(
      [
        { choices: [{ delta: { reasoning_details: [a] } }] },
        {
          choices: [
            {
              delta: { reasoning_details: [b, c], tool_calls: [tool] },
              finish_reason: "tool_calls",
            },
          ],
        },
      ],
      "openai"
    )
    const f = feedbackMessages(r, [{ content: "书内目录" }])
    expect(f[0]).toMatchObject({ reasoning_details: [{ ...b, text: "fixture-Afixture-B" }, c] })
    expect(JSON.stringify(r.calls) + output).not.toContain("fixture")
    expect(JSON.stringify(r.calls) + output).not.toContain("test-only")
  })
  it("can handle cumulative function names and arguments without joining two copies", async () => {
    const part = (name: string, args: string) => ({
      tool_calls: [{ index: 0, id: "id_a", function: { name, arguments: args } }],
    })
    const { r } = await round(
      [
        { choices: [{ delta: part("file_", '{"pa') }] },
        {
          choices: [{ delta: part("file_read", '{"path":"第一章"}'), finish_reason: "tool_calls" }],
        },
      ],
      "openai"
    )
    expect(r.calls).toEqual([{ name: "file_read", arguments: '{"path":"第一章"}' }])
  })
})
