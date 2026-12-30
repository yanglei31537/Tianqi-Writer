import { eq } from "drizzle-orm"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { aiChatMessage, aiChatSession, aiSkill, project } from "../db/schema"
import { applyMigrations, testClient, testDb } from "../test/test-db"
import { AgentEngine } from "./agent-engine"
import { AgentGateway, AgentPause } from "./agent-gateway"
import { AgentJournal } from "./agent-journal"
import { openLibrary } from "./agent-library"
import { getLocalIdentity } from "./local-user"

vi.mock("../db", async () => ({ db: (await import("../test/test-db")).testDb }))

beforeAll(async () => {
  await applyMigrations()
  const { user, activeOrganization } = await getLocalIdentity()
  const times = { createdAt: new Date(), updatedAt: new Date() }
  await testDb.insert(project).values({
    id: "book",
    title: "海港",
    ownerId: user.id,
    organizationId: activeOrganization.id,
    ...times,
  })
  await testDb.insert(aiChatSession).values({
    id: "session",
    userId: user.id,
    projectId: "book",
    title: "续写",
    ...times,
  })
})
afterAll(() => testClient.close())

function packet(delta: Record<string, unknown>, finish?: string) {
  return { choices: [{ delta, finish_reason: finish }] }
}
const prose = (content: string, finish?: string) => packet({ content }, finish)
const reply = (content: string) => [prose(content, "stop")]
function tool(name = "file_list", args = {}) {
  return packet(
    { tool_calls: [{ id: "id", function: { name, arguments: JSON.stringify(args) } }] },
    "tool_calls"
  )
}
async function exercise(
  replies: unknown[][],
  options: {
    draft?: boolean
    abortAfter?: string
    newBook?: boolean
    skill?: "review" | "auto"
    resumed?: boolean
    anthropic?: boolean
  } = {}
) {
  const id = crypto.randomUUID()
  await testDb.insert(aiChatMessage).values({
    id,
    sessionId: "session",
    role: "assistant",
    content: "",
    position: 1,
    createdAt: new Date(),
  })
  const stored = async () => {
    const row = await testDb.select().from(aiChatMessage).where(eq(aiChatMessage.id, id)).get()
    if (!row) {
      throw new Error("missing stored assistant message")
    }
    return row
  }
  const snapshots: string[] = []
  const screens: string[] = []
  const controller = new AbortController()
  const { signal } = controller
  let screen = ""
  const library = await openLibrary("book")
  if (options.skill) {
    library.userId = (await getLocalIdentity()).user.id
    library.skillOnly = true
  }
  const journal = new AgentJournal(
    id,
    { id: "init", type: "system", title: "开始", status: "completed" },
    (event, data) => {
      if (event === "delta" || event === "replace") {
        screen = (event === "delta" ? screen : "") + data.text
        screens.push(screen)
        if (options.abortAfter && screen.includes(options.abortAfter)) {
          controller.abort()
        }
      }
      return Promise.resolve()
    },
    undefined,
    library
  )
  const gateway = new AgentGateway(
    async () => {
      const chunks = replies.shift()
      if (!chunks) {
        return { error: "no more mock responses", status: 502 }
      }
      snapshots.push((await stored()).content)
      return {
        response: new Response(chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("")),
        protocol: options.anthropic ? "anthropic" : "openai",
        providerId: "fixture",
        provider: "fixture",
        model: "fixture",
        currentUsage: 0,
      }
    },
    signal,
    true
  )
  const engine = new AgentEngine({
    gateway,
    journal,
    signal,
    permissions: {
      network: false,
      write: !!(options.draft || options.skill),
      skillOnly: !!options.skill,
    },
    mode: options.skill ?? (options.draft ? "review" : "read"),
    required: options.draft ? { mode: "overwrite", path: "章节内容/序幕.md" } : null,
    original: options.draft ? "重写整章" : "解释伏笔",
    search: {},
    newBook: !!options.newBook,
    resumed: !!options.resumed,
  })
  try {
    await engine.run(await gateway.next())
  } catch (error) {
    if (!(error instanceof AgentPause || signal.aborted)) {
      throw error
    }
    await journal.pause(error instanceof AgentPause ? error.message : "已停止执行。")
  }
  const row = await stored()
  expect(row.content).toBe(journal.text)
  expect(screen).toBe(journal.text)
  expect(JSON.parse(row.metadata ?? "{}").status).toBe(journal.state.status)
  return { snapshots, screens, text: row.content, metadata: row.metadata, state: journal.state }
}

