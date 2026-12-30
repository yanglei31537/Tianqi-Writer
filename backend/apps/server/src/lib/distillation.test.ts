import { describe, expect, it } from "vitest"
import {
  htmlToPlainText,
  mergeChapterDistillations,
  normalizeChapterDistillation,
  parseBookSynthesis,
  parseDistillationResponse,
  splitNovelText,
} from "./distillation"

describe("novel distillation helpers", () => {
  it("converts editor HTML into readable plain text", () => {
    expect(htmlToPlainText("<p>第一段&nbsp;&amp;线索</p><p>第二段<br>下一行</p>")).toBe(
      "第一段 &线索\n\n第二段\n下一行"
    )
  })

  it("splits long text on Chinese sentence boundaries", () => {
    const text = `${"甲".repeat(1300)}。${"乙".repeat(1300)}。${"丙".repeat(1300)}。`
    const chunks = splitNovelText(text, 2000)

    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks.every((chunk) => chunk.length <= 2001)).toBe(true)
    expect(chunks.join("")).toBe(text)
  })

  it("parses fenced structured model output and rejects empty output", () => {
    const parsed = parseDistillationResponse(`\`\`\`json
      {
        "summary": "主角进入旧城。",
        "characters": [{"name":"林舟","description":"调查失踪案","aliases":["小舟"],"evidence":["林舟推开城门"]}],
        "locations": [], "lore": [], "factions": [], "events": [],
        "themes": ["身份"], "styleNotes": ["第三人称限知"], "contradictions": []
      }
    \`\`\``)

    expect(parsed?.characters[0]?.name).toBe("林舟")
    expect(parsed?.themes).toEqual(["身份"])
    expect(parseDistillationResponse("{}")).toBe(null)
  })

  it("merges entities when a later chunk uses an earlier alias", () => {
    const first = normalizeChapterDistillation({
      chapterId: "c1",
      chapterTitle: "第一章",
      chunkCount: 1,
      chunkIndex: 0,
      summary: "林舟来到旧城。",
      characters: [
        {
          name: "林舟",
          aliases: ["小舟"],
          description: "年轻调查员",
          evidence: ["林舟来到旧城"],
        },
      ],
      locations: [],
      lore: [],
      factions: [],
      events: [],
      themes: ["身份"],
      styleNotes: [],
      contradictions: [],
    })
    const second = normalizeChapterDistillation({
      chapterId: "c2",
      chapterTitle: "第二章",
      chunkCount: 1,
      chunkIndex: 0,
      summary: "小舟发现线索。",
      characters: [
        {
          name: "小舟",
          description: "查到一封旧信",
          evidence: ["小舟拆开旧信"],
        },
      ],
      locations: [],
      lore: [],
      factions: [],
      events: [],
      themes: [],
      styleNotes: [],
      contradictions: [],
    })

    expect(first).not.toBeNull()
    expect(second).not.toBeNull()
    if (!(first && second)) {
      throw new Error("Expected both chapter results to be valid")
    }
    const report = mergeChapterDistillations([first, second])
    expect(report.characters).toHaveLength(1)
    expect(report.characters[0]?.description).toContain("旧信")
    expect(report.characters[0]?.sourceChapterIds).toEqual(["c1", "c2"])
  })

  it("parses the whole-book synthesis", () => {
    expect(
      parseBookSynthesis(
        '{"summary":"完整梗概","themes":["选择"],"styleNotes":[],"contradictions":[],"openQuestions":["信件来源"]}'
      )
    ).toMatchObject({ summary: "完整梗概", openQuestions: ["信件来源"] })
  })
})
