import { QueryClient, QueryObserver } from "@tanstack/react-query"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  agentWorkspace,
  fromStoredMessage,
  loadAgentMessages,
  sendAgentTurn,
} from "@/lib/agent-task"
import { type AiStoredMessage, aiApi } from "@/lib/api/ai"
import { ApiError } from "@/lib/api/base"
import { registerPendingWrite } from "@/lib/pending-writes"

const prompt = "核对这一章。"
const session = {
  type: "session",
  sessionId: "session-1",
  provider: "fixture",
  model: "test",
} as const
const receipt = {
  messageId: "reply-1",
  mutations: [{ kind: "chapter" as const, id: "one", path: "第一章" }],
  decisions: {},
  proposals: [],
  additions: [],
}
function setup(projectId: string) {
  const client = new QueryClient()
  const workspace = agentWorkspace(projectId)
  workspace.update((state) => ({ ...state, input: prompt }))
  const start = () =>
    sendAgentTurn({
      client,
      request: {
        projectId,
        message: prompt,
        sessionId: workspace.getSnapshot().sessionId ?? undefined,
      },
      history: [],
      fromComposer: true,
      onLegacyChanges: vi.fn(),
    })
  return { workspace, client, start }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe("Agent 跨页执行", () => {
  it("完成后重拉失败，侧栏和独立页仍显示一份回复，下一次重拉承接真实记录", async () => {
    const { client, start } = setup("refetch-failed")
    const key = ["ai-chat-messages", session.sessionId]
    const observer = new QueryObserver(client, {
      queryKey: key,
      queryFn: () => loadAgentMessages(client, session.sessionId),
      retry: false,
      staleTime: Number.POSITIVE_INFINITY,
      initialData: [] as AiStoredMessage[],
    })
    const get = vi.spyOn(aiApi, "getMessages").mockRejectedValueOnce(new Error("模拟读取失败"))
    const leave = observer.subscribe(vi.fn())
    vi.spyOn(aiApi, "streamChat").mockImplementation((_request, send) => {
      send({ ...session, messageId: receipt.messageId })
      send({ type: "delta", text: "潮水" })
      send({ type: "done", message: "潮水涨了。", ...receipt })
      return Promise.resolve()
    })
    try {
      await start()
      const snapshot = observer.getCurrentResult()
      expect(snapshot.isRefetchError).toBe(true)
      expect(snapshot.data).toMatchObject([
        { role: "user", content: prompt },
        { role: "assistant", id: receipt.messageId, content: "潮水涨了。" },
      ])
      const actual = structuredClone(snapshot.data ?? [])
      actual[0].id = "real-question-id"
      get.mockResolvedValueOnce(actual)
      const refreshed = await observer.refetch()
      expect(refreshed.data).toEqual(actual)
    } finally {
      leave()
    }
  })

  it("旧服务端未给回复编号时，不会把前端临时编号当成可操作的回执", async () => {
    const { client, start } = setup("legacy-receipt")
    vi.spyOn(aiApi, "streamChat").mockImplementation((_request, send) => {
      send(session)
      send({ type: "done", message: "潮水涨了。", ...receipt, messageId: undefined })
      return Promise.resolve()
    })
    await start()
    const rows = client.getQueryData<AiStoredMessage[]>(["ai-chat-messages", session.sessionId])
    expect(rows?.at(-1)?.content).toBe("潮水涨了。")
    expect(rows?.at(-1)?.metadata?.mutations).toBeUndefined()
  })

  it("旧记录只保留协议之前的回复，作者原文不受影响", () => {
    const row: AiStoredMessage = {
      role: "assistant",
      sessionId: session.sessionId,
      id: receipt.messageId,
      model: null,
      provider: null,
      metadata: null,
      createdAt: "2026-01-01",
      content: "灯又亮了。\n[[TOOL_CALLS]]内部参数",
    }
    expect(fromStoredMessage(row)).toMatchObject({ content: "灯又亮了。", internal: true })
    expect(fromStoredMessage({ ...row, role: "user" }).content).toBe(row.content)
    expect(fromStoredMessage({ ...row, content: "<think>内部参数" }).content).not.toContain(
      "内部参数"
    )
  })

  it("空替换和空结束帧不会抹掉正文，离开后仍可取到本轮对话", async () => {
    const { workspace, start, client } = setup("empty-replace")
    const visible: string[] = []
    vi.spyOn(aiApi, "streamChat").mockImplementation((_request, send) => {
      send({ ...session, messageId: receipt.messageId })
      send({ type: "delta", text: "灯亮了。" })
      send({ type: "replace", text: "" })
      visible.push(workspace.getSnapshot().turn?.messages.at(-1)?.content ?? "")
      send({ type: "delta", text: "船靠岸了。" })
      send({ type: "done", message: " ", ...receipt })
      visible.push(workspace.getSnapshot().turn?.messages.at(-1)?.content ?? "")
      return Promise.resolve()
    })
    await start()
    expect(visible).toEqual(["灯亮了。", "灯亮了。船靠岸了。"])
    expect(client.getQueryData(["ai-chat-messages", session.sessionId])).toMatchObject([
      { role: "user", content: prompt },
      { role: "assistant", id: receipt.messageId, content: "灯亮了。船靠岸了。" },
    ])
  })

  it("主动停止保留当前回复，早到的空记录不会覆盖文字或重复追加这一轮", async () => {
    const { workspace, start, client } = setup("abort-stale")
    const key = ["ai-chat-messages", session.sessionId]
    const row = {
      sessionId: session.sessionId,
      provider: null,
      model: null,
      createdAt: "2026-01-01",
    }
    const saved: AiStoredMessage[] = [
      { ...row, id: "original", role: "user", content: prompt, metadata: null },
      {
        ...row,
        id: receipt.messageId,
        role: "assistant",
        content: "",
        metadata: { status: "running", activities: [] },
      },
    ]
    vi.spyOn(aiApi, "streamChat").mockImplementation((_request, send, signal) => {
      send({ ...session, messageId: receipt.messageId })
      client.setQueryData(key, saved)
      send({ type: "delta", text: "潮水退了一半。" })
      workspace.getSnapshot().turn?.controller.abort()
      signal?.throwIfAborted()
      return Promise.resolve()
    })
    await start()
    expect(client.getQueryData(key)).toMatchObject([
      { id: "original", content: prompt },
      {
        id: receipt.messageId,
        content: "潮水退了一半。",
        metadata: { status: "interrupted" },
      },
    ])
    expect(workspace.getSnapshot()).toMatchObject({ turn: null, errorText: null })
    vi.spyOn(aiApi, "getMessages")
      .mockResolvedValueOnce(saved)
      .mockResolvedValueOnce([
        saved[0],
        {
          ...saved[1],
          content: "潮水退了一半。\n\n【本轮中断】已停止执行。",
          metadata: { status: "interrupted", activities: [] },
        },
      ])
    const read = () =>
      client.fetchQuery({
        queryKey: key,
        queryFn: () => loadAgentMessages(client, session.sessionId),
      })
    expect((await read()).at(-1)).toMatchObject({
      content: "潮水退了一半。",
      metadata: { status: "running" },
    })
    expect((await read()).at(-1)).toMatchObject({
      content: "潮水退了一半。\n\n【本轮中断】已停止执行。",
      metadata: { status: "interrupted" },
    })
  })

  it("以服务端核实过的终稿为准，不能把已过滤掉的说法拼回去", async () => {
    const { start, client } = setup("cleaned-final")
    const delayed = Promise.withResolvers<AiStoredMessage[]>()
    vi.spyOn(aiApi, "getMessages").mockReturnValueOnce(delayed.promise).mockResolvedValue([])
    const previousRead = loadAgentMessages(client, session.sessionId)
    vi.spyOn(aiApi, "streamChat").mockImplementation((_request, send) => {
      send({ ...session, messageId: receipt.messageId })
      send({ type: "delta", text: "已保存全部正文。" })
      send({ type: "replace", text: "请先确认草稿。" })
      send({ type: "done", message: "请先确认草稿。", ...receipt, mutations: [] })
      return Promise.resolve()
    })
    await start()
    const rows = client.getQueryData<AiStoredMessage[]>(["ai-chat-messages", session.sessionId])
    expect(rows?.at(-1)?.content).toBe("请先确认草稿。")
    delayed.resolve([])
    expect(await previousRead).toEqual(rows)
    expect(await loadAgentMessages(client, "another-session")).toEqual([])
    const stale = structuredClone(rows ?? [])
    stale[1].metadata = { status: "running", activities: [] }
    stale[1].content = "已保存全部正文。"
    vi.mocked(aiApi.getMessages).mockResolvedValueOnce(stale)
    expect(await loadAgentMessages(client, session.sessionId)).toEqual(rows)
    const final = structuredClone(rows ?? [])
    final[1].metadata = { status: "completed", activities: [], decisions: { edit: "accepted" } }
    final[1].content = "待确认。"
    vi.mocked(aiApi.getMessages).mockResolvedValueOnce(final)
    expect(await loadAgentMessages(client, session.sessionId)).toEqual(final)
  })

  it("保存未结束时切页不会重复发起，未收到会话 ID 也可以手动停止", async () => {
    const pending = Promise.withResolvers<boolean>()
    const unregister = registerPendingWrite(() => pending.promise)
    const { workspace, start } = setup("before-headers")
    const stream = vi.spyOn(aiApi, "streamChat")
    try {
      const leave = workspace.subscribe(vi.fn())
      const run = start()
      leave()
      const remount = agentWorkspace("before-headers")
      expect(remount.getSnapshot().turn?.controller.signal.aborted).toBe(false)
      await start()
      remount.getSnapshot().turn?.controller.abort()
      pending.resolve(true)
      await run
      expect(stream).not.toHaveBeenCalled()
      expect(workspace.getSnapshot()).toMatchObject({ input: prompt, turn: null, errorText: null })
    } finally {
      unregister()
    }
  })

  it("后台仍接收步骤和修改，切到另一部作品不会互相影响", async () => {
    const { workspace, start, client } = setup("book-A")
    const started = Promise.withResolvers<void>()
    const finish = Promise.withResolvers<void>()
    const invalidations = vi.spyOn(client, "invalidateQueries")
    const stream = vi.spyOn(aiApi, "streamChat").mockImplementation(async (_request, send) => {
      started.resolve()
      await finish.promise
      send({ type: "done", message: "写好了。", ...receipt })
    })
    const leave = workspace.subscribe(vi.fn())
    const run = start()
    await started.promise
    leave()
    const [, emit, signal] = stream.mock.calls[0]
    emit(session)
    const step = { id: "read", title: "读原文", type: "tool" as const }
    emit({ type: "step", step: { ...step, status: "running" } })
    emit({ type: "step", step: { ...step, status: "completed" } })
    emit({ type: "delta", text: "正在" })
    emit({ type: "delta", text: "写作" })
    emit({ type: "changes", ...receipt })
    expect(agentWorkspace("book-B").getSnapshot()).toMatchObject({ turn: null, sessionId: null })
    const back = agentWorkspace("book-A").getSnapshot()
    expect(back.sessionId).toEqual(session.sessionId)
    expect(back.turn?.messages.at(-1)).toMatchObject({
      steps: [{ ...step, status: "completed" }],
      content: "正在写作",
      receipt,
    })
    expect(signal?.aborted).toBe(false)
    await start()
    expect(stream).toHaveBeenCalledTimes(1)
    finish.resolve()
    await run
    expect(workspace.getSnapshot()).toMatchObject({ sessionId: session.sessionId, turn: null })
    expect(invalidations).toHaveBeenCalledWith({ queryKey: ["chapter-content", "book-A", "one"] })
    expect(invalidations).not.toHaveBeenCalledWith({ queryKey: ["chapter-content", "book-A"] })
    emit({ type: "delta", text: "迟到事件" })
    expect(workspace.getSnapshot().turn).toBeNull()
  })

  it("离开后连接失败仍保留输入和错误，未修改的正文不会被刷新", async () => {
    const { workspace, start, client } = setup("connection-failed")
    const invalidations = vi.spyOn(client, "invalidateQueries")
    vi.spyOn(aiApi, "streamChat").mockRejectedValue(new ApiError("服务繁忙", 503))
    const leave = workspace.subscribe(vi.fn())
    const run = start()
    leave()
    await run
    expect(agentWorkspace("connection-failed").getSnapshot()).toMatchObject({
      turn: null,
      input: prompt,
      errorText: "服务繁忙",
    })
    expect(invalidations).not.toHaveBeenCalled()
  })
})
