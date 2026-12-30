export type RecommendationLevel = "recommended" | "runnable" | "slow" | "insufficient" | "unknown"

export interface HardwareProfile {
  cpuThreads: number
  gpuName: string
  ramGb: number | null
  source: "browser" | "manual"
  vramGb: number | null
}

export interface QuantizationOption {
  id: string
  label: string
  quality: string
  sizeGb: number
}

export interface LocalModelCatalogEntry {
  capabilities: string[]
  contextWindowK: number
  description: string
  id: string
  kvCacheGbPer8K: number
  license: string
  name: string
  ollamaModelPrefix: string
  parametersB: number
  quantizations: QuantizationOption[]
  recommendedQuantization: string
  sourceRepo: string
  tags: string[]
  trainingBaseId?: string
}

export interface ModelRecommendation {
  level: RecommendationLevel
  reason: string
  requiredRamGb: number
  requiredVramGb: number
}

const CATALOG_STORAGE_KEY = "openwrite.local-model-catalog"
const CATALOG_URL = import.meta.env.VITE_LOCAL_MODEL_CATALOG_URL as string | undefined
const GPU_MEMORY_MATCHES: [RegExp, number][] = [
  [/rtx\s*5090.*laptop/, 24],
  [/rtx\s*5080.*laptop/, 16],
  [/rtx\s*5070\s*ti.*laptop/, 12],
  [/rtx\s*5070.*laptop/, 8],
  [/rtx\s*4090.*laptop/, 16],
  [/rtx\s*4080.*laptop/, 12],
  [/rtx\s*4070.*laptop/, 8],
  [/rtx\s*4060.*laptop/, 8],
  [/rtx\s*4050.*laptop/, 6],
  [/rtx\s*5090/, 32],
  [/rtx\s*5080/, 16],
  [/rtx\s*4090/, 24],
  [/rtx\s*4080/, 16],
  [/rtx\s*4070\s*ti\s*super/, 16],
  [/rtx\s*4070\s*ti/, 12],
  [/rtx\s*4070/, 12],
  [/rx\s*7900\s*xtx/, 24],
  [/rx\s*7900\s*xt/, 20],
  [/rx\s*7800\s*xt/, 16],
  [/arc\s*a770/, 16],
]

