import { Hono } from "hono"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { chapter, character, location, lore, organization, project, work } from "../db/schema"
import { getLocalIdentity } from "../lib/local-user"
import { VoiceError, voiceRuntime } from "../lib/voice-runtime"
import { applyMigrations, testDb } from "../test/test-db"
import { apiRouter } from "./index"

vi.mock("../db", async () => ({ db: (await import("../test/test-db")).testDb }))
vi.mock("../lib/voice-runtime", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/voice-runtime")>()
  return { ...actual, voiceRuntime: { transcribe: vi.fn() } }
})

const app = new Hono().route("/api", apiRouter)
const transcribe = vi.mocked(voiceRuntime.transcribe)
const host = "127.0.0.1:32201"
const origin = `http://${host}`
const preview = "http://127.0.0.1:3001"
const pcm = new Uint8Array(6400).fill(17)
const text = "江晚抵达月白港。"
const dates = { createdAt: new Date(), updatedAt: new Date() }

beforeAll(async () => {
  await applyMigrations()
  const { user, activeOrganization } = await getLocalIdentity()
  await testDb
    .insert(organization)
    .values({ id: "other", name: "另一个工作区", slug: "other", ...dates })
  const owned = { ownerId: user.id, organizationId: activeOrganization.id, ...dates }
  await testDb.insert(project).values([
    { ...owned, id: "sea", title: "星海" },
    { ...owned, id: "hill", title: "远山" },
    { ...owned, id: "private", title: "异乡", organizationId: "other" },
  ])
  await testDb.insert(work).values([
    { id: "w1", projectId: "sea", title: "归航", workType: "novel", ...dates },
    { id: "w2", projectId: "hill", title: "深林", workType: "novel", ...dates },
  ])
  await testDb.insert(chapter).values({
    id: "c1",
    workId: "w1",
    title: "序章",
    content: "正文秘密",
    order: 1,
    ...dates,
  })
  await testDb.insert(character).values([
    {
      id: "sailor",
      projectId: "sea",
      name: "江晚",
      aliases: ["阿晚", " 江晚 ", "晚", "注释：删去", "第一行\n第二行"],
      description: "角色秘密",
      ...dates,
    },
    { id: "walker", projectId: "hill", name: "白鹭", aliases: ["小白"], ...dates },
  ])
  await testDb.insert(location).values([
    {
      id: "port",
      workId: "w1",
      name: "月白港",
      metadata: JSON.stringify({ aliases: ["旧港"], notes: "港口秘密" }),
      description: "地点秘密",
      ...dates,
    },
    { id: "forest", workId: "w2", name: "赤枫林", ...dates },
  ])
  await testDb.insert(lore).values({
    id: "tides",
    projectId: "sea",
    name: "潮汐律",
    aliases: [],
    metadata: JSON.stringify({ aliases: ["弃用别名"] }),
    description: "设定秘密",
    ...dates,
  })
})

beforeEach(() => {
  vi.stubEnv("OPENWRITE_API_PORT", "32201")
  vi.stubEnv("OPENWRITE_UI_DIR", undefined)
  transcribe.mockReset().mockResolvedValue(text)
})

afterEach(() => {
  vi.unstubAllEnvs()
})

interface PostOptions {
  body?: Uint8Array<ArrayBuffer>
  headers?: Record<string, string | null>
  path?: string
  urlHost?: string
}

function post({
  path = "/voice/transcribe",
  urlHost = host,
  headers = {},
  body = pcm,
}: PostOptions = {}) {
  const requestHeaders = new Headers({
    host,
    origin,
    "content-type": "application/octet-stream",
    "content-length": String(body.byteLength),
  })
  for (const [key, value] of Object.entries(headers)) {
    if (value === null) {
      requestHeaders.delete(key)
    } else {
      requestHeaders.set(key, value)
    }
  }
  return app.request(`http://${urlHost}/api${path}`, {
    method: "POST",
    headers: requestHeaders,
    body,
  })
}

