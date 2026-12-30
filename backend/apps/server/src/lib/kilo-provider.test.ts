import { describe, expect, it } from "vitest"
import { isKiloFreeModelId, parseKiloFreeModels } from "./kilo-provider"

describe("Kilo free model discovery", () => {
  it("keeps only models explicitly marked free", () => {
    expect(
      parseKiloFreeModels({
        data: [
          { id: "kilo-auto/free", isFree: true },
          { id: "inclusionai/ling-3.0-flash:free", isFree: true },
          { id: "openai/gpt-paid", isFree: false },
          { id: "openai/not-really-free", isFree: true },
        ],
      })
    ).toEqual(["kilo-auto/free", "inclusionai/ling-3.0-flash:free"])
  })

  it("recognizes Kilo free router identifiers without accepting paid tiers", () => {
    expect(isKiloFreeModelId("kilo-auto/free")).toBe(true)
    expect(isKiloFreeModelId("openrouter/free")).toBe(true)
    expect(isKiloFreeModelId("nvidia/nemotron:free")).toBe(true)
    expect(isKiloFreeModelId("kilo-auto/frontier")).toBe(false)
  })
})
