import { describe, expect, it } from "vitest"
import {
  editorHtmlToPlainText,
  plainTextToEditorHtml,
  titleFromProposalPath,
} from "@/lib/agent-changes"

describe("plainTextToEditorHtml", () => {
  it("turns blank-line and single-line breaks into paragraphs", () => {
    expect(plainTextToEditorHtml("第一段。\n\n第二段。\n第三段。")).toBe(
      "<p>第一段。</p><p>第二段。</p><p>第三段。</p>"
    )
  })

  it("escapes markup in model output instead of rendering it", () => {
    const html = plainTextToEditorHtml('<img src=x onerror="alert(1)">他说“好”。')
    expect(html).not.toContain("<img")
    expect(html).toContain("&lt;img")
    expect(html).toContain("&quot;alert(1)&quot;")
  })

  it("keeps markdown headings as headings below the chapter title level", () => {
    expect(plainTextToEditorHtml("# 第八章\n正文")).toBe("<h2>第八章</h2><p>正文</p>")
  })

  it("returns an empty string for whitespace", () => {
    expect(plainTextToEditorHtml("  \n\n ")).toBe("")
  })
})

describe("editorHtmlToPlainText", () => {
  it("keeps paragraph breaks and drops tags", () => {
    expect(editorHtmlToPlainText("<p>一</p><p>二<strong>三</strong></p>")).toBe("一\n二三")
  })

  it("round-trips adopted text", () => {
    const text = "他把这一行看了三遍。\n公家那本簿子上，没有提船。"
    expect(editorHtmlToPlainText(plainTextToEditorHtml(text))).toBe(text)
  })
})

describe("titleFromProposalPath", () => {
  it("drops the folder, order prefix and extension", () => {
    expect(titleFromProposalPath("章节内容/0008-供销社的账.md")).toBe("供销社的账")
    expect(titleFromProposalPath("小说资料/势力与组织.md")).toBe("势力与组织")
  })

  it("falls back when nothing is left", () => {
    expect(titleFromProposalPath("章节内容/008-.md")).toBe("未命名")
  })
})
