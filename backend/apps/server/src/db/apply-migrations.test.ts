import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { createClient } from "@libsql/client"
import { expect, it } from "vitest"
import { applyMigrations } from "./apply-migrations"

const directory = fileURLToPath(new URL("./migrations/", import.meta.url))
const migrations = readdirSync(directory)
  .filter((name) => name.endsWith(".sql"))
  .sort()
  .map((name) => [name, readFileSync(join(directory, name), "utf8")] as const)

it("upgrades a populated 0.2.3 database with the desktop migration runner, twice", async () => {
  // Shared cache preserves SQLite data while libSQL opens a separate transaction connection.
  const db = createClient({ url: "file::memory:?cache=shared" })
  try {
    const legacy = migrations.filter(([name]) => name < "0014")
    expect(legacy).toHaveLength(14)
    await applyMigrations(db, legacy)
    await db.executeMultiple(`
      INSERT INTO user(id,name,email,email_verified,created_at,updated_at)
        VALUES('u','测试作者','example@example.invalid',1,1000,1000);
      INSERT INTO organization(id,name,slug,created_at) VALUES('o','测试组','test',1000);
      INSERT INTO project(id,title,owner_id,organization_id,created_at,updated_at)
        VALUES('p','虚构样书','u','o',1000,1000);
      INSERT INTO work(id,project_id,title,work_type,created_at,updated_at)
        VALUES('w','p','第一卷','novel',1000,1000);
      INSERT INTO chapter(id,title,content,"order",work_id,created_at,updated_at)
        VALUES('c','第一章','<p>测试原稿🌙</p>',1,'w',1000,1000);
      INSERT INTO project_document(id,project_id,path,title,content,created_at,updated_at)
        VALUES('d','p','资料.md','资料','# 示例资料',1000,1000);
      INSERT INTO writing_session(id,project_id,user_id,chapter_id,words_written,start_time,created_at)
        VALUES('s','p','u','c',19,1000,1000);
    `)
    const existingColumns: Record<string, string> = {
      project:
        "id,title,description,type,genre,target_word_count,current_word_count,status,visibility,owner_id,organization_id,cover_image,metadata,created_at,updated_at,published_at,last_written_at",
      project_document: "id,project_id,path,title,kind,content,sort_order,created_at,updated_at",
    }
    const before = async () =>
      Promise.all(
        ["project", "work", "chapter", "project_document", "writing_session"].map(
          async (table) =>
            (await db.execute(`SELECT ${existingColumns[table] ?? "*"} FROM "${table}"`)).rows
        )
      )
    const original = await before()
    await applyMigrations(
      db,
      migrations.filter(([name]) => name < "0018")
    )
    await db.execute(
      "INSERT INTO content_revision VALUES ('v','p','chapter','c','旧版原文',4,'before_ai','留存',1000123)"
    )
    const history = await db.execute("SELECT * FROM content_revision")
    await applyMigrations(db, migrations)
    await db.execute("PRAGMA foreign_keys = OFF")
    await applyMigrations(db, migrations)
    expect((await db.execute("PRAGMA foreign_keys")).rows[0].foreign_keys).toBe(1)
    expect(
      (await db.execute("SELECT trashed_at FROM project WHERE id='p'")).rows[0].trashed_at
    ).toBeNull()
    expect(await before()).toEqual(original)
    expect(
      (await db.execute("SELECT material_tags,material_source FROM project_document WHERE id='d'"))
        .rows[0]
    ).toMatchObject({ material_tags: "[]", material_source: null })
    expect((await db.execute("SELECT * FROM content_revision")).rows).toEqual(history.rows)
    expect((await db.execute("SELECT name FROM __openwrite_migrations")).rows).toHaveLength(
      migrations.length
    )
    expect((await db.execute("PRAGMA foreign_key_check")).rows).toEqual([])
  } finally {
    db.close()
  }
})

it("rolls back the migration and journal entry together when SQL fails", async () => {
  const db = createClient({ url: "file::memory:?cache=shared" })
  try {
    await expect(
      applyMigrations(db, [["sample.sql", "CREATE TABLE scratch(id int); BAD SQL;"]])
    ).rejects.toThrow("sample.sql")
    expect((await db.execute("SELECT name FROM sqlite_master WHERE name='scratch'")).rows).toEqual(
      []
    )
    const applied = await db.execute(
      "SELECT name FROM __openwrite_migrations WHERE name = 'sample.sql'"
    )
    expect(applied.rows).toEqual([])
  } finally {
    db.close()
  }
})
