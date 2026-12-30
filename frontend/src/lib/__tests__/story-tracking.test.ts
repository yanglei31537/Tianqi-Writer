import { describe, expect, it } from "vitest"
import { shouldScheduleStoryAnalysis } from "../story-tracking"

describe("shouldScheduleStoryAnalysis", () => {
  it("does not analyze short chapters or small increments", () => {
    expect(shouldScheduleStoryAnalysis(2499, {})).toBe(false)
    expect(shouldScheduleStoryAnalysis(4200, { wordCount: 3000 })).toBe(false)
  })

  it("allows a substantial chapter increment", () => {
    expect(shouldScheduleStoryAnalysis(5000, { wordCount: 2500 })).toBe(true)
  })

  it("does not impose a time cooldown after enough new content", () => {
    expect(shouldScheduleStoryAnalysis(5000, { wordCount: 2500 })).toBe(true)
  })
})
