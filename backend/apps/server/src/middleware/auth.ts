import type { Context } from "hono"
import { db } from "../db"
import { project } from "../db/schema"
import { getLocalIdentity } from "../lib/local-user"
import { activeProjectScope } from "../lib/project-access"

interface Env {
  BETTER_AUTH_SECRET: string
  BETTER_AUTH_URL: string
  CORS_ORIGIN: string
}

interface Variables {
  activeOrganization: {
    id: string
    name: string
    slug: string
  } | null
  session: {
    id: string
    userId: string
  }
  user: {
    id: string
    email: string
    name: string
  }
}

// Local desktop mode: every request uses the single local workspace owner.
export const requireAuth = async (
  c: Context<{ Bindings: Env; Variables: Variables }>,
  next: () => Promise<void>
) => {
  try {
    const identity = await getLocalIdentity()
    c.set("user", identity.user)
    c.set("session", identity.session)
    c.set("activeOrganization", identity.activeOrganization)
  } catch {
    return c.json(
      { error: "本地工作区初始化失败，请稍后重试。", code: "workspace_unavailable" },
      500
    )
  }
  await next()
}

// Middleware to verify project access
export const verifyProjectAccess = async (
  c: Context<{ Bindings: Env; Variables: Variables }>,
  next: () => Promise<void>
) => {
  const projectId = c.req.param("projectId")
  const activeOrganization = c.get("activeOrganization")

  if (!projectId) {
    return c.json({ error: "请指定作品。", code: "project_required" }, 400)
  }

  if (!activeOrganization) {
    return c.json({ error: "找不到当前工作区。", code: "workspace_not_found" }, 400)
  }

  // Verify project belongs to user's organization
  const projectData = await db
    .select({ id: project.id })
    .from(project)
    .where(activeProjectScope(projectId, activeOrganization.id))
    .get()

  if (!projectData) {
    return c.json({ error: "找不到这部作品。", code: "project_not_found" }, 404)
  }

  await next()
}
