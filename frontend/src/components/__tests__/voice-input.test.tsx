import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { transcribeVoice } from "@/lib/voice-api"
import { startVoiceRecording } from "@/lib/voice-recorder"
import { VoiceInput } from "../voice-input"

vi.mock("@/lib/voice-api", () => ({ transcribeVoice: vi.fn() }))
vi.mock("@/lib/voice-recorder", () => ({ startVoiceRecording: vi.fn(), VOICE_LIMIT_SECONDS: 180 }))

const audio = new Uint8Array([1, 2, 3, 4])
const capture = vi.mocked(startVoiceRecording)
const transcribe = vi.mocked(transcribeVoice)

function recorder() {
  return { cancel: vi.fn(), stop: vi.fn().mockResolvedValue(audio) }
}

function setup(options: { direct?: boolean; getTarget?: () => HTMLElement | null } = {}) {
  const mic = recorder()
  capture.mockResolvedValue(mic)
  transcribe.mockResolvedValue("今天下雨。")
  const onStart = vi.fn()
  const onInsert = vi.fn<(text: string) => true | string>().mockReturnValue(true)
  const view = (scopeKey = "第一章", projectId = "甲", disabled = false) => (
    <VoiceInput
      {...options}
      className="size-7"
      disabled={disabled}
      onInsert={onInsert}
      onStart={onStart}
      projectId={projectId}
      scopeKey={scopeKey}
    />
  )
  const page = render(view())
  return { ...page, mic, onStart, onInsert, view }
}

function button(name: string) {
  return screen.getByRole("button", { name })
}

function click(name: string) {
  fireEvent.click(button(name))
}

function start() {
  click("语音输入")
  return screen.findByRole("button", { name: "停止并识别" })
}

async function review() {
  await start()
  click("停止并识别")
  return screen.findByRole("textbox", { name: "识别结果" })
}

function expectIdle() {
  expect(screen.queryByRole("button", { name: "停止并识别" })).toBeNull()
  expect(screen.queryByRole("button", { name: "取消" })).toBeNull()
  expect(screen.queryByRole("textbox", { name: "识别结果" })).toBeNull()
  expect(screen.queryByRole("dialog")).toBeNull()
}

