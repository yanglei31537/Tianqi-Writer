import { describe, expect, it } from "vitest"
import {
  hasAvailableWebSearch,
  hasExternalWebSearch,
  parseBuiltInSearchRss,
  renderWebSearchResults,
} from "./web-search"

describe("web search backends", () => {
  it("accepts either a self-hosted SearXNG URL or Tavily key", () => {
    expect(hasExternalWebSearch({ searxngUrl: "http://127.0.0.1:8080" })).toBe(true)
    expect(hasExternalWebSearch({ tavilyApiKey: "test-key" })).toBe(true)
    expect(hasExternalWebSearch({})).toBe(false)
  })

  it("keeps no-key built-in search available without external configuration", () => {
    expect(hasAvailableWebSearch({})).toBe(true)
  })

  it("parses and sanitizes built-in RSS search results", () => {
    const results = parseBuiltInSearchRss(`<?xml version="1.0"?><rss><channel>
      <item><title>示例 &amp; 标题</title><link>https://example.com/a</link><description>一段 &lt;b&gt;摘要&lt;/b&gt;</description></item>
      <item><title>无效</title><link>javascript:alert(1)</link><description>忽略</description></item>
    </channel></rss>`)
    expect(results).toEqual([
      { title: "示例 & 标题", url: "https://example.com/a", content: "一段 摘要" },
    ])
  })

  it("renders bounded search evidence with source URLs", () => {
    expect(
      renderWebSearchResults([{ title: "来源", url: "https://example.com", content: "摘要" }])
    ).toContain("1. 来源\nhttps://example.com\n摘要")
  })
})
