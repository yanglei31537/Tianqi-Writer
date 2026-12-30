const TIMEOUT_ERROR_PATTERN = /abort|timed?\s*out|timeout|etimedout/iu
const CONNECTION_ERROR_PATTERN =
  /connection|econnreset|fetch failed|failed to fetch|network error|socket|tls|und_err/iu

export function readableAiProviderError(error: unknown): string {
  const message = error instanceof Error ? error.message.trim() : String(error ?? "").trim()

  if (TIMEOUT_ERROR_PATTERN.test(message)) {
    return "当前 AI 模型服务响应超时"
  }
  if (CONNECTION_ERROR_PATTERN.test(message)) {
    return "当前 AI 模型服务连接中断"
  }
  return message || "流式输出意外中断"
}
