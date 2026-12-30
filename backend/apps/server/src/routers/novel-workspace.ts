import { and, asc, eq, ne } from "drizzle-orm"
import { type Context, Hono } from "hono"
import { db } from "../db"
import { chapter, character, location, lore, projectDocument, storyChunk, work } from "../db/schema"
import { writeWithRevision } from "../lib/content-revisions"
import { documentText } from "../lib/material-content"
import { syncStoryChunks } from "../lib/story-chunks"
import { requireAuth, verifyProjectAccess } from "../middleware/auth"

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
const novelWorkspaceRouter = new Hono<{ Bindings: Env; Variables: Variables }>()
const PATH_SEPARATOR_PATTERN = /[\\/]+/g

function entryDocument(title: string, entries: { description: string | null; name: string }[]) {
  return [
    `# ${title}`,
    ...entries.map((item) => `## ${item.name}\n\n${item.description || "（待补充）"}`),
  ].join("\n\n")
}

export async function ensureCoreDocuments(projectId: string) {
  const existing = await db
    .select({ kind: projectDocument.kind })
    .from(projectDocument)
    .where(eq(projectDocument.projectId, projectId))
  const existingKinds = new Set(existing.map((item) => item.kind))
  if (
    existingKinds.has("world") &&
    existingKinds.has("characters") &&
    existingKinds.has("summaries")
  ) {
    return
  }

  const [characters, locations, loreEntries, chapters] = await Promise.all([
    db
      .select({ name: character.name, description: character.description })
      .from(character)
      .where(eq(character.projectId, projectId))
      .orderBy(asc(character.name)),
    db
      .select({ name: location.name, description: location.description })
      .from(location)
      .where(eq(location.projectId, projectId))
      .orderBy(asc(location.name)),
    db
      .select({ name: lore.name, description: lore.description })
      .from(lore)
      .where(eq(lore.projectId, projectId))
      .orderBy(asc(lore.name)),
    db
      .select({ order: chapter.order, title: chapter.title, summary: chapter.summary })
      .from(chapter)
      .innerJoin(work, eq(chapter.workId, work.id))
      .where(eq(work.projectId, projectId))
      .orderBy(asc(chapter.order)),
  ])

  const now = new Date()
  const documents = [
    {
      kind: "world" as const,
      path: "小说资料/世界观.md",
      title: "世界观.md",
      sortOrder: 10,
      content: [
        entryDocument("世界观", loreEntries),
        locations.length > 0 ? entryDocument("地点", locations) : "",
      ]
        .filter(Boolean)
        .join("\n\n---\n\n"),
    },
    {
      kind: "characters" as const,
      path: "小说资料/人物库.md",
      title: "人物库.md",
      sortOrder: 20,
      content: entryDocument("人物库", characters),
    },
    {
      kind: "summaries" as const,
      path: "小说资料/章节摘要.md",
      title: "章节摘要.md",
      sortOrder: 30,
      content: [
        "# 章节摘要",
        ...chapters.map(
          (item) => `## 第 ${item.order} 章 ${item.title}\n\n${item.summary || "（暂无摘要）"}`
        ),
      ].join("\n\n"),
    },
  ]

  for (const document of documents) {
    if (existingKinds.has(document.kind)) {
      continue
    }
    const id = crypto.randomUUID()
    await db.insert(projectDocument).values({
      id,
      projectId,
      ...document,
      createdAt: now,
      updatedAt: now,
    })
    await syncStoryChunks({
      projectId,
      sourceType: "document",
      sourceId: id,
      sourceTitle: document.title,
      sourceOrder: document.sortOrder,
      content: document.content,
    })
  }
}

novelWorkspaceRouter.get(
  "/projects/:projectId/documents",
  requireAuth,
  verifyProjectAccess,
  async (c: AppContext) => {
    const projectId = c.req.param("projectId") ?? ""
    await ensureCoreDocuments(projectId)
    const documents = await db
      .select({
        id: projectDocument.id,
        path: projectDocument.path,
        title: projectDocument.title,
        kind: projectDocument.kind,
        sortOrder: projectDocument.sortOrder,
        updatedAt: projectDocument.updatedAt,
      })
      .from(projectDocument)
      .where(and(eq(projectDocument.projectId, projectId), ne(projectDocument.kind, "material")))
      .orderBy(asc(projectDocument.sortOrder), asc(projectDocument.title))
    return c.json({
      documents: documents.map((item) => ({
        ...item,
        updatedAt: item.updatedAt.toISOString(),
      })),
    })
  }
)

novelWorkspaceRouter.get(
  "/projects/:projectId/documents/:documentId",
  requireAuth,
  verifyProjectAccess,
  async (c: AppContext) => {
    const document = await db
      .select()
      .from(projectDocument)
      .where(
        and(
          eq(projectDocument.id, c.req.param("documentId") ?? ""),
          ne(projectDocument.kind, "material"),
          eq(projectDocument.projectId, c.req.param("projectId") ?? "")
        )
      )
      .get()
    if (!document) {
      return c.json({ error: "Document not found" }, 404)
    }
    return c.json({
      document: { ...document, updatedAt: document.updatedAt.toISOString() },
    })
  }
)