export const FALLBACK_LOCAL_MODELS: LocalModelCatalogEntry[] = [
  {
    id: "huihui-qwen35-9b-abliterated",
    name: "Huihui Qwen3.5 9B Abliterated",
    description: "中文长篇写作综合能力较好，适合作为大多数中高配电脑的主力模型。",
    parametersB: 9,
    contextWindowK: 256,
    kvCacheGbPer8K: 0.36,
    license: "Apache-2.0",
    sourceRepo: "mradermacher/Huihui-Qwen3.5-9B-abliterated-GGUF",
    ollamaModelPrefix: "hf.co/mradermacher/Huihui-Qwen3.5-9B-abliterated-GGUF",
    recommendedQuantization: "Q5_K_M",
    tags: ["中文", "长篇", "去限制"],
    capabilities: ["正文写作", "角色扮演", "大纲与设定"],
    quantizations: [
      { id: "Q4_K_M", label: "Q4_K_M", quality: "均衡", sizeGb: 5.7 },
      { id: "Q5_K_M", label: "Q5_K_M", quality: "高质量", sizeGb: 6.6 },
      { id: "Q6_K", label: "Q6_K", quality: "更高质量", sizeGb: 7.5 },
      { id: "Q8_0", label: "Q8_0", quality: "接近原精度", sizeGb: 9.6 },
    ],
  },
  {
    id: "qwen35-4b-abliterated",
    name: "Qwen3.5 4B Abliterated",
    description: "资源占用低、速度快，适合轻薄本、核显电脑或后台常驻写作。",
    parametersB: 4,
    contextWindowK: 256,
    kvCacheGbPer8K: 0.2,
    license: "Apache-2.0",
    sourceRepo: "kaineone/Qwen3.5-4B-abliterated-GGUF",
    ollamaModelPrefix: "hf.co/kaineone/Qwen3.5-4B-abliterated-GGUF",
    recommendedQuantization: "Q5_K_M",
    tags: ["中文", "轻量", "去限制"],
    capabilities: ["快速续写", "润色", "对话"],
    quantizations: [
      { id: "Q4_K_M", label: "Q4_K_M", quality: "均衡", sizeGb: 2.7 },
      { id: "Q5_K_M", label: "Q5_K_M", quality: "高质量", sizeGb: 3.2 },
      { id: "Q6_K", label: "Q6_K", quality: "更高质量", sizeGb: 3.7 },
      { id: "Q8_0", label: "Q8_0", quality: "接近原精度", sizeGb: 4.6 },
    ],
  },
  {
    id: "qwen3-14b-abliterated",
    trainingBaseId: "qwen3-14b",
    name: "Qwen3 14B Abliterated",
    description: "设定理解和成品细节更强，适合 12–16GB 显存设备进行高质量创作。",
    parametersB: 14,
    contextWindowK: 128,
    kvCacheGbPer8K: 0.5,
    license: "Apache-2.0",
    sourceRepo: "RootMonsteR/Qwen3-14B-Abliterated-GGUF",
    ollamaModelPrefix: "hf.co/RootMonsteR/Qwen3-14B-Abliterated-GGUF",
    recommendedQuantization: "Q4_K_M",
    tags: ["中文", "高质量", "去限制"],
    capabilities: ["长篇正文", "复杂人物", "审稿修订"],
    quantizations: [
      { id: "Q4_K_M", label: "Q4_K_M", quality: "均衡", sizeGb: 9 },
      { id: "Q5_K_M", label: "Q5_K_M", quality: "高质量", sizeGb: 10.5 },
      { id: "Q6_K", label: "Q6_K", quality: "更高质量", sizeGb: 12.1 },
    ],
  },
  {
    id: "qwen36-27b-abliterated",
    name: "Qwen3.6 27B Abliterated",
    description: "高配设备选项；16GB 显存可尝试低量化或 CPU 分层卸载，速度会明显下降。",
    parametersB: 27,
    contextWindowK: 256,
    kvCacheGbPer8K: 0.75,
    license: "Apache-2.0",
    sourceRepo: "Youssofal/Qwen3.6-27B-abliterated-GGUF",
    ollamaModelPrefix: "hf.co/Youssofal/Qwen3.6-27B-abliterated-GGUF",
    recommendedQuantization: "Q3_K_M",
    tags: ["中文", "高配", "去限制"],
    capabilities: ["长篇正文", "多阶段创作", "复杂推演"],
    quantizations: [
      { id: "Q2_K", label: "Q2_K", quality: "节省显存", sizeGb: 10.7 },
      { id: "Q3_K_M", label: "Q3_K_M", quality: "低显存均衡", sizeGb: 13.3 },
      { id: "Q4_K_M", label: "Q4_K_M", quality: "高质量", sizeGb: 16.5 },
    ],
  },
  {
    id: "qwen36-35b-a3b-abliterated",
    name: "Qwen3.6 35B A3B Abliterated",
    description: "MoE 高质量选项，适合大显存桌面或大内存 CPU/GPU 混合卸载。",
    parametersB: 35,
    contextWindowK: 256,
    kvCacheGbPer8K: 0.82,
    license: "Apache-2.0",
    sourceRepo: "Bahushruth/Qwen3.6-35B-A3B-abliterated-GGUF",
    ollamaModelPrefix: "hf.co/Bahushruth/Qwen3.6-35B-A3B-abliterated-GGUF",
    recommendedQuantization: "Q3_K_M",
    tags: ["中文", "MoE", "高配", "去限制"],
    capabilities: ["高质量正文", "长程规划", "一致性审稿"],
    quantizations: [
      { id: "Q2_K", label: "Q2_K", quality: "节省内存", sizeGb: 13 },
      { id: "IQ3_M", label: "IQ3_M", quality: "低显存均衡", sizeGb: 15 },
      { id: "Q3_K_M", label: "Q3_K_M", quality: "均衡", sizeGb: 17 },
      { id: "Q4_K_M", label: "Q4_K_M", quality: "高质量", sizeGb: 21 },
    ],
  },
]

function isCatalogEntry(value: unknown): value is LocalModelCatalogEntry {
  if (!value || typeof value !== "object") {
    return false
  }
  const entry = value as Partial<LocalModelCatalogEntry>
  return (
    typeof entry.id === "string" &&
    typeof entry.name === "string" &&
    typeof entry.parametersB === "number" &&
    typeof entry.kvCacheGbPer8K === "number" &&
    Array.isArray(entry.quantizations) &&
    entry.quantizations.length > 0
  )
}

export async function loadLocalModelCatalog(): Promise<{
  models: LocalModelCatalogEntry[]
  source: "remote" | "cache" | "built-in"
}> {
  if (CATALOG_URL) {
    try {
      const response = await fetch(CATALOG_URL, { cache: "no-store" })
      if (!response.ok) {
        throw new Error(`目录请求失败：${response.status}`)
      }
      const result = (await response.json()) as unknown
      if (!(Array.isArray(result) && result.every(isCatalogEntry))) {
        throw new Error("模型目录格式不正确")
      }
      localStorage.setItem(CATALOG_STORAGE_KEY, JSON.stringify(result))
      return { models: result, source: "remote" }
    } catch {
      const cached = localStorage.getItem(CATALOG_STORAGE_KEY)
      if (cached) {
        try {
          const result = JSON.parse(cached) as unknown
          if (Array.isArray(result) && result.every(isCatalogEntry)) {
            return { models: result, source: "cache" }
          }
        } catch {
          localStorage.removeItem(CATALOG_STORAGE_KEY)
        }
      }
    }
  }
  return { models: FALLBACK_LOCAL_MODELS, source: "built-in" }
}

