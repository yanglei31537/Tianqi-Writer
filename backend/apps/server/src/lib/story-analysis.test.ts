import { describe, expect, it } from "vitest"
import { parseChapterStoryAnalysis, storyFactFingerprint } from "./story-analysis"

describe("parseChapterStoryAnalysis", () => {
  it("sanitizes facts and continuity issues", () => {
    const result = parseChapterStoryAnalysis(`{
      "summary":"林舟发现旧钟停在午夜。",
      "facts":[{"category":"foreshadowing","subject":"旧钟","content":"总在午夜停摆","status":"active","evidence":"钟针停在十二点"}],
      "issues":[{"subject":"林舟年龄","content":"前文二十岁，本章写成十八岁","severity":3,"evidence":"十八岁的林舟"}]
    }`)
    expect(result?.facts).toHaveLength(2)
    expect(result?.facts[1]).toMatchObject({ category: "continuity_issue", status: "warning" })
  })

  it("creates stable fingerprints", () => {
    const fact = {
      category: "world_rule" as const,
      subject: "潮汐门",
      content: "午夜开启",
      status: "active" as const,
      severity: 1,
      evidence: "钟响后门开了",
    }
    expect(storyFactFingerprint(fact)).toBe(storyFactFingerprint({ ...fact }))
  })
})