novelWorkspaceRouter.put(
  "/projects/:projectId/documents/:documentId",
  requireAuth,
  verifyProjectAccess,
  async (c: AppContext) => {
    const projectId = c.req.param("projectId") ?? ""
    const documentId = c.req.param("documentId") ?? ""
    const current = await db
      .select()
      .from(projectDocument)
      .where(
        and(
          eq(projectDocument.id, documentId),
          eq(projectDocument.projectId, projectId),
          ne(projectDocument.kind, "material")
        )
      )
      .get()
    if (!current) {
      return c.json({ error: "Document not found" }, 404)
    }
    let body: { content?: unknown; baseUpdatedAt?: unknown; title?: unknown }
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400)
    }
    if (typeof body.content !== "string" || body.content.length > 2_000_000) {
      return c.json({ error: "Document content must be under 2MB" }, 400)
    }
    if (
      typeof body.baseUpdatedAt === "string" &&
      body.baseUpdatedAt !== current.updatedAt.toISOString()
    ) {
      return c.json({ error: "Document changed elsewhere", code: "stale_content" }, 409)
    }
    const title =
      typeof body.title === "string" && body.title.trim()
        ? body.title.trim().slice(0, 120)
        : current.title
    const saved = await writeWithRevision({
      projectId,
      targetType: "document",
      current,
      title,
      content: body.content,
      reason: "auto",
    })
    if (!saved.ok) {
      return c.json(saved.problem, saved.status)
    }
    await syncStoryChunks({
      projectId,
      sourceType: "document",
      sourceId: documentId,
      sourceTitle: title,
      sourceOrder: current.sortOrder,
      content: body.content,
    }).catch(() => undefined)
    return c.json({ success: true, savedAt: saved.updatedAt.toISOString() })
  }
)

novelWorkspaceRouter.post(
  "/projects/:projectId/documents",
  requireAuth,
  verifyProjectAccess,
  async (c: AppContext) => {
    const projectId = c.req.param("projectId") ?? ""
    const body = (await c.req.json()) as { title?: unknown; content?: unknown }
    const title = typeof body.title === "string" ? body.title.trim().slice(0, 120) : ""
    if (!title) {
      return c.json({ error: "Document title is required" }, 400)
    }
    const id = crypto.randomUUID()
    const now = new Date()
    const safeTitle = title.replace(PATH_SEPARATOR_PATTERN, "／")
    const baseName = safeTitle.endsWith(".md") ? safeTitle.slice(0, -3) : safeTitle
    const existingPaths = await db
      .select({ path: projectDocument.path })
      .from(projectDocument)
      .where(eq(projectDocument.projectId, projectId))
    const usedPaths = new Set(existingPaths.map((item) => item.path))
    let filename = `${baseName}.md`
    let suffix = 2
    while (usedPaths.has(`小说资料/${filename}`)) {
      filename = `${baseName}-${suffix}.md`
      suffix += 1
    }
    const content =
      typeof body.content === "string" ? body.content.slice(0, 2_000_000) : `# ${title}`
    await db.insert(projectDocument).values({
      id,
      projectId,
      path: `小说资料/${filename}`,
      title: filename,
      kind: "custom",
      content,
      sortOrder: 100,
      createdAt: now,
      updatedAt: now,
    })
    await syncStoryChunks({
      projectId,
      sourceType: "document",
      sourceId: id,
      sourceTitle: filename,
      sourceOrder: 100,
      content,
    })
    return c.json({ success: true, id })
  }
)

novelWorkspaceRouter.post(
  "/projects/:projectId/reindex",
  requireAuth,
  verifyProjectAccess,
  async (c: AppContext) => {
    const projectId = c.req.param("projectId") ?? ""
    await ensureCoreDocuments(projectId)
    const [documents, chapters] = await Promise.all([
      db.select().from(projectDocument).where(eq(projectDocument.projectId, projectId)),
      db
        .select({
          id: chapter.id,
          title: chapter.title,
          order: chapter.order,
          content: chapter.content,
        })
        .from(chapter)
        .innerJoin(work, eq(chapter.workId, work.id))
        .where(eq(work.projectId, projectId))
        .orderBy(asc(chapter.order)),
    ])
    let chunks = 0
    for (const document of documents) {
      chunks += await syncStoryChunks({
        projectId,
        sourceType: "document",
        sourceId: document.id,
        sourceTitle: document.title,
        sourceOrder: document.sortOrder,
        content: documentText(document),
      })
    }
    for (const item of chapters) {
      chunks += await syncStoryChunks({
        projectId,
        sourceType: "chapter",
        sourceId: item.id,
        sourceTitle: item.title,
        sourceOrder: item.order,
        content: item.content || "",
      })
    }
    const stored = await db
      .select({ id: storyChunk.id })
      .from(storyChunk)
      .where(eq(storyChunk.projectId, projectId))
    return c.json({ success: true, chunks, storedChunks: stored.length })
  }
)

export { novelWorkspaceRouter }
