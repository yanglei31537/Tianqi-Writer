import { and, desc, eq, getTableColumns, isNotNull, isNull, or, sql } from "drizzle-orm"
import { type Context, Hono } from "hono"
import { bodyLimit } from "hono/body-limit"
import { db } from "../db"
import {
  chapter,
  character,
  location,
  lore,
  member,
  organization,
  plotPoint,
  project,
  work,
} from "../db/schema"
import { aliasSchema, entityAliases } from "../lib/entity-aliases"
import {
  activeProjectScope,
  isLocalProjectRequest,
  safeProjectCascade,
} from "../lib/project-access"
import { coverSummary, coverUrl, prepareCover, readCover } from "../lib/project-cover"
import { requireAuth, verifyProjectAccess } from "../middleware/auth"
import { agentToolsRouter } from "./agent-tools"
import { aiRouter } from "./ai"
import { aiProvidersRouter } from "./ai-providers"
import { beatsRouter } from "./beats"
import { composeRouter } from "./compose"
import { contentRouter } from "./content"
import { creativeToolsRouter } from "./creative-tools"
import { distillationRouter } from "./distillation"
import graphRouter from "./graph"
import { materialsRouter } from "./materials"
import { mentionsRouter } from "./mentions"
import { novelWorkspaceRouter } from "./novel-workspace"
import { outlineTemplatesRouter } from "./outline-templates"
import { revisionsRouter } from "./revisions"
import { searchReplaceRouter } from "./search-replace"
import { storyIntelligenceRouter } from "./story-intelligence"
import { voiceRouter } from "./voice"
import { webdavRouter } from "./webdav"
import { writingCheckRouter } from "./writing-check"
import { writingStatsRouter } from "./writing-stats"
import { writingWorkflowRouter } from "./writing-workflow"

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

const router = new Hono<{ Bindings: Env; Variables: Variables }>()
const projectBodyLimit = bodyLimit({
  maxSize: 2 * 1024 * 1024,
  onError: (c) => c.json({ error: "作品信息过大，请缩短简介或更换封面。" }, 413),
})

// Create organization for new users (auto-created personal org)
router.post(
  "/organization/create-personal",
  requireAuth,
  async (c: Context<{ Bindings: Env; Variables: Variables }>) => {
    const user = c.get("user")

    // Check if user already has an organization
    const existingMembership = await db
      .select()
      .from(member)
      .where(eq(member.userId, user.id))
      .limit(1)
      .get()

    if (existingMembership) {
      return c.json({ error: "User already has an organization" }, 400)
    }

    const orgId = crypto.randomUUID()
    const memberId = crypto.randomUUID()
    const now = new Date()

    // Create personal organization
    await db.insert(organization).values({
      id: orgId,
      name: `${user.name}'s Workspace`,
      slug: `${user.name.toLowerCase().replace(/\s+/g, "-")}-${Date.now()}`,
      createdAt: now,
      updatedAt: now,
    })

    // Add user as owner
    await db.insert(member).values({
      id: memberId,
      userId: user.id,
      organizationId: orgId,
      role: "owner",
      createdAt: now,
    })

    return c.json({
      success: true,
      organization: { id: orgId, name: `${user.name}'s Workspace` },
    })
  }
)

