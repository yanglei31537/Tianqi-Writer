import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { agentWorkspace } from "@/lib/agent-task"
import { type Project, projectTrashApi } from "@/lib/api/projects"
import { composeTask } from "@/lib/compose-task"
import { registerPendingWrite } from "@/lib/pending-writes"
import { ProjectDeleteDialog } from "../project-trash"

const book: Project = {
  title: "海岸",
  id: "first",
  type: "novel",
  createdAt: "",
  updatedAt: "",
  currentWordCount: 23,
  targetWordCount: null,
  coverImage: null,
  description: null,
  genre: null,
  lastWrittenAt: null,
  status: "draft",
  visibility: "private",
}
const sibling = { ...book, id: "second" }

function ask() {
  const client = new QueryClient()
  client.setQueryData(["projects"], [book, sibling])
  const close = vi.fn()
  render(
    <QueryClientProvider client={client}>
      <ProjectDeleteDialog onClose={close} project={book} />
    </QueryClientProvider>
  )
  fireEvent.click(screen.getByRole("button", { name: "移入回收站" }))
  return { client, close }
}

function runAgent(id: string) {
  const workspace = agentWorkspace(id)
  const initial = workspace.getSnapshot()
  workspace.set({
    ...initial,
    turn: {
      controller: new AbortController(),
      messages: [],
      request: { projectId: id, message: "测试" },
    },
  })
  return () => workspace.set(initial)
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("移入回收站前核对作品状态", () => {
  it("正文保存失败时保留弹窗，不发出删除请求", async () => {
    const move = vi.spyOn(projectTrashApi, "move")
    const unregister = registerPendingWrite(async () => false)
    try {
      const { client, close } = ask()
      expect(await screen.findByRole("alert")).toHaveTextContent("修改没存好")
      expect(close).not.toHaveBeenCalled()
      expect(client.getQueryData(["projects"])).toEqual([book, sibling])
      expect(move).not.toHaveBeenCalled()
    } finally {
      unregister()
    }
  })

  it("本书的 Agent 还在工作时不能移入", async () => {
    const move = vi.spyOn(projectTrashApi, "move")
    const reset = runAgent(book.id)
    try {
      ask()
      expect(await screen.findByRole("alert")).toHaveTextContent("AI 还在工作")
      expect(move).not.toHaveBeenCalled()
    } finally {
      reset()
    }
  })

  it("保护本书其他章节正在生成的草稿", async () => {
    const move = vi.spyOn(projectTrashApi, "move")
    const draft = composeTask(book.id, "chapter")
    draft.set({
      action: "continue",
      active: 0,
      context: [],
      controller: new AbortController(),
      anchor: { before: "", after: "", from: 1, to: 1, selection: "" },
      instruction: "",
      label: "续写",
      settings: { length: "short", model: null, variantCount: 1 },
      status: "streaming",
      texts: ["开头"],
    })
    try {
      ask()
      expect(await screen.findByRole("alert")).toHaveTextContent("AI 还在工作")
      expect(move).not.toHaveBeenCalled()
    } finally {
      draft.set(null)
    }
  })

  it("同名的另一本书运行任务时，只移走指定的书", async () => {
    const move = vi.spyOn(projectTrashApi, "move").mockResolvedValue({ success: true })
    const reset = runAgent(sibling.id)
    try {
      const { client, close } = ask()
      await waitFor(() => expect(close).toHaveBeenCalledOnce())
      expect(move).toHaveBeenCalledWith(book.id)
      expect(client.getQueryData(["projects"])).toEqual([sibling])
      expect(agentWorkspace(sibling.id).getSnapshot().turn).not.toBeNull()
    } finally {
      reset()
    }
  })

  it("服务返回 200 但没有成功标记时不移走任何书", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ success: false }))
    )
    const { client, close } = ask()
    expect(await screen.findByRole("alert")).toHaveTextContent("未能确认操作结果")
    expect(close).not.toHaveBeenCalled()
    expect(client.getQueryData(["projects"])).toEqual([book, sibling])
  })
})
