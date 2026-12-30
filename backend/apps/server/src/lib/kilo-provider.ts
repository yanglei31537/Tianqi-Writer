export const KILO_GATEWAY_BASE_URL = "https://api.kilo.ai/api/gateway"
export const KILO_CHAT_URL = `${KILO_GATEWAY_BASE_URL}/chat/completions`
export const KILO_MODELS_URL = `${KILO_GATEWAY_BASE_URL}/models`
export const KILO_DEFAULT_MODEL = "kilo-auto/free"
export const KILO_MAX_OUTPUT_TOKENS = 8192

export const KILO_FALLBACK_FREE_MODELS = [
  KILO_DEFAULT_MODEL,
  "stepfun/step-3.7-flash:free",
  "inclusionai/ling-3.0-flash:free",
  "poolside/laguna-s-2.1:free",
  "poolside/laguna-xs-2.1:free",
  "cohere/north-mini-code:free",
  "nvidia/nemotron-3.5-content-safety:free",
  "nvidia/nemotron-3-ultra-550b-a55b:free",
  "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
  "nvidia/nemotron-3-super-120b-a12b:free",
  "openrouter/free",
] as const

const KILO_MODELS_CACHE_MS = 5 * 60 * 1000
const KILO_MODELS_TIMEOUT_MS = 5000

interface KiloModelRecord {
  id?: unknown
  isFree?: unknown
}

let cachedFreeModels: { expiresAt: number; models: string[] } | null = null

export function isKiloFreeModelId(model: string): boolean {
  return model === KILO_DEFAULT_MODEL || model === "openrouter/free" || model.endsWith(":free")
}

export function parseKiloFreeModels(payload: unknown): string[] {
  if (!(payload && typeof payload === "object" && "data" in payload)) {
    return []
  }
  const data = (payload as { data?: unknown }).data
  if (!Array.isArray(data)) {
    return []
  }

  return [
    ...new Set(
      data
        .filter((item): item is KiloModelRecord => Boolean(item && typeof item === "object"))
        .filter(
          (item) =>
            item.isFree === true && typeof item.id === "string" && isKiloFreeModelId(item.id)
        )
        .map((item) => item.id as string)
    ),
  ]
}

export async function getKiloFreeModels(): Promise<string[]> {
  const now = Date.now()
  if (cachedFreeModels && cachedFreeModels.expiresAt > now) {
    return cachedFreeModels.models
  }

  try {
    const response = await fetch(KILO_MODELS_URL, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(KILO_MODELS_TIMEOUT_MS),
    })
    if (!response.ok) {
      throw new Error(`Kilo models request failed with ${response.status}`)
    }
    const models = parseKiloFreeModels(await response.json())
    if (models.length === 0) {
      throw new Error("Kilo returned no free models")
    }
    cachedFreeModels = { expiresAt: now + KILO_MODELS_CACHE_MS, models }
    return models
  } catch {
    return [...KILO_FALLBACK_FREE_MODELS]
  }
}