// List projects
router.get(
  "/projects",
  requireAuth,
  async (c: Context<{ Bindings: Env; Variables: Variables }>) => {
    const activeOrganization = c.get("activeOrganization")

    // If user has no organization, return indication that they need to create one
    if (!activeOrganization) {
      return c.json({ projects: [], needsOrganization: true })
    }

    const trashed = c.req.query("trashed") === "1"
    const scope = and(
      eq(project.organizationId, activeOrganization.id),
      trashed
        ? and(eq(project.ownerId, c.get("user").id), isNotNull(project.trashedAt))
        : isNull(project.trashedAt)
    )
    // Rank all volumes together, keeping projects with no chapters on the shelf.
    const shelf = db
      .select({
        projectId: work.projectId,
        id: chapter.id,
        title: chapter.title,
        order: chapter.order,
        total: sql<number>`count(*) over (partition by ${work.projectId})`.as("chapter_total"),
        rank: sql<number>`row_number() over (
        partition by ${work.projectId}
        order by ${chapter.updatedAt} desc, ${chapter.createdAt} desc,
                 ${work.order} desc, ${chapter.order} desc, ${chapter.id}
      )`.as("chapter_rank"),
      })
      .from(chapter)
      .innerJoin(work, eq(work.id, chapter.workId))
      .innerJoin(project, eq(project.id, work.projectId))
      .where(scope)
      .as("shelf")
    const projects = await db
      .select({
        id: project.id,
        chapterCount: sql<number>`coalesce(${shelf.total}, 0)`,
        lastChapterId: shelf.id,
        lastChapterTitle: shelf.title,
        lastChapterOrder: shelf.order,
        title: project.title,
        description: project.description,
        type: project.type,
        genre: project.genre,
        status: project.status,
        visibility: project.visibility,
        currentWordCount: project.currentWordCount,
        targetWordCount: project.targetWordCount,
        coverImage: coverSummary,
        createdAt: project.createdAt,
        updatedAt: project.updatedAt,
        trashedAt: project.trashedAt,
        lastWrittenAt: project.lastWrittenAt,
      })
      .from(project)
      .leftJoin(shelf, and(eq(shelf.projectId, project.id), eq(shelf.rank, 1)))
      .where(scope)
      .orderBy(desc(trashed ? project.trashedAt : project.updatedAt), project.id)

    return c.json({
      projects: projects.map((p) => ({
        ...p,
        coverImage: coverUrl(p.id, p.coverImage),
        currentWordCount: p.currentWordCount ?? 0,
        createdAt: p.createdAt.toISOString(),
        updatedAt: p.updatedAt.toISOString(),
        trashedAt: p.trashedAt?.toISOString() ?? null,
        lastWrittenAt: p.lastWrittenAt?.toISOString() || null,
      })),
    })
  }
)

// Get a specific project
router.get(
  "/projects/:id",
  requireAuth,
  async (c: Context<{ Bindings: Env; Variables: Variables }>) => {
    const projectId = c.req.param("id")
    if (!projectId) {
      return c.json({ error: "Project ID is required" }, 400)
    }
    const activeOrganization = c.get("activeOrganization")

    if (!activeOrganization) {
      return c.json({ error: "No organization found" }, 400)
    }

    const projectData = await db
      .select({ ...getTableColumns(project), coverImage: coverSummary })
      .from(project)
      .where(activeProjectScope(projectId, activeOrganization.id))
      .get()

    if (!projectData) {
      return c.json({ error: "Project not found" }, 404)
    }

    return c.json({
      project: {
        ...projectData,
        coverImage: coverUrl(projectData.id, projectData.coverImage),
        currentWordCount: projectData.currentWordCount ?? 0,
        createdAt: projectData.createdAt.toISOString(),
        updatedAt: projectData.updatedAt.toISOString(),
        lastWrittenAt: projectData.lastWrittenAt?.toISOString() || null,
      },
    })
  }
)

router.get("/projects/:id/cover", requireAuth, async (c) => {
  c.header("Cache-Control", "private, no-store")
  c.header("X-Content-Type-Options", "nosniff")
  c.header("Cross-Origin-Resource-Policy", "same-site")
  const id = c.req.param("id")
  const org = c.get("activeOrganization")
  if (!(id && org)) {
    return c.notFound()
  }
  const row = await db
    .select({ coverImage: project.coverImage })
    .from(project)
    .where(
      and(
        eq(project.id, id),
        eq(project.organizationId, org.id),
        or(isNull(project.trashedAt), eq(project.ownerId, c.get("user").id))
      )
    )
    .get()
  const cover = readCover(row?.coverImage)
  const version = c.req.query("v")
  if (!cover || (version !== undefined && version !== cover.version)) {
    return c.notFound()
  }
  return c.body(cover.bytes, 200, { "Content-Type": "image/jpeg" })
})

