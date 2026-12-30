import { describe, expect, it } from "vitest"
import {
  calculateModelRecommendation,
  FALLBACK_LOCAL_MODELS,
  type HardwareProfile,
  inferVramFromGpuName,
} from "../local-model-catalog"

const model9B = FALLBACK_LOCAL_MODELS.find((model) => model.id === "huihui-qwen35-9b-abliterated")
if (!model9B) {
  throw new Error("9B fallback model is missing")
}

function hardware(vramGb: number | null, ramGb: number | null): HardwareProfile {
  return {
    cpuThreads: 16,
    gpuName: "测试显卡",
    ramGb,
    source: "manual",
    vramGb,
  }
}

describe("local model recommendations", () => {
  it("recommends a fitting model with safety headroom", () => {
    const result = calculateModelRecommendation(model9B, "Q5_K_M", 16, hardware(16, 32))

    expect(result.level).toBe("recommended")
    expect(result.requiredVramGb).toBeGreaterThan(7)
  })

  it("changes the recommendation when context grows", () => {
    const shortContext = calculateModelRecommendation(model9B, "Q5_K_M", 8, hardware(10, 32))
    const longContext = calculateModelRecommendation(model9B, "Q5_K_M", 64, hardware(10, 32))

    expect(shortContext.requiredVramGb).toBeLessThan(longContext.requiredVramGb)
    expect(["recommended", "runnable"]).toContain(shortContext.level)
    expect(longContext.level).toBe("slow")
  })

  it("keeps a CPU offload option when RAM is sufficient", () => {
    const result = calculateModelRecommendation(model9B, "Q8_0", 16, hardware(6, 32))

    expect(result.level).toBe("slow")
  })

  it("reports unknown rather than blocking when hardware cannot be detected", () => {
    const result = calculateModelRecommendation(model9B, "Q4_K_M", 16, hardware(null, null))

    expect(result.level).toBe("unknown")
  })
})

describe("GPU memory inference", () => {
  it("recognizes laptop GPUs before similarly named desktop GPUs", () => {
    expect(inferVramFromGpuName("ANGLE NVIDIA GeForce RTX 4090 Laptop GPU")).toBe(16)
  })

  it("returns null for ambiguous hardware", () => {
    expect(inferVramFromGpuName("NVIDIA GeForce RTX 4060 Ti")).toBeNull()
  })
})
