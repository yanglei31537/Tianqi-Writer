/**
 * Works out what to send to the compose endpoint for a cursor or selection,
 * and whether a finished draft can still be placed where it was asked for.
 */
import type { ComposeAction } from "@/lib/api/compose"

export const COMPOSE_BEFORE_LIMIT = 12_000
export const COMPOSE_AFTER_LIMIT = 4000

/** The slice of a document the compose helpers need; satisfied by a ProseMirror doc. */
export interface TextSource {
  content: { size: number }
  textBetween(from: number, to: number, blockSeparator?: string): string
}

export interface ComposeAnchor {
  after: string
  before: string
  from: number
  selection: string
  to: number
}

export const SELECTION_ACTIONS: readonly ComposeAction[] = [
  "rewrite",
  "expand",
  "condense",
  "humanize",
  "custom",
]

export function needsSelection(action: ComposeAction): boolean {
  return SELECTION_ACTIONS.includes(action)
}

export function readAnchor(doc: TextSource, from: number, to: number): ComposeAnchor {
  const start = Math.max(0, Math.min(from, to))
  const end = Math.min(doc.content.size, Math.max(from, to))
  return {
    from: start,
    to: end,
    // Keep the text nearest the cursor: the end of what precedes, the start of what follows.
    before: doc.textBetween(0, start, "\n").slice(-COMPOSE_BEFORE_LIMIT),
    selection: doc.textBetween(start, end, "\n"),
    after: doc.textBetween(end, doc.content.size, "\n").slice(0, COMPOSE_AFTER_LIMIT),
  }
}

export type Placement =
  | { kind: "insert"; at: number }
  | { kind: "replace"; from: number; to: number }
  | { kind: "moved" }

/**
 * Decides where an adopted draft goes. A rewrite may only replace the exact
 * text it was written for; if the author has edited that passage since, the
 * draft is kept and they are asked to place it themselves.
 */
export function placeDraft(
  doc: TextSource,
  action: ComposeAction,
  anchor: ComposeAnchor
): Placement {
  if (!needsSelection(action)) {
    return { kind: "insert", at: Math.min(anchor.to, doc.content.size) }
  }
  const stillThere =
    anchor.to <= doc.content.size &&
    doc.textBetween(anchor.from, anchor.to, "\n") === anchor.selection
  return stillThere ? { kind: "replace", from: anchor.from, to: anchor.to } : { kind: "moved" }
}
