import { describe, expect, it } from "vitest"
import {
  buildChatCompletionsUrl,
  buildModelsUrl,
  getConfiguredModel,
  validateAiProviderConfiguration,
} from "./ai-provider-config"

describe("buildModelsUrl", () => {
  it("derives the model catalogue endpoint from either a base or chat URL", () => {
    expect(buildModelsUrl("https://example.com/v1/")).toBe("https://example.com/v1/models")
    expect(buildModelsUrl("https://example.com/v1/chat/completions")).toBe(
      "https://example.com/v1/models"
    )
  })
})

describe("AI provider configuration", () => {
  it("builds chat completion endpoints without duplicating the path", () => {
    expect(buildChatCompletionsUrl("https://example.com/v1/")).toBe(
      "https://example.com/v1/chat/completions"
    )
    expect(buildChatCompletionsUrl("https://example.com/v1/chat/completions")).toBe(
      "https://example.com/v1/chat/completions"
    )
  })

  it("rejects unknown providers even when given a custom URL", () => {
    expect(
      validateAiProviderConfiguration({
        provider: "legacy-provider",
        apiUrl: "https://example.com/v1",
        providerConfig: {},
      })
    ).toBe("当前版本不支持此 AI 服务，请选择其他服务商")
  })

  it("uses requested, configured, and fallback models in priority order", () => {
    expect(getConfiguredModel({ defaultModel: "configured" }, "requested", "fallback")).toBe(
      "requested"
    )
    expect(getConfiguredModel({ defaultModel: "configured" }, undefined, "fallback")).toBe(
      "configured"
    )
    expect(getConfiguredModel({}, undefined, "fallback")).toBe("fallback")
  })

  it("rejects custom Zen endpoints and malformed model IDs", () => {
    expect(
      validateAiProviderConfiguration({
        provider: "opencode",
        apiUrl: "https://example.com/v1",
        providerConfig: {},
      })
    ).toBe("OpenCode Zen 使用固定的官方接口地址")
    expect(
      validateAiProviderConfiguration({
        provider: "openai",
        apiUrl: undefined,
        providerConfig: { defaultModel: "invalid model" },
      })
    ).toBe("默认模型 ID 格式不正确")
  })

  it("keeps Kilo connections on the fixed gateway and free models", () => {
    expect(
      validateAiProviderConfiguration({
        provider: "kilo",
        apiUrl: undefined,
        providerConfig: { defaultModel: "inclusionai/ling-3.0-flash:free" },
      })
    ).toBeNull()
    expect(
      validateAiProviderConfiguration({
        provider: "kilo",
        apiUrl: "https://example.com/v1",
        providerConfig: {},
      })
    ).toBe("Kilo 公益模型使用固定的官方网关地址")
    expect(
      validateAiProviderConfiguration({
        provider: "kilo",
        apiUrl: undefined,
        providerConfig: { defaultModel: "openai/gpt-paid" },
      })
    ).toBe("Kilo 连接仅允许选择免费模型")
  })
})
