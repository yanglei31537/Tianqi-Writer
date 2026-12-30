import { act, fireEvent, render, screen } from "@testing-library/react"
import { createRef } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { getActiveEditor } from "@/lib/active-editor"
import { type ComposeEvent, composeApi } from "@/lib/api/compose"
import { ComposeDock, type ComposeDockHandle } from "../compose-dock"
import TiptapEditor from "../tiptap-editor"

vi.mock("@/components/ai-model-select", () => ({ AiModelSelect: () => null }))

function setup() {
  const pending: PromiseWithResolvers<void>[] = []
  const stream = vi.spyOn(composeApi, "stream").mockImplementation(() => {
    const next = Promise.withResolvers<void>()
    pending.push(next)
    return next.promise
  })
  const changes = vi.fn()
  const ref = createRef<ComposeDockHandle>()
  const chapter = (projectId: string, chapterId: string, content = "海风") => (
    <div key={JSON.stringify([projectId, chapterId])}>
      <TiptapEditor content={`<p>${content}</p>`} onUpdate={changes} />
      <ComposeDock chapterId={chapterId} projectId={projectId} ref={ref} />
    </div>
  )
  const emit = (index: number, event: ComposeEvent) => act(() => stream.mock.calls[index][1](event))
  const finish = async (index: number, ...texts: string[]) => {
    await act(async () => {
      stream.mock.calls[index][1]({
        type: "done",
        finishReason: "stop",
        variants: texts.map((text) => ({ text, wordCount: text.length })),
      })
      pending[index].resolve()
      await pending[index].promise
    })
  }
  return { chapter, ref, stream, pending, changes, emit, finish }
}

function click(name: string) {
  fireEvent.click(screen.getByRole("button", { name }))
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe("正文草稿", () => {
  it("切到别章或别的作品时继续写，回原章才显示，点采用才写入", async () => {
    const { chapter, stream, changes, pending, emit, finish } = setup()
    const page = render(chapter("作品甲", "一"))
    act(() => {
      getActiveEditor()?.commands.selectAll()
    })
    click("续写")
    const signal = stream.mock.calls[0][2]
    page.rerender(chapter("作品甲", "二"))
    expect(signal?.aborted).toBe(false)
    emit(0, { type: "delta", variant: 0, text: "潮水" })
    expect(screen.queryByLabelText("AI 草稿")).toBeNull()
    act(() => {
      getActiveEditor()?.commands.selectAll()
    })
    click("续写")
    expect(stream.mock.calls[1][0].chapterId).toBe("二")
    click("停下")
    pending[1].resolve()
    expect(stream.mock.calls[1][2]?.aborted).toBe(true)
    expect(signal?.aborted).toBe(false)
    expect(screen.queryByLabelText("AI 草稿")).toBeNull()
    page.rerender(chapter("作品乙", "一"))
    await finish(0, "潮水退了。")
    expect(screen.queryByLabelText("AI 草稿")).toBeNull()
    expect(changes).not.toHaveBeenCalled()
    page.rerender(chapter("作品甲", "一"))
    expect(screen.getByText("潮水退了。")).toBeInTheDocument()
    expect(changes).not.toHaveBeenCalled()
    click("采用")
    expect(changes).toHaveBeenCalledWith(expect.stringContaining("潮水退了。"))
    page.rerender(null)
    page.rerender(chapter("作品甲", "一"))
    expect(screen.queryByLabelText("AI 草稿")).toBeNull()
  })

  it("回到正在写的章节后能停下，重复点细纲和旧请求的迟到事件都不会覆盖新稿", async () => {
    const { chapter, ref, stream, pending, emit, finish } = setup()
    const page = render(chapter("作品甲", "三"))
    const writeBeat = () => ref.current?.run({ action: "draft_beat", beatId: "b1" })
    act(() => {
      writeBeat()
      writeBeat()
    })
    page.rerender(null)
    emit(0, { type: "delta", variant: 0, text: "写了一半" })
    page.rerender(chapter("作品甲", "三"))
    expect(screen.getByText("写了一半")).toBeInTheDocument()
    act(writeBeat)
    expect(stream).toHaveBeenCalledTimes(1)
    click("停下")
    expect(stream.mock.calls[0][2]?.aborted).toBe(true)
    expect(screen.getByText("写了一半")).toBeInTheDocument()
    click("换一版")
    expect(stream.mock.calls[1][0]).toEqual(stream.mock.calls[0][0])
    emit(1, { type: "delta", variant: 0, text: "新稿" })
    emit(0, { type: "delta", variant: 0, text: "迟到" })
    emit(0, { type: "done", variants: [{ text: "旧稿", wordCount: 2 }], finishReason: "stop" })
    await act(async () => pending[0].reject(new Error("旧连接断开")))
    expect(screen.getByText("新稿")).toBeInTheDocument()
    expect(screen.queryByRole("alert")).toBeNull()
    await finish(1, "新稿完成")
    click("不要")
    expect(screen.queryByLabelText("AI 草稿")).toBeNull()
  })

  it("离开后断流会保留错误和重试参数，原文有改动时不能直接替换", async () => {
    const { chapter, stream, pending, changes, emit, finish } = setup()
    const page = render(chapter("作品甲", "四"))
    act(() => {
      getActiveEditor()?.commands.selectAll()
    })
    fireEvent.change(screen.getByLabelText("给 AI 的补充要求"), { target: { value: "写得简练" } })
    click("短")
    fireEvent.click(screen.getByTitle("一次写几个版本给你挑"))
    click("改写")
    emit(0, { type: "delta", variant: 0, text: "断流前的草稿" })
    page.rerender(null)
    await act(async () => pending[0].reject(new Error("连接断开")))
    page.rerender(chapter("作品甲", "四", "雨声"))
    expect(screen.getByRole("alert")).toHaveTextContent("连接断开")
    expect(screen.queryByLabelText("AI 草稿")).toBeNull()
    click("重试")
    expect(stream.mock.calls[1][0]).toEqual(stream.mock.calls[0][0])
    fireEvent.click(screen.getByRole("tab", { name: "第 2 版" }))
    page.rerender(null)
    await finish(1, "第一稿", "第二稿")
    page.rerender(chapter("作品甲", "四", "雨声"))
    expect(screen.getByText("第二稿")).toBeInTheDocument()
    click("采用")
    expect(changes).not.toHaveBeenCalled()
    expect(screen.getByText("第二稿")).toBeInTheDocument()
    click("不要")
  })
})
