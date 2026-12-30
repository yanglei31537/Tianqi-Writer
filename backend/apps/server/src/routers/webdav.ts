import { eq } from "drizzle-orm"
import { type Context, Hono } from "hono"
import { db } from "../db"
import { webdavSetting } from "../db/schema"
import {
  createCloudBackup,
  createProjectCloudBackup,
  parseCloudBackup,
  parseCloudSyncScopes,
  parseProjectBackupParts,
  restoreCloudBackup,
} from "../lib/cloud-backup"
import { decryptApiKey, encryptApiKey } from "../lib/encryption"
import {
  downloadWebDavBackup,
  listWebDavBackups,
  normalizeRemotePath,
  normalizeWebDavEndpoint,
  testWebDavConnection,
  uploadWebDavBackup,
  type WebDavAuthType,
  type WebDavConnection,
} from "../lib/webdav-client"
import { requireAuth } from "../middleware/auth"

interface Env {
  BETTER_AUTH_SECRET: string
  BETTER_AUTH_URL: string
  CORS_ORIGIN: string
  ENCRYPTION_KEY: string
}

interface Variables {
  activeOrganization: { id: string; name: string; slug: string } | null
  session: { id: string; userId: string }
  user: { id: string; email: string; name: string }
}

type AppContext = Context<{ Bindings: Env; Variables: Variables }>
const webdavRouter = new Hono<{ Bindings: Env; Variables: Variables }>()

interface ConnectionBody {
  authType?: unknown
  endpoint?: unknown
  password?: unknown
  remotePath?: unknown
  username?: unknown
}

function parseAuthType(value: unknown): WebDavAuthType {
  return value === "digest" ? "digest" : "password"
}

async function readBody(c: AppContext): Promise<Record<string, unknown>> {
  try {
    return (await c.req.json()) as Record<string, unknown>
  } catch {
    return {}
  }
}

async function storedSetting(userId: string) {
  return await db.select().from(webdavSetting).where(eq(webdavSetting.userId, userId)).get()
}

async function resolveConnection(c: AppContext, body: ConnectionBody): Promise<WebDavConnection> {
  const saved = await storedSetting(c.get("user").id)
  const endpoint =
    typeof body.endpoint === "string" && body.endpoint.trim()
      ? normalizeWebDavEndpoint(body.endpoint)
      : saved?.endpoint
  if (!endpoint) {
    throw new Error("请先填写并保存 WebDAV 地址")
  }
  let password = ""
  if (typeof body.password === "string" && body.password) {
    password = body.password
  } else if (saved?.encryptedPassword) {
    password = await decryptApiKey(saved.encryptedPassword, c.env)
  }
  if (!password) {
    throw new Error("请填写 WebDAV 密码或应用密码")
  }
  return {
    endpoint,
    username: typeof body.username === "string" ? body.username.trim() : (saved?.username ?? ""),
    password,
    authType:
      body.authType === "digest" || body.authType === "password"
        ? parseAuthType(body.authType)
        : parseAuthType(saved?.authType),
    remotePath:
      typeof body.remotePath === "string"
        ? normalizeRemotePath(body.remotePath)
        : normalizeRemotePath(saved?.remotePath ?? "/TianqiWriter"),
  }
}

function jsonError(c: AppContext, error: unknown, status: 400 | 502 = 400) {
  return c.json({ error: error instanceof Error ? error.message : "WebDAV 操作失败" }, status)
}

webdavRouter.get("/webdav/config", requireAuth, async (c: AppContext) => {
  const setting = await storedSetting(c.get("user").id)
  if (!setting) {
    return c.json({
      configured: false,
      endpoint: "",
      username: "",
      authType: "password",
      remotePath: "/TianqiWriter",
      hasPassword: false,
      lastUploadAt: null,
      lastDownloadAt: null,
      lastSuccessAt: null,
    })
  }
  return c.json({
    configured: true,
    endpoint: setting.endpoint,
    username: setting.username,
    authType: setting.authType,
    remotePath: setting.remotePath,
    hasPassword: Boolean(setting.encryptedPassword),
    lastUploadAt: setting.lastUploadAt?.toISOString() ?? null,
    lastDownloadAt: setting.lastDownloadAt?.toISOString() ?? null,
    lastSuccessAt: setting.lastSuccessAt?.toISOString() ?? null,
  })
})

webdavRouter.put("/webdav/config", requireAuth, async (c: AppContext) => {
  const body = await readBody(c)
  const userId = c.get("user").id
  const saved = await storedSetting(userId)
  try {
    const endpoint = normalizeWebDavEndpoint(String(body.endpoint ?? ""))
    const username = typeof body.username === "string" ? body.username.trim().slice(0, 200) : ""
    const remotePath = normalizeRemotePath(String(body.remotePath ?? "/TianqiWriter"))
    const authType = parseAuthType(body.authType)
    const password = typeof body.password === "string" ? body.password : ""
    if (!(password || saved?.encryptedPassword)) {
      return c.json({ error: "首次保存时必须填写 WebDAV 密码或应用密码" }, 400)
    }
    const encryptedPassword = password
      ? await encryptApiKey(password, c.env)
      : (saved?.encryptedPassword ?? "")
    const now = new Date()
    await db
      .insert(webdavSetting)
      .values({
        id: saved?.id ?? crypto.randomUUID(),
        userId,
        endpoint,
        username,
        encryptedPassword,
        authType,
        remotePath,
        lastUploadAt: saved?.lastUploadAt ?? null,
        lastDownloadAt: saved?.lastDownloadAt ?? null,
        lastSuccessAt: saved?.lastSuccessAt ?? null,
        createdAt: saved?.createdAt ?? now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: webdavSetting.userId,
        set: { endpoint, username, encryptedPassword, authType, remotePath, updatedAt: now },
      })
    return c.json({ success: true })
  } catch (error) {
    return jsonError(c, error)
  }
})

