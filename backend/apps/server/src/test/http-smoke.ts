// Use the shipped HTTP adapter, not app.request, to exercise a real client disconnect.
import assert from "node:assert/strict"
import { createClient } from "@libsql/client"
import { drizzle } from "drizzle-orm/libsql"
import { type AppDatabase, configureLocalDatabase } from "../db"
import { applyMigrations } from "../db/apply-migrations"
import { localMigrations } from "../db/local-migrations"
import { serveLocalApi } from "../local-http"

const client = createClient({ url: "file::memory:?cache=shared" })
const host = "127.0.0.1"
const origin = "http://127.0.0.1:32201"
const endpoint = "/api/ai/compose/stream"
const events = {
  start: /event: *start/,
  context: /event: *context/,
  done: /event: *done/,
  error: /event: *error/,
  delta: /event: *delta/,
}
const signalStopped = Promise.withResolvers<void>()
const replies: string[] = []
let calls = 0
let hold = false
let disconnected = false
const upstream = Bun.serve({
  port: 0,
  hostname: host,
  fetch(request) {
    assert.equal(new URL(request.url).pathname, "/v1/chat/completions")
    calls++
    const first = JSON.stringify({ choices: [{ delta: { content: replies.shift() ?? "雨后。" } }] })
    const chunk = new TextEncoder().encode(`data: ${first}\n\n`)
    const done = new TextEncoder().encode(
      'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'
    )
    const paused = hold
    if (paused) {
      request.signal.addEventListener(
        "abort",
        () => {
          disconnected = true
          signalStopped.resolve()
        },
        { once: true }
      )
    }
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(chunk)
          if (!paused) {
            controller.enqueue(done)
            controller.close()
          }
        },
      }),
      { headers: { "Content-Type": "text/event-stream" } }
    )
  },
})

