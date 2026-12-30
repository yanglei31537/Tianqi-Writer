import { describe, expect, it } from "vitest"
import { readableAiProviderError } from "./ai-errors"

describe("readableAiProviderError", () => {
  it("translates generic upstream network failures", () => {
    expect(readableAiProviderError(new Error("Network error"))).toBe("当前 AI 模型服务连接中断")
    expect(readableAiProviderError(new Error("fetch failed: ECONNRESET"))).toBe(
      "当前 AI 模型服务连接中断"
    )
  })

  it("distinguishes timeouts from other connection failures", () => {
    expect(readableAiProviderError(new Error("request timed out"))).toBe("当前 AI 模型服务响应超时")
  })

  it("keeps useful provider messages", () => {
    expect(readableAiProviderError(new Error("模型额度不足"))).toBe("模型额度不足")
  })
})