function expectProgress(screens: string[], final: string) {
  let previous = ""
  for (const screen of screens) {
    expect(screen.startsWith(previous)).toBe(true)
    expect(final.startsWith(screen)).toBe(true)
    previous = screen
  }
}

describe("Agent chat transcript", () => {
  it("keeps public text through native and tagged calls without mixing it into a chapter", async () => {
    const run = await exercise(
      [
        [packet({ reasoning_content: "private" }), prose("先看看目录。"), tool()],
        [
          prose("再确认一下。[[TO"),
          prose('OL_CALLS]][{"name":"file_list"}][[/TOOL_CALLS]]', "stop"),
        ],
        [prose("起雾了。"), prose("灯亮了。", "stop")],
      ],
      { draft: true }
    )
    expect(run.snapshots).toEqual(["", "先看看目录。", "先看看目录。\n\n再确认一下。"])
    expect(run.text).toBe("先看看目录。\n\n再确认一下。\n\n起雾了。灯亮了。")
    expect(run.screens).toContain("先看看目录。\n\n再确认一下。\n\n起雾了。")
    expectProgress(run.screens, run.text)
    expect(run.state.proposals.map((p) => p.content)).toEqual(["起雾了。灯亮了。"])
    expect(run.metadata).not.toContain("private")
  })
  it("retains a partial reply across a retry and suppresses a replayed prefix as it streams", async () => {
    const run = await exercise([
      [prose("灯塔亮了。")],
      [prose("灯"), prose("塔亮了。"), prose("船靠岸。", "stop")],
    ])
    expect(run.snapshots).toEqual(["", "灯塔亮了。"])
    expect(run.text).toBe("灯塔亮了。船靠岸。")
    expectProgress(run.screens, run.text)
  })
  it("keeps one paragraph break when the provider ends a preface with a newline", async () => {
    const run = await exercise([
      [prose("先查目录。\n"), tool()],
      [prose("书分三卷。\n\n"), tool()],
      reply("第一卷描写港口。"),
    ])
    expect(run.text).toBe("先查目录。\n\n书分三卷。\n\n第一卷描写港口。")
    expectProgress(run.screens, run.text)
  })
  it("keeps a valid preface when a malformed action must be retried", async () => {
    const run = await exercise([
      [
        prose("先查清楚。"),
        prose('[[TOOL_CALLS]][{"name":"file_write","arguments":"private"', "stop"),
      ],
      reply("建议从后门进入。"),
    ])
    expect(run.text).toBe("先查清楚。\n\n建议从后门进入。")
    expectProgress(run.screens, run.text)
    expect(run.state.mutations).toEqual([])
    expect(run.metadata).not.toContain("private")
  })
  it("combines a continuation exactly once without erasing earlier chat or writing it", async () => {
    const run = await exercise(
      [
        [prose("先读一下。"), tool()],
        [prose("潮水涨了。灯塔亮了。", "length")],
        [prose("灯塔"), prose("亮了。船进港。", "stop")],
      ],
      { draft: true }
    )
    expect(run.text).toBe("先读一下。\n\n潮水涨了。灯塔亮了。船进港。")
    expectProgress(run.screens, run.text)
    expect(run.state.proposals.map((p) => p.content)).toEqual(["潮水涨了。灯塔亮了。船进港。"])
  })
  it("preserves prefaces before a question and renders its context only once", async () => {
    const run = await exercise([
      [prose("先讨论结尾。"), tool()],
      [
        prose("这里有两种走向。"),
        tool("ask_user", {
          context: "这里有两种走向。",
          questions: [{ question: "谁先到？", options: [{ label: "船长" }, { label: "旅客" }] }],
        }),
      ],
    ])
    expect(run.state.status).toBe("waiting_user")
    expect(run.text).toBe("先讨论结尾。\n\n这里有两种走向。")
    expectProgress(run.screens, run.text)
  })
  it("saves only public prose on cancellation even after a previous call", async () => {
    const run = await exercise(
      [
        [prose("我先检查。"), tool()],
        [prose("潮水涨了。"), prose("未发送", "stop")],
      ],
      { abortAfter: "潮水涨了。" }
    )
    expect(run.state.status).toBe("interrupted")
    expect(run.text.startsWith("我先检查。\n\n潮水涨了。\n\n【本轮中断】")).toBe(true)
    expect(run.text).not.toContain("未发送")
    expectProgress(run.screens, run.text)
  })
  it("preserves valid sentences around an unsupported claim without persisting it", async () => {
    const run = await exercise([
      [prose("先查目录。已保存正文。"), tool()],
      [prose("伏笔在第一章。已"), prose("写入正文。第二处在结尾。", "stop")],
    ])
    expect(run.text).toContain("先查目录。")
    expect(run.text).toContain("伏笔在第一章。")
    expect(run.text).toContain("第二处在结尾。")
    expect(run.text).toContain("本轮没有修改书中内容。")
    expect(JSON.stringify(run)).not.toContain("已写入正文")
    expect(JSON.stringify(run)).not.toContain("已保存正文")
  })
  it.each([
    "船长已完成交接，水手已创建新的航线。海面重新平静下来。",
    "她说：“已保存正文。已创建技能。”窗外潮声渐近。",
    "规则：若记录已创建，先检查是否已保存正文。\n- 已完成的项目不再执行。\n- 已创建的技能先核对来源。",
    "已完成第一轮讨论。已创建的角色应有独立动机。已保存的段落可作为参考。",
    "任务状态为 done。The captain successfully created a diversion.",
  ])("preserves story, dialogue, and instructions even across token boundaries: %s", async (text) => {
    const run = await exercise([[...[...text].map((c) => prose(c)), prose("", "stop")]])
    expect(run.text).toBe(text)
    expectProgress(run.screens, text)
  })
  it("removes only an unverified action claim, preserving the entire surrounding response", async () => {
    const run = await exercise([
      [prose("小说采用第一人称。我已经帮你"), prose("保存了本书正文，雨夜的描写很克制。", "stop")],
    ])
    expect(run.text).toBe("小说采用第一人称。雨夜的描写很克制。\n\n本轮没有修改书中内容。")
    expectProgress(run.screens, run.text)
  })
  it("does not strip quoted status words from a chapter proposal", async () => {
    const text = "雾散了。\n\n“我已完成任务。已保存正文。”少年说。"
    const run = await exercise([reply(text)], { draft: true })
    expect(run.state.proposals.map((p) => p.content)).toEqual([text])
    expect(run.text).toBe(text)
  })
  it("streams after hidden blocks and ignores provider-only text in arrays", async () => {
    const run = await exercise([
      [
        prose("开头。<Thi"),
        prose("nk>private</th"),
        prose("ink>继续。"),
        packet(
          {
            content: [
              { type: "reasoning", text: "private" },
              { type: "tool_use", text: "private" },
              { type: "output_text", text: "末尾。" },
            ],
          },
          "stop"
        ),
      ],
    ])
    expect(run.screens).toEqual(["开头。", "开头。继续。", "开头。继续。末尾。"])
    expect(JSON.stringify(run)).not.toContain("private")
  })
  it.each([
    '[[TOOL_CALLS]][{"name":"file_write","arguments":"private"}]',
    "<function=file_write><parameter=content>private</parameter></function>",
    '<tool_call><name>file_write</name><arguments>{"content":"private"}</arguments>',
    '{"name":"file_write","arguments":{"content":"private"}}',
    '{"id":"private","type":"function","function":{"name":"file_write","arguments":"private"}}',
    '```json\n[[TOOL_CALLS]][{"name":"file_write","arguments":"private"}]\n```',
    "[[TOOL_",
  ])("never sends or saves a fragmented protocol suffix %s", async (payload) => {
    const run = await exercise([
      [prose("有效前文。"), ...[...payload].map((char) => prose(char)), prose("", "stop")],
      reply("请稍后处理。"),
    ])
    expect(run.text).toBe("有效前文。\n\n请稍后处理。")
    expectProgress(run.screens, run.text)
    expect(JSON.stringify(run)).not.toContain("private")
  })
  it("preserves ordinary fenced source, links and simple JSON in a public reply", async () => {
    const text = '看[图例](#图例)。\n```json\n{"天气":"潮湿"}\n```'
    const run = await exercise([[...[...text].map((c) => prose(c)), prose("", "stop")]])
    expect(run.text).toBe(text)
    expectProgress(run.screens, text)
  })
  it("keeps text from a whole Messages response that includes a tool and a thinking block", async () => {
    const message = (content: unknown[], reason: string) => [
      {
        type: "message",
        role: "assistant",
        content,
        stop_reason: reason,
      },
    ]
    const run = await exercise(
      [
        message(
          [
            { type: "thinking", thinking: "private" },
            { type: "text", text: "我去查一下。" },
            { type: "tool_use", name: "file_list", id: "a", input: {} },
          ],
          "tool_use"
        ),
        message([{ type: "text", text: "查完了。" }], "end_turn"),
      ],
      { anthropic: true }
    )
    expect(run.text).toBe("我去查一下。\n\n查完了。")
    expect(JSON.stringify(run)).not.toContain("private")
  })
  it("keeps earlier paragraphs when new-book options move to a question card", async () => {
    const run = await exercise(
      [
        [prose("先列设定。"), tool()],
        reply("港口的雾里藏着秘密。\n\n**这套方案是否确认？**\n- 确认并初始化\n- 需要修改"),
      ],
      { newBook: true }
    )
    expect(run.state.questions?.[0].question).toBe("这套方案是否确认？")
    expect(run.text).toBe("先列设定。\n\n港口的雾里藏着秘密。")
  })
})

