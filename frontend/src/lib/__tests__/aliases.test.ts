import { describe, expect, it } from "vitest"
import { parseAliases } from "@/components/codex-entry-dialog"

describe("parseAliases", () => {
  it("splits on Chinese and Western separators", () => {
    expect(parseAliases("老罗、罗站长，守信,阿信", "罗守信")).toEqual([
      "老罗",
      "罗站长",
      "守信",
      "阿信",
    ])
  })

  it("drops blanks, duplicates and the entry's own name", () => {
    expect(parseAliases(" 老罗 、、老罗、罗守信", "罗守信")).toEqual(["老罗"])
  })

  it("returns an empty list so cleared aliases are removed on save", () => {
    expect(parseAliases("  ", "罗守信")).toEqual([])
  })
})
