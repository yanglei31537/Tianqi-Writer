import { and, eq, inArray, isNull, or } from "drizzle-orm"
import { type Context, Hono } from "hono"
import { db } from "../db"
import { aiSkill, aiSkillFile, project } from "../db/schema"
import { listAgentSkills, listProjectContextFiles, storedSkillManifest } from "../lib/agent-context"
import { activeProjectIds, activeProjectScope } from "../lib/project-access"
import {
  BAD_NAME,
  MAX_SKILL_INSTRUCTIONS,
  manualOnlyLocked,
  type ParsedSkillPackage,
  parseSkillPackage,
} from "../lib/skill-package"
import { requireAuth } from "../middleware/auth"
import { ensureCoreDocuments } from "./novel-workspace"

interface Env {
  BETTER_AUTH_SECRET: string
  BETTER_AUTH_URL: string
  CORS_ORIGIN: string
}

interface Variables {
  activeOrganization: { id: string; name: string; slug: string } | null
  session: { id: string; userId: string }
  user: { id: string; email: string; name: string }
}

type AppContext = Context<{ Bindings: Env; Variables: Variables }>

const agentToolsRouter = new Hono<{ Bindings: Env; Variables: Variables }>()

async function canAccessProject(projectId: string, organizationId: string) {
  return await db
    .select({ id: project.id })
    .from(project)
    .where(activeProjectScope(projectId, organizationId))
    .get()
}

agentToolsRouter.get("/agent/skills", requireAuth, async (c: AppContext) => {
  const projectId = c.req.query("projectId")?.trim()
  if (projectId && !(await canAccessProject(projectId, c.get("activeOrganization")?.id ?? ""))) {
    return c.json({ error: "Project not found" }, 404)
  }
  const skills = await listAgentSkills(c.get("user").id, projectId, {
    includeDisabled: c.req.query("includeDisabled") === "1",
  })
  return c.json({ skills })
})

agentToolsRouter.post("/agent/skills/import", requireAuth, async (c: AppContext) => {
  if (Number(c.req.header("content-length")) > 9 * 1024 * 1024) {
    return c.json({ error: "技能文件不能超过 8MB" }, 413)
  }
  let form: Record<string, string | File>
  try {
    form = await c.req.parseBody()
  } catch {
    return c.json({ error: "无法读取上传的 Skill 文件" }, 400)
  }
  const file = form.file
  if (!(file instanceof File)) {
    return c.json({ error: "请选择 Skill 文件" }, 400)
  }
  const projectId = typeof form.projectId === "string" ? form.projectId.trim() : undefined
  if (projectId && !(await canAccessProject(projectId, c.get("activeOrganization")?.id ?? ""))) {
    return c.json({ error: "Project not found" }, 404)
  }

  let parsed: ParsedSkillPackage
  try {
    parsed = await parseSkillPackage(file)
  } catch (error) {
    return c.json({ error: error instanceof Error ? error.message : "Skill 包解析失败" }, 400)
  }

  const id = crypto.randomUUID()
  const now = new Date()
  if (form.manualOnly === "true" || form.manualOnly === "1") {
    parsed.manifest.manualOnly = true
  }
  const create = db.insert(aiSkill).values({
    id,
    userId: c.get("user").id,
    projectId: projectId || null,
    name: parsed.name,
    description: parsed.description,
    instructions: parsed.instructions,
    category: "imported",
    sourceFormat: parsed.sourceFormat,
    sourceName: parsed.sourceName,
    manifest: JSON.stringify(parsed.manifest),
    isEnabled: true,
    createdAt: now,
    updatedAt: now,
  })
  const attachments = parsed.files.map((item) =>
    db.insert(aiSkillFile).values({
      id: crypto.randomUUID(),
      skillId: id,
      path: item.path,
      mimeType: item.mimeType,
      content: item.content,
      encoding: item.encoding,
      size: item.size,
      createdAt: now,
    })
  )
  await db.batch([create, ...attachments])
  return c.json({
    success: true,
    id,
    skill: {
      id,
      name: parsed.name,
      description: parsed.description,
      fileCount: parsed.files.length,
      manifest: parsed.manifest,
      manualOnly: parsed.manifest.manualOnly,
      manualOnlyLocked: parsed.manifest.manualOnlyLocked,
    },
  })
})

