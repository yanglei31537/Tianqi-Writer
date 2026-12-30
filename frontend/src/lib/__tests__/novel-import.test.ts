import { describe, expect, it } from "vitest"
import { splitImportedNovel } from "../novel-import"

describe("splitImportedNovel", () => {
  it("recognizes Chinese chapter headings", () => {
    const chapters = splitImportedNovel(
      "第1章 开端\n天刚亮，他推开了门。\n第2章 转折\n风雨突然来了。"
    )
    expect(chapters).toHaveLength(2)
    expect(chapters[0]).toMatchObject({ title: "第1章 开端", content: "天刚亮，他推开了门。" })
    expect(chapters[1]?.title).toBe("第2章 转折")
  })

  it("preserves a preface before the first chapter", () => {
    const chapters = splitImportedNovel("这是简介\n第一章 初见\n正文")
    expect(chapters[0]?.title).toBe("正文开篇")
    expect(chapters[1]?.title).toBe("第一章 初见")
  })

  it("uses one chapter when no headings exist", () => {
    expect(splitImportedNovel("一整段没有章节标题的正文")).toEqual([
      { id: "chapter-1", title: "正文开篇", content: "一整段没有章节标题的正文" },
    ])
  })
})
