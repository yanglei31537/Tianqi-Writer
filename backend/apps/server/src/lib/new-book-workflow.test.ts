import { describe, expect, it } from "vitest"
import {
  isNewBookWorkflow,
  newBookWorkflowInstructions,
  parseNewBookPlainTextQuestions,
  recoverNewBookPlainTextQuestions,
  repairNewBookQuestionPresentation,
} from "./new-book-workflow"
import { parseAgentQuestions, parseProjectToolCalls } from "./project-agent-protocol"

describe("new book workflow", () => {
  it("detects the workflow marker anywhere in persisted conversation history", () => {
    expect(
      isNewBookWorkflow([
        { content: "【新书启航】请带我逐步完善这本小说。" },
        { content: "以下是我对上一轮关键设定的确认：玄幻" },
      ])
    ).toBe(true)
    expect(isNewBookWorkflow([{ content: "帮我润色这一段正文" }])).toBe(false)
  })

  it("requires staged questions, final confirmation and three maintained documents", () => {
    const instructions = newBookWorkflowInstructions()
    expect(instructions).toContain("分阶段提问")
    expect(instructions).toContain("new_book_final_confirmation")
    expect(instructions).toContain("确认并初始化")
    expect(instructions).toContain("小说资料/世界观.md")
    expect(instructions).toContain("小说资料/人物库.md")
    expect(instructions).toContain("小说资料/章节摘要.md")
  })

  it("recovers selectable Markdown questions emitted by smaller models", () => {
    expect(
      parseNewBookPlainTextQuestions(`现在进入阶段③，请回答：

**1. 主角的性别与初始身份更倾向于？**
- 男性，底层散修
- 女性，寒门弟子
- 男性，身怀异象

**2. 主角的核心欲望是？**
- 复仇
- 活命
- 追寻真相`)
    ).toEqual([
      {
        id: "new_book_question_1",
        question: "主角的性别与初始身份更倾向于？",
        options: [
          { label: "男性，底层散修", value: "男性，底层散修" },
          { label: "女性，寒门弟子", value: "女性，寒门弟子" },
          { label: "男性，身怀异象", value: "男性，身怀异象" },
        ],
      },
      {
        id: "new_book_question_2",
        question: "主角的核心欲望是？",
        options: [
          { label: "复仇", value: "复仇" },
          { label: "活命", value: "活命" },
          { label: "追寻真相", value: "追寻真相" },
        ],
      },
    ])
  })

  it("does not reinterpret ordinary prose as selectable questions", () => {
    expect(parseNewBookPlainTextQuestions("主角为什么离开宗门？这是故事的核心悬念。")).toEqual([])
  })

  it("preserves the plan shown before a recovered confirmation card", () => {
    expect(
      recoverNewBookPlainTextQuestions(`## 完整开书方案
这里是世界观、人物弧光和第一卷规划。

**这套方案是否确认？**
- 确认并初始化
- 需要修改
- 暂不写入`)
    ).toMatchObject({
      context: "## 完整开书方案\n这里是世界观、人物弧光和第一卷规划。",
      questions: [{ question: "这套方案是否确认？" }],
    })
  })

  it("repairs a model that stuffs the full plan into the final question", () => {
    const fullPlan = `开书方案：${"世界观与人物规划。".repeat(40)}`
    const call = parseProjectToolCalls(`[[TOOL_CALLS]]
[{"name":"ask_user","arguments":{"questions":[{"id":"new_book_final_confirmation","question":${JSON.stringify(fullPlan)},"options":[{"label":"确认并初始化","value":"confirm"},{"label":"需要修改","value":"revise"}]}]}}]
[[/TOOL_CALLS]]`)[0]
    if (!call) {
      throw new Error("Expected ask_user tool call")
    }
    const repaired = repairNewBookQuestionPresentation(call, parseAgentQuestions(call))
    expect(repaired.context).toBe(fullPlan)
    expect(repaired.questions[0]?.question).toBe("这套开书方案是否确认并初始化？")
  })
})
