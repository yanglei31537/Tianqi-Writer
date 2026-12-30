import workletUrl from "./voice-worklet.js?url&no-inline"

export const VOICE_LIMIT_SECONDS = 180
const PCM_RATE = 16_000
const CANCELLED = "录音已取消。"
const DEVICE_ENDED = "麦克风已断开，请检查设备后重新录音。"

interface VoiceOptions {
  onError: (message: string) => void
  onLevel: (level: number) => void
  onLimit: () => void
  signal: AbortSignal
}

interface VoiceBlock {
  done: boolean
  limit: boolean
  samples: Float32Array
}

function microphoneError(reason: unknown) {
  switch ((reason as { name?: string })?.name) {
    case "NotAllowedError":
    case "SecurityError":
      return "无法使用麦克风，请在系统和浏览器设置中允许麦克风访问。"
    case "NotFoundError":
    case "OverconstrainedError":
      return "没有找到可用的麦克风，请连接设备后重试。"
    case "NotReadableError":
    case "AbortError":
      return "无法读取麦克风，请检查设备是否被其他程序占用。"
    default:
      return "无法启动录音，请检查麦克风或重新打开页面。"
  }
}

function rms(samples: Float32Array) {
  let power = 0
  for (const sample of samples) {
    power += sample * sample
  }
  return Math.sqrt(power / samples.length) || 0
}

// Count captured frames, not UI timer ticks. A brief click should neither start
// the countdown nor reset one that's already running.
function detectEndOfSpeech(rate: number) {
  const minimumSpeech = Math.ceil(rate * 0.16)
  const quietLimit = rate * 4
  let noise = 0.0045
  let voicedFrames = 0
  let quietFrames = 0
  let heardSpeech = false

  return (volume: number, frames: number) => {
    const threshold = Math.max(0.01, Math.min(0.025, noise * 2.3))
    if (volume < threshold) {
      // Only quiet blocks update the room level so speech can't raise its own threshold.
      noise += 0.1 * (volume - noise)
      voicedFrames = 0
    } else {
      voicedFrames += frames
    }
    if (voicedFrames >= minimumSpeech) {
      heardSpeech = true
      quietFrames = 0
    } else if (heardSpeech) {
      quietFrames += frames
    }
    // Allow a new word at the four-second boundary to finish confirming.
    return voicedFrames === 0 && quietFrames >= quietLimit
  }
}

// Render once at the target rate so the browser filters before downsampling.
// Keeping a single timeline avoids rounding each 40 ms block independently.
async function encode(chunks: Float32Array[], rate: number) {
  const frames = chunks.reduce((sum, chunk) => sum + chunk.length, 0)
  if (!frames) {
    throw new Error("没有录到声音，请检查麦克风后再试。")
  }
  try {
    const targetFrames = Math.ceil((frames * PCM_RATE) / rate)
    const offline = new OfflineAudioContext(1, targetFrames, PCM_RATE)
    const buffer = offline.createBuffer(1, frames, rate)
    const channel = buffer.getChannelData(0)
    let offset = 0
    for (const chunk of chunks) {
      channel.set(chunk, offset)
      offset += chunk.length
    }
    chunks.length = 0
    const source = offline.createBufferSource()
    source.buffer = buffer
    source.connect(offline.destination)
    source.start()
    const samples = (await offline.startRendering()).getChannelData(0)
    const pcm = new DataView(new ArrayBuffer(samples.length * 2))
    for (let i = 0; i < samples.length; i++) {
      const sample = Math.max(-1, Math.min(1, samples[i]))
      pcm.setInt16(i * 2, Math.round(sample * (sample < 0 ? 32_768 : 32_767)), true)
    }
    return new Uint8Array(pcm.buffer)
  } catch {
    throw new Error("录音转换失败，请重试。")
  }
}

function stopTracks(stream: MediaStream) {
  for (const track of stream.getTracks()) {
    track.stop()
  }
}

function openAudioContext() {
  try {
    return new AudioContext()
  } catch {
    throw new Error("无法启动音频设备，请检查系统声音设置后重试。")
  }
}

