import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { dirname, isAbsolute, join } from "node:path"
import { fileURLToPath } from "node:url"

const badInput = "没有听清语音，请靠近麦克风，重新说一句。"
const missing = "未找到本机语音引擎或模型，请设置 TIANQI_SPEECH_PYTHON 和 TIANQI_SPEECH_MODEL。"
const failed = "本机语音识别没有完成，请稍后重试。"
export class VoiceError extends Error {
  readonly status: 409 | 422 | 503 | 504
  constructor(message: string, status: 409 | 422 | 503 | 504 = 503) {
    super(message)
    this.status = status
  }
}

function startEngine() {
  const script = process.env.OPENWRITE_UI_DIR
    ? join(dirname(process.execPath), "recognize.py")
    : join(dirname(fileURLToPath(import.meta.url)), "..", "voice", "recognize.py")
  const exe = process.env.TIANQI_SPEECH_PYTHON || ""
  const model = process.env.TIANQI_SPEECH_MODEL || ""
  if (
    !(
      isAbsolute(exe) &&
      isAbsolute(model) &&
      [script, exe, join(model, "model.bin"), join(model, "tokenizer.json")].every((path) =>
        existsSync(path)
      )
    )
  ) {
    throw new VoiceError(missing)
  }
  // Use only local, operator-configured paths. No shell, filenames, audio, or
  // book vocabulary on the command line. Provider credentials stay in the API.
  const env = {} as NodeJS.ProcessEnv
  for (const key of [
    "SystemRoot",
    "WINDIR",
    "TEMP",
    "TMP",
    "USERPROFILE",
    "LOCALAPPDATA",
    "APPDATA",
    "ProgramData",
    // NVML locates the installed Windows driver using these system paths.
    "ProgramFiles",
    "ProgramW6432",
    "TIANQI_SPEECH_CPU",
  ]) {
    const value = process.env[key]
    if (value !== undefined) {
      env[key] = value
    }
  }
  env.PATH = join(process.env.SystemRoot || "C:\\Windows", "System32")
  return spawn(exe, ["-I", "-B", "-X", "utf8", script, model], {
    windowsHide: true,
    stdio: "pipe",
    env,
  })
}

interface Pending {
  cleanup: () => void
  reject: (error: Error) => void
  resolve: (text: string) => void
}

class VoiceRuntime {
  private worker?: ChildProcessWithoutNullStreams
  private pending?: Pending
  private idle?: ReturnType<typeof setTimeout>
  private buffer = ""
  private release(worker: ChildProcessWithoutNullStreams, error?: Error) {
    if (this.worker !== worker) {
      return
    }
    clearTimeout(this.idle)
    this.worker = undefined
    this.buffer = ""
    const pending = this.pending
    this.pending = undefined
    pending?.cleanup()
    pending?.reject(error ?? new VoiceError(failed))
    worker.stdin.end()
    if (error && worker.exitCode === null && !worker.killed) {
      worker.kill()
    }
  }
  private receive(worker: ChildProcessWithoutNullStreams, chunk: string) {
    if (worker !== this.worker || !this.pending) {
      return
    }
    this.buffer += chunk
    if (this.buffer.length > 128_000) {
      this.release(worker, new VoiceError(failed))
      return
    }
    if (!this.buffer.includes("\n")) {
      return
    }
    let result: { text?: string; code?: string }
    try {
      result = JSON.parse(this.buffer)
    } catch {
      this.release(worker, new VoiceError(failed))
      return
    }
    this.buffer = ""
    if (result?.code !== "no_speech" && !(typeof result?.text === "string" && result.text.trim())) {
      this.release(worker, new VoiceError(result?.code === "unavailable" ? missing : failed))
      return
    }
    const pending = this.pending
    this.pending = undefined
    pending.cleanup()
    this.idle = setTimeout(() => this.release(worker), 90_000)
    if (result.code === "no_speech") {
      pending.reject(new VoiceError(badInput, 422))
    } else {
      pending.resolve(result.text ?? "")
    }
  }
  private open() {
    if (this.worker) {
      return this.worker
    }
    const worker = startEngine()
    this.worker = worker
    worker.once("error", () => this.release(worker, new VoiceError(missing)))
    worker.stdin.on("error", () => this.release(worker, new VoiceError(failed)))
    worker.once("close", () => this.release(worker))
    worker.stderr.resume()
    worker.stdout.setEncoding("utf8")
    worker.stdout.on("data", (chunk: string) => this.receive(worker, chunk))
    return worker
  }
  transcribe(audio: Uint8Array, names: string[], signal: AbortSignal): Promise<string> {
    signal.throwIfAborted()
    if (this.pending) {
      throw new VoiceError("另一段语音还在识别，请稍后重试。", 409)
    }
    clearTimeout(this.idle)
    const worker = this.open()
    return new Promise((resolve, reject) => {
      const abort = () => this.release(worker, new VoiceError("已取消识别。", 409))
      const timer = setTimeout(
        () => this.release(worker, new VoiceError("本机识别超时，请分段录入。", 504)),
        180_000
      )
      signal.addEventListener("abort", abort, { once: true })
      this.pending = {
        resolve,
        reject,
        cleanup: () => {
          clearTimeout(timer)
          signal.removeEventListener("abort", abort)
        },
      }
      worker.stdin.write(`${JSON.stringify({ bytes: audio.byteLength, names })}\n`)
      worker.stdin.write(audio)
    })
  }
}
export const voiceRuntime = new VoiceRuntime()
