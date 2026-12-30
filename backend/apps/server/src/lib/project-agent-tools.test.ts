import { describe, expect, it } from "vitest"
import {
  containsProjectToolCall,
  looksLikeProjectToolCall,
  parseAgentQuestionContext,
  parseAgentQuestions,
  parseProjectToolCalls,
  projectAgentToolInstructions,
  shouldBypassAgentQuestions,
} from "./project-agent-protocol"
import { executeProjectAgentTool } from "./project-agent-tools"

describe("project agent tool protocol", () => {
  it("accepts top-level arguments emitted by smaller compatible models", () => {
    expect(
      parseProjectToolCalls(`[[TOOL_CALLS]]
[{"name":"file_read","path":"小说资料/世界观.md"}]
[[/TOOL_CALLS]]`)
    ).toEqual([
      {
        name: "file_read",
        arguments: { path: "小说资料/世界观.md" },
      },
    ])
  })

  it("accepts OpenAI function calls with stringified arguments", () => {
    expect(
      parseProjectToolCalls(`[[TOOL_CALLS]]
[{"type":"function","function":{"name":"file_write","arguments":"{\\"path\\":\\"章节内容/第二章.md\\",\\"content\\":\\"正文\\"}"}}]
[[/TOOL_CALLS]]`)
    ).toEqual([
      {
        name: "file_write",
        arguments: { path: "章节内容/第二章.md", content: "正文" },
      },
    ])
  })

  it("recognizes a streamed marker prefix", () => {
    expect(looksLikeProjectToolCall("[[TOOL_")).toBe(true)
    expect(looksLikeProjectToolCall("<tool_ca")).toBe(true)
    expect(looksLikeProjectToolCall("先解释一下")).toBe(false)
  })

  it("parses only supported bounded tool calls", () => {
    const calls = parseProjectToolCalls(`[[TOOL_CALLS]]
[{"name":"file_read","arguments":{"path":"小说资料/世界观.md"}},{"name":"shell","arguments":{}}]
[[/TOOL_CALLS]]`)
    expect(calls).toEqual([{ name: "file_read", arguments: { path: "小说资料/世界观.md" } }])
  })

  it("recovers tool calls when a weak model adds prose and emits one array per line", () => {
    const output = `先读取资料，避免设定冲突。
[[TOOL_CALLS]]
[{"name":"file_list","arguments":{}}]
[{"name":"file_read","arguments":{"path":"小说资料/人物库.md"}}]
[{"name":"file_read","arguments":{"path":"小说资料/世界观.md"}}]
[[/TOOL_CALLS]]`
    expect(containsProjectToolCall(output)).toBe(true)
    expect(parseProjectToolCalls(output)).toHaveLength(3)
  })

  it("repairs escaped quotes and keeps the public stage summary", () => {
    const output = `[[TOOL_CALLS]]
[{\\"name\\":\\"file_read\\",\\"summary\\":\\"读取人物库，核对旧角色。\\",\\"arguments\\":{\\"file\\":\\"人物库.md\\"}}]
[[/TOOL_CALLS]]`
    expect(parseProjectToolCalls(output)).toEqual([
      {
        name: "file_read",
        summary: "读取人物库，核对旧角色。",
        arguments: { file: "人物库.md" },
      },
    ])
  })

  it("repairs adjacent tool objects that are missing a comma", () => {
    const output = `[[TOOL_CALLS]]
[{"name":"file_read","arguments":{"path":"人物库.md"}}{"name":"file_read","arguments":{"path":"世界观.md"}}]
[[/TOOL_CALLS]]`
    expect(parseProjectToolCalls(output)).toHaveLength(2)
  })

  it("recovers a valid tool array when a free model omits the closing marker", () => {
    const output = `[[TOOL_CALLS]]
[{
  "name":"file_write",
  "arguments":{"path":"章节内容/第二章.md","content":"正文","mode":"overwrite"}
}]`
    expect(parseProjectToolCalls(output)).toEqual([
      {
        name: "file_write",
        arguments: { path: "章节内容/第二章.md", content: "正文", mode: "overwrite" },
      },
    ])
  })

  it("parses Kilo XML tool calls without leaking them into the chat", () => {
    const output = `<tool_call>
<tool>
<name>ask_user
</name>
<parameter=questions>
[{"id":"type","question":"备忘录主要用于？","options":[{"label":"创作管理","value":"creation"},{"label":"空模板","value":"empty"}]}]
</parameter>
<parameter=summary>
需要确认备忘录用途。
</parameter>
</function>
</tool_call>`
    expect(containsProjectToolCall(output)).toBe(true)
    expect(parseProjectToolCalls(output)).toEqual([
      {
        name: "ask_user",
        summary: "需要确认备忘录用途。",
        arguments: {
          questions: [
            {
              id: "type",
              question: "备忘录主要用于？",
              options: [
                { label: "创作管理", value: "creation" },
                { label: "空模板", value: "empty" },
              ],
            },
          ],
        },
      },
    ])
  })

  it("parses a Kilo XML file write with an empty document", () => {
    const output =
      "<tool_call><tool><name>file_write</name><parameter=path>小说资料/备忘录.md</parameter><parameter=content></parameter><parameter=mode>overwrite</parameter></function></tool_call>"
    expect(parseProjectToolCalls(output)).toEqual([
      {
        name: "file_write",
        arguments: { path: "小说资料/备忘录.md", content: "", mode: "overwrite" },
      },
    ])
  })

  it("does not stop low-risk explicit file creation for unnecessary questions", () => {
    expect(shouldBypassAgentQuestions("就是加一个叫备忘录的文件")).toBe(true)
    expect(shouldBypassAgentQuestions("创建一份空白人物笔记")).toBe(true)
    expect(shouldBypassAgentQuestions("覆盖人物库文件")).toBe(false)
    expect(shouldBypassAgentQuestions("创建一个人物叫龙")).toBe(false)
  })

  it("does not advertise file writes without permission", () => {
    const instructions = projectAgentToolInstructions({
      allowProjectWrites: false,
      webSearchAvailable: false,
      webSearchRequested: false,
    })
    expect(instructions).toContain("当前没有写入权限")
    expect(instructions).toContain("由作者决定是否采用")
    expect(instructions).toContain("不得使用绝对路径")
    expect(instructions).toContain("不要改写成 XML")
  })

  it.each([false, undefined, null, "true", 1])("denies unapproved writes (%s)", async (flag) => {
    const result = await executeProjectAgentTool({
      allowProjectWrites: flag as boolean,
      projectId: "sample",
      searchConfig: {},
      call: {
        name: "file_write",
        arguments: { path: "章节内容/第一章.md", content: "草稿", mode: "overwrite" },
      },
    })
    expect(result).toMatchObject({ error: true, label: "写入需要授权" })
    expect(result.mutation).toBeUndefined()
  })

  it("parses bounded selectable questions", () => {
    const call = parseProjectToolCalls(`[[TOOL_CALLS]]
[{"name":"ask_user","arguments":{"questions":[{"id":"identity","question":"人物身份是？","options":[{"label":"主角","value":"主角"},{"label":"反派","value":"反派","description":"主要对手"}]}]}}]
[[/TOOL_CALLS]]`)[0]
    if (!call) {
      throw new Error("Expected ask_user tool call")
    }
    expect(parseAgentQuestions(call)).toEqual([
      {
        id: "identity",
        question: "人物身份是？",
        options: [
          { label: "主角", value: "主角" },
          { label: "反派", value: "反派", description: "主要对手" },
        ],
      },
    ])
  })

  it("keeps long question context separate from the selectable prompt", () => {
    const call = parseProjectToolCalls(`[[TOOL_CALLS]]
[{"name":"ask_user","arguments":{"context":"完整的开书方案","questions":[{"id":"new_book_final_confirmation","question":"是否确认并初始化？","options":["确认并初始化","需要修改"]}]}}]
[[/TOOL_CALLS]]`)[0]
    if (!call) {
      throw new Error("Expected ask_user tool call")
    }
    expect(parseAgentQuestionContext(call)).toBe("完整的开书方案")
  })
})
