import { drizzle } from "drizzle-orm/d1"

export type AppDatabase = ReturnType<typeof drizzle>

// The Cloudflare Worker and the packaged desktop sidecar use the same routers,
// but they obtain their SQLite connection in different ways. Keeping this as a
// live ESM binding lets both runtimes configure the database before a request is
// dispatched without forcing the desktop executable to import cloudflare:workers.
export let db = undefined as unknown as AppDatabase

let activeD1Binding: D1Database | undefined

export function configureD1Database(binding: D1Database): void {
  if (binding === activeD1Binding) {
    return
  }
  activeD1Binding = binding
  db = drizzle(binding)
}

export function configureLocalDatabase(database: AppDatabase): void {
  activeD1Binding = undefined
  db = database
}
