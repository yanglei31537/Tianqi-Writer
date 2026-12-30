import { describe, expect, it } from "vitest"
import {
  CONTINUE_WRITING_PROMPT,
  formatAgentQuestionAnswers,
  NEW_BOOK_START_PROMPT,
} from "../agent-questions"

describe("agent question answers", () => {
  it("formats selected answers as a resumable instruction", () => {
    expect(
      formatAgentQuestionAnswers(
        [
          {
            id: "identity",
            question: "人物身份是？",
            options: [
              { label: "主角", value: "主角" },
              { label: "反派", value: "反派" },
            ],
          },
        ],
        { identity: "主角" }
      )
    ).toContain("[identity] 人物身份是？：主角")
  })

  it("sends a readable final confirmation instead of an opaque machine value", () => {
    expect(
      formatAgentQuestionAnswers(
        [
          {
            id: "new_book_final_confirmation",
            question: "这套开书方案是否确认并初始化？",
            options: [
              { label: "确认并初始化", value: "confirm" },
              { label: "需要修改", value: "revise" },
            ],
          },
        ],
        { new_book_final_confirmation: "confirm" }
      )
    ).toContain("[new_book_final_confirmation] 这套开书方案是否确认并初始化？：确认并初始化")
  })

  it("uses a stable marker for the dedicated new-book workflow", () => {
    expect(NEW_BOOK_START_PROMPT).toContain("【新书启航】")
    expect(NEW_BOOK_START_PROMPT).toContain("逐步提问")
    expect(CONTINUE_WRITING_PROMPT).toContain("最近正文")
  })
})
