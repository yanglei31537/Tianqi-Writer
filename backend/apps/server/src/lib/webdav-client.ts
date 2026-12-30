import { AuthType, createClient, type FileStat, type WebDAVClient } from "webdav"

export type WebDavAuthType = "digest" | "password"

export interface WebDavConnection {
  authType: WebDavAuthType
  endpoint: string
  password: string
  remotePath: string
  username: string
}

const REQUEST_TIMEOUT_MS = 30_000
const TRAILING_SLASH_PATTERN = /\/$/u

export function normalizeWebDavEndpoint(value: string): string {
  const trimmed = value.trim()
  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    throw new Error("WebDAV 地址格式不正确")
  }
  if (!(url.protocol === "https:" || url.protocol === "http:")) {
    throw new Error("WebDAV 地址只支持 http:// 或 https://")
  }
  if (url.username || url.password) {
    throw new Error("请把账号和密码填写在单独的输入框中")
  }
  url.hash = ""
  url.search = ""
  return url.toString().replace(TRAILING_SLASH_PATTERN, "")
}

export function normalizeRemotePath(value: string): string {
  const segments = value
    .trim()
    .replace(/\\/gu, "/")
    .split("/")
    .filter((segment) => segment && segment !== "." && segment !== "..")
  return `/${segments.join("/") || "TianqiWriter"}`
}

export function joinWebDavPath(...parts: string[]): string {
  const segments = parts
    .flatMap((part) => part.replace(/\\/gu, "/").split("/"))
    .filter((segment) => segment && segment !== "." && segment !== "..")
  return `/${segments.join("/")}`
}

function createWebDavClient(connection: WebDavConnection): WebDAVClient {
  return createClient(normalizeWebDavEndpoint(connection.endpoint), {
    authType: connection.authType === "digest" ? AuthType.Digest : AuthType.Password,
    username: connection.username,
    password: connection.password,
    maxBodyLength: 128 * 1024 * 1024,
    maxContentLength: 128 * 1024 * 1024,
  })
}

async function withTimeout<T>(run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    return await run(controller.signal)
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error("WebDAV 服务器响应超时（30 秒）")
    }
    throw error
  } finally {
    clearTimeout(timer)
  }
}

function readableWebDavError(error: unknown): Error {
  const status =
    error && typeof error === "object" && "status" in error
      ? Number((error as { status?: unknown }).status)
      : 0
  if (status === 401 || status === 403) {
    return new Error("WebDAV 认证失败，请检查账号、应用密码和认证方式")
  }
  if (status === 404) {
    return new Error("WebDAV 地址不存在，请检查服务器地址和远程目录")
  }
  if (status === 507) {
    return new Error("WebDAV 云盘空间不足")
  }
  if (error instanceof Error) {
    return new Error(`WebDAV 操作失败：${error.message}`)
  }
  return new Error("WebDAV 操作失败")
}

async function ensureDirectory(client: WebDAVClient, remotePath: string): Promise<void> {
  await withTimeout(async (signal) => {
    const exists = await client.exists(remotePath, { signal })
    if (!exists) {
      await client.createDirectory(remotePath, { recursive: true, signal })
    }
  })
}

export async function testWebDavConnection(connection: WebDavConnection): Promise<void> {
  const client = createWebDavClient(connection)
  const path = normalizeRemotePath(connection.remotePath)
  try {
    await ensureDirectory(client, path)
    await withTimeout((signal) => client.getDirectoryContents(path, { signal }))
  } catch (error) {
    throw readableWebDavError(error)
  }
}

export async function uploadWebDavBackup(
  connection: WebDavConnection,
  filename: string,
  content: string
): Promise<string> {
  const client = createWebDavClient(connection)
  const directory = joinWebDavPath(normalizeRemotePath(connection.remotePath), "backups")
  const remoteFile = joinWebDavPath(directory, filename)
  try {
    await ensureDirectory(client, directory)
    await withTimeout(async (signal) => {
      const uploaded = await client.putFileContents(remoteFile, content, {
        overwrite: false,
        signal,
      })
      if (!uploaded) {
        throw new Error("服务器拒绝写入备份文件")
      }
    })
    return remoteFile
  } catch (error) {
    throw readableWebDavError(error)
  }
}

export async function listWebDavBackups(connection: WebDavConnection): Promise<FileStat[]> {
  const client = createWebDavClient(connection)
  const directory = joinWebDavPath(normalizeRemotePath(connection.remotePath), "backups")
  try {
    await ensureDirectory(client, directory)
    const entries = await withTimeout((signal) =>
      client.getDirectoryContents(directory, { signal })
    )
    return entries
      .filter((entry) => entry.type === "file" && entry.basename.endsWith(".openwrite-backup.json"))
      .sort((left, right) => right.lastmod.localeCompare(left.lastmod))
  } catch (error) {
    throw readableWebDavError(error)
  }
}

export async function downloadWebDavBackup(
  connection: WebDavConnection,
  filename: string
): Promise<string> {
  const safeFilename = filename.replace(/[^a-zA-Z0-9._-]/gu, "")
  if (!safeFilename || safeFilename !== filename || !filename.endsWith(".openwrite-backup.json")) {
    throw new Error("备份文件名不合法")
  }
  const client = createWebDavClient(connection)
  const remoteFile = joinWebDavPath(
    normalizeRemotePath(connection.remotePath),
    "backups",
    safeFilename
  )
  try {
    const content = await withTimeout((signal) =>
      client.getFileContents(remoteFile, { format: "text", signal })
    )
    if (typeof content !== "string") {
      return new TextDecoder().decode(content as ArrayBuffer)
    }
    return content
  } catch (error) {
    throw readableWebDavError(error)
  }
}
