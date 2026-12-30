// A task belongs to a book (or chapter), not to the route displaying it.
// Keep it in this window only. A view unsubscribing never cancels the request.
export function createTaskStore<T>(initialValue: T) {
  function createEntry(key: string) {
    let value = initialValue
    const listeners = new Set<() => void>()
    const getSnapshot = () => value

    function releaseIfIdle() {
      if (Object.is(initialValue, value) && !listeners.size && entries.get(key) === entry) {
        entries.delete(key)
      }
    }
    function subscribe(notify: () => void) {
      entries.set(key, entry)
      listeners.add(notify)
      return () => {
        listeners.delete(notify)
        releaseIfIdle()
      }
    }
    function set(next: T) {
      if (Object.is(value, next)) {
        return
      }
      value = next
      entries.set(key, entry)
      for (const notify of listeners) {
        notify()
      }
      releaseIfIdle()
    }
    const update = (change: (current: T) => T) => set(change(value))
    const entry = { getSnapshot, set, subscribe, update }
    return entry
  }

  const entries = new Map<string, ReturnType<typeof createEntry>>()
  return {
    some(matches: (value: T, key: string) => boolean) {
      for (const [key, entry] of entries) {
        if (matches(entry.getSnapshot(), key)) {
          return true
        }
      }
      return false
    },
    forKey(key: string) {
      const entry = entries.get(key) ?? createEntry(key)
      entries.set(key, entry)
      return entry
    },
  }
}
