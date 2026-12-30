// Runs on the Web Audio rendering thread. The graph downmixes the input to mono.
class VoiceCapture extends globalThis.AudioWorkletProcessor {
  constructor({ processorOptions }) {
    super()
    this.remaining = processorOptions.maxFrames
    this.blockSize = Math.ceil(globalThis.sampleRate / 25)
    this.block = new Float32Array(this.blockSize)
    this.used = 0
    this.port.onmessage = ({ data }) => {
      if (data === "stop" && this.remaining > 0) {
        this.remaining = 0
        this.flush(true, false)
      }
    }
  }

  flush(done, limit) {
    const samples = this.block.subarray(0, this.used)
    this.port.postMessage({ samples, done, limit }, [samples.buffer])
    this.used = 0
    if (!done) {
      this.block = new Float32Array(this.blockSize)
    }
  }

  process(inputs) {
    const input = inputs[0]?.[0]
    let offset = 0
    while (input && offset < input.length && this.remaining > 0) {
      const take = Math.min(input.length - offset, this.blockSize - this.used, this.remaining)
      this.block.set(input.subarray(offset, offset + take), this.used)
      this.used += take
      this.remaining -= take
      offset += take
      if (this.remaining === 0) {
        this.flush(true, true)
      } else if (this.used === this.blockSize) {
        this.flush(false, false)
      }
    }
    // Never copy input into the output. The connected destination stays silent.
    return this.remaining > 0
  }
}

globalThis.registerProcessor("openwrite-voice", VoiceCapture)
