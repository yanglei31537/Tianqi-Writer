import { render } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { AssistantProse } from "../assistant-prose"

const VISIBLE_MARKERS = /[`#*]/

describe("Agent 正文排版", () => {
  it("还原外层 Markdown 围栏中的标题、强调和段落，保留对话换行和中文缩进", () => {
    const text = [
      "",
      "```markdown",
      "# **退潮邮局**",
      "",
      "## 第一章",
      "　　她说：“*是我*。”",
      "“你终于回来了。”",
      "",
      "",
      "",
      "灯还亮着。",
      "```",
      "",
    ].join("\r\n")
    const { container, getByRole } = render(<AssistantProse text={text} />)
    expect(getByRole("heading", { level: 1 })).toHaveTextContent("退潮邮局")
    expect(getByRole("heading", { level: 2 })).toHaveTextContent("第一章")
    expect(container.querySelector("strong")).toHaveTextContent("退潮邮局")
    expect(container.querySelector("em")).toHaveTextContent("是我")
    expect(container.querySelectorAll("p")).toHaveLength(2)
    expect(container.querySelector("p")?.textContent).toBe("　　她说：“是我。”\n“你终于回来了。”")
    expect(container.textContent).not.toMatch(VISIBLE_MARKERS)
  })

  it("为引用、分隔线、有序和无序列表保留结构和起始编号", () => {
    const text = "> __旧信__\n> 没有署名\n---\n3. 开信\n4. _读信_\n- 海边\n* `**邮局**`"
    const { container, getAllByRole, getByRole } = render(<AssistantProse text={text} />)
    expect(container.querySelector("blockquote")?.textContent).toBe("旧信\n没有署名")
    expect(getByRole("separator")).toBeInTheDocument()
    expect(getAllByRole("list")).toHaveLength(2)
    expect(getAllByRole("listitem")).toHaveLength(4)
    expect(container.querySelector("ol")).toHaveAttribute("start", "3")
    expect(container.querySelector("li em")).toHaveTextContent("读信")
    expect(container.querySelector("li code")).toHaveTextContent("**邮局**")
  })

  it("保留表格中的转义竖线和未完成的下一行", () => {
    const text = "角色 | 地点\n:---|---:\n**小林** | 海\\|岸\n| 老陈"
    const { container, getAllByRole } = render(<AssistantProse text={text} />)
    expect(getAllByRole("columnheader")).toHaveLength(2)
    expect(getAllByRole("cell")).toHaveLength(2)
    expect(container.querySelector("td strong")).toHaveTextContent("小林")
    expect(getAllByRole("cell")[1]).toHaveTextContent("海|岸")
    expect(container).toHaveTextContent("| 老陈")
  })

  it("流式内容随时可见，围栏闭合后恢复正常排版", () => {
    const text = "```md\n### 开头\n这是**未完成"
    const { container, getByRole, rerender } = render(<AssistantProse text={text} />)
    expect(getByRole("heading", { level: 3 })).toHaveTextContent("开头")
    expect(container).toHaveTextContent("未完成")
    rerender(<AssistantProse text={`${text}的信**\n\`\`\``} />)
    expect(container.querySelector("strong")).toHaveTextContent("未完成的信")
    expect(container.textContent).not.toContain("`")
  })

  it("完整或未闭合的代码块按原样展示，不解析里面的格式", () => {
    const code = "  # **原文**\n\n  x = 2 * 3"
    const { container, rerender } = render(<AssistantProse text={`说明\n~~~py\n${code}`} />)
    expect(container.querySelector("pre code")?.textContent).toBe(code)
    rerender(<AssistantProse text={`说明\n~~~py\n${code}\n~~~\n**后文**`} />)
    expect(container.querySelector("pre code")?.textContent).toBe(code)
    expect(container.querySelector("strong")).toHaveTextContent("后文")
  })

  it("无语言围栏以粗体开篇时也能排版，正文里的比较表达式保持原样", () => {
    const text = "```\n\n**出发**\n> 0.5\n```"
    const { container } = render(<AssistantProse text={text} />)
    expect(container.querySelector("strong")).toHaveTextContent("出发")
    expect(container.querySelector("p")?.textContent).toBe("出发\n> 0.5")
  })

  it("保留单独的井号、算式、下划线、转义符号和残缺的标记", () => {
    const text =
      "#话题和 C#，2 * 3 * 4，2*3*4，file_name_v2，$x_i + x_j$，\\*原文\\*，**未完\n>= 10\n>0"
    const { container } = render(<AssistantProse text={text} />)
    expect(container.textContent).toBe(text.replaceAll("\\", ""))
    expect(container.querySelector("em, strong")).toBeNull()
  })

  it("识别无语言围栏中的标题和紧随列表的场景分隔线，不截断超长段落", () => {
    const paragraph = "迟来的回信。".repeat(4000)
    const text = ["```", "## 潮声 ##", "- 第一次潮汐", "* * *", paragraph, "```"].join("\n")
    const { container, getByRole } = render(<AssistantProse text={text} />)
    expect(getByRole("heading").textContent).toBe("潮声")
    expect(getByRole("listitem")).toHaveTextContent("第一次潮汐")
    expect(getByRole("separator")).toBeInTheDocument()
    expect(container.querySelector("p")?.textContent).toBe(paragraph)
  })

  it("不将 HTML、图片和链接变成活动元素", () => {
    const text =
      '<img src="https://example.invalid/t"><script>bad()</script>\n![图](https://example.invalid/p) [链接](javascript:bad())'
    const { container } = render(<AssistantProse text={text} />)
    expect(container.textContent).toBe(text)
    expect(container.querySelector("script, img, a, iframe")).toBeNull()
  })
})