export async function startVoiceRecording({ signal, onLevel, onLimit, onError }: VoiceOptions) {
  if (signal.aborted) {
    throw new Error(CANCELLED)
  }
  if (
    typeof navigator.mediaDevices?.getUserMedia !== "function" ||
    !globalThis.AudioWorkletNode ||
    !globalThis.OfflineAudioContext ||
    typeof Promise.withResolvers !== "function"
  ) {
    throw new Error("当前页面无法录音，请使用新版浏览器打开本机页面。")
  }

  const chunks: Float32Array[] = []
  const end = Promise.withResolvers<void>()
  const context = openAudioContext()
  const speechEnded = detectEndOfSpeech(context.sampleRate)
  let stream: MediaStream | undefined
  let source: MediaStreamAudioSourceNode | undefined
  let processor: AudioWorkletNode | undefined
  let timer: number | undefined
  let closed = false
  let stopping = false
  let autoStopping = false
  let failure: Error | undefined
  let result: Promise<Uint8Array> | undefined

  function close() {
    if (closed) {
      return
    }
    closed = true
    window.clearTimeout(timer)
    signal.removeEventListener("abort", cancel)
    if (stream) {
      stream.getAudioTracks()[0]?.removeEventListener("ended", disconnected)
      stopTracks(stream)
    }
    source?.disconnect()
    processor?.disconnect()
    processor?.port.close()
    context.close().catch(() => undefined)
    end.resolve()
  }

  function fail(message: string) {
    if (closed) {
      return
    }
    failure = new Error(message)
    chunks.length = 0
    close()
    if (processor && !stopping) {
      onError(message)
    }
  }

  function disconnected() {
    fail(DEVICE_ENDED)
  }

  function cancel() {
    failure ??= new Error(CANCELLED)
    chunks.length = 0
    close()
  }

  // getUserMedia itself cannot be aborted. A late grant must never leave a live track.
  async function acquire() {
    const granted = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } })
    if (closed) {
      stopTracks(granted)
      return
    }
    stream = granted
    const audio = stream.getAudioTracks()[0]
    if (!audio || audio.readyState === "ended") {
      disconnected()
      return
    }
    audio.addEventListener("ended", disconnected, { once: true })
  }

  function receive({ data }: MessageEvent<VoiceBlock>) {
    if (closed) {
      return
    }
    if (data.samples.length > 0) {
      chunks.push(data.samples)
      if (!(stopping || autoStopping || data.done)) {
        const volume = rms(data.samples)
        onLevel(Math.min(1, 4 * volume))
        if (speechEnded(volume, data.samples.length)) {
          endAutomatically()
        }
      }
    }
    if (data.done) {
      close()
      if (!stopping && (data.limit || autoStopping)) {
        onLimit()
      }
    }
  }

  // Keep the graph alive until all earlier messages and the last partial block arrive.
  function requestEnd() {
    window.clearTimeout(timer)
    processor?.port.postMessage("stop")
    timer = window.setTimeout(() => fail("录音结束超时，请重新录音。"), 2500)
  }

  function endAutomatically() {
    if (closed || stopping || autoStopping) {
      return
    }
    autoStopping = true
    requestEnd()
  }

  async function stop() {
    stopping = true
    if (!(closed || autoStopping)) {
      requestEnd()
    }
    await end.promise
    if (failure) {
      throw failure
    }
    const pcm = await encode(chunks, context.sampleRate)
    if (signal.aborted || failure) {
      throw failure ?? new Error(CANCELLED)
    }
    return pcm
  }

  signal.addEventListener("abort", cancel, { once: true })
  try {
    const ready = Promise.all([
      context.resume(),
      context.audioWorklet.addModule(workletUrl),
      acquire(),
    ])
    await Promise.race([ready, end.promise])
    if (!stream || closed) {
      throw failure ?? new Error(DEVICE_ENDED)
    }
    source = context.createMediaStreamSource(stream)
    processor = new AudioWorkletNode(context, "openwrite-voice", {
      channelCount: 1,
      channelCountMode: "explicit",
      processorOptions: { maxFrames: Math.floor(context.sampleRate * VOICE_LIMIT_SECONDS) },
    })
    processor.onprocessorerror = () => fail("录音处理中断，请重试。")
    processor.port.onmessage = receive
    source.connect(processor)
    processor.connect(context.destination)
    timer = window.setTimeout(endAutomatically, VOICE_LIMIT_SECONDS * 1000)
  } catch (reason) {
    close()
    throw failure ?? new Error(microphoneError(reason))
  }

  return {
    cancel,
    stop: () => {
      result ??= stop()
      return result
    },
  }
}
