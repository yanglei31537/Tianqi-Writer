import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useAgentPreferences } from "@/lib/agent-preferences"
import { type AgentSkill, agentToolsApi } from "@/lib/api/agent-tools"
import { AgentContextControls } from "../agent-context-controls"

vi.mock("@/components/ai-model-select", () => ({ AiModelSelect: () => null }))

const builtin: AgentSkill = {
  id: "builtin:continue",
  name: "剧情续写",
  description: "续写正文",
  instructions: "保持人物状态。",
  category: "writing",
  builtIn: true,
  projectId: null,
  isEnabled: true,
  manualOnly: false,
}
const custom: AgentSkill = {
  ...builtin,
  id: "custom",
  name: "修辞",
  instructions: "<b>依照原文</b>",
  builtIn: false,
  category: "imported",
  resourcePaths: ["references/style.md"],
  triggers: ["长短句"],
  fileCount: 2,
  manualOnly: true,
  manualOnlyLocked: true,
}

function Controls({ id }: { id: string }) {
  const controls = useAgentPreferences(id)
  return (
    <AgentContextControls
      {...controls}
      fileRefs={[]}
      model={null}
      onFileRefsChange={vi.fn()}
      onModelChange={vi.fn()}
      onWriteModeChange={vi.fn()}
      projectId={id}
      writeMode="auto"
    />
  )
}

function page(id: string) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <Controls id={id} key={id} />
    </QueryClientProvider>
  )
}

function click(name: string) {
  fireEvent.click(screen.getByRole("button", { name }))
}

function option(name: string) {
  return screen.getByRole("menuitemcheckbox", { name })
}

function openSettings() {
  fireEvent.keyDown(screen.getByRole("button", { name: "助手偏好设置" }), { key: "Enter" })
}

beforeEach(() => {
  vi.spyOn(agentToolsApi, "listSkills").mockResolvedValue([builtin, custom])
  vi.spyOn(agentToolsApi, "listContextFiles").mockResolvedValue([])
})
afterEach(() => {
  window.localStorage.clear()
  vi.restoreAllMocks()
})

describe("写作技能库", () => {
  it("默认允许联网、思考和自动选用，明确关闭后只在这本书生效", () => {
    const view = render(page("甲"))
    expect(screen.queryByRole("button", { name: "联网" })).toBeNull()
    expect(screen.queryByRole("button", { name: "思考" })).toBeNull()
    openSettings()
    const names = ["联网检索", "深度思考", "自动选用技能"]
    for (const name of names) {
      expect(option(name)).toBeChecked()
      fireEvent.click(option(name))
    }
    view.rerender(page("乙"))
    openSettings()
    for (const name of names) {
      expect(option(name)).toBeChecked()
    }
    view.rerender(page("甲"))
    openSettings()
    for (const name of names) {
      expect(option(name)).not.toBeChecked()
    }
  })

  it("固定跨页保留，其他作品没有这条记录，停用后不能再固定", async () => {
    const view = render(page("甲"))
    click("技能库")
    await screen.findByText("保持人物状态。")
    expect(screen.queryByRole("button", { name: "编辑" })).toBeNull()
    click("固定使用")
    expect(screen.getByText("取消固定后，助手仍可按需选用此技能。")).toBeInTheDocument()
    view.rerender(page("乙"))
    click("技能库")
    await screen.findByText("保持人物状态。")
    expect(screen.queryByRole("button", { name: "取消固定" })).toBeNull()
    view.rerender(page("甲"))
    await screen.findByText("@剧情续写")
    click("技能库")
    click("已固定")
    expect(screen.queryByRole("button", { name: "修辞" })).toBeNull()
    click("取消固定")
    expect(screen.getByText("没有符合条件的技能")).toBeInTheDocument()
    view.unmount()
    vi.mocked(agentToolsApi.listSkills).mockResolvedValue([{ ...builtin, isEnabled: false }])
    render(page("甲"))
    click("技能库")
    click("已停用")
    expect(await screen.findByRole("button", { name: "固定使用" })).toBeDisabled()
  })

  it("搜索并检查手动技能，显示原样文本和附件，尊重包内限制", async () => {
    render(page("甲"))
    click("技能库")
    fireEvent.change(screen.getByLabelText("搜索技能"), { target: { value: "长短句" } })
    await screen.findByText("<b>依照原文</b>")
    expect(screen.getByText("references/style.md")).toBeInTheDocument()
    expect(screen.getByRole("switch", { name: "允许自动选用" })).toBeDisabled()
    click("编辑")
    expect(screen.getByLabelText("技能指令")).toHaveValue(custom.instructions)
    expect(screen.getByRole("switch", { name: "允许自动选用" })).toBeDisabled()
  })

  it("停用已固定的自定义技能会取消固定，重新启用后仍由作者决定是否固定", async () => {
    const update = vi.spyOn(agentToolsApi, "updateSkill").mockImplementation((_, patch) => {
      vi.mocked(agentToolsApi.listSkills).mockResolvedValue([builtin, { ...custom, ...patch }])
      return Promise.resolve({ success: true })
    })
    const view = render(page("甲"))
    click("技能库")
    fireEvent.click(await screen.findByRole("button", { name: "修辞" }))
    click("固定使用")
    fireEvent.click(screen.getByRole("switch", { name: "启用技能" }))
    await waitFor(() => expect(screen.getByRole("switch", { name: "启用技能" })).not.toBeChecked())
    expect(update).toHaveBeenCalledWith(custom.id, { isEnabled: false })
    expect(screen.getByRole("button", { name: "固定使用" })).toBeDisabled()
    fireEvent.click(screen.getByRole("switch", { name: "启用技能" }))
    await waitFor(() => expect(screen.getByRole("button", { name: "固定使用" })).toBeEnabled())
    view.unmount()
    render(page("甲"))
    click("技能库")
    await screen.findByText("保持人物状态。")
    click("已固定")
    expect(screen.getByText("没有符合条件的技能")).toBeInTheDocument()
  })

  it("新建和导入分别传递作品范围与自动选用选项", async () => {
    const create = vi
      .spyOn(agentToolsApi, "createSkill")
      .mockResolvedValue({ id: "custom", success: true })
    const upload = vi.spyOn(agentToolsApi, "importSkill").mockResolvedValue({
      id: "custom",
      success: true,
      skill: { ...custom, fileCount: 2 },
    })
    render(page("甲"))
    click("技能库")
    click("新建技能")
    fireEvent.change(screen.getByLabelText("技能名称"), { target: { value: "修辞" } })
    fireEvent.change(screen.getByLabelText("技能指令"), { target: { value: "保留语言风格" } })
    click("创建技能")
    await waitFor(() =>
      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({ projectId: "甲", manualOnly: false })
      )
    )
    fireEvent.click(await screen.findByRole("button", { name: "导入技能" }))
    expect(screen.getByRole("switch", { name: "允许自动选用" })).toBeChecked()
    fireEvent.click(screen.getByRole("switch", { name: "所有作品可用" }))
    fireEvent.click(screen.getByRole("switch", { name: "允许自动选用" }))
    const file = new File(["正文"], "SKILL.md")
    fireEvent.change(screen.getByLabelText("选择技能文件"), { target: { files: [file] } })
    click("确认导入")
    await waitFor(() => expect(upload).toHaveBeenCalledWith(file, undefined, true))
    await screen.findByRole("button", { name: "导入技能" })
  })
})
