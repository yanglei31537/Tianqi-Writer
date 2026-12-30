import { describe, expect, it } from "vitest"
import { z } from "zod"
import { checkCall, enabledTools, providerTools } from "./agent-catalog"
import { ToolProblem } from "./agent-library"
import { formatChapter, formatSummary, formatTool } from "./book-format"
import { editorText } from "./editor-text"
import { parseProjectToolCalls } from "./project-agent-protocol"

const path = "当前章节"
function apply(content: string, options: object) {
  const args = { path, ...options }
  const next = formatChapter(content, args)
  expect(editorText(next).text).toBe(editorText(content).text)
  expect(formatChapter(next, args)).toBe(next)
  return next
}

describe("file_format", () => {
  it("routes native and text calls through the write permission check", () => {
    const read = { write: false, network: false }
    const write = { ...read, write: true }
    const call = { name: "file_format", arguments: { path, text: "灯火", bold: true } }
    expect(enabledTools(read)).not.toContain(call.name)
    expect(providerTools(write, true)).toContainEqual(expect.objectContaining({ name: call.name }))
    expect(providerTools(write, false)).toContainEqual(
      expect.objectContaining({
        function: expect.objectContaining({ name: call.name }),
      })
    )
    const parsed = parseProjectToolCalls(
      `[[TOOL_CALLS]]\n${JSON.stringify([call])}\n[[/TOOL_CALLS]]`
    )
    expect(parsed).toEqual([call])
    expect(checkCall(parsed[0], read).ok).toBe(false)
    expect(checkCall(parsed[0], write)).toEqual({ ok: true, call })
  })

  it("offers only bounded editor attributes to tool providers", () => {
    expect(formatTool.access).toBe("write")
    const schema = z.toJSONSchema(formatTool.schema, { target: "draft-7" })
    expect(schema.additionalProperties).toBe(false)
    expect(schema.required).toEqual(["path"])
    expect(schema.properties?.highlight).toMatchObject({
      enum: ["yellow", "green", "blue", "pink", "none"],
    })
    expect(schema.properties?.block).toMatchObject({ enum: ["paragraph", "h1", "h2", "h3"] })
  })

  it("adds combined marks to decoded text without interpreting literal HTML", () => {
    const literal = "&lt;img src=x onerror=alert(1)&gt;&amp;🌊"
    const html = `<p>前${literal}后</p>`
    const next = apply(html, {
      text: "<img src=x onerror=alert(1)>&🌊",
      bold: true,
      italic: true,
      underline: true,
      strike: true,
      highlight: "blue",
    })
    expect(next).toBe(
      `<p>前<strong><em><u><s><mark data-color="#bfdbfe" style="background-color: #bfdbfe; color: inherit;">${literal}</mark></s></u></em></strong>后</p>`
    )
  })

  it("matches through links and inline formatting and leaves unrelated HTML intact", () => {
    const lead = "<p data-note='保留原字节'>另一段&nbsp;&#x2605;</p>"
    const tail = '<img src="cover.jpg"><hr><p hidden>白帆</p>'
    const link = '<a href="https://example.org" target="_blank">'
    const html = `${lead}<p>港口${link}<em>白</em>帆</a>起航。</p>${tail}`
    expect(apply(html, { text: "白帆", bold: true })).toBe(
      `${lead}<p>港口${link}<em><strong>白</strong></em><strong>帆</strong></a>起航。</p>${tail}`
    )
  })

  it("removes only requested marks inside an existing nested run", () => {
    const html =
      '<p><a href="#sea"><strong class="font-bold"><em><u>前中后</u></em></strong></a></p>'
    const wrap = (s: string) => `<strong class="font-bold"><em><u>${s}</u></em></strong>`
    expect(apply(html, { text: "中", bold: false, underline: false, strike: true })).toBe(
      `<p><a href="#sea">${wrap("前")}<em><s>中</s></em>${wrap("后")}</a></p>`
    )
    expect(
      apply("<p><b><i><del><u>取消</u></del></i></b></p>", {
        text: "取消",
        bold: false,
        underline: false,
        italic: false,
        strike: false,
      })
    ).toBe("<p>取消</p>")
  })

  it("recolors or removes only the selected part of a highlight", () => {
    const html = '<p><mark data-color="#fef08a">日月星</mark></p>'
    const updated = apply(html, { text: "月", highlight: "green" })
    expect(updated).toContain('日</mark><mark data-color="#bbf7d0"')
    expect(apply(updated, { text: "月", highlight: "none" })).toBe(
      '<p><mark data-color="#fef08a">日</mark>月<mark data-color="#fef08a">星</mark></p>'
    )
  })

  it("applies block settings and marks to a uniquely anchored paragraph including soft breaks", () => {
    const html =
      '<p>第一段</p><p class="title" style="text-indent: 2em; text-align: right;">雾<br><i>散</i></p>'
    const edited = apply(html, {
      scope: "paragraph",
      text: "散",
      block: "h2",
      align: "center",
      bold: true,
    })
    expect(edited).toBe(
      '<p>第一段</p><h2 class="title" style="text-indent: 2em; text-align: center;"><strong>雾</strong><br><i><strong>散</strong></i></h2>'
    )
    expect(apply(edited, { scope: "paragraph", text: "雾", block: "paragraph", bold: false })).toBe(
      html.replace("right", "center")
    )
  })

  it("keeps images, hidden nodes, code, lists, quotes and empty paragraphs in a chapter", () => {
    const untouched = '<pre><code>保持</code></pre><img src="local.jpg"><p hidden>隐</p><p></p>'
    const html = `<blockquote><h3>潮</h3></blockquote>${untouched}<ul><li><p>汐<code>代码</code></p></li></ul>`
    const next = apply(html, { scope: "document", align: "justify", underline: true })
    expect(next).toBe(
      `<blockquote><h3 style="text-align: justify;"><u>潮</u></h3></blockquote>${untouched}<ul><li><p style="text-align: justify;"><u>汐</u><code>代码</code></p></li></ul>`
    )
  })

  it("does not introduce revisions for an unchanged mark or alignment", () => {
    const html = "<h1 style='text-align:center'><b>已有</b>标题</h1>"
    expect(apply(html, { text: "已有", bold: true, strike: false })).toBe(html)
    expect(apply(html, { text: "标题", scope: "paragraph", block: "h1", align: "center" })).toBe(
      html
    )
  })

  it("preserves quoted CSS declarations and embedded semicolons when aligning a block", () => {
    const style = "font-family: '甲;乙'; background-image: url('data:image/png;base64,AA==');"
    const html = `<p style="${style}">太阳</p>`
    const centered = apply(html, { scope: "document", align: "center" })
    expect(centered).toBe(`<p style="${style} text-align: center;">太阳</p>`)
    expect(apply(centered, { scope: "document", align: "left" })).toBe(
      `<p style="${style} text-align: left;">太阳</p>`
    )
  })

  it("fails closed for malformed markup and bounds repeated long inline attributes", () => {
    const args = { path, scope: "document", bold: false }
    expect(() => formatChapter("<p><b>未闭合</p>", args)).toThrow(ToolProblem)
    const inner = "字<code>段</code>".repeat(110)
    const long = `<p><b><a title="${"a".repeat(10_000)}">${inner}</a></b></p>`
    expect(() => formatChapter(long, args)).toThrow("篇幅上限")
  })

  it("gives a readable summary of scope and operations", () => {
    expect(
      formatSummary({
        path,
        scope: "paragraph",
        text: "风",
        block: "h1",
        align: "center",
        bold: false,
        highlight: "pink",
      })
    ).toBe("「风」所在段落 · 一级标题、居中、取消加粗、粉色高亮")
    expect(formatSummary({ path, scope: "document", highlight: "none" })).toBe("整章 · 取消高亮")
  })

  it("rejects ambiguous, missing, overlapping, cross-block and unsupported selections", () => {
    const html = "<p>风风风</p><p>雨</p><p>晴<code>代码</code></p><p hidden>隐</p>"
    for (const text of ["风", "风风", "雪", "风\n雨", "代码", "晴代码", "隐", "\n雨"]) {
      expect(() => formatChapter(html, { path, text, bold: true })).toThrow(ToolProblem)
    }
    expect(() =>
      formatChapter("<ul><li><p>雨</p></li></ul>", {
        path,
        scope: "paragraph",
        text: "雨",
        block: "h1",
      })
    ).toThrow(ToolProblem)
  })

  it("rejects invalid arguments instead of widening the operation", () => {
    const html = "<p>正文</p>"
    for (const args of [
      { path, text: "正文" },
      { path, bold: true },
      { path, text: "正文", scope: "document", bold: true },
      { path, scope: "paragraph", align: "center" },
      { path, scope: "fragment", text: "正文", block: "h1" },
      { path, text: "正文", align: "right" },
      { path, scope: "document", highlight: 'yellow" onload="alert(1)' },
      { path, scope: "document", align: "left; color: red" },
      { path, scope: "document", block: "script" },
      { path, text: "正文", bold: true, html: "<script>1</script>" },
      { path, text: "\ud83c", italic: true },
      { path, text: " ", underline: false },
      { path, text: "正文", bold: "true" },
      { text: "正文", italic: true },
    ]) {
      expect(() => formatChapter(html, args)).toThrow(ToolProblem)
    }
  })
})
