import { Schema } from "@tiptap/pm/model"
import { describe, expect, it } from "vitest"
import { buildTextIndex, locateQuote } from "@/lib/editor-text"

const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { group: "block", content: "inline*" },
    heading: { group: "block", content: "inline*" },
    hardBreak: { group: "inline", inline: true },
    text: { group: "inline" },
  },
  marks: { bold: {} },
})

function doc(...paragraphs: string[]) {
  return schema.node(
    "doc",
    null,
    paragraphs.map((line) => schema.node("paragraph", null, line ? [schema.text(line)] : []))
  )
}

describe("buildTextIndex", () => {
  it("joins paragraphs with one newline and keeps empty ones", () => {
    expect(buildTextIndex(doc("潮水退了。", "", "天亮了。")).text).toBe("潮水退了。\n\n天亮了。")
  })

  it("maps text offsets to document positions across paragraphs", () => {
    const node = doc("潮水退了。", "天亮了。")
    const index = buildTextIndex(node)
    const from = index.posAt(6)
    const to = index.posAt(9)
    expect(node.textBetween(from, to)).toBe("天亮了")
  })

  it("maps through text split by formatting marks", () => {
    const node = schema.node("doc", null, [
      schema.node("paragraph", null, [
        schema.text("他把"),
        schema.text("簿子", [schema.mark("bold")]),
        schema.text("合上。"),
      ]),
    ])
    const index = buildTextIndex(node)
    expect(index.text).toBe("他把簿子合上。")
    expect(node.textBetween(index.posAt(1), index.posAt(5))).toBe("把簿子合")
  })
})

describe("locateQuote", () => {
  it("uses the reported offsets when the text still matches", () => {
    const node = doc("他在裤子上擦了两遍手。")
    const found = locateQuote(buildTextIndex(node), { start: 5, end: 7, quote: "擦了" })
    expect(found && node.textBetween(found.from, found.to)).toBe("擦了")
  })

  it("re-finds the quote nearest to where it was after the author edits", () => {
    const node = doc("新加的一句。他擦了手。", "后来他又擦了一遍。")
    // Reported before the first sentence was added: offsets are now stale.
    const found = locateQuote(buildTextIndex(node), { start: 1, end: 3, quote: "擦了" })
    expect(found && node.textBetween(found.from, found.to)).toBe("擦了")
    expect(found?.from).toBeLessThan(12)
  })

  it("returns null when the quoted text is gone", () => {
    expect(
      locateQuote(buildTextIndex(doc("潮水退了。")), { start: 0, end: 2, quote: "涨潮" })
    ).toBeNull()
  })
})