function send(
  path: string,
  value?: unknown,
  method = value === undefined ? "GET" : "POST",
  signal?: AbortSignal
) {
  return fetch(origin + path, {
    method,
    signal: signal ?? AbortSignal.timeout(8000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(value),
  })
}
async function json<T>(path: string, value?: unknown, method?: string): Promise<T> {
  const response = await send(path, value, method)
  const body = await response.text()
  assert.ok(response.ok, `${path} ${response.status} ${body.slice(0, 200)}`)
  return JSON.parse(body) as T
}

async function checkReplacement(project: string, firstId: string) {
  const { id: secondId } = await json<{ id: string }>(`${project}/chapters`, { title: "归帆" })
  const ids = [firstId, secondId]
  const source = ['<p title="海风">海<b>风</b>与海风</p>', "<p>起了海风</p>"]
  const url = (id: string) => `${project}/chapters/${id}/content`
  for (const [i, id] of ids.entries()) {
    await json(url(id), { content: source[i] }, "PUT")
  }
  const contents = () =>
    Promise.all(ids.map((id) => json<{ content: string; updatedAt: string }>(url(id))))
  const original = await contents()
  const args = { query: "海风", scope: "project" }
  assert.equal((await json<{ total: number }>(`${project}/search`, args)).total, 3)
  const counts = async () =>
    (
      await client.execute(
        "select (select count(*) from content_revision) as versions,(select count(*) from story_chunk) as chunks,(select count(*) from story_chunk_fts) as indexed"
      )
    ).rows[0]
  const baseline = await counts()
  await client.execute(
    "CREATE TRIGGER block_sample BEFORE UPDATE OF content ON chapter WHEN OLD.title='归帆' AND instr(NEW.content,'阻止写入')>0 BEGIN SELECT RAISE(ABORT,'fixture'); END"
  )
  const failed = await send(`${project}/replace`, { ...args, replacement: "阻止写入" })
  await failed.text()
  assert.equal(failed.status, 500)
  assert.deepEqual(await contents(), original)
  assert.deepEqual(await counts(), baseline)
  const result = await json<{
    replaced: number
    chapters: { chapterId: string; revisionId: string; updatedAt: string }[]
  }>(`${project}/replace`, { ...args, replacement: "晨雾<轻>" })
  assert.equal(result.replaced, 3)
  assert.equal(result.chapters.length, 2)
  const edited = await contents()
  assert.equal(edited[0].content, '<p title="海风">晨雾&lt;轻&gt;<b></b>与晨雾&lt;轻&gt;</p>')
  assert.equal(edited[1].content, "<p>起了晨雾&lt;轻&gt;</p>")
  for (const entry of result.chapters) {
    const { revision } = await json<{ revision: { content: string; reason: string } }>(
      `${project}/revisions/${entry.revisionId}`
    )
    assert.equal(revision.reason, "before_replace")
    assert.equal(revision.content, source[ids.indexOf(entry.chapterId)])
    await json(`${project}/revisions/${entry.revisionId}/restore`, {
      baseUpdatedAt: entry.updatedAt,
    })
  }
  assert.deepEqual(
    (await contents()).map((row) => row.content),
    source
  )
  process.stdout.write(
    "HTTP OK: cross-chapter rollback, markup, search, replacement, history, restoration\n"
  )
}

async function checkApi() {
  assert.equal((await json<{ status: string }>("/health")).status, "ok")
  const { id: projectId } = await json<{ id: string }>("/api/projects", { title: "墨雨测试" })
  const project = `/api/projects/${projectId}`
  const { id: chapterId } = await json<{ id: string }>(`${project}/chapters`, { title: "初章" })
  const chapter = `${project}/chapters/${chapterId}`
  const path = `${chapter}/content`
  const before = "<p>虚构的样稿。</p>"
  const original = await json<{ savedAt: string }>(path, { content: before }, "PUT")
  const { revision } = await json<{ revision: { id: string } }>(`${project}/revisions`, {
    targetType: "chapter",
    targetId: chapterId,
    label: "初稿",
  })
  const status = await Promise.all(
    ["甲", "乙"].map(async (content) => {
      const r = await send(path, { content, baseUpdatedAt: original.savedAt }, "PUT")
      await r.text()
      return r.status
    })
  )
  assert.deepEqual(status.sort(), [200, 409])
  const getContent = () => json<{ content: string; updatedAt: string }>(path)
  const current = await getContent()
  const restore = `${project}/revisions/${revision.id}/restore`
  const stale = await send(restore, { baseUpdatedAt: original.savedAt })
  await stale.text()
  assert.equal(stale.status, 409)
  const restored = await json<{ content: string }>(restore, { baseUpdatedAt: current.updatedAt })
  assert.equal(restored.content, before)
  const latest = await getContent()
  const lexicon = "/api/lexicon/sensitive"
  const custom = { builtinEnabled: false, words: ["虚构"] }
  assert.deepEqual(await json(lexicon, custom, "PUT"), custom)
  assert.deepEqual(await json(lexicon), custom)
  const report = await json<{
    issues: { kind: string; quote: string; start: number; end: number }[]
  }>(`${chapter}/check`, { kinds: ["sensitive"] })
  assert.equal(report.issues.length, 1)
  assert.equal(report.issues[0].kind, "sensitive")
  assert.equal(report.issues[0].quote, "虚构")
  assert.equal(report.issues[0].start, 0)
  assert.equal(report.issues[0].end, 2)
  assert.equal(calls, 0)
  assert.deepEqual(await getContent(), latest)
  const input = { projectId, chapterId, action: "continue", before }
  const noModel = await send(endpoint, input)
  assert.equal(noModel.status, 412)
  assert.equal(((await noModel.json()) as { code: string }).code, "no_provider")
  await json("/api/ai-providers", {
    provider: "ollama",
    apiUrl: `http://${host}:${upstream.port}`,
    isDefault: true,
    providerConfig: { defaultModel: "mock" },
  })
  const stream = await send(endpoint, { ...input, variants: 2 })
  assert.equal(stream.status, 200)
  assert.ok(stream.headers.get("content-type")?.startsWith("text/event-stream"))
  const data = await stream.text()
  assert.match(data, events.start)
  assert.match(data, events.context)
  assert.match(data, events.done)
  assert.doesNotMatch(data, events.error)
  assert.equal(calls, 2)
  const beats = `${chapter}/beats`
  const { beat: first } = await json<{ beat: { id: string } }>(beats, { title: "云聚" })
  const { beat: second } = await json<{ beat: { id: string } }>(beats, { title: "风来" })
  const reordered = await json<{ beats: { id: string }[] }>(`${beats}/reorder`, {
    beatIds: [second.id, first.id],
  })
  assert.deepEqual(
    reordered.beats.map((beat) => beat.id),
    [second.id, first.id]
  )
  const draft = await send(endpoint, { ...input, action: "draft_beat", beatId: second.id })
  assert.match(await draft.text(), events.done)
  const library = await json<{ projects: { lastChapterId: string; chapterCount: number }[] }>(
    "/api/projects"
  )
  assert.equal(library.projects[0].lastChapterId, chapterId)
  assert.equal(library.projects[0].chapterCount, 1)
  await json("/api/stats/writing/goal", { dailyGoalWords: 1530 }, "PUT")
  const stats = await json<{ dailyGoalWords: number; today: { words: number } }>(
    `/api/stats/writing?projectId=${projectId}`
  )
  assert.equal(stats.dailyGoalWords, 1530)
  assert.ok(stats.today.words > 0)
  hold = true
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 6000)
  try {
    const response = await send(endpoint, input, "POST", controller.signal)
    assert.equal(response.status, 200)
    assert.ok(response.body)
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
    let text = ""
    while (!events.delta.test(text)) {
      const part = await reader.read()
      assert.ok(!part.done, "stream ended without delta")
      text += part.value
    }
    controller.abort()
    await reader.cancel().catch(() => undefined)
    await Promise.race([signalStopped.promise, Bun.sleep(2500)])
    assert.equal(disconnected, true, "upstream did not see the disconnect")
    assert.deepEqual(await getContent(), latest)
  } finally {
    clearTimeout(timeout)
    hold = false
  }
  const chapterPath = "章节内容/001-初章.md"
  const edit = { path: chapterPath, mode: "overwrite", content: "风停了。" }
  const tool = JSON.stringify([{ name: "file_write", arguments: edit }])
  async function chat(writeMode: "auto" | "review" | "read") {
    replies.push(`[[TOOL_CALLS]]\n${tool}\n[[/TOOL_CALLS]]`, "请查看本次结果。")
    const response = await send("/api/ai/chat/stream", {
      projectId,
      message: "请改写当前内容",
      activeFilePath: chapterPath,
      allowProjectWrites: true,
      writeMode,
    })
    const payload = await response.text()
    assert.equal(response.status, 200)
    assert.doesNotMatch(payload, events.error)
    assert.equal(replies.length, 0)
    const record = payload.trim().split("\n\n").at(-1)
    assert.ok(record && events.done.test(record), payload.slice(-300))
    return JSON.parse(record.split("\n")[1].slice(6)) as {
      proposals: { id?: string; content: string }[]
      mutations: { id: string; revisionId: string | null }[]
    }
  }
  const read = await chat("read")
  assert.deepEqual(read.mutations, [])
  assert.deepEqual(read.proposals, [])
  assert.deepEqual(await getContent(), latest)
  const review = await chat("review")
  assert.deepEqual(review.mutations, [])
  assert.equal(review.proposals.length, 1)
  assert.equal(review.proposals[0].id, chapterId)
  assert.equal(review.proposals[0].content, edit.content)
  assert.deepEqual(await getContent(), latest)
  const auto = await chat("auto")
  assert.deepEqual(auto.proposals, [])
  assert.equal(auto.mutations.length, 1)
  const change = auto.mutations[0]
  assert.equal(change.id, chapterId)
  assert.ok(change.revisionId)
  const updated = await getContent()
  assert.ok(updated.content.includes(edit.content))
  await json(`${project}/revisions/${change.revisionId}/restore`, {
    baseUpdatedAt: updated.updatedAt,
  })
  assert.equal((await getContent()).content, before)
  await checkReplacement(project, chapterId)
  process.stdout.write(
    "HTTP OK: save conflict, restore, sensitive, no provider, SSE, beats, stats, shelf, disconnect, read, review, auto, undo\n"
  )
}

try {
  await applyMigrations(client, localMigrations)
  configureLocalDatabase(drizzle(client) as unknown as AppDatabase)
  const api = serveLocalApi(32_201, { CORS_ORIGIN: origin })
  try {
    await checkApi()
  } finally {
    await api.stop(true)
  }
} finally {
  await upstream.stop(true)
  client.close()
}