describe("explicit skill requests", () => {
  it.each([
    "auto",
    "review",
  ] as const)("asks for a missing real tool call in %s mode", async (skill) => {
    const name = `伏笔核对-${skill}`
    const run = await exercise(
      [
        reply("按章节核对。已创建技能。"),
        [tool("skill_save", { name, instructions: "分章节对照伏笔和回收情况。" })],
        reply("已保存技能。"),
      ],
      { skill }
    )
    expect(run.snapshots).toEqual(["", "按章节核对。", "按章节核对。"])
    expect(run.state.edits).toMatchObject([{ tool: "skill_save", saved: skill === "auto" }])
    expect(run.state.status).toBe("completed")
    expect(run.text).toContain("按章节核对。")
    expect(run.text).not.toContain("已创建技能")
    const row = await testDb.select().from(aiSkill).where(eq(aiSkill.name, name)).get()
    if (skill === "auto") {
      expect(row?.instructions).toBe("分章节对照伏笔和回收情况。")
      expect(run.text).toContain("已保存技能。")
    } else {
      expect(row).toBeUndefined()
      expect(run.text).not.toContain("已保存技能。")
      expect(run.text).toContain("采用后才会保存")
    }
    expectProgress(run.screens, run.text)
  })
  it("limits correction to one and marks a missing receipt as unfinished", async () => {
    const run = await exercise(
      [
        reply("先检查时间线。已创建技能。"),
        reply("先检查时间线。已保存技能。"),
        reply("不应出现。"),
      ],
      { skill: "auto" }
    )
    expect(run.snapshots).toHaveLength(2)
    expect(run.state.status).toBe("interrupted")
    expect(run.text).toBe("先检查时间线。\n\n尚未完成。未收到技能保存结果，技能库未更改。")
    expectProgress(run.screens, run.text)
  })
  it("leaves questions and resumed tasks alone", async () => {
    for (const resumed of [true, false]) {
      const text = resumed ? "还差最后一步。" : "请问用什么名字？"
      const run = await exercise([reply(text), reply("不应出现。")], { skill: "auto", resumed })
      expect(run.snapshots).toHaveLength(1)
      expect(run.text).toBe(text)
    }
  })
})
