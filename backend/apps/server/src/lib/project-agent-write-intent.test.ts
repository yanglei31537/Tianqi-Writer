import { describe, expect, it } from "vitest"
import { inferProjectAgentWriteIntent } from "./project-agent-write-intent"

describe("inferProjectAgentWriteIntent", () => {
  it("routes an explicit chapter writing request to that chapter", () => {
    expect(inferProjectAgentWriteIntent("帮我写第二章，要有三千字")).toEqual({
      mode: "overwrite",
      path: "章节内容/第二章.md",
    })
  })

  it("routes an edit to the currently opened file", () => {
    expect(inferProjectAgentWriteIntent("把这段内容润色得更自然", "章节内容/001-序章.md")).toEqual({
      mode: "overwrite",
      path: "章节内容/001-序章.md",
    })
  })

  it("does not turn analysis into a file write", () => {
    expect(inferProjectAgentWriteIntent("分析一下第二章的问题", "章节内容/002-风暴.md")).toBeNull()
  })
})