// Create a new project
router.post(
  "/projects",
  requireAuth,
  projectBodyLimit,
  async (c: Context<{ Bindings: Env; Variables: Variables }>) => {
    const user = c.get("user")
    const activeOrganization = c.get("activeOrganization")

    if (!activeOrganization) {
      return c.json({ error: "No organization found" }, 400)
    }

    try {
      const body = await c.req.json()
      const {
        title,
        description,
        type = "novel",
        genre,
        targetWordCount,
        visibility = "private",
      } = body

      if (!title || title.trim().length === 0) {
        return c.json({ error: "Title is required" }, 400)
      }
      const cover = prepareCover(body.coverImage, c.req.header("Origin"))
      if (cover.error) {
        return c.json({ error: cover.error }, cover.status)
      }

      const id = crypto.randomUUID()
      const now = new Date()

      await db.insert(project).values({
        id,
        title: title.trim(),
        coverImage: cover.value,
        description: description?.trim() || null,
        type,
        genre: genre?.trim() || null,
        targetWordCount: targetWordCount ? Number.parseInt(targetWordCount, 10) : null,
        currentWordCount: 0,
        status: "draft",
        visibility,
        ownerId: user.id,
        organizationId: activeOrganization.id,
        createdAt: now,
        updatedAt: now,
      })

      return c.json({ success: true, id })
    } catch {
      return c.json({ error: "Failed to create project" }, 500)
    }
  }
)

// Update a project
router.put(
  "/projects/:id",
  requireAuth,
  projectBodyLimit,
  async (c: Context<{ Bindings: Env; Variables: Variables }>) => {
    const projectId = c.req.param("id")
    if (!projectId) {
      return c.json({ error: "Project ID is required" }, 400)
    }
    const user = c.get("user")
    const activeOrganization = c.get("activeOrganization")

    try {
      if (!activeOrganization) {
        return c.json({ error: "No organization found" }, 400)
      }
      const body = await c.req.json()
      const cover = prepareCover(body.coverImage, c.req.header("Origin"))
      if (cover.error) {
        return c.json({ error: cover.error }, cover.status)
      }

      // Never allow an edit to reassign the book, its owner or its workspace.
      const [updated] = await db
        .update(project)
        .set({
          title: body.title,
          description: body.description,
          genre: body.genre,
          type: body.type,
          targetWordCount: body.targetWordCount,
          visibility: body.visibility,
          status: body.status,
          metadata: body.metadata,
          coverImage: cover.value,
          updatedAt: new Date(),
        })
        .where(
          and(
            activeProjectScope(projectId, activeOrganization.id),
            eq(project.ownerId, user.id) // Only owner can update
          )
        )
        .returning({ id: project.id })

      if (!updated) {
        return c.json({ error: "找不到可编辑的作品。", code: "project_not_found" }, 404)
      }

      return c.json({ success: true })
    } catch {
      return c.json({ error: "Failed to update project" }, 500)
    }
  }
)

async function changeProjectTrash(
  c: Context<{ Bindings: Env; Variables: Variables }>,
  action: "trash" | "restore" | "delete"
) {
  if (!isLocalProjectRequest(c.req.raw)) {
    return c.json({ error: "只能从本机操作回收站。", code: "invalid_origin" }, 403)
  }
  const id = c.req.param("id")
  const org = c.get("activeOrganization")
  if (!(id && org)) {
    return c.json({ error: "请指定作品和工作区。", code: "project_required" }, 400)
  }
  if (action === "delete" && c.req.header("X-OpenWrite-Confirm") !== "permanent-delete") {
    return c.json({ error: "请先确认彻底删除。", code: "confirmation_required" }, 400)
  }

  // Check ownership and previous state in the write itself. A stale request
  // must never remove a restored book or report a successful no-op.
  const scope = and(
    eq(project.id, id),
    eq(project.organizationId, org.id),
    eq(project.ownerId, c.get("user").id),
    action === "trash" ? isNull(project.trashedAt) : isNotNull(project.trashedAt)
  )
  try {
    const [changed] =
      action === "delete"
        ? await db
            .delete(project)
            .where(and(scope, safeProjectCascade(id)))
            .returning({ id: project.id })
        : await db
            .update(project)
            .set({ trashedAt: action === "trash" ? new Date() : null })
            .where(scope)
            .returning({ id: project.id })
    if (!changed) {
      if (
        action === "delete" &&
        (await db.select({ id: project.id }).from(project).where(scope).get())
      ) {
        return c.json({ error: "作品关联数据异常，已取消彻底删除。", code: "unsafe_delete" }, 409)
      }
      return c.json({ error: "找不到可操作的作品，请刷新后重试。", code: "project_not_found" }, 404)
    }
    return c.json({ success: true })
  } catch {
    return c.json({ error: "回收站操作失败，请稍后重试。", code: "trash_failed" }, 500)
  }
}

