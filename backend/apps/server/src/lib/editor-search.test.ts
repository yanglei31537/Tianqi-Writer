import { expect, it } from "vitest"
import { literalQuery, ReplaceSizeError, replaceEditor, searchEditor } from "./editor-search"
import { editorText } from "./editor-text"

it("keeps DOM offsets on malformed Unicode and ignores non-editor subtrees", () => {
  expect(
    editorText("<p>\udc01\udc02🌿<br>灯</p><style>灯</style><p hidden>灯</p><p>亮</p>").text
  ).toBe("��🌿\n灯\n亮")
})
it("never crosses structural paragraph boundaries or turns replacement text into HTML", () => {
  const html = '<p data-mark="灯>灯">灯</p><p>灯</p>'
  expect(searchEditor(html, literalQuery("灯\n灯", false)).count).toBe(0)
  expect(replaceEditor(html, literalQuery("灯", false), "<q>&$1").content).toBe(
    '<p data-mark="灯>灯">&lt;q&gt;&amp;$1</p><p>&lt;q&gt;&amp;$1</p>'
  )
})
it("refuses expansions beyond the chapter byte budget", () => {
  expect(() => replaceEditor("<p>xx</p>", literalQuery("x", true), "甲".repeat(180_000))).toThrow(
    ReplaceSizeError
  )
})

it("keeps empty paragraphs without counting HTML indentation or wrapper blocks", () => {
  const html = "\n<div><p></p>\n  <p>山</p><p></p><p><strong>夜</strong> 风</p></div>\n"
  const { text, parts } = editorText(html)
  expect(text).toBe("\n山\n\n夜 风")
  for (const part of parts) {
    expect(text.slice(part.start, part.end)).toBe(part.value)
  }
})
