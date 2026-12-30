type SaveHandler = () => Promise<boolean>

declare global {
  interface Window {
    __openWriteFlush?: SaveHandler
  }
}

const handlers = new Set<SaveHandler>()

export function registerPendingWrite(handler: SaveHandler) {
  handlers.add(handler)
  return () => {
    handlers.delete(handler)
  }
}

// One close request waits for every mounted editor. A conflict must keep the window open.
export async function flushPendingWrites(): Promise<boolean> {
  const results = await Promise.allSettled(Array.from(handlers, async (save) => await save()))
  return results.every((item) => item.status === "fulfilled" && item.value === true)
}

if (typeof window !== "undefined") {
  window.__openWriteFlush = flushPendingWrites
}
