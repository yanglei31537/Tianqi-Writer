const localHosts = new Set(["127.0.0.1", "localhost", "[::1]"])

// Audio must never follow the general AI provider, sync, or redirect settings.
function localApi() {
  const page = window.location
  const preview = page.port === "3001" || import.meta.env.DEV
  const origin = preview ? import.meta.env.VITE_SERVER_URL || "http://127.0.0.1:32201" : page.origin
  const target = new URL(origin)
  if (
    !(localHosts.has(page.hostname) && localHosts.has(target.hostname)) ||
    target.protocol !== "http:"
  ) {
    throw new Error("语音输入仅限本机运行的天启写作助手使用。")
  }
  return target.origin
}

export async function transcribeVoice(
  audio: Uint8Array,
  projectId: string | undefined,
  signal: AbortSignal
): Promise<string> {
  signal.throwIfAborted()
  if (audio.byteLength < 6400) {
    throw new Error("录音太短，请重新说一句。")
  }
  const endpoint = projectId
    ? `/api/projects/${encodeURIComponent(projectId)}/voice/transcribe`
    : "/api/voice/transcribe"
  const url = localApi() + endpoint
  const timeout = AbortSignal.timeout(185_000)
  let response: Response
  try {
    response = await fetch(url, {
      method: "POST",
      body: new Uint8Array(audio),
      headers: { "Content-Type": "application/octet-stream" },
      redirect: "error",
      credentials: "same-origin",
      cache: "no-store",
      signal: AbortSignal.any([signal, timeout]),
    })
  } catch {
    signal.throwIfAborted()
    throw new Error(
      timeout.aborted
        ? "本机识别用时过长，请缩短录音后重试。"
        : "无法连接本机语音服务，请检查天启写作助手是否仍在运行。"
    )
  }
  const data = await response.json().catch(() => null)
  signal.throwIfAborted()
  if (!response.ok || typeof data?.text !== "string" || !data.text.trim()) {
    throw new Error(typeof data?.error === "string" ? data.error : "本机未能识别这段语音，请重试。")
  }
  return data.text.trim()
}
