import { describe, expect, it } from "vitest"
import {
  parseChapterBreakdown,
  parseNamingResult,
  parseStyleProfile,
  sampleNovelText,
} from "./creative-tools"

describe("creative tool helpers", () => {
  it("samples the beginning, middle and end of a long novel", () => {
    const text = Array.from({ length: 100 }, (_, index) => String(index).padStart(3, "0")).join("|")
    const samples = sampleNovelText(text, 3, 30)
    expect(samples).toHaveLength(3)
    expect(samples[0]).toContain("000")
    expect(samples[1]).not.toBe(samples[0])
    expect(samples[2]).toContain("099")
  })

  it("parses a fenced style profile", () => {
    const profile = parseStyleProfile(
      '```json\n{"summary":"短句有力","dimensions":[{"name":"句式","finding":"多短句"}],"skillInstructions":"使用短句推进"}\n```'
    )
    expect(profile?.dimensions[0]?.name).toBe("句式")
  })

  it("rejects an incomplete chapter breakdown", () => {
    expect(parseChapterBreakdown('{"summary":"只有摘要"}', "第一章")).toBeNull()
  })

  it("parses and deduplicates generated names", () => {
    expect(
      parseNamingResult(
        '{"names":[{"name":"照夜","meaning":"照破长夜"},{"name":"照夜","meaning":"重复"},{"name":"沉星","meaning":"星沉于渊"}]}'
      )
    ).toEqual({
      names: [
        { name: "照夜", meaning: "照破长夜" },
        { name: "沉星", meaning: "星沉于渊" },
      ],
    })
  })
})
