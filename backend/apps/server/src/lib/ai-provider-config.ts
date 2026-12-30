import { SUPPORTED_AI_PROVIDERS } from "../db/schema/ai-providers"
import { isKiloFreeModelId, KILO_DEFAULT_MODEL } from "./kilo-provider"

export const OPENCODE_ZEN_CHAT_URL = "https://opencode.ai/zen/v1/chat/completions"
export const OPENCODE_ZEN_DEFAULT_MODEL = "big-pickle"

/**
 * OpenCode Zen models currently marked free by the official Zen catalogue and
 * callable through its OpenAI-compatible Chat Completions endpoint.
 * Models using Responses, Anthropic Messages or provider-specific protocols
 * are intentionally excluded until the dispatcher supports those protocols.
 */
export const OPENCODE_ZEN_FREE_CHAT_MODELS = [
  "big-pickle",
  "deepseek-v4-flash-free",
  "mimo-v2.5-free",
  "laguna-s-2.1-free",
  "ling-3.0-flash-free",
  "north-mini-code-free",
  "nemotron-3-ultra-free",
] as const

export function isSupportedAiProvider(
  value: unknown
): value is (typeof SUPPORTED_AI_PROVIDERS)[number] {
  return SUPPORTED_AI_PROVIDERS.some((provider) => provider === value)
}

const MODEL_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/
const TRAILING_SLASH_PATTERN = /\/+$/
const CHAT_COMPLETIONS_SUFFIX_PATTERN = /\/chat\/completions$/

export function buildChatCompletionsUrl(baseUrl: string): string {
  const normalized = baseUrl.replace(TRAILING_SLASH_PATTERN, "")
  return normalized.endsWith("/chat/completions") ? normalized : `${normalized}/chat/completions`
}

export function buildModelsUrl(baseUrl: string): string {
  const normalized = baseUrl
    .replace(TRAILING_SLASH_PATTERN, "")
    .replace(CHAT_COMPLETIONS_SUFFIX_PATTERN, "")
  return normalized.endsWith("/models") ? normalized : `${normalized}/models`
}

export function getConfiguredModel(
  providerConfig: Record<string, unknown>,
  requestedModel: string | undefined,
  fallbackModel: string
): string {
  if (requestedModel) {
    return requestedModel
  }
  return typeof providerConfig.defaultModel === "string"
    ? providerConfig.defaultModel
    : fallbackModel
}

export function validateAiProviderConfiguration(options: {
  provider: string
  apiUrl: unknown
  providerConfig: Record<string, unknown>
}): string | null {
  const { provider, apiUrl, providerConfig } = options
  if (!isSupportedAiProvider(provider)) {
    return "当前版本不支持此 AI 服务，请选择其他服务商"
  }
  const defaultModel = providerConfig.defaultModel

  if (
    defaultModel !== undefined &&
    (typeof defaultModel !== "string" || !MODEL_ID_PATTERN.test(defaultModel))
  ) {
    return "默认模型 ID 格式不正确"
  }

  if (provider === "opencode" && apiUrl !== undefined) {
    return "OpenCode Zen 使用固定的官方接口地址"
  }

  if (provider === "kilo") {
    if (apiUrl !== undefined) {
      return "Kilo 公益模型使用固定的官方网关地址"
    }
    const model = typeof defaultModel === "string" ? defaultModel : KILO_DEFAULT_MODEL
    if (!isKiloFreeModelId(model)) {
      return "Kilo 连接仅允许选择免费模型"
    }
  }

  return null
}
