import { Buffer } from "node:buffer"
import { eq } from "drizzle-orm"
import { Hono } from "hono"
import { beforeAll, describe, expect, it, vi } from "vitest"
import { organization, project, user } from "../db/schema"
import { resolveProjectContextFiles } from "../lib/agent-context"
import { getLocalIdentity } from "../lib/local-user"
import { coverSummary } from "../lib/project-cover"
import { applyMigrations, testDb } from "../test/test-db"
import { apiRouter } from "./index"

vi.mock("../db", async () => ({ db: (await import("../test/test-db")).testDb }))
const app = new Hono().route("/api", apiRouter)
const root = "/api/projects"
const jpegPrefix = "data:image/jpeg;base64,"
beforeAll(applyMigrations)

// An actual flat gray baseline JPEG. Each 8×8 block has a zero DC difference
// and an immediate end-of-block, each encoded with a one-bit Huffman code.
function grayJpeg(quantizer = 1, width = 800, height = 1160) {
  const frame = Buffer.from("ffc0000b080488032001011100", "hex")
  frame.writeUInt16BE(height, 5)
  frame.writeUInt16BE(width, 7)
  return Buffer.concat([
    Buffer.from("ffd8ffdb004300", "hex"),
    Buffer.alloc(64, quantizer),
    frame,
    Buffer.from("ffc400260001", "hex"),
    Buffer.alloc(16),
    Buffer.from([0x10, 1]),
    Buffer.alloc(16),
    Buffer.from("ffda0008010100003f00", "hex"),
    Buffer.alloc(Math.ceil((Math.ceil(width / 8) * Math.ceil(height / 8)) / 4)),
    Buffer.from("ffd9", "hex"),
  ])
}

function paddedJpeg(target: number) {
  const image = grayJpeg()
  const comments: Buffer[] = []
  let remaining = target - image.length
  while (remaining > 0) {
    const comment = Buffer.alloc(Math.min(remaining, 65_536), 32)
    comment.writeUInt16BE(0xff_fe, 0)
    comment.writeUInt16BE(comment.length - 2, 2)
    comments.push(comment)
    remaining -= comment.length
  }
  return Buffer.concat([image.subarray(0, 2), ...comments, image.subarray(2)])
}

function dataUrl(bytes: Buffer) {
  return jpegPrefix + bytes.toString("base64")
}
function save(body: unknown, id?: string, origin = "http://127.0.0.1:3001") {
  return app.request(id ? `${root}/${id}` : root, {
    method: id ? "PUT" : "POST",
    headers: { "Content-Type": "application/json", Origin: origin },
    body: JSON.stringify(body),
  })
}
async function create(coverImage?: string | null) {
  const res = await save({ title: "纸船", description: "沿江而下", coverImage })
  expect(res.status).toBe(200)
  return ((await res.json()) as { id: string }).id
}
interface Book {
  coverImage: string | null
  id: string
  title: string
}
async function detail(id: string) {
  const res = await app.request(`${root}/${id}`)
  expect(res.status).toBe(200)
  return ((await res.json()) as { project: Book }).project
}
async function coverUrl(id: string) {
  const { coverImage } = await detail(id)
  expect(coverImage).toMatch(new RegExp(`^${root}/${id}/cover\\?v=[0-9a-f]+$`))
  return coverImage as string
}
async function stored(id: string) {
  return await testDb.select().from(project).where(eq(project.id, id)).get()
}

