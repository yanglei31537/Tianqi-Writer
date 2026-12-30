import { eq, sql } from "drizzle-orm"
import { Hono } from "hono"
import { beforeAll, describe, expect, it, vi } from "vitest"
import { organization, project, user } from "../db/schema"
import { app as desktopApp } from "../index"
import {
  createCloudBackup,
  createProjectCloudBackup,
  parseCloudBackup,
  restoreCloudBackup,
} from "../lib/cloud-backup"
import { getLocalIdentity } from "../lib/local-user"
import { syncStoryChunks } from "../lib/story-chunks"
import { applyMigrations, testClient, testDb } from "../test/test-db"
import { apiRouter } from "./index"

vi.mock("../db", async () => ({ db: (await import("../test/test-db")).testDb }))
const app = new Hono().route("/api", apiRouter)
const root = "/api/projects"
const preview = "http://127.0.0.1:3001"
const confirm = { "X-OpenWrite-Confirm": "permanent-delete" }
beforeAll(applyMigrations)

async function workspace() {
  const { user: owner, activeOrganization } = await getLocalIdentity()
  return { userId: owner.id, organizationId: activeOrganization.id }
}

async function book(title: string) {
  const id = crypto.randomUUID()
  const { userId, organizationId } = await workspace()
  const now = new Date()
  await testDb.insert(project).values({
    id,
    title,
    ownerId: userId,
    organizationId,
    status: "archived",
    metadata: '{"draft":4}',
    createdAt: now,
    updatedAt: now,
    lastWrittenAt: now,
    currentWordCount: 17,
  })
  await testDb.run(sql`INSERT INTO work(id,project_id,title,work_type,created_at,updated_at)
    VALUES(${id},${id},'卷一','novel',1000,1000)`)
  await testDb.run(sql`INSERT INTO chapter(id,work_id,title,content,"order",created_at,updated_at)
    VALUES(${id},${id},'启航','纸船顺水漂远',1,1000,1000)`)
  await testDb.run(sql`INSERT INTO project_document(id,project_id,path,title,content,created_at,updated_at)
    VALUES(${id},${id},'大纲.md','大纲','小船出海',1000,1000)`)
  await testDb.run(sql`INSERT INTO content_revision(id,project_id,target_type,target_id,content,word_count,reason,created_at)
    VALUES(${id},${id},'chapter',${id},'旧稿',2,'manual',1000)`)
  await testDb.run(sql`INSERT INTO writing_session(id,project_id,user_id,work_id,chapter_id,words_written,start_time,created_at)
    VALUES(${id},${id},${userId},${id},${id},17,unixepoch(),1000)`)
  await testDb.run(sql`INSERT INTO ai_chat_session(id,project_id,user_id,title,created_at,updated_at)
    VALUES(${id},${id},${userId},'灵感',1000,1000)`)
  await testDb.run(sql`INSERT INTO ai_skill(id,project_id,user_id,name,instructions,created_at,updated_at)
    VALUES(${id},${id},${userId},'提示','虚构',1000,1000)`)
  await syncStoryChunks({
    projectId: id,
    sourceId: id,
    sourceTitle: "启航",
    sourceType: "chapter",
    content: "纸船顺水漂远",
  })
  return id
}

function stored(id: string) {
  return testDb.select().from(project).where(eq(project.id, id)).get()
}

function counts(id: string) {
  return testDb.get<Record<string, number>>(sql`SELECT
    (SELECT count(*) FROM work WHERE project_id=${id}) AS works,
    (SELECT count(*) FROM chapter WHERE work_id=${id}) AS chapters,
    (SELECT count(*) FROM project_document WHERE project_id=${id}) AS documents,
    (SELECT count(*) FROM content_revision WHERE project_id=${id}) AS revisions,
    (SELECT count(*) FROM writing_session WHERE project_id=${id}) AS sessions,
    (SELECT count(*) FROM ai_chat_session WHERE project_id=${id}) AS chats,
    (SELECT count(*) FROM ai_skill WHERE project_id=${id}) AS skills,
    (SELECT count(*) FROM story_chunk WHERE project_id=${id}) AS chunks,
    (SELECT count(*) FROM story_chunk_fts WHERE project_id=${id}) AS indexed`)
}

