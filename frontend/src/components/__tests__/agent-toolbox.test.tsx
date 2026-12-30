import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { aiApi } from "@/lib/api/ai"
import { AgentToolbox } from "../agent-toolbox"

afterEach(() => {
  vi.restoreAllMocks()
})

it("工具搜索支持名称和示例，选择只填入提示，重新打开后仍可直接查书", async () => {
  const onPrepare = vi.fn()
  const onRun = vi.fn()
  vi.spyOn(aiApi, "tools").mockResolvedValue([
    { name: "file_format", description: "修改段落的格式", access: "write", title: "调整排版" },
    { name: "skill_view", description: "读取技能内容", access: "read", title: "查看技能" },
  ])
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AgentToolbox mode="review" onPrepare={onPrepare} onRun={onRun} web={false} />
    </QueryClientProvider>
  )
  fireEvent.click(screen.getByTitle("书内工具"))
  expect(await screen.findByText("查看技能")).toBeInTheDocument()
  const input = screen.getByRole("searchbox", { name: "搜索工具和示例" })
  fireEvent.change(input, { target: { value: "SKILL_VIEW" } })
  expect(screen.queryByText("调整排版")).toBeNull()
  fireEvent.change(input, { target: { value: "加粗" } })
  expect(screen.queryByText("查看技能")).toBeNull()
  fireEvent.click(screen.getByText("填入示例"))
  expect(onPrepare).toHaveBeenCalledWith(expect.stringContaining("加粗"))
  expect(onRun).not.toHaveBeenCalled()
  fireEvent.click(screen.getByTitle("书内工具"))
  expect(screen.getByRole("searchbox")).toHaveValue("")
  fireEvent.click(screen.getByText("书中目录"))
  expect(onRun).toHaveBeenCalledWith("/目录")
})
