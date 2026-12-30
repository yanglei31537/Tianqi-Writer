import type { Editor } from "@tiptap/react"

/**
 * Tracks the currently mounted Tiptap editor so components outside the
 * editor tree (the Agent panel, the compose dock) can read the selection
 * and insert content at the cursor.
 */
let activeEditor: Editor | null = null
const listeners = new Set<() => void>()

export function setActiveEditor(editor: Editor | null) {
  activeEditor = editor
  for (const listener of listeners) {
    listener()
  }
}

export function getActiveEditor(): Editor | null {
  return activeEditor
}

/** Calls `listener` whenever a different editor is mounted or the editor goes away. */
export function subscribeActiveEditor(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
