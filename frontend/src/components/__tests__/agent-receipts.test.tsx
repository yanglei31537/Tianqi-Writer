import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { type AiReceipt, aiApi, type BookEdit } from "@/lib/api/ai"
import { registerPendingWrite } from "@/lib/pending-writes"
import { AgentReceipts } from "../agent-receipts"

const change: BookEdit = {
  id: "record",
  tool: "workspace_rename",
  label: "更改资料名",
  before: "旅途",
  after: "归来",
  saved: false,
  canUndo: false,
}
const saved: BookEdit = {
  ...change,
  saved: true,
  canUndo: true,
  target: { kind: "document", id: "notes" },
}
const response = {
  messageId: "reply",
  metadata: { activities: [], status: "completed" as const, edits: [saved] },
}

function setup(initial: Partial<AiReceipt>, busy = false) {
  const onUpdate = vi.fn(async () => undefined)
  const view = (receipt: Partial<AiReceipt>, waiting: boolean) => (
    <AgentReceipts
      busy={waiting}
      messageId="reply"
      onUpdate={onUpdate}
      receipt={receipt}
      sessionId="chat"
    />
  )
  const { rerender } = render(view(initial, busy))
  return { onUpdate, refresh: (receipt: Partial<AiReceipt>) => rerender(view(receipt, false)) }
}
const button = (name: string) => screen.getByRole("button", { name })

afterEach(() => {
  vi.restoreAllMocks()
})

describe("书内修改记录", () => {
  it("只提交已有记录的序号和决定，采用后仍能撤销，撤销后不再提供操作", async () => {
    const decide = vi.spyOn(aiApi, "decide").mockResolvedValue(response)
    const { onUpdate, refresh } = setup({ edits: [change] }, true)
    expect(button("采用")).toBeDisabled()
    refresh({ edits: [change] })
    fireEvent.click(button("采用"))
    await waitFor(() => expect(onUpdate).toHaveBeenCalledWith(undefined, saved))
    expect(decide).toHaveBeenCalledWith("chat", "reply", {
      action: "adopt",
      kind: "edit",
      index: 0,
    })
    refresh({ edits: [saved], decisions: { "edit-0": "accepted" } })
    expect(screen.getByText("已采用")).toBeInTheDocument()
    fireEvent.click(button("撤销"))
    await waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(2))
    expect(decide).toHaveBeenLastCalledWith("chat", "reply", {
      action: "undo",
      kind: "edit",
      index: 0,
    })
    refresh({ edits: [saved], decisions: { "edit-0": "undone" } })
    expect(screen.getByText("已撤销")).toBeInTheDocument()
    expect(screen.queryByRole("button")).toBeNull()
  })

  it("新建条目不提供撤销删除，放弃时保留原始下标且无需保存编辑器", async () => {
    const decide = vi.spyOn(aiApi, "decide").mockResolvedValue(response)
    const flush = vi.fn(async () => false)
    const release = registerPendingWrite(flush)
    try {
      const edits = [{ ...change, id: "new", saved: true, label: "新增素材" }, change]
      const { onUpdate, refresh } = setup({ edits })
      expect(screen.queryByRole("button", { name: "撤销" })).toBeNull()
      fireEvent.click(button("不要"))
      await waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(1))
      expect(decide).toHaveBeenCalledWith("chat", "reply", {
        action: "dismiss",
        kind: "edit",
        index: 1,
      })
      expect(flush).not.toHaveBeenCalled()
      refresh({ edits, decisions: { "edit-1": "dismissed" } })
      expect(screen.queryByText(change.label)).toBeNull()
      expect(screen.getByText("新增素材")).toBeInTheDocument()
    } finally {
      release()
    }
  })

  it("有未解决的保存冲突时阻止写入，保留待采用内容", async () => {
    const decide = vi.spyOn(aiApi, "decide").mockResolvedValue(response)
    const release = registerPendingWrite(async () => false)
    try {
      setup({ edits: [change] })
      fireEvent.click(button("采用"))
      expect(await screen.findByRole("alert")).toHaveTextContent("保存提示")
      expect(decide).not.toHaveBeenCalled()
      expect(button("采用")).toBeEnabled()
    } finally {
      release()
    }
  })

  it("收起长内容，展开后只显示纯文字", () => {
    const after = `<img src="broken">${"读到这里".repeat(60)}`
    setup({ edits: [{ ...change, after }] })
    const preview = screen.getByText(after)
    expect(preview).not.toBeVisible()
    fireEvent.click(screen.getByText("展开"))
    expect(preview).toBeVisible()
    expect(screen.queryByRole("img")).toBeNull()
  })

  it("自动写入的修改可直接撤销，服务端拒绝后仍显示原有记录", async () => {
    const decide = vi.spyOn(aiApi, "decide").mockRejectedValue(new Error("已有新版本"))
    const { onUpdate } = setup({ edits: [saved] })
    expect(screen.getByText("已写入")).toBeInTheDocument()
    fireEvent.click(button("撤销"))
    expect(await screen.findByRole("alert")).toHaveTextContent("已有新版本")
    expect(decide).toHaveBeenCalledWith("chat", "reply", { action: "undo", kind: "edit", index: 0 })
    expect(onUpdate).toHaveBeenCalledTimes(1)
    expect(screen.getByText("已写入")).toBeInTheDocument()
  })

  it("排版方案展示调整说明与原文，只按普通方案编号采用", async () => {
    const mutation = { id: "chapter", kind: "chapter" as const, path: "第一章", revisionId: "v1" }
    const decide = vi.spyOn(aiApi, "decide").mockResolvedValue({ ...response, mutation })
    const proposal = {
      ...mutation,
      content: "远处的灯亮了。",
      formatSummary: "第一段居中",
      mode: "overwrite" as const,
    }
    const { onUpdate, refresh } = setup({
      proposals: [{ ...proposal, content: proposal.formatSummary }],
    })
    expect(screen.getAllByText(proposal.formatSummary)).toHaveLength(1)
    expect(screen.queryByText("原文")).toBeNull()
    refresh({ proposals: [proposal] })
    const card = screen.getByRole("region", { name: "待采用的格式 · 第一章" })
    expect(card).toHaveTextContent("仅调整格式")
    expect(card).toHaveTextContent(proposal.formatSummary)
    expect(card).toHaveTextContent(proposal.content)
    expect(card).not.toHaveTextContent("替换全文")
    fireEvent.click(button("采用"))
    await waitFor(() => expect(onUpdate).toHaveBeenCalledWith(mutation))
    expect(decide).toHaveBeenCalledWith("chat", "reply", {
      action: "adopt",
      kind: "proposal",
      index: 0,
    })
  })
})
