import { describe, expect, it } from "vitest"
import { countChapters, outlineToMarkdown } from "@/lib/outline-adopt"

const proposals = [
  {
    stage: "第一幕",
    volumeTitle: "潮来",
    chapters: [
      { title: "验潮井", summary: "周海平找到第一本簿子。" },
      { title: "十三号", summary: "公家的簿子缺了同一段。" },
    ],
  },
  { stage: "第二幕", chapters: [{ title: "顺济号", summary: "船回来了，人没回来。" }] },
]

describe("outlineToMarkdown", () => {
  it("numbers chapters continuously across stages", () => {
    const markdown = outlineToMarkdown("三幕式", proposals)
    expect(markdown).toContain("# 大纲（三幕式）")
    expect(markdown).toContain("## 第一幕：潮来")
    expect(markdown).toContain("## 第二幕\n")
    expect(markdown).toContain("### 第 3 章 顺济号\n\n船回来了，人没回来。")
    expect(markdown.endsWith("\n")).toBe(true)
  })

  it("counts every outlined chapter", () => {
    expect(countChapters(proposals)).toBe(3)
    expect(countChapters([])).toBe(0)
  })
})