agentToolsRouter.post("/agent/skills", requireAuth, async (c: AppContext) => {
  let body: Record<string, unknown>
  try {
    body = await c.req.json()
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return c.json({ error: "Invalid JSON body" }, 400)
    }
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400)
  }

  const name = typeof body.name === "string" ? body.name.trim() : ""
  const description = typeof body.description === "string" ? body.description.trim() : ""
  const instructions = typeof body.instructions === "string" ? body.instructions.trim() : ""
  const category = typeof body.category === "string" ? body.category.trim() : "custom"
  const projectId = typeof body.projectId === "string" ? body.projectId.trim() : undefined
  if (!name || name.length > 80 || BAD_NAME.test(name)) {
    return c.json({ error: "技能名称须为 1 到 80 个字符" }, 400)
  }
  if (!instructions || instructions.length > 12_000) {
    return c.json({ error: "技能指令须为 1 到 12000 个字符" }, 400)
  }
  if (projectId && !(await canAccessProject(projectId, c.get("activeOrganization")?.id ?? ""))) {
    return c.json({ error: "Project not found" }, 404)
  }

  const id = crypto.randomUUID()
  const now = new Date()
  await db.insert(aiSkill).values({
    id,
    userId: c.get("user").id,
    projectId: projectId || null,
    name,
    description: description.slice(0, 1024) || null,
    instructions,
    category: category.slice(0, 40) || "custom",
    manifest: JSON.stringify({ manualOnly: body.manualOnly === true }),
    isEnabled: body.isEnabled !== false,
    createdAt: now,
    updatedAt: now,
  })
  return c.json({ id, success: true })
})

agentToolsRouter.put("/agent/skills/:skillId", requireAuth, async (c: AppContext) => {
  const skillId = c.req.param("skillId") ?? ""
  const userId = c.get("user").id
  const current = await db
    .select()
    .from(aiSkill)
    .where(and(eq(aiSkill.id, skillId), eq(aiSkill.userId, userId)))
    .get()
  if (
    !current ||
    (current.projectId &&
      !(await canAccessProject(current.projectId, c.get("activeOrganization")?.id ?? "")))
  ) {
    return c.json({ error: "Skill not found" }, 404)
  }

  let body: Record<string, unknown>
  try {
    body = await c.req.json()
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return c.json({ error: "Invalid JSON body" }, 400)
    }
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400)
  }
  const name = typeof body.name === "string" ? body.name.trim() : current.name
  const description =
    typeof body.description === "string" ? body.description.trim() : current.description
  const instructions =
    typeof body.instructions === "string" ? body.instructions.trim() : current.instructions
  const manifest = await storedSkillManifest(current)
  if (body.manualOnly === false && manualOnlyLocked(manifest)) {
    return c.json({ error: "这个技能包只允许手动使用" }, 400)
  }
  if (
    !name ||
    name.length > 80 ||
    BAD_NAME.test(name) ||
    !instructions ||
    instructions.length > MAX_SKILL_INSTRUCTIONS
  ) {
    return c.json({ error: "技能名称或指令长度不合法" }, 400)
  }

  await db
    .update(aiSkill)
    .set({
      name,
      description: description?.slice(0, 1024) || null,
      manifest:
        typeof body.manualOnly === "boolean"
          ? JSON.stringify({ ...manifest, manualOnly: body.manualOnly })
          : current.manifest,
      instructions,
      category:
        typeof body.category === "string" ? body.category.trim().slice(0, 40) : current.category,
      isEnabled: typeof body.isEnabled === "boolean" ? body.isEnabled : current.isEnabled,
      updatedAt: new Date(),
    })
    .where(and(eq(aiSkill.id, skillId), eq(aiSkill.userId, userId)))
  return c.json({ success: true })
})

agentToolsRouter.delete("/agent/skills/:skillId", requireAuth, async (c: AppContext) => {
  const skillId = c.req.param("skillId") ?? ""
  const ids = activeProjectIds(c.get("activeOrganization")?.id ?? "")
  const [deleted] = await db
    .delete(aiSkill)
    .where(
      and(
        eq(aiSkill.id, skillId),
        eq(aiSkill.userId, c.get("user").id),
        or(isNull(aiSkill.projectId), inArray(aiSkill.projectId, ids))
      )
    )
    .returning({ id: aiSkill.id })
  return c.json({ deleted: Boolean(deleted), success: true })
})

agentToolsRouter.get("/projects/:projectId/context-files", requireAuth, async (c: AppContext) => {
  const projectId = c.req.param("projectId") ?? ""
  if (!(await canAccessProject(projectId, c.get("activeOrganization")?.id ?? ""))) {
    return c.json({ error: "Project not found" }, 404)
  }
  await ensureCoreDocuments(projectId)
  return c.json({ files: await listProjectContextFiles(projectId) })
})

export { agentToolsRouter }
