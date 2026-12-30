import { describe, expect, it } from "vitest"
import { saveStatusText } from "../save-status"

describe("saveStatusText", () => {
  const savedAt = "2026-06-09T12:34:00.000Z"

  it("reports unsaved changes while dirty", () => {
    expect(saveStatusText("dirty", savedAt)).toBe("有未保存的更改")
  })

  it("reports saving in flight", () => {
    expect(saveStatusText("saving", null)).toBe("正在保存…")
  })

  it("reports failures without pretending the save happened", () => {
    expect(saveStatusText("error", savedAt)).toContain("保存失败")
  })

  it("tells the writer to reload when the chapter changed elsewhere", () => {
    expect(saveStatusText("conflict", savedAt)).toContain("刷新")
  })

  it("includes the save time once saved", () => {
    expect(saveStatusText("saved", savedAt).startsWith("已于 ")).toBe(true)
    expect(saveStatusText("saved", null)).toBe("已保存")
  })

  it("distinguishes a fresh document from a previously saved one", () => {
    expect(saveStatusText("idle", null)).toBe("尚未保存")
    expect(saveStatusText("idle", savedAt).startsWith("上次保存于 ")).toBe(true)
  })
})