beforeEach(() => {
  vi.resetAllMocks()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe("本机语音输入", () => {
  it("默认先保存选区，在原处开始和停止，修改听写稿后按回车插入", async () => {
    const { onStart, onInsert } = setup()
    const trigger = button("语音输入")
    expect(trigger).toHaveAttribute("type", "button")
    expect(trigger).toHaveClass("size-7")
    click("语音输入")
    expect(onStart).toHaveBeenCalledBefore(capture)
    expect(capture).toHaveBeenCalledOnce()
    expect(await screen.findByRole("button", { name: "停止并识别" })).toBe(trigger)
    expect(screen.queryByRole("dialog")).toBeNull()
    act(() => capture.mock.calls[0][0].onLevel(0.8))
    act(() => capture.mock.calls[0][0].onLevel(0))
    expect(transcribe).not.toHaveBeenCalled()
    click("停止并识别")
    const field = await screen.findByRole("textbox", { name: "识别结果" })
    await waitFor(() => expect(field).toHaveFocus())
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(screen.queryByRole("button", { name: "确认插入" })).toBeNull()
    expect(screen.queryByRole("button", { name: "复制" })).toBeNull()
    expect(transcribe).toHaveBeenCalledWith(audio, "甲", expect.any(AbortSignal))
    expect(field).toHaveValue("今天下雨。")
    fireEvent.change(field, { target: { value: "  " } })
    fireEvent.keyDown(field, { key: "Enter" })
    const edited = "昨天没下雨。\n今天会下吗？"
    fireEvent.change(field, { target: { value: edited } })
    expect(onInsert).not.toHaveBeenCalled()
    fireEvent.keyDown(field, { key: "Enter" })
    expect(onInsert).toHaveBeenCalledExactlyOnceWith(edited)
    expectIdle()
  })

  it("录音中按回车只结束录音，听写稿中换行或确认中文输入时不插入", async () => {
    const { onInsert, mic } = setup()
    const trigger = await start()
    fireEvent.keyDown(trigger, { key: "Enter" })
    const field = await screen.findByRole("textbox", { name: "识别结果" })
    expect(mic.stop).toHaveBeenCalledOnce()
    expect(transcribe).toHaveBeenCalledOnce()
    fireEvent.keyDown(field, { key: "Enter", shiftKey: true })
    fireEvent.keyDown(field, { key: "Enter", isComposing: true })
    expect(onInsert).not.toHaveBeenCalled()
    expect(field).toHaveValue("今天下雨。")
    fireEvent.keyDown(field, { key: "Escape" })
    expectIdle()
    expect(onInsert).not.toHaveBeenCalled()
  })

  it("直接输入在识别后仅写入一次，不显示弹窗或结果框", async () => {
    render(<textarea aria-label="写作位置" />)
    const target = screen.getByRole("textbox", { name: "写作位置" })
    const { onInsert, rerender, view } = setup({ direct: true, getTarget: () => target })
    target.focus()
    await start()
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(onInsert).not.toHaveBeenCalled()
    fireEvent.keyDown(target, { key: "Enter" })
    await waitFor(() => expect(onInsert).toHaveBeenCalledExactlyOnceWith("今天下雨。"))
    expectIdle()
    rerender(view())
    expect(button("语音输入")).toBeEnabled()
    expect(onInsert).toHaveBeenCalledOnce()
  })

  it("直接插入失败时保留可供手动复制的听写稿，不反复尝试写入", async () => {
    const { onInsert, rerender, view } = setup({ direct: true })
    onInsert.mockReturnValue("原文已改变，请复制文字。")
    const field = (await review()) as HTMLTextAreaElement
    expect(screen.getByRole("alert")).toHaveTextContent("原文已改变")
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(field).toHaveValue("今天下雨。")
    field.select()
    expect(field.selectionStart).toBe(0)
    expect(field.selectionEnd).toBe(field.value.length)
    rerender(view())
    expect(onInsert).toHaveBeenCalledExactlyOnceWith("今天下雨。")
    click("取消")
    expectIdle()
  })

  it("直接输入在识别过程中切换目标，旧录音不得写入任何位置", async () => {
    const { onInsert, rerender, view } = setup({ direct: true })
    const pending = Promise.withResolvers<string>()
    transcribe.mockReturnValueOnce(pending.promise)
    await start()
    click("停止并识别")
    await waitFor(() => expect(transcribe).toHaveBeenCalledOnce())
    rerender(view("第二章"))
    expect(transcribe.mock.calls[0][2].aborted).toBe(true)
    await act(async () => pending.resolve("不该插入第二章"))
    expect(onInsert).not.toHaveBeenCalled()
    expectIdle()
  })

  it("达到上限与手动停止同时发生也只识别一次，取消不会插入", async () => {
    const { mic, onInsert } = setup()
    await start()
    const options = capture.mock.calls[0][0]
    act(() => {
      options.onLimit()
      click("停止并识别")
      options.onError("已停止")
    })
    await screen.findByRole("textbox")
    expect(mic.stop).toHaveBeenCalledOnce()
    expect(transcribe).toHaveBeenCalledOnce()
    click("取消")
    expect(onInsert).not.toHaveBeenCalled()
  })

  it("手动插入失败或目标变为不可写时仍保留修订后的内容", async () => {
    const { onInsert, rerender, view } = setup()
    onInsert.mockReturnValue("原文已改变，请复制文字。")
    const field = await review()
    fireEvent.change(field, { target: { value: "听雨。" } })
    fireEvent.keyDown(field, { key: "Enter" })
    expect(screen.getByRole("alert")).toHaveTextContent("原文已改变")
    expect(field).toHaveValue("听雨。")
    rerender(view("第一章", "甲", true))
    expect(field).toBeInTheDocument()
    fireEvent.keyDown(field, { key: "Enter" })
    click("取消")
    expect(onInsert).toHaveBeenCalledExactlyOnceWith("听雨。")
    expectIdle()
  })

  it("权限失败、设备断开可以重新录音，旧回调无法中断新录音", async () => {
    const { onStart, mic } = setup()
    capture.mockRejectedValueOnce(new Error("请允许麦克风访问。"))
    click("语音输入")
    expect(await screen.findByRole("alert")).toHaveTextContent("请允许麦克风访问")
    click("重试录音")
    await screen.findByRole("button", { name: "停止并识别" })
    const prior = capture.mock.calls[1][0]
    act(() => prior.onError("麦克风已断开。"))
    expect(prior.signal.aborted).toBe(true)
    expect(mic.cancel).toHaveBeenCalledOnce()
    expect(screen.getByRole("alert")).toHaveTextContent("麦克风已断开")
    click("重试录音")
    await screen.findByRole("button", { name: "停止并识别" })
    act(() => {
      prior.onError("旧错误")
      prior.onLimit()
    })
    expect(button("停止并识别")).toBeEnabled()
    expect(mic.stop).not.toHaveBeenCalled()
    expect(onStart).toHaveBeenCalledOnce()
  })

  it("识别失败后直接重用同一段录音", async () => {
    const { mic, onStart } = setup()
    transcribe.mockRejectedValueOnce(new Error("识别服务忙。"))
    await start()
    click("停止并识别")
    expect(await screen.findByRole("alert")).toHaveTextContent("识别服务忙")
    expect(button("重新录音")).toBeEnabled()
    click("重新识别")
    await screen.findByRole("textbox")
    expect(transcribe).toHaveBeenCalledTimes(2)
    expect(transcribe.mock.calls[1][0]).toBe(audio)
    expect(transcribe.mock.calls[0][2].aborted).toBe(true)
    expect(transcribe.mock.calls[1][2].aborted).toBe(false)
    expect(mic.stop).toHaveBeenCalledOnce()
    expect(capture).toHaveBeenCalledOnce()
    expect(onStart).toHaveBeenCalledOnce()
  })

  it("识别失败后改为重录会使用新录音，仍然沿用原选区", async () => {
    const { mic, onStart } = setup()
    const fresh = new Uint8Array([5, 6])
    transcribe.mockRejectedValueOnce(new Error("录音太短。"))
    await start()
    click("停止并识别")
    await screen.findByRole("alert")
    mic.stop.mockResolvedValueOnce(fresh)
    click("重新录音")
    await screen.findByRole("button", { name: "停止并识别" })
    click("停止并识别")
    await screen.findByRole("textbox")
    expect(transcribe.mock.calls[1][0]).toBe(fresh)
    expect(capture).toHaveBeenCalledTimes(2)
    expect(onStart).toHaveBeenCalledOnce()
  })

  it("录音转换失败时只能重录", async () => {
    const { mic } = setup()
    mic.stop.mockRejectedValueOnce(new Error("录音转换失败。"))
    await start()
    click("停止并识别")
    expect(await screen.findByRole("alert")).toHaveTextContent("录音转换失败")
    expect(screen.queryByText("重新识别")).toBeNull()
    expect(transcribe).not.toHaveBeenCalled()
    click("重试录音")
    await screen.findByRole("button", { name: "停止并识别" })
    expect(capture).toHaveBeenCalledTimes(2)
  })

  it("等待授权时按 Esc 取消，随后到达的旧授权会被立即释放", async () => {
    const { mic } = setup()
    const stale = recorder()
    const pending = Promise.withResolvers<ReturnType<typeof recorder>>()
    capture.mockReturnValueOnce(pending.promise)
    click("语音输入")
    fireEvent.keyDown(document, { key: "Escape" })
    expect(capture.mock.calls[0][0].signal.aborted).toBe(true)
    await start()
    await act(async () => pending.resolve(stale))
    expect(stale.cancel).toHaveBeenCalledOnce()
    expect(mic.cancel).not.toHaveBeenCalled()
    expect(button("停止并识别")).toBeEnabled()
  })

  it("停止尚未完成时取消，不会再提交音频", async () => {
    const { mic } = setup()
    const pending = Promise.withResolvers<Uint8Array>()
    mic.stop.mockReturnValueOnce(pending.promise)
    await start()
    click("停止并识别")
    click("取消")
    await act(async () => pending.resolve(audio))
    expect(mic.cancel).toHaveBeenCalledOnce()
    expect(transcribe).not.toHaveBeenCalled()
  })

  it("侧栏隐藏且仍在挂载时立即停止录音", async () => {
    const callbacks = new Set<ResizeObserverCallback>()
    const observer = { observe: vi.fn(), disconnect: vi.fn(), unobserve: vi.fn() }
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: ResizeObserverCallback) {
          callbacks.add(callback)
        }
        observe = observer.observe
        disconnect = observer.disconnect
      }
    )
    const { mic } = setup()
    const trigger = button("语音输入")
    await start()
    expect(observer.observe).toHaveBeenCalledWith(trigger)
    act(() => {
      const entry: ResizeObserverEntry = {
        target: trigger,
        contentRect: new DOMRect(),
        borderBoxSize: [],
        contentBoxSize: [],
        devicePixelContentBoxSize: [],
      }
      for (const notify of callbacks) {
        notify([entry], observer)
      }
    })
    expect(observer.disconnect).toHaveBeenCalled()
    expect(mic.cancel).toHaveBeenCalledOnce()
    expectIdle()
  })

  it.each(["取消", "Esc", "隐藏", "离开", "禁用", "卸载"])("%s时会关掉麦克风", async (reason) => {
    const { mic, rerender, unmount, view } = setup()
    await start()
    if (reason === "隐藏") {
      vi.spyOn(document, "hidden", "get").mockReturnValue(true)
      fireEvent(document, new Event("visibilitychange"))
    } else if (reason === "离开") {
      fireEvent(window, new Event("pagehide"))
    } else if (reason === "禁用") {
      rerender(view("第一章", "甲", true))
      expect(button("语音输入")).toBeDisabled()
    } else if (reason === "卸载") {
      unmount()
    } else if (reason === "Esc") {
      fireEvent.keyDown(document, { key: "Escape" })
    } else {
      click("取消")
    }
    expect(capture.mock.calls[0][0].signal.aborted).toBe(true)
    expect(mic.cancel).toHaveBeenCalledOnce()
    expectIdle()
    expect(transcribe).not.toHaveBeenCalled()
  })

  it.each([
    ["第一章", "乙"],
    ["第二章", "甲"],
    ["第一章", "甲"],
  ])("切换到%s、作品%s或取消时丢弃迟到的结果", async (scope, project) => {
    const { onInsert, view, rerender } = setup()
    const pending = Promise.withResolvers<string>()
    transcribe.mockReturnValueOnce(pending.promise)
    await start()
    click("停止并识别")
    await waitFor(() => expect(transcribe).toHaveBeenCalledOnce())
    if (scope === "第一章" && project === "甲") {
      click("取消")
    } else {
      rerender(view(scope, project))
    }
    expect(transcribe.mock.calls[0][2].aborted).toBe(true)
    expectIdle()
    const current = await review()
    await act(async () => pending.resolve("旧稿"))
    expect(current).toHaveValue("今天下雨。")
    expect(onInsert).not.toHaveBeenCalled()
    rerender(view("第三章", "甲"))
    expectIdle()
  })
})