webdavRouter.post("/webdav/test", requireAuth, async (c: AppContext) => {
  try {
    const connection = await resolveConnection(c, await readBody(c))
    await testWebDavConnection(connection)
    return c.json({ success: true, message: "连接成功，天启写作助手可以读写远程目录" })
  } catch (error) {
    return jsonError(c, error, 502)
  }
})

webdavRouter.get("/webdav/backups", requireAuth, async (c: AppContext) => {
  try {
    const connection = await resolveConnection(c, {})
    const backups = await listWebDavBackups(connection)
    return c.json({
      backups: backups.map((item) => ({
        filename: item.basename,
        lastModified: item.lastmod,
        size: item.size,
      })),
    })
  } catch (error) {
    return jsonError(c, error, 502)
  }
})

webdavRouter.post("/webdav/upload", requireAuth, async (c: AppContext) => {
  const organization = c.get("activeOrganization")
  if (!organization) {
    return c.json({ error: "当前账号还没有可备份的工作区" }, 400)
  }
  const body = await readBody(c)
  const scopes = parseCloudSyncScopes(body.scopes)
  if (scopes.length === 0) {
    return c.json({ error: "请至少选择一个同步范围" }, 400)
  }
  try {
    const connection = await resolveConnection(c, {})
    const bundle = await createCloudBackup({
      userId: c.get("user").id,
      organizationId: organization.id,
      scopes,
    })
    const timestamp = bundle.createdAt.replace(/[:.]/gu, "-")
    const filename = `openwrite-${timestamp}.openwrite-backup.json`
    const content = JSON.stringify(bundle)
    await uploadWebDavBackup(connection, filename, content)
    const now = new Date()
    await db
      .update(webdavSetting)
      .set({ lastUploadAt: now, lastSuccessAt: now, updatedAt: now })
      .where(eq(webdavSetting.userId, c.get("user").id))
    return c.json({ success: true, filename, bytes: new TextEncoder().encode(content).byteLength })
  } catch (error) {
    return jsonError(c, error, 502)
  }
})

webdavRouter.post("/webdav/projects/:projectId/upload", requireAuth, async (c: AppContext) => {
  const organization = c.get("activeOrganization")
  if (!organization) {
    return c.json({ error: "当前账号还没有可备份的工作区" }, 400)
  }
  const body = await readBody(c)
  const parts = parseProjectBackupParts(body.parts)
  if (parts.length === 0) {
    return c.json({ error: "请至少选择一项当前小说内容" }, 400)
  }
  try {
    const projectId = c.req.param("projectId") ?? ""
    const connection = await resolveConnection(c, {})
    const bundle = await createProjectCloudBackup({
      userId: c.get("user").id,
      organizationId: organization.id,
      projectId,
      parts,
    })
    const timestamp = bundle.createdAt.replace(/[:.]/gu, "-")
    const filename = `openwrite-project-${projectId}-${timestamp}.openwrite-backup.json`
    const content = JSON.stringify(bundle)
    await uploadWebDavBackup(connection, filename, content)
    const now = new Date()
    await db
      .update(webdavSetting)
      .set({ lastUploadAt: now, lastSuccessAt: now, updatedAt: now })
      .where(eq(webdavSetting.userId, c.get("user").id))
    return c.json({
      success: true,
      filename,
      bytes: new TextEncoder().encode(content).byteLength,
      parts,
    })
  } catch (error) {
    return jsonError(c, error, 502)
  }
})

webdavRouter.post("/webdav/download", requireAuth, async (c: AppContext) => {
  const organization = c.get("activeOrganization")
  if (!organization) {
    return c.json({ error: "当前账号还没有可恢复数据的工作区" }, 400)
  }
  const body = await readBody(c)
  const filename = typeof body.filename === "string" ? body.filename : ""
  const scopes = parseCloudSyncScopes(body.scopes)
  if (!(filename && scopes.length > 0)) {
    return c.json({ error: "请选择云端备份和至少一个恢复范围" }, 400)
  }
  try {
    const connection = await resolveConnection(c, {})
    const bundle = parseCloudBackup(await downloadWebDavBackup(connection, filename))
    const summary = await restoreCloudBackup({
      bundle,
      scopes,
      userId: c.get("user").id,
      organizationId: organization.id,
    })
    const now = new Date()
    await db
      .update(webdavSetting)
      .set({ lastDownloadAt: now, lastSuccessAt: now, updatedAt: now })
      .where(eq(webdavSetting.userId, c.get("user").id))
    return c.json({ success: true, summary })
  } catch (error) {
    return jsonError(c, error, 502)
  }
})

export { webdavRouter }
