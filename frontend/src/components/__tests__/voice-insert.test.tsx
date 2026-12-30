import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { getActiveEditor } from "@/lib/active-editor"
import { agentWorkspace } from "@/lib/agent-task"
import { aiApi, api, type ProjectDocument } from "@/lib/api"
import { agentToolsApi } from "@/lib/api/agent-tools"
import { flushPendingWrites } from "@/lib/pending-writes"
import { AIChatContent } from "../ai-chat-content"
import { ComposeDock } from "../compose-dock"
import { MarkdownDocumentEditor } from "../markdown-document-editor"
import TiptapEditor from "../tiptap-editor"

// Keep the original callback across rerenders to simulate delayed transcription.
interface VoiceProps {
  disabled?: boolean
  onInsert: (text: string) => true | string
  onStart: () => void
}
let complete: VoiceProps["onInsert"]
vi.mock("@/components/voice-input", () => ({
  VoiceInput: ({ disabled, onStart, onInsert }: VoiceProps) => (
    <button
      disabled={disabled}
      onClick={() => {
        onStart()
        complete = onInsert
      }}
      type="button"
    >
      语音输入
    </button>
  ),
}))
vi.mock("@/components/ai-model-select", () => ({ AiModelSelect: () => null }))
vi.mock("@/components/agent-context-controls", () => ({ AgentContextControls: () => null }))

function start() {
  fireEvent.click(screen.getByRole("button", { name: "语音输入" }))
}

function activeEditor() {
  const editor = getActiveEditor()
  if (!editor) {
    throw new Error("正文编辑器尚未挂载")
  }
  return editor
}

