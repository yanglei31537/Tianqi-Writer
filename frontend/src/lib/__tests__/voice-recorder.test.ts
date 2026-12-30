import { afterEach, describe, expect, it, vi } from "vitest"
import { startVoiceRecording, VOICE_LIMIT_SECONDS } from "../voice-recorder"

interface Processor {
  process: (inputs: Float32Array[][]) => boolean
}

// Run the production worklet with paired asynchronous ports, without opening a microphone.
async function fixture(rate = 16_000) {
  const track = Object.assign(new EventTarget(), { readyState: "live", stop: vi.fn() })
  const stream = { getAudioTracks: () => [track], getTracks: () => [track] }
  const getUserMedia = vi.fn(async () => stream)
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } })
  const context = {
    audioWorklet: { addModule: vi.fn() },
    close: vi.fn(async () => undefined),
    createMediaStreamSource: () => ({ connect: vi.fn(), disconnect: vi.fn() }),
    resume: vi.fn(),
    sampleRate: rate,
  }
  vi.stubGlobal(
    "AudioContext",
    class {
      constructor() {
        Object.assign(this, context)
      }
    }
  )
  const port = {
    close: vi.fn(),
    onmessage: (_event: { data: unknown }) => undefined,
    postMessage: vi.fn((data: string) => queueMicrotask(() => peer.onmessage({ data }))),
  }
  const peer = {
    onmessage: (_event: { data: string }) => undefined,
    postMessage(data: unknown, transfer: ArrayBuffer[]) {
      const copy = structuredClone(data, { transfer })
      queueMicrotask(() => port.onmessage({ data: copy }))
    },
  }
  let Capture: new (options: AudioWorkletNodeOptions) => Processor
  vi.stubGlobal(
    "AudioWorkletProcessor",
    class {
      port = peer
    }
  )
  vi.stubGlobal("sampleRate", rate)
  vi.stubGlobal("registerProcessor", (name: string, ctor: typeof Capture) => {
    expect(name).toBe("openwrite-voice")
    Capture = ctor
  })
  vi.resetModules()
  await vi.importActual("../voice-worklet.js")
  let capture: Processor
  vi.stubGlobal(
    "AudioWorkletNode",
    class {
      port = port
      connect = vi.fn()
      disconnect = vi.fn()
      constructor(_context: unknown, _name: string, settings: AudioWorkletNodeOptions) {
        expect(settings).toMatchObject({ channelCount: 1, channelCountMode: "explicit" })
        capture = new Capture(settings)
      }
    }
  )
  // Only the browser performs rate conversion. Verify the frame counts and input timeline here.
  const render = vi.fn()
  vi.stubGlobal(
    "OfflineAudioContext",
    class {
      input = new Float32Array(0)
      frames: number
      constructor(channels: number, frames: number, target: number) {
        expect([channels, target]).toEqual([1, 16_000])
        this.frames = frames
      }
      createBuffer(channels: number, count: number, originalRate: number) {
        expect([channels, originalRate]).toEqual([1, rate])
        this.input = new Float32Array(count)
        return { getChannelData: () => this.input }
      }
      createBufferSource() {
        return { connect: vi.fn(), start: vi.fn() }
      }
      startRendering() {
        render(this.input, this.frames)
        return { getChannelData: () => this.input.subarray(0, this.frames) }
      }
    }
  )
  const controller = new AbortController()
  const options = {
    onError: vi.fn(),
    onLevel: vi.fn(),
    onLimit: vi.fn(),
    signal: controller.signal,
  }
  return {
    context,
    controller,
    getUserMedia,
    options,
    port,
    render,
    stream,
    track,
    input: (samples: Float32Array) => capture.process([[samples]]),
    start: () => startVoiceRecording(options),
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe("local microphone capture", () => {
  it("ignores an isolated click, drains the last block and clips to signed little-endian PCM", async () => {
    const f = await fixture()
    const recording = await f.start()
    f.input(new Float32Array(640).fill(1))
    f.input(new Float32Array(16_000 * 8))
    await Promise.resolve()
    expect(f.options.onLevel).toHaveBeenCalledWith(1)
    expect(f.options.onLevel).toHaveBeenLastCalledWith(0)
    expect(f.track.stop).not.toHaveBeenCalled()
    f.input(Float32Array.of(-2, -0.5, 0, 0.5, 2))
    const pending = recording.stop()
    expect(f.track.stop).not.toHaveBeenCalled()
    expect(recording.stop()).toBe(pending)
    const bytes = await pending
    expect(bytes.length).toBe((640 + 16_000 * 8 + 5) * 2)
    expect(Array.from(bytes.slice(-10))).toEqual([0, 128, 0, 192, 0, 0, 0, 64, 255, 127])
    expect(f.track.stop).toHaveBeenCalledTimes(1)
    expect(f.context.close).toHaveBeenCalledTimes(1)
    expect(f.port.close).toHaveBeenCalledTimes(1)
    expect(f.options.onLimit).not.toHaveBeenCalled()
  })

  it.each([
    16_000, 44_100, 48_000,
  ])("ends after four captured seconds of quiet at %i Hz, allowing a three-second pause", async (rate) => {
    const f = await fixture(rate)
    const recording = await f.start()
    const finished = Promise.withResolvers<Uint8Array>()
    f.options.onLimit.mockImplementation(() => finished.resolve(recording.stop()))
    const block = rate / 25
    const feed = (blocks: number, volume: number) => {
      f.input(new Float32Array(blocks * block).fill(volume))
    }

    feed(150, 0.009)
    feed(2, 0.3)
    feed(150, 0.015)
    await Promise.resolve()
    expect(f.port.postMessage).not.toHaveBeenCalled()
    feed(15, 0.09)
    feed(75, 0.009)
    feed(10, 0.08)
    feed(99, 0.015)
    await Promise.resolve()
    expect(f.port.postMessage).not.toHaveBeenCalled()
    expect(f.track.stop).not.toHaveBeenCalled()

    feed(1, 0.015)
    f.input(Float32Array.of(0.003, 0.005))
    await Promise.resolve()
    expect(f.port.postMessage).toHaveBeenCalledExactlyOnceWith("stop")
    await finished.promise
    expect(f.render.mock.calls[0][0].at(-1)).toBeCloseTo(0.005)
    expect(f.track.stop).toHaveBeenCalledOnce()
    expect(f.options.onLimit).toHaveBeenCalledOnce()
  })

  it("defers stopping for a word at the boundary, but ignores clicks within the next pause", async () => {
    const f = await fixture()
    const recording = await f.start()
    const limit = Promise.withResolvers<void>()
    f.options.onLimit.mockImplementation(() => limit.resolve())
    f.input(new Float32Array(640 * 6).fill(0.1))
    f.input(new Float32Array(640 * 99))
    f.input(new Float32Array(640 * 5).fill(0.1))
    f.input(new Float32Array(640 * 48))
    f.input(new Float32Array(640 * 2).fill(0.4))
    f.input(new Float32Array(640 * 49))
    await Promise.resolve()
    expect(f.port.postMessage).not.toHaveBeenCalled()
    f.input(new Float32Array(640 * 3))
    await Promise.resolve()
    expect(f.port.postMessage).toHaveBeenCalledOnce()
    await limit.promise
    await recording.stop()
    expect(f.options.onLimit).toHaveBeenCalledOnce()
  })

  it("lets cancellation win while the silence detector is waiting for the final block", async () => {
    const f = await fixture()
    const recording = await f.start()
    f.input(new Float32Array(640 * 6).fill(0.05))
    f.input(new Float32Array(16_000 * 4))
    await Promise.resolve()
    expect(f.port.postMessage).toHaveBeenCalledOnce()
    recording.cancel()
    await expect(recording.stop()).rejects.toThrow("取消")
    expect(f.options.onLimit).not.toHaveBeenCalled()
    expect(f.render).not.toHaveBeenCalled()
  })

  it.each([44_100, 48_000])("renders all %i Hz input as a single 16 kHz timeline", async (rate) => {
    const f = await fixture(rate)
    const recording = await f.start()
    const input = new Float32Array(rate + 1)
    input[rate] = 1
    for (let i = 0; i < input.length; i += 128) {
      f.input(input.subarray(i, i + 128))
    }
    expect((await recording.stop()).length).toBe(16_001 * 2)
    expect(f.render.mock.calls[0][0].at(-1)).toBe(1)
  })

  it("stops at the exact frame cap even when a block spans the limit", async () => {
    const f = await fixture()
    const recording = await f.start()
    expect(VOICE_LIMIT_SECONDS).toBe(180)
    expect(f.input(new Float32Array(16_000 * 180 + 50))).toBe(false)
    await Promise.resolve()
    expect(f.options.onLimit).toHaveBeenCalledTimes(1)
    expect(f.track.stop).toHaveBeenCalledTimes(1)
    expect((await recording.stop()).length).toBe(5_760_000)
    expect(f.port.postMessage).not.toHaveBeenCalled()
  })

  it("requests the last block at the wall-clock limit if the device supplies fewer frames", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    const f = await fixture()
    const recording = await f.start()
    f.input(Float32Array.of(0.5))
    await vi.advanceTimersByTimeAsync(180_000)
    expect(f.options.onLimit).toHaveBeenCalledTimes(1)
    expect(Array.from(await recording.stop())).toEqual([0, 64])
  })

  it("cancels a permission prompt promptly and releases a late grant", async () => {
    const f = await fixture()
    const grant = Promise.withResolvers<typeof f.stream>()
    f.getUserMedia.mockReturnValue(grant.promise)
    const opening = f.start()
    f.controller.abort()
    await expect(opening).rejects.toThrow("取消")
    expect(f.context.close).toHaveBeenCalledOnce()
    grant.resolve(f.stream)
    await Promise.resolve()
    expect(f.track.stop).toHaveBeenCalledOnce()
    expect(f.options.onError).not.toHaveBeenCalled()
  })

  it("avoids prompting on a pre-cancelled request", async () => {
    const f = await fixture()
    f.controller.abort()
    await expect(f.start()).rejects.toThrow("取消")
    expect(f.getUserMedia).not.toHaveBeenCalled()
  })

  it("releases the input and reports a failed drain instead of returning truncated audio", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    const f = await fixture()
    const recording = await f.start()
    f.input(new Float32Array(1024))
    f.port.postMessage.mockImplementation(() => undefined)
    const stopped = expect(recording.stop()).rejects.toThrow("超时")
    await vi.advanceTimersByTimeAsync(2500)
    await stopped
    expect(f.track.stop).toHaveBeenCalledOnce()
    expect(f.render).not.toHaveBeenCalled()
  })

  it.each([
    ["NotAllowedError", "允许"],
    ["NotFoundError", "没有找到"],
    ["NotReadableError", "占用"],
  ])("explains %s in Chinese and releases the audio context", async (name, message) => {
    const f = await fixture()
    f.getUserMedia.mockRejectedValue(new DOMException("", name))
    await expect(f.start()).rejects.toThrow(message)
    expect(f.context.close).toHaveBeenCalledOnce()
  })

  it("releases a lost microphone once and rejects later attempts to send the partial recording", async () => {
    const f = await fixture()
    const recording = await f.start()
    f.track.dispatchEvent(new Event("ended"))
    f.track.dispatchEvent(new Event("ended"))
    expect(f.options.onError).toHaveBeenCalledOnce()
    expect(f.track.stop).toHaveBeenCalledOnce()
    await expect(recording.stop()).rejects.toThrow("断开")
    expect(f.render).not.toHaveBeenCalled()
  })

  it("discards queued blocks when cancelled while stopping", async () => {
    const f = await fixture()
    const recording = await f.start()
    f.input(new Float32Array(1024))
    const pending = recording.stop()
    recording.cancel()
    await expect(pending).rejects.toThrow("取消")
    expect(f.track.stop).toHaveBeenCalledOnce()
    expect(f.options.onLevel).not.toHaveBeenCalled()
    expect(f.render).not.toHaveBeenCalled()
  })
})
