import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { agentToolsApi } from "@/lib/api/agent-tools"
import { aiApi } from "@/lib/api/ai"
import { AIChatContent } from "../ai-chat-content"

vi.mock("@/components/ai-model-select", () => ({ AiModelSelect: () => null }))

const starter = "请为本书编写一个技能，保存到技能库。具体要求如下。\n"
const task = "检查称呼和口吻，列出原句与修改建议。"
const stream = vi.fn(
  async (_url: string, _options: RequestInit) =>
    new Response('event: done\ndata: {"message":"已完成"}\n\n')
)

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
  vi.spyOn(aiApi, "listSessions").mockResolvedValue([])
  vi.spyOn(aiApi, "getMessages").mockResolvedValue([])
  vi.spyOn(agentToolsApi, "listSkills").mockResolvedValue([])
  vi.spyOn(agentToolsApi, "listContextFiles").mockResolvedValue([])
  vi.stubGlobal("fetch", stream)
})

afterEach(() => {
  window.localStorage.clear()
  stream.mockClear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function chat(projectId: string) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <AIChatContent projectId={projectId} />
    </QueryClientProvider>
  )
}

const field = () => screen.getByLabelText<HTMLTextAreaElement>("写作需求")
const edit = (value: string) => fireEvent.change(field(), { target: { value } })
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }))

function start() {
  click("技能库")
  click("让助手编写")
  expect(screen.getByText("编写本书技能")).toBeVisible()
}

async function sent(index = 0) {
  await waitFor(() => {
    expect(stream).toHaveBeenCalledTimes(index + 1)
    expect(field()).toBeEnabled()
  })
  const [url, options] = stream.mock.calls[index]
  expect(url.endsWith("/api/ai/chat/stream")).toBe(true)
  expect(options.method).toBe("POST")
  return JSON.parse(String(options.body))
}

describe("编写本书技能", () => {
  it("全选重写后发送原文和目标，下一条普通消息不携带目标", async () => {
    render(chat("overwrite"))
    start()
    field().select()
    edit(task)
    expect(screen.getByText("编写本书技能")).toBeVisible()
    fireEvent.keyDown(field(), { key: "Enter" })
    expect(await sent()).toMatchObject({
      message: task,
      projectId: "overwrite",
      skillAuthoring: true,
      writeMode: "auto",
      allowProjectWrites: true,
    })
    expect(screen.queryByText("编写本书技能")).toBeNull()
    edit("帮我总结第一章")
    click("发送")
    expect(await sent(1)).not.toHaveProperty("skillAuthoring")
  })

  it("引导只插入一次，取消时保留未发草稿和后来修改的文字", async () => {
    render(chat("cancel"))
    edit(task)
    start()
    start()
    expect(field()).toHaveValue(starter + task)
    click("取消编写本书技能")
    expect(field()).toHaveValue(task)
    start()
    edit("写一份新大纲")
    click("取消编写本书技能")
    expect(field()).toHaveValue("写一份新大纲")
    click("发送")
    expect(await sent()).not.toHaveProperty("skillAuthoring")
  })

  it("审核模式保持审核权限，转为只读后取消目标并隐藏入口", async () => {
    window.localStorage.setItem("openwrite-agent-write-mode", "review")
    render(chat("permissions"))
    start()
    edit(task)
    click("发送")
    expect(await sent()).toMatchObject({
      skillAuthoring: true,
      writeMode: "review",
      allowProjectWrites: false,
    })
    edit(task)
    start()
    click("先给我看")
    fireEvent.click(screen.getByText("只读"))
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })
    expect(screen.queryByText("编写本书技能")).toBeNull()
    expect(field()).toHaveValue(task)
    click("技能库")
    expect(screen.queryByText("让助手编写")).toBeNull()
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })
    click("发送")
    const body = await sent(1)
    expect(body).toMatchObject({ writeMode: "read", allowProjectWrites: false })
    expect(body).not.toHaveProperty("skillAuthoring")
  })

  it("草稿按书隔离，切换对话不带入上一轮目标或引导", async () => {
    vi.spyOn(aiApi, "createSession").mockResolvedValue({
      id: "new-chat",
      projectId: "first",
      title: "新对话",
      createdAt: "2026-01-01",
      updatedAt: "2026-01-01",
    })
    const view = render(chat("first"))
    edit(task)
    start()
    view.rerender(chat("second"))
    expect(screen.queryByText("编写本书技能")).toBeNull()
    expect(field()).toHaveValue("")
    view.rerender(chat("first"))
    expect(screen.getByText("编写本书技能")).toBeVisible()
    click("新建对话")
    await waitFor(() => expect(field()).toHaveValue(task))
    click("发送")
    const body = await sent()
    expect(body).toMatchObject({ message: task, sessionId: "new-chat" })
    expect(body).not.toHaveProperty("skillAuthoring")
  })

  it("独立快捷任务不继承编写目标", async () => {
    render(chat("shortcut"))
    edit(task)
    start()
    fireEvent.click(screen.getByText("继续写作"))
    expect(await sent()).not.toHaveProperty("skillAuthoring")
    expect(screen.queryByText("编写本书技能")).toBeNull()
    expect(field()).toHaveValue(task)
  })

  it("尚未收到会话就断线时恢复草稿和可见目标，重试仍发往技能库", async () => {
    stream.mockRejectedValueOnce(new Error("断线"))
    render(chat("retry"))
    start()
    edit(task)
    click("发送")
    await sent()
    expect(screen.getByText("编写本书技能")).toBeVisible()
    expect(field()).toHaveValue(task)
    click("发送")
    expect(await sent(1)).toMatchObject({ message: task, skillAuthoring: true })
    expect(screen.queryByText("编写本书技能")).toBeNull()
  })
})
