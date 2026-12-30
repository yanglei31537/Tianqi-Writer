import { render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import TiptapEditor from "../tiptap-editor"

describe("TiptapEditor", () => {
  it("renders the editor with the shadcn toolbar", () => {
    render(<TiptapEditor content="<p>Hello world</p>" onUpdate={vi.fn()} />)

    expect(screen.getByTitle("加粗")).toBeInTheDocument()
    expect(screen.getByTitle("高亮")).toBeInTheDocument()
    expect(screen.getByTitle("添加链接")).toBeInTheDocument()
    expect(screen.getByTitle("代码块")).toBeInTheDocument()
    expect(screen.getByText("Hello world")).toBeInTheDocument()
  })

  it("disables undo before any edits", () => {
    render(<TiptapEditor content="" onUpdate={vi.fn()} />)
    expect(screen.getByTitle("撤销")).toBeDisabled()
  })
})
