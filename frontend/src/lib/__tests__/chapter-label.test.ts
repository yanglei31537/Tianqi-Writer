import { describe, expect, it } from "vitest"
import { chapterLabel } from "@/lib/chapter-label"

describe("chapterLabel", () => {
  it("adds the chapter number to a bare title", () => {
    expect(chapterLabel(3, "顺济号")).toBe("第 3 章 顺济号")
  })

  it("leaves titles that already carry a number alone", () => {
    expect(chapterLabel(3, "第 3 章 顺济号")).toBe("第 3 章 顺济号")
    expect(chapterLabel(12, "第十二章　潮信")).toBe("第十二章　潮信")
    expect(chapterLabel(1, "第一回 风起")).toBe("第一回 风起")
  })

  it("does not mistake an ordinary title starting with 第 for a numbered one", () => {
    expect(chapterLabel(2, "第三者")).toBe("第 2 章 第三者")
  })
})
