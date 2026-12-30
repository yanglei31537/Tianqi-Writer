import type { BatchItem } from "drizzle-orm/batch"
import type { AgentLibrary } from "./agent-library"
import { commitFile, fileTools, planFile } from "./book-files"
import { commitSkill, planSkill } from "./book-skill"
import { commitStory, planStory, storyTools } from "./book-story"

export interface BookChange {
  affectedChapterIds?: string[]
  after: string
  before: string
  canUndo: boolean
  data: Record<string, unknown>
  id: string
  label: string
  saved: boolean
  target?: { kind: "chapter" | "document"; id: string }
  tool: string
}

// The browser chooses a stored change by index. Snapshots and version guards stay on the server.
export function publicEdits(edits?: BookChange[]) {
  return edits?.map(({ data: _, ...summary }) => summary) ?? []
}

export function isBookChange(name: string) {
  return name === "skill_save" || Object.hasOwn(fileTools, name) || Object.hasOwn(storyTools, name)
}

export function planBookChange(library: AgentLibrary, name: string, args: unknown) {
  if (name === "skill_save") {
    return planSkill(library, args)
  }
  return Object.hasOwn(fileTools, name)
    ? planFile(library, name, args)
    : planStory(library, name, args)
}

export function commitBookChange(
  library: AgentLibrary,
  change: BookChange,
  undo: boolean,
  receipt?: BatchItem<"sqlite">
) {
  if (change.tool === "skill_save") {
    return commitSkill(library, change, undo, receipt)
  }
  return Object.hasOwn(fileTools, change.tool)
    ? commitFile(library, change, undo, receipt)
    : commitStory(library, change, undo, receipt)
}
