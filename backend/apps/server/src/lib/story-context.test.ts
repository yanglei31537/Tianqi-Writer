import { describe, expect, it } from "vitest"
import {
  localTextEmbedding,
  retrieveStoryContext,
  type StoryContextDocument,
} from "./story-context"

describe("localTextEmbedding", () => {
  it("creates a normalized fixed-size vector", () => {
    const vector = localTextEmbedding("顾长夜在月影港寻找失踪的星图")
    expect(vector).toHaveLength(256)
    const magnitude = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0))
    expect(magnitude).toBeCloseTo(1)
  })
})

describe("retrieveStoryContext", () => {
  it("finds a relevant setting even when it is far beyond the former fixed limit", async () => {
    const documents: StoryContextDocument[] = Array.from({ length: 60 }, (_, index) => ({
      id: `lore-${index}`,
      category: "lore",
      title: `普通城镇 ${index}`,
      content: `这是第 ${index} 个普通地点，没有特殊规则。`,
    }))
    documents.push({
      id: "moon-harbor",
      category: "lore",
      title: "月影港潮汐门",
      content: "只有携带银色星图的人才能在午夜穿过潮汐门。",
    })

    const results = await retrieveStoryContext(documents, "主角拿着银色星图，午夜能从哪里离开？", 8)
    expect(results.map((item) => item.id)).toContain("moon-harbor")
  })
})