export function getQuantization(
  model: LocalModelCatalogEntry,
  quantizationId: string
): QuantizationOption {
  return (
    model.quantizations.find((quantization) => quantization.id === quantizationId) ??
    model.quantizations[0]
  )
}

export function calculateModelRecommendation(
  model: LocalModelCatalogEntry,
  quantizationId: string,
  contextK: number,
  hardware: HardwareProfile
): ModelRecommendation {
  const quantization = getQuantization(model, quantizationId)
  const boundedContextK = Math.max(4, Math.min(contextK, model.contextWindowK))
  const runtimeOverheadGb = Math.max(1.2, model.parametersB * 0.07)
  const kvCacheGb = model.kvCacheGbPer8K * (boundedContextK / 8)
  const requiredVramGb = roundToTenth(quantization.sizeGb + runtimeOverheadGb + kvCacheGb)
  const requiredRamGb = roundToTenth(quantization.sizeGb + kvCacheGb + 3)

  if (hardware.vramGb === null || hardware.ramGb === null) {
    return {
      level: "unknown",
      reason: "请补充显存和内存容量后获取准确建议；模型仍可选择。",
      requiredRamGb,
      requiredVramGb,
    }
  }

  if (hardware.vramGb >= requiredVramGb + 1.5 && hardware.ramGb >= requiredRamGb) {
    return {
      level: "recommended",
      reason: "可完整放入显存并保留运行余量，适合作为当前配置。",
      requiredRamGb,
      requiredVramGb,
    }
  }

  if (hardware.vramGb >= requiredVramGb && hardware.ramGb >= requiredRamGb) {
    return {
      level: "runnable",
      reason: "可以运行，但长上下文或其他显存占用可能降低稳定性。",
      requiredRamGb,
      requiredVramGb,
    }
  }

  if (hardware.ramGb >= requiredRamGb + 2) {
    return {
      level: "slow",
      reason: "需要把部分模型卸载到内存/CPU；能够尝试，但生成速度会变慢。",
      requiredRamGb,
      requiredVramGb,
    }
  }

  return {
    level: "insufficient",
    reason: "当前显存和内存余量不足。仍允许强制选择，但可能加载失败。",
    requiredRamGb,
    requiredVramGb,
  }
}

export function inferVramFromGpuName(gpuName: string): number | null {
  const normalized = gpuName.toLowerCase()
  const match = GPU_MEMORY_MATCHES.find(([pattern]) => pattern.test(normalized))
  return match?.[1] ?? null
}

export async function detectBrowserHardware(): Promise<HardwareProfile> {
  const browserNavigator = navigator as Navigator & {
    deviceMemory?: number
    gpu?: {
      requestAdapter: () => Promise<{
        info?: { description?: string; device?: string; vendor?: string }
        requestAdapterInfo?: () => Promise<{
          description?: string
          device?: string
          vendor?: string
        }>
      } | null>
    }
  }
  let gpuName = detectWebGlRenderer()

  if ((!gpuName || gpuName === "未检测到") && browserNavigator.gpu) {
    try {
      const adapter = await browserNavigator.gpu.requestAdapter()
      const legacyAdapter = adapter as
        | (typeof adapter & {
            requestAdapterInfo?: () => Promise<NonNullable<typeof adapter>["info"]>
          })
        | null
      const adapterInfo = adapter?.info ?? (await legacyAdapter?.requestAdapterInfo?.())
      gpuName =
        [adapterInfo?.vendor, adapterInfo?.description, adapterInfo?.device]
          .filter(Boolean)
          .join(" ") || "已检测到 WebGPU（型号不可见）"
    } catch {
      gpuName = "未检测到"
    }
  }

  return {
    cpuThreads: browserNavigator.hardwareConcurrency || 0,
    gpuName: gpuName || "未检测到",
    ramGb: browserNavigator.deviceMemory ?? null,
    vramGb: inferVramFromGpuName(gpuName || ""),
    source: "browser",
  }
}

function detectWebGlRenderer(): string {
  try {
    const canvas = document.createElement("canvas")
    const gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl")
    if (!gl) {
      return "未检测到"
    }
    const extension = gl.getExtension("WEBGL_debug_renderer_info") as {
      UNMASKED_RENDERER_WEBGL: number
    } | null
    if (!extension) {
      return "浏览器未开放显卡型号"
    }
    return String(gl.getParameter(extension.UNMASKED_RENDERER_WEBGL))
  } catch {
    return "未检测到"
  }
}

function roundToTenth(value: number): number {
  return Math.round(value * 10) / 10
}
