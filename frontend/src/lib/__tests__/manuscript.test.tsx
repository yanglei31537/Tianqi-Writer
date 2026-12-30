import { act, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { AgentReceipts } from "@/components/agent-receipts"
import { ComposeDock } from "@/components/compose-dock"
import TiptapEditor from "@/components/tiptap-editor"
import { getActiveEditor } from "@/lib/active-editor"
import { editorHtmlToPlainText, plainTextToEditorHtml } from "@/lib/agent-changes"
import { composeApi } from "@/lib/api/compose"
import { insertManuscript } from "@/lib/insert-manuscript"
import { parseManuscript } from "@/lib/manuscript"

vi.mock("@/components/ai-model-select", () => ({ AiModelSelect: () => null }))
afterEach(() => {
  vi.restoreAllMocks()
})

const draft =
  "```markdown\r\n# **序幕**\r\n## 码头\r\n　　“**开船**吗？”\r\n“等一等。”\r\n  \r\n<灯> & 雾\r\n```"

function activeEditor() {
  const editor = getActiveEditor()
  if (!editor) {
    throw new Error("编辑器未挂载")
  }
  return editor
}

describe("章节草稿", () => {
  it("区分标题、对白、空白与行内加粗，模型标签不能生成真实元素", () => {
    expect(plainTextToEditorHtml(draft)).toBe(
      "<h2><strong>序幕</strong></h2><h3>码头</h3><p>“<strong>开船</strong>吗？”</p><p>“等一等。”</p><p>&lt;灯&gt; &amp; 雾</p>"
    )
    expect(plainTextToEditorHtml('**<img src=x onerror="alert(1)">**')).toBe(
      "<p><strong>&lt;img src=x onerror=&quot;alert(1)&quot;&gt;</strong></p>"
    )
  })

  it("保留分隔符、算式、字面井号、未配对的标记和内文反引号", () => {
    const literal = "#16号门\n2**3**2，x ** y ** z\n***\n---\n**未完\n她说：```\n“等一等。”"
    expect(editorHtmlToPlainText(plainTextToEditorHtml(literal))).toBe(literal)
    expect(plainTextToEditorHtml("```text\n\n```")).toBe("")
  })

  it("只有完全重复且另有正文的首行标题才去重", () => {
    expect(plainTextToEditorHtml("# 第一章 序幕\n天亮了。", "序幕")).toBe(
      "<h2>第一章 序幕</h2><p>天亮了。</p>"
    )
    expect(plainTextToEditorHtml("# 序幕", "序幕")).toBe("<h2>序幕</h2>")
    expect(plainTextToEditorHtml("序幕\n天亮了。", "序幕")).toBe("<p>序幕</p><p>天亮了。</p>")
    expect(plainTextToEditorHtml("# 序幕\r天亮了。", "序幕")).toBe("<p>天亮了。</p>")
    expect(plainTextToEditorHtml("***")).toBe('<p style="text-align: center;">***</p>')
  })

  it("待采用预览与章节使用相同格式，资料显示原文", () => {
    const proposal = { mode: "append" as const, path: "章节内容/001-序幕.md", content: draft }
    render(
      <AgentReceipts
        busy={false}
        messageId="reply"
        onUpdate={vi.fn()}
        receipt={{
          proposals: [
            { ...proposal, kind: "chapter" },
            { ...proposal, kind: "document", path: "小说资料/纪事.md" },
          ],
        }}
        sessionId="chat"
      />
    )
    const card = screen.getByRole("region", { name: "待采用的草稿 · 章节内容/001-序幕.md" })
    expect(card).not.toHaveTextContent("**")
    expect(card).not.toHaveTextContent("```")
    expect(card.querySelector("h2")).toBeNull()
    expect(card.querySelector("h3")).toHaveTextContent("码头")
    expect(card.querySelector("p strong")).toHaveTextContent("开船")
    expect(
      screen.getByRole("region", { name: "待采用的草稿 · 小说资料/纪事.md" })
    ).toHaveTextContent("**开船**")
  })

  it("全选后插入新段保留原文，只撤销一次即可恢复", () => {
    render(<TiptapEditor content="<p><em>原文</em></p>" />)
    const editor = activeEditor()
    const original = editor.getHTML()
    act(() => {
      editor.commands.selectAll()
      expect(
        insertManuscript(editor, parseManuscript(draft, "序幕"), editor.state.selection.to)
      ).toBe(true)
    })
    expect(editor.getHTML()).toBe(
      `${original}<h3>码头</h3><p>“<strong class="font-bold">开船</strong>吗？”</p><p>“等一等。”</p><p>&lt;灯&gt; &amp; 雾</p>`
    )
    act(() => {
      editor.commands.undo()
    })
    expect(editor.getHTML()).toBe(original)
  })

  it("选区改写采用前仅预览，替换时保留句首、句尾、样式和撤销边界", async () => {
    const answer = "```md\n**潮**<灯>\n```"
    vi.spyOn(composeApi, "stream").mockImplementation((_args, emit) => {
      emit({ type: "done", finishReason: "stop", variants: [{ text: answer, wordCount: 2 }] })
      return Promise.resolve()
    })
    render(
      <>
        <TiptapEditor content="<p><em>海风起。</em></p>" />
        <ComposeDock chapterId="改写" chapterTitle="序幕" projectId="模拟书" />
      </>
    )
    const editor = activeEditor()
    const original = editor.getHTML()
    act(() => {
      editor.commands.setTextSelection({ from: 2, to: 3 })
    })
    fireEvent.click(screen.getByRole("button", { name: "改写" }))
    const preview = await screen.findByLabelText("AI 草稿")
    expect(preview.querySelector("p strong")).toHaveTextContent("潮")
    expect(preview).not.toHaveTextContent("```")
    expect(editor.getHTML()).toBe(original)
    fireEvent.click(screen.getByRole("button", { name: "采用" }))
    expect(editor.getText()).toBe("海潮<灯>起。")
    expect(editor.getHTML()).toContain("&lt;灯&gt;")
    expect(editor.view.dom.querySelector("strong")).toHaveTextContent("潮")
    expect(
      [...editor.view.dom.querySelectorAll("em")].map((item) => item.textContent).join("")
    ).toBe("海潮<灯>起。")
    act(() => {
      editor.commands.undo()
    })
    expect(editor.getHTML()).toBe(original)
  })

  it("多段替换与选区前后自然衔接，空草稿不能清空选区", () => {
    render(<TiptapEditor content="<p>海风起。</p>" />)
    const editor = activeEditor()
    const target = { from: 2, to: 3 }
    act(() => {
      expect(insertManuscript(editor, [], target)).toBe(false)
      expect(insertManuscript(editor, parseManuscript("潮退。\n风又"), target)).toBe(true)
    })
    expect(editor.getHTML()).toBe("<p>海潮退。</p><p>风又起。</p>")
  })
})
