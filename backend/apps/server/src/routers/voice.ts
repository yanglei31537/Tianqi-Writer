import { and, desc, eq, inArray, isNull, or } from "drizzle-orm"
import { type Context, Hono } from "hono"
import { db } from "../db"
import { character, location, lore, work } from "../db/schema"
import { entityAliases } from "../lib/entity-aliases"
import { VoiceError, voiceRuntime } from "../lib/voice-runtime"
import { requireAuth, verifyProjectAccess } from "../middleware/auth"

interface Scope {
  Bindings: { BETTER_AUTH_SECRET: string; BETTER_AUTH_URL: string; CORS_ORIGIN: string }
  Variables: {
    activeOrganization: { id: string; name: string; slug: string } | null
    session: { id: string; userId: string }
    user: { id: string; email: string; name: string }
  }
}
const MAX_BYTES = 180 * 16_000 * 2
const words = /^[\p{L}\p{M}\p{N}·' -]{2,18}$/u
const router = new Hono<Scope>()

async function namesFor(
  projectId: string,
  table: typeof character | typeof location | typeof lore
) {
  const works = db.select({ id: work.id }).from(work).where(eq(work.projectId, projectId))
  return await db
    .select({ name: table.name, aliases: table.aliases, metadata: table.metadata })
    .from(table)
    .where(
      or(eq(table.projectId, projectId), and(isNull(table.projectId), inArray(table.workId, works)))
    )
    .orderBy(desc(table.updatedAt))
    .limit(12)
}

// Limit bias from uncommon names. Do not pass full manuscripts, instructions or descriptions.
export async function voiceVocabulary(projectId: string) {
  const groups = await Promise.all([
    namesFor(projectId, character),
    namesFor(projectId, location),
    namesFor(projectId, lore),
  ])
  const rows = groups.flat()
  const candidates = [...rows.map((item) => item.name), ...rows.flatMap(entityAliases)]
  const selected = new Set<string>()
  let remaining = 96
  for (const raw of candidates) {
    const name = raw.trim()
    if (words.test(name) && name.length <= remaining && !selected.has(name)) {
      selected.add(name)
      remaining -= name.length + 1
    }
    if (selected.size === 24) {
      break
    }
  }
  return [...selected]
}

function isLocal(request: Request) {
  const port = process.env.OPENWRITE_API_PORT || "3100"
  const host = `127.0.0.1:${port}`
  const origin = request.headers.get("origin")
  if (request.headers.get("host") !== host || new URL(request.url).host !== host) {
    return false
  }
  if (!origin || origin === `http://${host}`) {
    return true
  }
  return (
    !process.env.OPENWRITE_UI_DIR &&
    (origin === "http://127.0.0.1:3001" || origin === "http://localhost:3001")
  )
}

async function recognize(c: Context<Scope>) {
  c.header("Cache-Control", "no-store")
  const req = c.req.raw
  if (!isLocal(req)) {
    return c.json({ error: "语音输入仅限本机使用。" }, 403)
  }
  if (
    req.headers.get("content-type") !== "application/octet-stream" ||
    req.headers.has("content-encoding")
  ) {
    return c.json({ error: "仅支持单声道 16 kHz PCM 录音。" }, 415)
  }
  const bytes = Number(req.headers.get("content-length"))
  if (!Number.isSafeInteger(bytes) || bytes < 6400 || bytes % 2 !== 0) {
    return c.json({ error: "录音太短或不完整，请重新录音。" }, 400)
  }
  if (bytes > MAX_BYTES) {
    return c.json({ error: "录音超过 3 分钟，请分段录入。" }, 413)
  }
  try {
    const data = new Uint8Array(await req.arrayBuffer())
    if (data.length !== bytes) {
      return c.json({ error: "录音不完整，请重新录音。" }, 400)
    }
    const projectId = c.req.param("projectId")
    const names = projectId ? await voiceVocabulary(projectId) : []
    const text = await voiceRuntime.transcribe(data, names, req.signal)
    return c.json({ text })
  } catch (error) {
    if (error instanceof VoiceError) {
      return c.json({ error: error.message }, error.status)
    }
    return c.json({ error: "本机识别暂不可用，请重试。" }, 503)
  }
}
router.post("/voice/transcribe", requireAuth, recognize)
router.post("/projects/:projectId/voice/transcribe", requireAuth, verifyProjectAccess, recognize)

export { router as voiceRouter }
