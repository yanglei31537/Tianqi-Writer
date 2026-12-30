import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ApiError, api, type ProjectDocument } from "@/lib/api"
import { flushPendingWrites } from "@/lib/pending-writes"
import { MarkdownDocumentEditor } from "../markdown-document-editor"

const key = (id: string) => ["project-document", "book", id]
function fixture(id: string): ProjectDocument {
  return {
    id,
    projectId: "book",
    kind: "notes",
    title: id,
    path: "notes",
    sortOrder: 1,
    content: `${id} 起稿`,
    updatedAt: "v1",
  }
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  for (const id of ["甲", "乙"]) {
    client.setQueryData(key(id), fixture(id))
  }
  const view = (id: string) => (
    <QueryClientProvider client={client}>
      <MarkdownDocumentEditor documentId={id} projectId="book" />
    </QueryClientProvider>
  )
  const editor = render(view("甲"))
  return {
    client,
    select: (id: string) => editor.rerender(view(id)),
    edit: (value: string) => fireEvent.change(screen.getByRole("textbox"), { target: { value } }),
    unmount: editor.unmount,
  }
}
afterEach(() => {
  vi.restoreAllMocks()
})

describe("资料保存", () => {
  it("切换资料和关窗等到上一个请求完成后，再用新版本保存最后的修改", async () => {
    const first = Promise.withResolvers<{ success: boolean; savedAt: string }>()
    const save = vi
      .spyOn(api.novelWorkspace, "saveDocument")
      .mockReturnValueOnce(first.promise)
      .mockResolvedValue({ success: true, savedAt: "v3" })
    const { edit, select, client } = mount()
    edit("甲一")
    select("乙")
    expect(save).toHaveBeenCalledWith("book", "甲", "甲一", "v1")
    expect(screen.getByRole("textbox")).toHaveValue("乙 起稿")
    select("甲")
    expect(screen.getByRole("textbox")).toHaveValue("甲一")
    edit("甲二")
    edit("甲三")
    select("乙")
    const closing = flushPendingWrites()
    expect(save).toHaveBeenCalledTimes(1)
    await act(async () => {
      first.resolve({ success: true, savedAt: "v2" })
      expect(await closing).toBe(true)
    })
    expect(save).toHaveBeenCalledTimes(2)
    expect(save).toHaveBeenLastCalledWith("book", "甲", "甲三", "v2")
    expect(client.getQueryData(key("甲"))).toMatchObject({ content: "甲三", updatedAt: "v3" })
    expect(screen.getByRole("textbox")).toHaveValue("乙 起稿")
    select("甲")
    expect(screen.getByRole("textbox")).toHaveValue("甲三")
  })

  it("后台刷新和版本冲突都不会覆盖本地修改，需确认后才读取新版本", async () => {
    const save = vi
      .spyOn(api.novelWorkspace, "saveDocument")
      .mockRejectedValue(new ApiError("conflict", 409, "stale_content"))
    const remote = { ...fixture("甲"), content: "新版本", updatedAt: "v2" }
    vi.spyOn(api.novelWorkspace, "getDocument").mockResolvedValue(remote)
    const { edit, select, client } = mount()
    edit("尚未同步")
    await act(async () => {
      client.setQueryData(key("甲"), remote)
      expect(await flushPendingWrites()).toBe(false)
    })
    expect(save).toHaveBeenCalledWith("book", "甲", "尚未同步", "v1")
    select("乙")
    expect(await flushPendingWrites()).toBe(false)
    select("甲")
    expect(screen.getByRole("textbox")).toHaveValue("尚未同步")
    expect(save).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole("button", { name: "读取新版本" }))
    fireEvent.click(screen.getByRole("button", { name: "重新读取" }))
    await waitFor(() => expect(screen.getByRole("textbox")).toHaveValue("新版本"))
    expect(await flushPendingWrites()).toBe(true)
  })

  it("保存失败拒绝关窗，重试仍使用原来的版本号", async () => {
    const save = vi
      .spyOn(api.novelWorkspace, "saveDocument")
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue({ success: true, savedAt: "v2" })
    const { edit } = mount()
    edit("这段保留")
    await act(async () => {
      expect(await flushPendingWrites()).toBe(false)
    })
    expect(screen.getByRole("textbox")).toHaveValue("这段保留")
    await act(async () => {
      expect(await flushPendingWrites()).toBe(true)
    })
    expect(save).toHaveBeenLastCalledWith("book", "甲", "这段保留", "v1")
    await waitFor(() => expect(screen.getByText("已保存")).toBeInTheDocument())
  })
})