async function shelf(id: string, query = "") {
  const response = await app.request(root + query)
  expect(response.status).toBe(200)
  const data = (await response.json()) as { projects: { id: string; trashedAt: string | null }[] }
  return data.projects.find((row) => row.id === id)
}

type Action = "trash" | "restore" | "delete"
function change(id: string, action: Action, headers: Record<string, string> = {}) {
  const path = action === "delete" ? id : `${id}/${action}`
  return app.request(`${root}/${path}`, {
    method: action === "delete" ? "DELETE" : "POST",
    headers: { Origin: preview, ...headers },
  })
}

async function success(id: string, action: Action) {
  const res = await change(id, action, action === "delete" ? confirm : {})
  expect(res.status).toBe(200)
  expect(await res.json()).toEqual({ success: true })
}

describe("project trash", () => {
  it("separates the lists and hides trashed books from normal reads, writes and writing totals", async () => {
    const id = await book("归航")
    const original = await stored(id)
    const active = await shelf(id)
    expect(active).toMatchObject({ chapterCount: 1, status: "archived", trashedAt: null })
    expect(await shelf(id, "?trashed=1")).toBeUndefined()
    const today = async () => {
      const stats = await app.request("/api/stats/writing?days=1")
      return ((await stats.json()) as { today: { words: number } }).today.words
    }
    const total = await today()
    await success(id, "trash")
    expect((await change(id, "trash")).status).toBe(404)
    expect(await shelf(id)).toBeUndefined()
    const removed = await shelf(id, "?trashed=1")
    expect(removed).toEqual({ ...active, trashedAt: (await stored(id))?.trashedAt?.toISOString() })
    expect(removed?.trashedAt).toBeTruthy()
    expect(await today()).toBe(total - 17)
    for (const path of [
      `${root}/${id}`,
      `${root}/${id}/chapters`,
      `${root}/${id}/documents`,
      `${root}/${id}/context-files`,
      `/api/stats/writing?projectId=${id}`,
      `/api/ai/sessions?projectId=${id}`,
      `/api/ai/sessions/${id}/messages`,
    ]) {
      expect((await app.request(path)).status, path).toBe(404)
    }
    const edit = await app.request(`${root}/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "过期修改", trashedAt: null }),
    })
    expect(edit.status).toBe(404)
    await success(id, "restore")
    expect((await change(id, "restore")).status).toBe(404)
    expect(await stored(id)).toEqual(original)
    expect(await shelf(id)).toEqual(active)
    expect(await shelf(id, "?trashed=1")).toBeUndefined()
    expect(await today()).toBe(total)
  })

  it("requires confirmation in trash, rejects stale deletes and only cascades the intended book", async () => {
    const id = await book("同名样书")
    const other = await book("同名样书")
    const original = await counts(id)
    expect(Object.values(original)).toEqual(new Array(9).fill(1))
    expect((await change(id, "delete", confirm)).status).toBe(404)
    await success(id, "trash")
    expect((await change(id, "delete")).status).toBe(400)
    expect((await change(id, "delete", { "X-OpenWrite-Confirm": "yes" })).status).toBe(400)
    expect(await counts(id)).toEqual(original)
    await success(id, "restore")
    expect((await change(id, "delete", confirm)).status).toBe(404)
    await success(id, "trash")
    await success(id, "delete")
    expect(await stored(id)).toBeUndefined()
    expect(Object.values(await counts(id))).toEqual(new Array(9).fill(0))
    expect(await counts(other)).toEqual(original)
    expect((await change(id, "delete", confirm)).status).toBe(404)
    expect((await testClient.execute("PRAGMA foreign_key_check")).rows).toEqual([])
  })

  it("keeps the book intact if foreign keys are off or another book links into it", async () => {
    const id = await book("受保护原稿")
    const other = await book("另一本作品")
    const original = await counts(id)
    await success(id, "trash")
    try {
      await testClient.execute("PRAGMA foreign_keys = OFF")
      expect((await change(id, "delete", confirm)).status).toBe(409)
    } finally {
      await testClient.execute("PRAGMA foreign_keys = ON")
    }
    await testDb.run(sql`UPDATE writing_session SET chapter_id=${id} WHERE project_id=${other}`)
    expect((await change(id, "delete", confirm)).status).toBe(409)
    expect(await counts(id)).toEqual(original)
    expect(await counts(other)).toEqual(original)
    await testDb.run(sql`UPDATE writing_session SET chapter_id=${other} WHERE project_id=${other}`)
    await success(id, "delete")
  })

  it("checks both owner and organization for each state transition and private trash listing", async () => {
    const now = new Date()
    const id = await book("隔离作品")
    const local = await workspace()
    await testDb.insert(user).values({
      id: "guest",
      name: "访客",
      email: "guest@example.invalid",
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    })
    await testDb
      .insert(organization)
      .values({ id: "other", name: "其他", slug: "foreign", createdAt: now })
    for (const scope of [
      { ownerId: "guest", organizationId: local.organizationId },
      { ownerId: local.userId, organizationId: "other" },
    ]) {
      await testDb
        .update(project)
        .set({ ...scope, trashedAt: null })
        .where(eq(project.id, id))
      expect((await change(id, "trash")).status).toBe(404)
      await testDb.update(project).set({ trashedAt: now }).where(eq(project.id, id))
      expect(await shelf(id, "?trashed=1")).toBeUndefined()
      expect((await change(id, "restore")).status).toBe(404)
      expect((await change(id, "delete", confirm)).status).toBe(404)
      expect((await stored(id))?.trashedAt).toBeTruthy()
    }
  })

  it("denies remote origins or hosts and allows the confirmation header in preview preflight", async () => {
    const id = await book("本机")
    for (const action of ["trash", "restore", "delete"] as const) {
      expect(
        (await change(id, action, { ...confirm, Origin: "https://example.invalid" })).status
      ).toBe(403)
      expect((await change(id, action, { ...confirm, Host: "example.invalid" })).status).toBe(403)
    }
    const res = await desktopApp.request(
      `${root}/${id}`,
      {
        method: "OPTIONS",
        headers: {
          Origin: preview,
          "Access-Control-Request-Method": "DELETE",
          "Access-Control-Request-Headers": "x-openwrite-confirm",
        },
      },
      { CORS_ORIGIN: preview }
    )
    expect(res.status).toBe(204)
    expect(res.headers.get("Access-Control-Allow-Headers")?.toLowerCase()).toContain(
      "x-openwrite-confirm"
    )
    expect((await stored(id))?.trashedAt).toBeNull()
  })

  it("skips trashed content in backups and accepts archives from before the new column", async () => {
    const id = await book("旧版样书")
    const scope = await workspace()
    const backup = await createProjectCloudBackup({ ...scope, projectId: id, parts: ["chapters"] })
    const legacy = parseCloudBackup(
      JSON.stringify(backup, (key, value) => (key === "trashedAt" ? undefined : value))
    )
    await success(id, "trash")
    const all = await createCloudBackup({ ...scope, scopes: ["projects", "chats", "skills"] })
    expect(JSON.stringify(all)).not.toContain(id)
    await expect(
      createProjectCloudBackup({ ...scope, projectId: id, parts: ["chapters"] })
    ).rejects.toThrow()
    const result = await restoreCloudBackup({ ...scope, bundle: legacy, scopes: ["projects"] })
    expect(result.projects).toBe(1)
    const restored = await testDb.select().from(project).where(eq(project.title, "旧版样书"))
    expect(restored.find((row) => row.id !== id)).toMatchObject({
      status: "archived",
      trashedAt: null,
    })
    expect((await stored(id))?.trashedAt).toBeTruthy()
  })
})