router.post("/projects/:id/trash", requireAuth, (c) => changeProjectTrash(c, "trash"))
router.post("/projects/:id/restore", requireAuth, (c) => changeProjectTrash(c, "restore"))
router.delete("/projects/:id", requireAuth, (c) => changeProjectTrash(c, "delete"))

// List characters for a project
router.get(
  "/projects/:projectId/characters",
  requireAuth,
  verifyProjectAccess,
  async (c: Context<{ Bindings: Env; Variables: Variables }>) => {
    const projectId = c.req.param("projectId")
    if (!projectId) {
      return c.json({ error: "Project ID is required" }, 400)
    }

    const characters = await db
      .select({
        id: character.id,
        name: character.name,
        description: character.description,
        // appearance, personality, backstory, motivation removed - simplified character schema
        image: character.image,
        metadata: character.metadata,
        aliases: character.aliases,
        createdAt: character.createdAt,
        updatedAt: character.updatedAt,
      })
      .from(character)
      .where(eq(character.projectId, projectId))
      .orderBy(character.name)

    return c.json({
      characters: characters.map((char) => ({
        ...char,
        aliases: entityAliases(char),
        createdAt: char.createdAt.toISOString(),
        updatedAt: char.updatedAt.toISOString(),
      })),
    })
  }
)

// Get a specific character
router.get(
  "/projects/:projectId/characters/:characterId",
  requireAuth,
  verifyProjectAccess,
  async (c: Context<{ Bindings: Env; Variables: Variables }>) => {
    const projectId = c.req.param("projectId")
    const characterId = c.req.param("characterId")
    if (!(projectId && characterId)) {
      return c.json({ error: "Missing required parameters" }, 400)
    }

    const characterData = await db
      .select()
      .from(character)
      .where(and(eq(character.id, characterId), eq(character.projectId, projectId)))
      .get()

    if (!characterData) {
      return c.json({ error: "Character not found" }, 404)
    }

    return c.json({
      character: {
        ...characterData,
        aliases: entityAliases(characterData),
        createdAt: characterData.createdAt.toISOString(),
        updatedAt: characterData.updatedAt.toISOString(),
      },
    })
  }
)

// Create a new character
router.post(
  "/projects/:projectId/characters",
  requireAuth,
  verifyProjectAccess,
  async (c: Context<{ Bindings: Env; Variables: Variables }>) => {
    const projectId = c.req.param("projectId")
    if (!projectId) {
      return c.json({ error: "Project ID is required" }, 400)
    }

    try {
      const body = await c.req.json().catch(() => null)
      const aliases = aliasSchema.safeParse(body?.aliases)
      if (!(body && aliases.success)) {
        return c.json({ error: "别名应为非空名称组成的数组。", code: "invalid_aliases" }, 400)
      }
      const { name, description, image, metadata } = body

      if (!name || name.trim().length === 0) {
        return c.json({ error: "Name is required" }, 400)
      }

      const id = crypto.randomUUID()
      const now = new Date()

      await db.insert(character).values({
        id,
        name: name.trim(),
        description: description?.trim() || null,
        // appearance, personality, backstory, motivation removed - simplified character schema
        projectId,
        workId: null, // Project-level character
        image: image || null,
        metadata: metadata || null,
        aliases: aliases.data,
        createdAt: now,
        updatedAt: now,
      })

      return c.json({ success: true, id })
    } catch {
      return c.json({ error: "Failed to create character" }, 500)
    }
  }
)

// Update a character
router.put(
  "/projects/:projectId/characters/:characterId",
  requireAuth,
  verifyProjectAccess,
  async (c: Context<{ Bindings: Env; Variables: Variables }>) => {
    const projectId = c.req.param("projectId")
    const characterId = c.req.param("characterId")
    if (!(projectId && characterId)) {
      return c.json({ error: "Missing required parameters" }, 400)
    }

    try {
      const body = await c.req.json().catch(() => null)
      const aliases = aliasSchema.safeParse(body?.aliases)
      if (!(body && aliases.success)) {
        return c.json({ error: "别名应为非空名称组成的数组。", code: "invalid_aliases" }, 400)
      }
      const { name, description, image, metadata } = body

      const updateData: Record<string, string | Date | null> = {
        updatedAt: new Date(),
      }

      if (name !== undefined) {
        updateData.name = name
      }
      if (description !== undefined) {
        updateData.description = description
      }
      // appearance, personality, backstory, motivation fields removed - simplified character schema
      if (image !== undefined) {
        updateData.image = image
      }
      if (metadata !== undefined) {
        updateData.metadata = metadata
      }

      await db
        .update(character)
        .set({ ...updateData, aliases: aliases.data })
        .where(and(eq(character.id, characterId), eq(character.projectId, projectId)))

      return c.json({ success: true })
    } catch {
      return c.json({ error: "Failed to update character" }, 500)
    }
  }
)