describe("local project covers", () => {
  it("returns short versioned URLs and leaves the pixels out of the AI overview", async () => {
    const bytes = paddedJpeg(750 * 1024)
    const id = await create(dataUrl(bytes))
    const path = await coverUrl(id)
    const shelf = await (await app.request(root)).text()
    expect(shelf).not.toContain("data:image/")
    const rows: Book[] = JSON.parse(shelf).projects
    expect(rows.find((row) => row.id === id)?.coverImage).toBe(path)
    const header = await testDb
      .select({ coverSummary })
      .from(project)
      .where(eq(project.id, id))
      .get()
    expect(header?.coverSummary?.length).toBeLessThan(100)
    const res = await app.request(path)
    expect(res.status).toBe(200)
    expect(res.headers.get("Content-Type")).toBe("image/jpeg")
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff")
    expect(res.headers.get("Cache-Control")).toBe("private, no-store")
    expect(Buffer.from(await res.arrayBuffer()).equals(bytes)).toBe(true)
    const context = (await resolveProjectContextFiles(id, ["project:overview"])).join("")
    expect(context).toContain("沿江而下")
    expect(context).not.toContain("data:image/")
    expect(context).not.toContain(path)
  })

  it("keeps omitted covers and immediately invalidates replaced or reset versions", async () => {
    const firstImage = dataUrl(grayJpeg())
    const id = await create(firstImage)
    const other = await create(firstImage)
    const first = await coverUrl(id)
    const untouched = await coverUrl(other)
    expect((await save({ title: "夏夜" }, id)).status).toBe(200)
    expect(await coverUrl(id)).toBe(first)
    const replacement = grayJpeg(2)
    expect((await save({ coverImage: dataUrl(replacement) }, id)).status).toBe(200)
    const second = await coverUrl(id)
    expect(second).not.toBe(first)
    expect((await app.request(first)).status).toBe(404)
    const res = await app.request(second)
    expect(Buffer.from(await res.arrayBuffer()).equals(replacement)).toBe(true)
    expect((await save({ coverImage: null }, id)).status).toBe(200)
    expect(await detail(id)).toMatchObject({ title: "夏夜", coverImage: null })
    expect((await stored(id))?.coverImage).toBeNull()
    expect((await app.request(second)).status).toBe(404)
    expect((await app.request(`${root}/${id}/cover`)).status).toBe(404)
    expect(await coverUrl(other)).toBe(untouched)
  })

  it("rejects oversized, malformed, wrong-size and external inputs atomically", async () => {
    const valid = dataUrl(grayJpeg())
    const id = await create(valid)
    const path = await coverUrl(id)
    const malformed = grayJpeg()
    malformed.writeUInt16BE(0xff_ff, 4)
    const invalid = [
      "",
      123,
      { url: "file:///book.jpg" },
      "https://example.invalid/cover.jpg",
      "//example.invalid/cover.jpg",
      "/book.jpg",
      "blob:http://localhost/cover",
      "data:image/svg+xml,<svg/>",
      valid.replace("jpeg", "png"),
      valid.replace(",", ",\n"),
      dataUrl(Buffer.from("<html>")),
      dataUrl(malformed),
      dataUrl(grayJpeg().subarray(0, -1)),
      dataUrl(grayJpeg(1, 799)),
      dataUrl(grayJpeg(1, 800, 1161)),
    ]
    for (const coverImage of invalid) {
      const body = { title: "不能保存", coverImage }
      expect((await save(body)).status).toBe(400)
      expect((await save(body, id)).status).toBe(400)
    }
    const oversized = dataUrl(paddedJpeg(750 * 1024 + 1))
    expect((await save({ title: "封面太大", coverImage: oversized })).status).toBe(413)
    expect((await save({ coverImage: oversized }, id)).status).toBe(413)
    expect((await save({ coverImage: null }, id, "https://example.invalid")).status).toBe(403)
    expect(await detail(id)).toMatchObject({ title: "纸船", coverImage: path })
  })

  it("checks organization on reads, owner on edits, and ignores reassignment fields", async () => {
    const identity = await getLocalIdentity()
    const now = new Date()
    const outsider = crypto.randomUUID()
    const org = crypto.randomUUID()
    await testDb.insert(user).values({
      id: outsider,
      name: "另一位作者",
      email: "other@example.invalid",
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    })
    await testDb
      .insert(organization)
      .values({ id: org, name: "其他组", slug: "another", createdAt: now })
    const id = await create(null)
    const coverImage = dataUrl(grayJpeg())
    const fields = { id: "changed", ownerId: outsider, organizationId: org, coverImage }
    expect((await save(fields, id)).status).toBe(200)
    expect(await stored(id)).toMatchObject({
      id,
      ownerId: identity.user.id,
      organizationId: identity.activeOrganization.id,
    })
    const path = await coverUrl(id)
    await testDb.update(project).set({ ownerId: outsider }).where(eq(project.id, id))
    expect((await app.request(path)).status).toBe(200)
    expect((await save({ coverImage: null }, id)).status).toBe(404)
    await testDb
      .update(project)
      .set({ ownerId: identity.user.id, organizationId: org })
      .where(eq(project.id, id))
    expect((await app.request(path)).status).toBe(404)
    expect((await save({ coverImage: null }, id)).status).toBe(404)
    expect((await save({ coverImage }, "missing")).status).toBe(404)
    expect((await stored(id))?.coverImage).toBeTruthy()
  })

  it("reads old JPEGs and local paths without rewriting them or exposing remote URLs", async () => {
    const id = await create()
    const setLegacy = (coverImage: string) =>
      testDb.update(project).set({ coverImage }).where(eq(project.id, id))
    const legacy = dataUrl(grayJpeg(1, 400, 576))
    await setLegacy(legacy)
    const path = await coverUrl(id)
    expect((await app.request(path)).status).toBe(200)
    expect((await save({ title: "原作" }, id)).status).toBe(200)
    expect((await stored(id))?.coverImage).toBe(legacy)
    await setLegacy("/assets/covers/ship.jpg")
    expect((await detail(id)).coverImage).toBe("/assets/covers/ship.jpg")
    for (const bad of [
      "//example.invalid/a",
      "/\\example.invalid/b",
      "https://example.invalid/c",
      "data:image/jpeg;base64,AA==",
    ]) {
      await setLegacy(bad)
      expect((await detail(id)).coverImage).toBeNull()
      expect((await app.request(path)).status).toBe(404)
    }
  })
})
