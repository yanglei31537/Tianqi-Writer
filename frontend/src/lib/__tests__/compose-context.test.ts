import { describe, expect, it } from "vitest"
import { needsSelection, placeDraft, readAnchor, type TextSource } from "@/lib/compose-context"

/** A flat stand-in for a ProseMirror doc: positions are plain string offsets. */
function source(text: string): TextSource {
  return {
    content: { size: text.length },
    textBetween: (from, to) => text.slice(from, to),
  }
}

describe("readAnchor", () => {
  it("splits the text around a selection", () => {
    const anchor = readAnchor(source("潮水退了。他没有回头。天亮了。"), 5, 11)
    expect(anchor.before).toBe("潮水退了。")
    expect(anchor.selection).toBe("他没有回头。")
    expect(anchor.after).toBe("天亮了。")
  })

  it("accepts a reversed selection and clamps to the document", () => {
    const anchor = readAnchor(source("一二三四五"), 99, 3)
    expect(anchor.from).toBe(3)
    expect(anchor.to).toBe(5)
    expect(anchor.selection).toBe("四五")
  })

  it("keeps the text nearest the cursor when the chapter is long", () => {
    const long = `${"前".repeat(13_000)}|${"后".repeat(5000)}`
    const anchor = readAnchor(source(long), 13_000, 13_001)
    expect(anchor.before).toHaveLength(12_000)
    expect(anchor.after).toHaveLength(4000)
  })
})

describe("placeDraft", () => {
  it("inserts a continuation at the cursor", () => {
    const doc = source("潮水退了。")
    const anchor = readAnchor(doc, 5, 5)
    expect(placeDraft(doc, "continue", anchor)).toEqual({ kind: "insert", at: 5 })
  })

  it("clamps a continuation when the text got shorter", () => {
    const anchor = readAnchor(source("潮水退了。他走了。"), 9, 9)
    expect(placeDraft(source("潮水"), "draft_beat", anchor)).toEqual({ kind: "insert", at: 2 })
  })

  it("replaces the selection a rewrite was made for", () => {
    const doc = source("潮水退了。他没有回头。")
    const anchor = readAnchor(doc, 5, 11)
    expect(placeDraft(doc, "rewrite", anchor)).toEqual({ kind: "replace", from: 5, to: 11 })
  })

  it("refuses to replace text the author has changed since", () => {
    const anchor = readAnchor(source("潮水退了。他没有回头。"), 5, 11)
    expect(placeDraft(source("潮水退了。他回头看了一眼。"), "condense", anchor)).toEqual({
      kind: "moved",
    })
  })

  it("knows which actions need a selection", () => {
    expect(needsSelection("continue")).toBe(false)
    expect(needsSelection("draft_beat")).toBe(false)
    expect(needsSelection("custom")).toBe(true)
  })
})