// Delete a character
router.delete(
  "/projects/:projectId/characters/:characterId",
  requireAuth,
  verifyProjectAccess,
  async (c: Context<{ Bindings: Env; Variables: Variables }>) => {
    const projectId = c.req.param("projectId")
    const characterId = c.req.param("characterId")
    if (!(projectId && characterId)) {
      return c.json({ error: "Missing required parameters" }, 400)
    }

    try {
      await db
        .delete(character)
        .where(and(eq(character.id, characterId), eq(character.projectId, projectId)))

      return c.json({ success: true })
    } catch {
      return c.json({ error: "Failed to delete character" }, 500)
    }
  }
)

// List locations for a project
router.get(
  "/projects/:projectId/locations",
  requireAuth,
  verifyProjectAccess,
  async (c: Context<{ Bindings: Env; Variables: Variables }>) => {
    const projectId = c.req.param("projectId")
    if (!projectId) {
      return c.json({ error: "Project ID is required" }, 400)
    }

    const locations = await db
      .select({
        id: location.id,
        name: location.name,
        description: location.description,
        parentLocationId: location.parentLocationId,
        image: location.image,
        metadata: location.metadata,
        aliases: location.aliases,
        createdAt: location.createdAt,
        updatedAt: location.updatedAt,
      })
      .from(location)
      .where(eq(location.projectId, projectId))
      .orderBy(location.name)

    return c.json({
      locations: locations.map((loc) => ({
        ...loc,
        aliases: entityAliases(loc),
        createdAt: loc.createdAt.toISOString(),
        updatedAt: loc.updatedAt.toISOString(),
      })),
    })
  }
)

// Get a specific location
router.get(
  "/projects/:projectId/locations/:locationId",
  requireAuth,
  verifyProjectAccess,
  async (c: Context<{ Bindings: Env; Variables: Variables }>) => {
    const projectId = c.req.param("projectId")
    const locationId = c.req.param("locationId")
    if (!(projectId && locationId)) {
      return c.json({ error: "Missing required parameters" }, 400)
    }

    const locationData = await db
      .select()
      .from(location)
      .where(and(eq(location.id, locationId), eq(location.projectId, projectId)))
      .get()

    if (!locationData) {
      return c.json({ error: "Location not found" }, 404)
    }

    return c.json({
      location: {
        ...locationData,
        aliases: entityAliases(locationData),
        createdAt: locationData.createdAt.toISOString(),
        updatedAt: locationData.updatedAt.toISOString(),
      },
    })
  }
)

// Create a new location
router.post(
  "/projects/:projectId/locations",
  requireAuth,
  verifyProjectAccess,
  async (c: Context<{ Bindings: Env; Variables: Variables }>) => {
    const projectId = c.req.param("projectId")
    if (!projectId) {
      return c.json({ error: "Project ID is required" }, 400)
    }
    const body = await c.req.json().catch(() => null)
    const aliases = aliasSchema.safeParse(body?.aliases)
    if (!(body && aliases.success)) {
      return c.json({ error: "别名应为非空名称组成的数组。", code: "invalid_aliases" }, 400)
    }

    // Validate required fields
    if (!body.name || typeof body.name !== "string" || body.name.trim().length === 0) {
      return c.json({ error: "Name is required and cannot be empty" }, 400)
    }

    const id = crypto.randomUUID()
    const now = new Date()

    try {
      await db.insert(location).values({
        id,
        name: body.name,
        description: body.description,
        parentLocationId: body.parentLocationId,
        image: body.image,
        metadata: body.metadata,
        aliases: aliases.data,
        projectId,
        createdAt: now,
        updatedAt: now,
      })

      return c.json({ success: true, id })
    } catch {
      return c.json({ error: "Failed to create location" }, 500)
    }
  }
)