function confirm(text: string) {
  let result: true | string = ""
  act(() => {
    result = complete(text)
  })
  return result
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe("语音输入目标", () => {
  it("只改 Agent 草稿，保留前后文字和光标，切换会话或文件后拒绝迟到的结果", async () => {
    vi.spyOn(aiApi, "listSessions").mockResolvedValue([])
    vi.spyOn(aiApi, "getMessages").mockResolvedValue([])
    vi.spyOn(agentToolsApi, "listSkills").mockResolvedValue([])
    const send = vi.spyOn(aiApi, "streamChat").mockResolvedValue(undefined)
    const client = new QueryClient()
    const workspace = agentWorkspace("voice-book")
    const chat = (file: string) => (
      <QueryClientProvider client={client}>
        <AIChatContent activeFileId={file} projectId="voice-book" />
      </QueryClientProvider>
    )
    const view = render(chat("甲"))
    const field = screen.getByLabelText<HTMLTextAreaElement>("写作需求")
    await waitFor(() => expect(screen.getByText("语音输入")).toBeEnabled())
    fireEvent.change(field, { target: { value: "旧故事" } })
    field.setSelectionRange(0, 1)
    start()
    field.setSelectionRange(3, 3)
    expect(confirm("新编")).toBe(true)
    expect(field).toHaveValue("新编故事")
    await waitFor(() => expect(field).toHaveFocus())
    expect([field.selectionStart, field.selectionEnd]).toEqual([2, 2])
    start()
    view.rerender(chat("乙"))
    expect(confirm("错文件")).toContain("已改变")
    start()
    act(() => workspace.update((state) => ({ ...state, sessionId: "other" })))
    expect(confirm("错会话")).toContain("已改变")
    expect(workspace.getSnapshot().input).toBe("新编故事")
    expect(send).not.toHaveBeenCalled()
  })

  it("正文按录音前选区插入纯文本和段落，撤销一步只撤销听写", () => {
    const changes = vi.fn()
    render(
      <TiptapEditor chapterId="甲" content="<p>海风起</p>" onUpdate={changes} projectId="书" />
    )
    const editor = activeEditor()
    act(() => {
      editor.commands.insertContentAt(4, "。")
      editor.commands.setTextSelection({ from: 2, to: 3 })
    })
    changes.mockClear()
    start()
    act(() => {
      editor.commands.setTextSelection(1)
    })
    expect(confirm("潮<灯>\n又")).toBe(true)
    expect(editor.getHTML()).toBe("<p>海潮&lt;灯&gt;</p><p>又起。</p>")
    expect(changes).toHaveBeenCalledTimes(1)
    act(() => {
      editor.commands.undo()
    })
    expect(editor.getHTML()).toBe("<p>海风起。</p>")
  })

  it("在空白正文遵循当前加粗设置，紧接着键入的文字单独撤销", () => {
    render(<TiptapEditor chapterId="甲" content="" projectId="书" />)
    const editor = activeEditor()
    act(() => {
      editor.commands.toggleBold()
    })
    start()
    expect(confirm("海风")).toBe(true)
    expect(editor.getHTML()).toContain('<strong class="font-bold">海风</strong>')
    act(() => {
      editor.commands.insertContent("。")
      editor.commands.undo()
    })
    expect(editor.getText()).toBe("海风")
  })

  it("正文全选时追加，原文被改或切章后不写入", () => {
    const chapter = (id: string) => (
      <TiptapEditor chapterId={id} content={`<p>${id}</p>`} key={id} projectId="书" />
    )
    const view = render(chapter("潮声"))
    const editor = activeEditor()
    act(() => {
      editor.commands.selectAll()
    })
    start()
    expect(confirm("渐远")).toBe(true)
    expect(editor.getText()).toBe("潮声渐远")
    start()
    act(() => {
      editor.commands.insertContentAt(5, "。")
    })
    expect(confirm("不应插入")).toContain("已改变")
    expect(editor.getText()).toBe("潮声渐远。")
    start()
    view.rerender(chapter("海风"))
    expect(confirm("旧章")).toContain("已改变")
    expect(getActiveEditor()?.getText()).toBe("海风")
  })

  it("资料按选区插入，保护全文并通过原保存队列写入，切换后不串稿", async () => {
    const save = vi
      .spyOn(api.novelWorkspace, "saveDocument")
      .mockResolvedValue({ success: true, savedAt: "v2" })
    const client = new QueryClient()
    for (const id of ["甲", "乙"]) {
      client.setQueryData<ProjectDocument>(["project-document", "书", id], {
        id,
        projectId: "书",
        title: id,
        kind: "notes",
        sortOrder: 1,
        path: id,
        content: "春雨落",
        updatedAt: "v1",
      })
    }
    const doc = (id: string) => (
      <QueryClientProvider client={client}>
        <MarkdownDocumentEditor documentId={id} projectId="书" />
      </QueryClientProvider>
    )
    const view = render(doc("甲"))
    const field = screen.getByLabelText<HTMLTextAreaElement>("甲 内容")
    field.setSelectionRange(1, 2)
    start()
    expect(confirm("花")).toBe(true)
    expect(field).toHaveValue("春花落")
    field.select()
    start()
    expect(confirm("。")).toBe(true)
    expect(field).toHaveValue("春花落。")
    await act(async () => {
      expect(await flushPendingWrites()).toBe(true)
    })
    expect(save).toHaveBeenCalledWith("书", "甲", "春花落。", "v1")
    start()
    view.rerender(doc("乙"))
    expect(confirm("旧资料")).toContain("已改变")
    expect(screen.getByLabelText("乙 内容")).toHaveValue("春雨落")
    expect(save).toHaveBeenCalledTimes(1)
  })

  it("补充要求保持单行，手动更改后不覆盖", () => {
    render(<ComposeDock chapterId="一" projectId="书" />)
    const field = screen.getByLabelText("给 AI 的补充要求")
    start()
    expect(confirm("简洁\r\n自然")).toBe(true)
    expect(field).toHaveValue("简洁 自然")
    start()
    fireEvent.change(field, { target: { value: "后来的修改" } })
    expect(confirm("迟到的语音")).toContain("已改变")
    expect(field).toHaveValue("后来的修改")
  })
})
