import { randomBytes } from "node:crypto"
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { createClient } from "@libsql/client"
import { drizzle } from "drizzle-orm/libsql"
import { type AppDatabase, configureLocalDatabase } from "./db"
import { applyMigrations } from "./db/apply-migrations"
import { localMigrations } from "./db/local-migrations"
import { serveLocalApi } from "./local-http"

const HOST = "127.0.0.1"
const PORT = Number(process.env.OPENWRITE_API_PORT || 3100)
const localAppData = process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local")
const openWriteHome = resolve(process.env.TIANQI_HOME || join(localAppData, "TianqiWriter"))
const dataRoot = join(openWriteHome, "data")
const projectsRoot = join(openWriteHome, "projects")
const databasePath = join(dataRoot, "tianqi.db")
const encryptionKeyPath = join(dataRoot, "encryption.key")

const projectMirrorSignatures = new Map<string, string>()
const INVALID_FILE_NAME_PATTERN = /[<>:"/\\|?*]/g
const TRAILING_FILE_NAME_PATTERN = /[. ]+$/g
const MULTIPLE_BREAKS_PATTERN = /\n{3,}/g
const HTML_CONTENT_PATTERN = /<[a-z][\s\S]*>/i
const HTML_BREAK_PATTERN = /<\s*br\s*\/?\s*>/gi
const HTML_BLOCK_CLOSE_PATTERN = /<\/(p|div|h[1-6]|li|blockquote|pre)>/gi
const HTML_LIST_ITEM_PATTERN = /<li[^>]*>/gi
const HTML_TAG_PATTERN = /<[^>]+>/g
const DOCUMENT_PATH_SEPARATOR_PATTERN = /[\\/]+/
const FILE_EXTENSION_PATTERN = /\.[a-z0-9]{1,8}$/i
const HTML_ENTITIES = [
  [/&nbsp;/gi, " "],
  [/&amp;/gi, "&"],
  [/&lt;/gi, "<"],
  [/&gt;/gi, ">"],
  [/&quot;/gi, '"'],
  [/&#39;|&apos;/gi, "'"],
] as const

function safeFileName(value: unknown, fallback: string): string {
  const withoutControlCharacters = Array.from(String(value ?? ""), (character) =>
    character.charCodeAt(0) < 32 ? "_" : character
  ).join("")
  const normalized = withoutControlCharacters
    .replace(INVALID_FILE_NAME_PATTERN, "_")
    .replace(TRAILING_FILE_NAME_PATTERN, "")
    .trim()
  return (normalized || fallback).slice(0, 120)
}

function decodeHtml(value: string): string {
  return HTML_ENTITIES.reduce(
    (decoded, [pattern, replacement]) => decoded.replace(pattern, replacement),
    value
  )
}

function jsonDocumentText(value: unknown): string {
  if (!value || typeof value !== "object") {
    return ""
  }
  const record = value as { content?: unknown[]; text?: unknown; type?: unknown }
  if (record.type === "hardBreak") {
    return "\n"
  }
  const ownText = typeof record.text === "string" ? record.text : ""
  const childText = Array.isArray(record.content)
    ? record.content.map((item) => jsonDocumentText(item)).join("")
    : ""
  const blockBreak =
    typeof record.type === "string" &&
    ["paragraph", "heading", "blockquote", "listItem", "codeBlock"].includes(record.type)
      ? "\n\n"
      : ""
  return `${ownText}${childText}${blockBreak}`
}

function readableChapterContent(value: unknown): string {
  const content = String(value ?? "").trim()
  if (!content) {
    return ""
  }
  if (content.startsWith("{") || content.startsWith("[")) {
    try {
      const extracted = jsonDocumentText(JSON.parse(content)).trim()
      if (extracted) {
        return extracted.replace(MULTIPLE_BREAKS_PATTERN, "\n\n")
      }
    } catch {
      // Keep the original text when it is not a ProseMirror/Tiptap document.
    }
  }
  if (!HTML_CONTENT_PATTERN.test(content)) {
    return content
  }
  return decodeHtml(
    content
      .replace(HTML_BREAK_PATTERN, "\n")
      .replace(HTML_BLOCK_CLOSE_PATTERN, "\n\n")
      .replace(HTML_LIST_ITEM_PATTERN, "- ")
      .replace(HTML_TAG_PATTERN, "")
  )
    .replace(MULTIPLE_BREAKS_PATTERN, "\n\n")
    .trim()
}

async function writeMirrorFile(root: string, relativePath: string, content: string): Promise<void> {
  const target = resolve(root, relativePath)
  const normalizedRoot = `${resolve(root)}\\`
  if (!(target === resolve(root) || target.startsWith(normalizedRoot))) {
    throw new Error(`拒绝写入项目镜像目录之外的路径：${relativePath}`)
  }
  await mkdir(dirname(target), { recursive: true })
  await writeFile(target, content, "utf8")
}

async function mirrorProjectAssets(client: ReturnType<typeof createClient>): Promise<void> {
  const projects = await client.execute(
    'SELECT "id", "title", "description", "updated_at" AS "updatedAt" FROM "project" WHERE "trashed_at" IS NULL ORDER BY "updated_at" DESC'
  )

  for (const projectRow of projects.rows) {
    const projectId = String(projectRow.id)
    const documents = await client.execute({
      sql: 'SELECT "path", "title", "content", "updated_at" AS "updatedAt" FROM "project_document" WHERE "project_id" = ? ORDER BY "sort_order", "path"',
      args: [projectId],
    })
    const chapters = await client.execute({
      sql: 'SELECT c."id", c."title", c."content", c."summary", c."order", c."updated_at" AS "updatedAt", w."title" AS "workTitle" FROM "chapter" c INNER JOIN "work" w ON w."id" = c."work_id" WHERE w."project_id" = ? ORDER BY w."order", c."order"',
      args: [projectId],
    })
    const signature = JSON.stringify([
      projectRow.updatedAt,
      ...documents.rows.map((row) => [row.path, row.updatedAt]),
      ...chapters.rows.map((row) => [row.id, row.updatedAt]),
    ])
    if (projectMirrorSignatures.get(projectId) === signature) {
      continue
    }

    const projectTitle = safeFileName(projectRow.title, "未命名小说")
    const projectRoot = join(projectsRoot, `${projectTitle} (${projectId.slice(0, 8)})`)
    await mkdir(projectRoot, { recursive: true })
    await writeMirrorFile(
      projectRoot,
      "项目说明.txt",
      `小说：${projectTitle}\r\n项目 ID：${projectId}\r\n\r\n这里是天启写作助手自动生成的可读镜像。\r\n请在天启写作助手中编辑，程序会自动刷新这些文件。\r\n实时数据库位于书库根目录下的 data\\tianqi.db。\r\n`
    )
    await writeMirrorFile(
      projectRoot,
      "project.json",
      `${JSON.stringify(
        {
          id: projectId,
          title: String(projectRow.title ?? ""),
          description: String(projectRow.description ?? ""),
          mirroredAt: new Date().toISOString(),
        },
        null,
        2
      )}\n`
    )

    for (const documentRow of documents.rows) {
      const rawPath = String(documentRow.path || documentRow.title || "资料.md")
      const safePath = rawPath
        .split(DOCUMENT_PATH_SEPARATOR_PATTERN)
        .filter(Boolean)
        .map((segment) => safeFileName(segment, "资料"))
        .join("\\")
      const relativePath = FILE_EXTENSION_PATTERN.test(safePath) ? safePath : `${safePath}.md`
      await writeMirrorFile(projectRoot, relativePath, String(documentRow.content ?? ""))
    }

    for (const chapterRow of chapters.rows) {
      const order = Number(chapterRow.order || 0)
      const title = safeFileName(chapterRow.title, `第${order}章`)
      const workTitle = safeFileName(chapterRow.workTitle, "正文")
      const body = readableChapterContent(chapterRow.content)
      const summary = String(chapterRow.summary ?? "").trim()
      const markdown = `# ${title}\n\n${summary ? `> 章节摘要：${summary}\n\n` : ""}${body}\n`
      await writeMirrorFile(
        projectRoot,
        join("章节内容", workTitle, `${String(order).padStart(4, "0")}-${title}.md`),
        markdown
      )
    }

    projectMirrorSignatures.set(projectId, signature)
  }
}

async function loadEncryptionKey(): Promise<string> {
  if (process.env.OPENWRITE_ISOLATED_DEV === "1") {
    // The shared development workspace must never contain a reusable key.
    return randomBytes(32).toString("base64")
  }
  try {
    const stored = (await readFile(encryptionKeyPath, "utf8")).trim()
    if (stored) {
      return stored
    }
  } catch {
    // First launch creates a local-only encryption key below.
  }

  const generated = randomBytes(32).toString("base64")
  await writeFile(encryptionKeyPath, `${generated}\n`, { encoding: "utf8", mode: 0o600 })
  await chmod(encryptionKeyPath, 0o600).catch(() => undefined)
  return generated
}

async function main(): Promise<void> {
  await Promise.all([
    mkdir(dataRoot, { recursive: true }),
    mkdir(projectsRoot, { recursive: true }),
  ])
  const client = createClient({ url: pathToFileURL(databasePath).href })
  await applyMigrations(client, localMigrations)
  configureLocalDatabase(drizzle(client) as unknown as AppDatabase)
  await mirrorProjectAssets(client).catch((error) =>
    console.error("Initial project asset mirror failed", error)
  )
  const mirrorTimer = setInterval(() => {
    mirrorProjectAssets(client).catch((error) =>
      console.error("Project asset mirror failed", error)
    )
  }, 5000)
  mirrorTimer.unref()

  const encryptionKey = await loadEncryptionKey()
  const bindings = {
    CORS_ORIGIN: "http://tauri.localhost",
    ENCRYPTION_KEY: encryptionKey,
    NODE_ENV: "production",
    SEARXNG_URL: process.env.SEARXNG_URL,
    TAVILY_API_KEY: process.env.TAVILY_API_KEY,
  }

  const server = serveLocalApi(PORT, bindings)

  const shutdown = () => {
    clearInterval(mirrorTimer)
    server.stop(true)
    client.close()
    process.exit(0)
  }

  process.on("SIGINT", shutdown)
  process.on("SIGTERM", shutdown)

  console.log(`天启写作助手本地 API 正在监听 http://${HOST}:${server.port}`)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