// Update a location
router.put(
  "/projects/:projectId/locations/:locationId",
  requireAuth,
  verifyProjectAccess,
  async (c: Context<{ Bindings: Env; Variables: Variables }>) => {
    const projectId = c.req.param("projectId")
    const locationId = c.req.param("locationId")
    if (!(projectId && locationId)) {
      return c.json({ error: "Missing required parameters" }, 400)
    }
    const body = await c.req.json().catch(() => null)
    const aliases = aliasSchema.safeParse(body?.aliases)
    if (!(body && aliases.success)) {
      return c.json({ error: "别名应为非空名称组成的数组。", code: "invalid_aliases" }, 400)
    }

    try {
      await db
        .update(location)
        .set({
          name: body.name,
          description: body.description,
          parentLocationId: body.parentLocationId,
          image: body.image,
          metadata: body.metadata,
          aliases: aliases.data,
          updatedAt: new Date(),
        })
        .where(and(eq(location.id, locationId), eq(location.projectId, projectId)))

      return c.json({ success: true })
    } catch {
      return c.json({ error: "Failed to update location" }, 500)
    }
  }
)

// Delete a location
router.delete(
  "/projects/:projectId/locations/:locationId",
  requireAuth,
  verifyProjectAccess,
  async (c: Context<{ Bindings: Env; Variables: Variables }>) => {
    const projectId = c.req.param("projectId")
    const locationId = c.req.param("locationId")
    if (!(projectId && locationId)) {
      return c.json({ error: "Missing required parameters" }, 400)
    }

    try {
      await db
        .delete(location)
        .where(and(eq(location.id, locationId), eq(location.projectId, projectId)))

      return c.json({ success: true })
    } catch {
      return c.json({ error: "Failed to delete location" }, 500)
    }
  }
)

// List lore entries for a project
router.get(
  "/projects/:projectId/lore",
  requireAuth,
  verifyProjectAccess,
  async (c: Context<{ Bindings: Env; Variables: Variables }>) => {
    const projectId = c.req.param("projectId")
    if (!projectId) {
      return c.json({ error: "Project ID is required" }, 400)
    }

    const loreEntries = await db
      .select({
        id: lore.id,
        name: lore.name,
        description: lore.description,
        type: lore.type,
        metadata: lore.metadata,
        aliases: lore.aliases,
        createdAt: lore.createdAt,
        updatedAt: lore.updatedAt,
      })
      .from(lore)
      .where(eq(lore.projectId, projectId))
      .orderBy(lore.name)

    return c.json({
      lore: loreEntries.map((entry) => ({
        ...entry,
        aliases: entityAliases(entry),
        createdAt: entry.createdAt.toISOString(),
        updatedAt: entry.updatedAt.toISOString(),
      })),
    })
  }
)

// Get a specific lore entry
router.get(
  "/projects/:projectId/lore/:loreId",
  requireAuth,
  verifyProjectAccess,
  async (c: Context<{ Bindings: Env; Variables: Variables }>) => {
    const projectId = c.req.param("projectId")
    const loreId = c.req.param("loreId")
    if (!(projectId && loreId)) {
      return c.json({ error: "Missing required parameters" }, 400)
    }

    const loreData = await db
      .select()
      .from(lore)
      .where(and(eq(lore.id, loreId), eq(lore.projectId, projectId)))
      .get()

    if (!loreData) {
      return c.json({ error: "Lore entry not found" }, 404)
    }

    return c.json({
      lore: {
        ...loreData,
        aliases: entityAliases(loreData),
        createdAt: loreData.createdAt.toISOString(),
        updatedAt: loreData.updatedAt.toISOString(),
      },
    })
  }
)

router.post(
  "/projects/:projectId/lore",
  requireAuth,
  verifyProjectAccess,
  async (c: Context<{ Bindings: Env; Variables: Variables }>) => {
    const projectId = c.req.param("projectId")
    if (!projectId) {
      return c.json({ error: "Project ID is required" }, 400)
    }
    const body = await c.req.json().catch(() => null)
    const aliases = aliasSchema.safeParse(body?.aliases)
    if (!(body && aliases.success)) {
      return c.json({ error: "别名应为非空名称组成的数组。", code: "invalid_aliases" }, 400)
    }

    // Validate required fields
    if (!body.name || typeof body.name !== "string" || body.name.trim().length === 0) {
      return c.json({ error: "Name is required and cannot be empty" }, 400)
    }

    const id = crypto.randomUUID()
    const now = new Date()

    try {
      await db.insert(lore).values({
        id,
        name: body.name,
        description: body.description,
        type: body.type,
        metadata: body.metadata,
        aliases: aliases.data,
        projectId,
        createdAt: now,
        updatedAt: now,
      })

      return c.json({ success: true, id })
    } catch {
      return c.json({ error: "Failed to create lore entry" }, 500)
    }
  }
)