describe("local voice requests", () => {
  it.each([
    origin,
    preview,
    "http://localhost:3001",
    null,
  ])("accepts local origin %s and uses no book for unbound dictation", async (source) => {
    const res = await post({ path: "/voice/transcribe?projectId=sea", headers: { origin: source } })
    expect(res.status).toBe(200)
    expect(res.headers.get("cache-control")).toBe("no-store")
    expect(await res.json()).toEqual({ text })
    expect(transcribe).toHaveBeenCalledExactlyOnceWith(pcm, [], expect.any(AbortSignal))
  })

  it.each<PostOptions>([
    { headers: { host: null } },
    { headers: { host: "localhost:32201" } },
    { headers: { host: "127.0.0.1:3100" } },
    { urlHost: "elsewhere.invalid:32201" },
    { headers: { origin: "http://127.0.0.1:3002" } },
    { headers: { origin: "https://elsewhere.invalid" } },
    { headers: { origin: "null" } },
  ])("refuses a mismatched URL, Host or Origin %j", async (opts) => {
    const res = await post(opts)
    expect(res.status).toBe(403)
    expect(transcribe).not.toHaveBeenCalled()
  })

  it("only permits same-origin UI requests in a packaged build", async () => {
    vi.stubEnv("OPENWRITE_UI_DIR", "bundled-ui")
    expect((await post({ headers: { origin: preview } })).status).toBe(403)
    expect((await post()).status).toBe(200)
    expect(transcribe).toHaveBeenCalledOnce()
  })

  it.each([
    ["content-type", "audio/webm", 415],
    ["content-type", null, 415],
    ["content-encoding", "gzip", 415],
    ["content-length", null, 400],
    ["content-length", "invalid", 400],
    ["content-length", "6402", 400],
    ["content-length", "5760002", 413],
  ] as const)("rejects %s=%s before recognition", async (key, value, status) => {
    const res = await post({ headers: { [key]: value } })
    expect(res.status).toBe(status)
    expect(transcribe).not.toHaveBeenCalled()
  })

  it.each([6398, 6401])("rejects a short or incomplete PCM frame of %i bytes", async (size) => {
    expect((await post({ body: new Uint8Array(size) })).status).toBe(400)
    expect(transcribe).not.toHaveBeenCalled()
  })

  it("accepts exactly three minutes of mono 16 kHz PCM16", async () => {
    const body = new Uint8Array(180 * 16_000 * 2)
    expect((await post({ body })).status).toBe(200)
    expect(transcribe.mock.calls[0][0].byteLength).toBe(body.byteLength)
  })

  it.each(["unknown", "private"])("denies access to project %s", async (id) => {
    const res = await post({ path: `/projects/${id}/voice/transcribe` })
    expect(res.status).toBe(404)
    expect(await res.json()).toMatchObject({ code: "project_not_found" })
    expect(transcribe).not.toHaveBeenCalled()
  })

  it("passes only names and valid aliases from the selected book, never descriptions or chapters", async () => {
    for (const id of ["sea", "hill"]) {
      const res = await post({ path: `/projects/${id}/voice/transcribe` })
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ text })
    }
    expect(transcribe.mock.calls).toEqual([
      [pcm, ["江晚", "月白港", "潮汐律", "阿晚", "旧港"], expect.any(AbortSignal)],
      [pcm, ["白鹭", "赤枫林", "小白"], expect.any(AbortSignal)],
    ])
  })

  it("preserves user-facing recognition errors", async () => {
    const message = "没有听清语音。"
    transcribe.mockRejectedValueOnce(new VoiceError(message, 422))
    const res = await post()
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ error: message })
  })

  it("hides unexpected runtime details", async () => {
    transcribe.mockRejectedValueOnce(new Error("C:\\private\\recognizer.exe: 角色秘密"))
    const res = await post()
    expect(res.status).toBe(503)
    expect(res.headers.get("cache-control")).toBe("no-store")
    expect(await res.json()).toEqual({ error: "本机识别暂不可用，请重试。" })
  })
})
