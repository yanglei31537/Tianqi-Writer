import type { Client } from "@libsql/client"

export async function applyMigrations(
  client: Client,
  migrations: readonly (readonly [string, string])[]
): Promise<void> {
  await client.execute(`
    CREATE TABLE IF NOT EXISTS "__openwrite_migrations" (
      "name" TEXT PRIMARY KEY NOT NULL,
      "applied_at" TEXT NOT NULL
    )
  `)

  const appliedResult = await client.execute('SELECT "name" FROM "__openwrite_migrations"')
  const applied = new Set(appliedResult.rows.map((row) => String(row.name)))

  for (const [name, sql] of migrations) {
    if (applied.has(name)) {
      continue
    }
    const transaction = await client.transaction("write")
    try {
      await transaction.executeMultiple(sql)
      await transaction.execute({
        sql: 'INSERT INTO "__openwrite_migrations" ("name", "applied_at") VALUES (?, ?)',
        args: [name, new Date().toISOString()],
      })
      await transaction.commit()
    } catch (error) {
      await transaction.rollback()
      throw new Error(
        `本地数据库迁移 ${name} 失败：${error instanceof Error ? error.message : String(error)}`
      )
    }
  }

  // This setting belongs to the connection, not the database or migration journal.
  await client.execute("PRAGMA foreign_keys = ON")
  if ((await client.execute("PRAGMA foreign_keys")).rows[0]?.foreign_keys !== 1) {
    throw new Error("无法启用本地数据库的外键约束。")
  }
}