// Update a lore entry
router.put(
  "/projects/:projectId/lore/:loreId",
  requireAuth,
  verifyProjectAccess,
  async (c: Context<{ Bindings: Env; Variables: Variables }>) => {
    const projectId = c.req.param("projectId")
    const loreId = c.req.param("loreId")
    if (!(projectId && loreId)) {
      return c.json({ error: "Missing required parameters" }, 400)
    }
    const body = await c.req.json().catch(() => null)
    const aliases = aliasSchema.safeParse(body?.aliases)
    if (!(body && aliases.success)) {
      return c.json({ error: "别名应为非空名称组成的数组。", code: "invalid_aliases" }, 400)
    }

    try {
      await db
        .update(lore)
        .set({
          name: body.name,
          description: body.description,
          type: body.type,
          metadata: body.metadata,
          aliases: aliases.data,
          updatedAt: new Date(),
        })
        .where(and(eq(lore.id, loreId), eq(lore.projectId, projectId)))

      return c.json({ success: true })
    } catch {
      return c.json({ error: "Failed to update lore entry" }, 500)
    }
  }
)

// Delete a lore entry
router.delete(
  "/projects/:projectId/lore/:loreId",
  requireAuth,
  verifyProjectAccess,
  async (c: Context<{ Bindings: Env; Variables: Variables }>) => {
    const projectId = c.req.param("projectId")
    const loreId = c.req.param("loreId")
    if (!(projectId && loreId)) {
      return c.json({ error: "Missing required parameters" }, 400)
    }

    try {
      await db.delete(lore).where(and(eq(lore.id, loreId), eq(lore.projectId, projectId)))

      return c.json({ success: true })
    } catch {
      return c.json({ error: "Failed to delete lore entry" }, 500)
    }
  }
)

// List plot points for a project
router.get(
  "/projects/:projectId/plot-points",
  requireAuth,
  verifyProjectAccess,
  async (c: Context<{ Bindings: Env; Variables: Variables }>) => {
    const projectId = c.req.param("projectId")
    if (!projectId) {
      return c.json({ error: "Project ID is required" }, 400)
    }

    const plotPoints = await db
      .select({
        id: plotPoint.id,
        title: plotPoint.title,
        description: plotPoint.description,
        type: plotPoint.type,
        order: plotPoint.order,
        status: plotPoint.status,
        chapterId: plotPoint.chapterId,
        createdAt: plotPoint.createdAt,
        updatedAt: plotPoint.updatedAt,
      })
      .from(plotPoint)
      .where(eq(plotPoint.projectId, projectId))
      .orderBy(plotPoint.order)

    return c.json({
      plotPoints: plotPoints.map((point) => ({
        ...point,
        createdAt: point.createdAt.toISOString(),
        updatedAt: point.updatedAt.toISOString(),
      })),
    })
  }
)

// Get a specific plot point
router.get(
  "/projects/:projectId/plot-points/:plotPointId",
  requireAuth,
  verifyProjectAccess,
  async (c: Context<{ Bindings: Env; Variables: Variables }>) => {
    const projectId = c.req.param("projectId")
    const plotPointId = c.req.param("plotPointId")
    if (!(projectId && plotPointId)) {
      return c.json({ error: "Missing required parameters" }, 400)
    }

    const plotPointData = await db
      .select()
      .from(plotPoint)
      .where(and(eq(plotPoint.id, plotPointId), eq(plotPoint.projectId, projectId)))
      .get()

    if (!plotPointData) {
      return c.json({ error: "Plot point not found" }, 404)
    }

    return c.json({
      plotPoint: {
        ...plotPointData,
        createdAt: plotPointData.createdAt.toISOString(),
        updatedAt: plotPointData.updatedAt.toISOString(),
      },
    })
  }
)

