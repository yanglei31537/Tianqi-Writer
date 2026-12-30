/**
 * Focus mode hides everything but the manuscript. The project sidebar and the
 * writing page live in different parts of the tree, so the flag is kept here.
 * It is not persisted: reopening the app always shows the full workspace.
 */
import { useSyncExternalStore } from "react"

let focused = false
const listeners = new Set<() => void>()

export function setFocusMode(next: boolean) {
  if (focused !== next) {
    focused = next
    for (const listener of listeners) {
      listener()
    }
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useFocusMode(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => focused,
    () => false
  )
}
