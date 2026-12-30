import { expect, it } from "vitest"
import { mostRecentChapter } from "../resume-chapter"

const chapters = [1, 2, 3].map((order) => ({
  order,
  id: String(order),
  updatedAt: "2026-09-10T12:30:10Z",
}))

it("resumes the exact shelf chapter when the save timestamps tie", () => {
  expect(mostRecentChapter(chapters, "2")?.id).toBe("2")
  expect(mostRecentChapter(chapters, "missing")?.id).toBe("3")
  expect(mostRecentChapter([], "1")).toBeUndefined()
})

it("prefers a recent edit to a stale cached shelf entry", () => {
  const first = { ...chapters[0], updatedAt: "2026-09-10T12:30:11Z" }
  expect(mostRecentChapter([first, ...chapters.slice(1)], "3")?.id).toBe("1")
})
