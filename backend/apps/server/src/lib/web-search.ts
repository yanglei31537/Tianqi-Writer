const TRAILING_SLASH_PATTERN = /\/+$/
const MAX_QUERY_CHARS = 500
const MAX_RESULTS = 5
const MAX_SNIPPET_CHARS = 1800

export interface WebSearchConfig {
  searxngUrl?: string
  tavilyApiKey?: string
}

export interface WebSearchResult {
  content: string
  title: string
  url: string
}

export function hasExternalWebSearch(config: WebSearchConfig): boolean {
  return Boolean(config.searxngUrl?.trim() || config.tavilyApiKey?.trim())
}

export function hasAvailableWebSearch(_config: WebSearchConfig): boolean {
  return true
}

function safeSearxngUrl(value: string): URL | null {
  try {
    const url = new URL(value)
    if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password) {
      return null
    }
    return url
  } catch {
    return null
  }
}

async function searchSearxng(options: {
  query: string
  url: string
  signal: AbortSignal
}): Promise<WebSearchResult[]> {
  const baseUrl = safeSearxngUrl(options.url)
  if (!baseUrl) {
    throw new Error("SEARXNG_URL 格式不正确")
  }
  const endpoint = new URL(`${baseUrl.toString().replace(TRAILING_SLASH_PATTERN, "")}/search`)
  endpoint.searchParams.set("q", options.query)
  endpoint.searchParams.set("format", "json")
  endpoint.searchParams.set("language", "zh-CN")
  endpoint.searchParams.set("safesearch", "1")

  const response = await fetch(endpoint, {
    signal: options.signal,
    headers: { Accept: "application/json" },
  })
  if (!response.ok) {
    throw new Error(`SearXNG 返回 HTTP ${response.status}`)
  }
  const data = (await response.json()) as {
    results?: Array<{ content?: string; title?: string; url?: string }>
  }
  return (data.results ?? [])
    .filter((item) => typeof item.url === "string" && item.url.length > 0)
    .slice(0, MAX_RESULTS)
    .map((item) => ({
      title: item.title || "未命名来源",
      url: item.url || "",
      content: (item.content || "").slice(0, MAX_SNIPPET_CHARS),
    }))
}

async function searchTavily(options: {
  signal: AbortSignal
  apiKey: string
  query: string
}): Promise<WebSearchResult[]> {
  const response = await fetch("https://api.tavily.com/search", {
    signal: options.signal,
    method: "POST",
    headers: {
      Authorization: `Bearer ${options.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      query: options.query,
      search_depth: "basic",
      max_results: MAX_RESULTS,
      include_answer: false,
      include_raw_content: false,
    }),
  })
  if (!response.ok) {
    throw new Error(`Tavily 返回 HTTP ${response.status}`)
  }
  const data = (await response.json()) as {
    results?: Array<{ content?: string; title?: string; url?: string }>
  }
  return (data.results ?? []).slice(0, MAX_RESULTS).map((item) => ({
    title: item.title || "未命名来源",
    url: item.url || "",
    content: (item.content || "").slice(0, MAX_SNIPPET_CHARS),
  }))
}

function decodeXmlEntities(value: string): string {
  return value.replace(/&(#\d+|#x[\da-f]+|amp|lt|gt|quot|apos|nbsp);/gi, (entity, code: string) => {
    const normalized = code.toLowerCase()
    if (normalized === "amp") {
      return "&"
    }
    if (normalized === "lt") {
      return "<"
    }
    if (normalized === "gt") {
      return ">"
    }
    if (normalized === "quot") {
      return '"'
    }
    if (normalized === "apos") {
      return "'"
    }
    if (normalized === "nbsp") {
      return " "
    }
    const radix = normalized.startsWith("#x") ? 16 : 10
    const numeric = Number.parseInt(normalized.slice(radix === 16 ? 2 : 1), radix)
    return Number.isFinite(numeric) && numeric >= 0 && numeric <= 0x10_ff_ff
      ? String.fromCodePoint(numeric)
      : entity
  })
}

function cleanRssValue(value: string): string {
  const withoutCdata = value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
  const decoded = decodeXmlEntities(withoutCdata)
  return decodeXmlEntities(decoded.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim()
}

function rssTag(item: string, tag: "description" | "link" | "title"): string {
  const match = item.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "i"))
  return match?.[1] ? cleanRssValue(match[1]) : ""
}

export function parseBuiltInSearchRss(xml: string): WebSearchResult[] {
  const results: WebSearchResult[] = []
  const seen = new Set<string>()
  for (const match of xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
    const item = match[1] || ""
    const url = rssTag(item, "link")
    if (!url || seen.has(url)) {
      continue
    }
    try {
      const parsed = new URL(url)
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        continue
      }
    } catch {
      continue
    }
    seen.add(url)
    results.push({
      title: rssTag(item, "title") || "未命名来源",
      url,
      content: rssTag(item, "description").slice(0, MAX_SNIPPET_CHARS),
    })
    if (results.length >= MAX_RESULTS) {
      break
    }
  }
  return results
}

async function searchBuiltIn(query: string, signal: AbortSignal): Promise<WebSearchResult[]> {
  const endpoint = new URL("https://www.bing.com/search")
  endpoint.searchParams.set("q", query)
  endpoint.searchParams.set("format", "rss")
  endpoint.searchParams.set("setlang", "zh-Hans")

  const response = await fetch(endpoint, {
    headers: {
      Accept: "application/rss+xml, application/xml;q=0.9, text/xml;q=0.8",
      "User-Agent": "Tianqi/1.0.0",
    },
    signal,
  })
  if (!response.ok) {
    throw new Error(`内置搜索返回 HTTP ${response.status}`)
  }
  const results = parseBuiltInSearchRss(await response.text())
  if (results.length === 0) {
    throw new Error("内置搜索没有返回可用结果")
  }
  return results
}

export async function searchWeb(options: {
  signal?: AbortSignal
  config: WebSearchConfig
  query: string
}): Promise<{ backend: "builtin" | "searxng" | "tavily"; results: WebSearchResult[] }> {
  const signal = () => {
    const timer = AbortSignal.timeout(12_000)
    return options.signal ? AbortSignal.any([timer, options.signal]) : timer
  }
  options.signal?.throwIfAborted()
  const query = options.query.trim().slice(0, MAX_QUERY_CHARS)
  if (!query) {
    throw new Error("搜索词不能为空")
  }

  if (options.config.searxngUrl?.trim()) {
    try {
      return {
        backend: "searxng",
        results: await searchSearxng({
          signal: signal(),
          query,
          url: options.config.searxngUrl.trim(),
        }),
      }
    } catch {
      options.signal?.throwIfAborted()
      // A configured private backend is preferred, but it must not make the
      // built-in no-key search unavailable when it is temporarily offline.
    }
  }
  if (options.config.tavilyApiKey?.trim()) {
    try {
      return {
        backend: "tavily",
        results: await searchTavily({
          signal: signal(),
          apiKey: options.config.tavilyApiKey.trim(),
          query,
        }),
      }
    } catch {
      options.signal?.throwIfAborted()
      // Continue with the no-key fallback below.
    }
  }
  return { backend: "builtin", results: await searchBuiltIn(query, signal()) }
}

export function renderWebSearchResults(results: WebSearchResult[]): string {
  return results
    .slice(0, MAX_RESULTS)
    .map((item, index) => `${index + 1}. ${item.title}\n${item.url}\n${item.content}`)
    .join("\n\n")
}
