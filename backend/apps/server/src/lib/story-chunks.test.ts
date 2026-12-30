import { describe, expect, it, vi } from "vitest"

vi.mock("../db", () => ({ db: {} }))

import { chunkLongText, longTextSearchTerms, normalizeStoryText } from "./story-chunks"

describe("persistent long-text chunking", () => {
  it("normalizes rich chapter HTML into readable text", () => {
    expect(normalizeStoryText("<p>第一段&nbsp;内容</p><p>第二段</p>")).toBe(
      "第一段 内容\n\n 第二段"
    )
  })

  it("splits a long chapter into overlapping bounded chunks", () => {
    const content = `开篇。${"山河故人终会重逢。".repeat(700)}`
    const chunks = chunkLongText(content, 1200)

    expect(chunks.length).toBeGreaterThan(4)
    expect(chunks.every((chunk) => chunk.length <= 1200)).toBe(true)
    expect(chunks.at(-1)).toContain("山河故人终会重逢")
  })

  it("turns long Chinese prose into short safe retrieval terms", () => {
    const terms = longTextSearchTerms(
      "况且女奴们在经过长时间的演变下来已经变得习惯了男人们施加在她们身上的疼痛"
    )

    expect(terms.length).toBeGreaterThan(2)
    expect(terms.every((term) => term.length <= 4)).toBe(true)
  })

  it("bounds non-Chinese retrieval terms below SQLite LIKE limits", () => {
    const terms = longTextSearchTerms("a-very-long-identifier-without-natural-word-boundaries")

    expect(terms.every((term) => term.length <= 24)).toBe(true)
  })
})
