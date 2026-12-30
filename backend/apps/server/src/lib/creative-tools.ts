const JSON_FENCE_PATTERN = /^```(?:json)?\s*|\s*```$/gi

export interface StyleDimension {
  finding: string
  name: string
}

export interface StyleProfile {
  dimensions: StyleDimension[]
  skillInstructions: string
  summary: string
}

export interface ChapterBreakdown {
  characters: string[]
  hook: string
  plotBeats: string[]
  summary: string
  title: string
}

export interface GeneratedName {
  meaning: string
  name: string
}

export interface NamingResult {
  names: GeneratedName[]
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function clean(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : ""
}

function stringArray(value: unknown, itemMax: number, maxItems: number): string[] {
  return Array.isArray(value)
    ? value
        .map((item) => clean(item, itemMax))
        .filter(Boolean)
        .slice(0, maxItems)
    : []
}

function parseObject(raw: string): Record<string, unknown> | null {
  const unfenced = raw.replace(JSON_FENCE_PATTERN, "").trim()
  const start = unfenced.indexOf("{")
  const end = unfenced.lastIndexOf("}")
  if (start < 0 || end <= start) {
    return null
  }
  try {
    return recordOf(JSON.parse(unfenced.slice(start, end + 1)))
  } catch {
    return null
  }
}

export function parseStyleProfile(raw: string): StyleProfile | null {
  const parsed = parseObject(raw)
  if (!parsed) {
    return null
  }
  const dimensions = Array.isArray(parsed.dimensions)
    ? parsed.dimensions
        .map((item) => {
          const value = recordOf(item)
          if (!value) {
            return null
          }
          const name = clean(value.name, 80)
          const finding = clean(value.finding, 1200)
          return name && finding ? { name, finding } : null
        })
        .filter((item): item is StyleDimension => item !== null)
        .slice(0, 16)
    : []
  const summary = clean(parsed.summary, 2000)
  const skillInstructions = clean(parsed.skillInstructions, 12_000)
  return summary && skillInstructions && dimensions.length > 0
    ? { summary, skillInstructions, dimensions }
    : null
}

export function parseChapterBreakdown(raw: string, fallbackTitle: string): ChapterBreakdown | null {
  const parsed = parseObject(raw)
  if (!parsed) {
    return null
  }
  const summary = clean(parsed.summary, 2400)
  const plotBeats = stringArray(parsed.plotBeats, 700, 16)
  if (!(summary && plotBeats.length > 0)) {
    return null
  }
  return {
    title: clean(parsed.title, 160) || fallbackTitle,
    summary,
    plotBeats,
    characters: stringArray(parsed.characters, 120, 30),
    hook: clean(parsed.hook, 800),
  }
}

export function parseNamingResult(raw: string): NamingResult | null {
  const parsed = parseObject(raw)
  if (!(parsed && Array.isArray(parsed.names))) {
    return null
  }
  const seen = new Set<string>()
  const names = parsed.names
    .map((item) => {
      const value = recordOf(item)
      if (!value) {
        return null
      }
      const name = clean(value.name, 40)
      const meaning = clean(value.meaning ?? value.reason, 300)
      if (!name || seen.has(name)) {
        return null
      }
      seen.add(name)
      return { name, meaning }
    })
    .filter((item): item is GeneratedName => item !== null)
    .slice(0, 24)
  return names.length > 0 ? { names } : null
}

/** Evenly samples the beginning, middle and ending instead of only truncating the start. */
export function sampleNovelText(text: string, sampleCount = 6, charsPerSample = 9000): string[] {
  const normalized = text.replace(/\r\n?/g, "\n").trim()
  if (!normalized) {
    return []
  }
  if (normalized.length <= charsPerSample) {
    return [normalized]
  }
  const count = Math.min(sampleCount, Math.ceil(normalized.length / charsPerSample))
  const lastStart = Math.max(0, normalized.length - charsPerSample)
  const starts = Array.from({ length: count }, (_, index) =>
    Math.round((lastStart * index) / Math.max(1, count - 1))
  )
  return starts.map((start) => normalized.slice(start, start + charsPerSample))
}