// Create a new plot point
router.post(
  "/projects/:projectId/plot-points",
  requireAuth,
  verifyProjectAccess,
  async (c: Context<{ Bindings: Env; Variables: Variables }>) => {
    const projectId = c.req.param("projectId")
    if (!projectId) {
      return c.json({ error: "Project ID is required" }, 400)
    }
    const body = await c.req.json()

    // Validate required fields
    if (!body.title || typeof body.title !== "string" || body.title.trim().length === 0) {
      return c.json({ error: "Title is required and cannot be empty" }, 400)
    }
    if (
      body.order === undefined ||
      typeof body.order !== "number" ||
      !Number.isInteger(body.order) ||
      body.order < 1
    ) {
      return c.json({ error: "Order is required and must be a positive integer" }, 400)
    }

    // Validate optional type field if provided
    const validTypes = [
      "inciting_incident",
      "plot_point_1",
      "midpoint",
      "plot_point_2",
      "climax",
      "resolution",
      "custom",
    ]
    if (
      body.type !== undefined &&
      (!body.type || typeof body.type !== "string" || !validTypes.includes(body.type))
    ) {
      return c.json({ error: `Type must be one of: ${validTypes.join(", ")}` }, 400)
    }

    const id = crypto.randomUUID()
    const now = new Date()

    try {
      await db.insert(plotPoint).values({
        id,
        title: body.title,
        description: body.description,
        type: body.type,
        order: body.order,
        status: body.status || "planned",
        chapterId: body.chapterId,
        projectId,
        createdAt: now,
        updatedAt: now,
      })

      return c.json({ success: true, id })
    } catch {
      return c.json({ error: "Failed to create plot point" }, 500)
    }
  }
)

// Update a plot point
router.put(
  "/projects/:projectId/plot-points/:plotPointId",
  requireAuth,
  verifyProjectAccess,
  async (c: Context<{ Bindings: Env; Variables: Variables }>) => {
    const projectId = c.req.param("projectId")
    const plotPointId = c.req.param("plotPointId")
    if (!(projectId && plotPointId)) {
      return c.json({ error: "Missing required parameters" }, 400)
    }
    const body = await c.req.json()

    try {
      await db
        .update(plotPoint)
        .set({
          title: body.title,
          description: body.description,
          type: body.type,
          order: body.order,
          status: body.status,
          chapterId: body.chapterId,
          updatedAt: new Date(),
        })
        .where(and(eq(plotPoint.id, plotPointId), eq(plotPoint.projectId, projectId)))

      return c.json({ success: true })
    } catch {
      return c.json({ error: "Failed to update plot point" }, 500)
    }
  }
)

// Delete a plot point
router.delete(
  "/projects/:projectId/plot-points/:plotPointId",
  requireAuth,
  verifyProjectAccess,
  async (c: Context<{ Bindings: Env; Variables: Variables }>) => {
    const projectId = c.req.param("projectId")
    const plotPointId = c.req.param("plotPointId")
    if (!(projectId && plotPointId)) {
      return c.json({ error: "Missing required parameters" }, 400)
    }

    try {
      await db
        .delete(plotPoint)
        .where(and(eq(plotPoint.id, plotPointId), eq(plotPoint.projectId, projectId)))

      return c.json({ success: true })
    } catch {
      return c.json({ error: "Failed to delete plot point" }, 500)
    }
  }
)

// Mount AI providers router
router.route("/ai-providers", aiProvidersRouter)

// Mount AI chat router
router.route("/ai", aiRouter)
router.route("/ai", composeRouter)

// Mount Agent skills and project-file context routes
router.route("/", agentToolsRouter)
router.route("/", voiceRouter)

// Flat Markdown novel files and persistent million-word indexes
router.route("/", novelWorkspaceRouter)

// Mount writing content router
router.route("/", contentRouter)
router.route("/", beatsRouter)
router.route("/", materialsRouter)
router.route("/", outlineTemplatesRouter)
router.route("/", searchReplaceRouter)
router.route("/", mentionsRouter)
router.route("/", writingCheckRouter)
router.route("/", revisionsRouter)
router.route("/", writingStatsRouter)

// External-novel style distillation and chapter decomposition
router.route("/", creativeToolsRouter)

// Mount novel distillation router
router.route("/", distillationRouter)

// Mount story memory, foreshadowing and continuity analysis routes
router.route("/", storyIntelligenceRouter)

// Mount persisted plan → draft → review → revise workflows
router.route("/", writingWorkflowRouter)

// Encrypted WebDAV cloud backup and merge-safe restore
router.route("/", webdavRouter)

// Mount graph router
router.route("/", graphRouter)

export { router as apiRouter }
