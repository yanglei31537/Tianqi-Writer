import { and, eq, inArray, isNull, or } from "drizzle-orm"
import { db } from "../db"
import {
  aiChatMessage,
  aiChatSession,
  aiSkill,
  aiSkillFile,
  chapter,
  character,
  graphConnection,
  graphNode,
  location,
  lore,
  plotPoint,
  project,
  projectDocument,
  storyFact,
  textBlock,
  work,
  writingSession,
  writingWorkflowRun,
} from "../db/schema"
import { activeProjectIds, activeProjectScope } from "./project-access"

export const cloudSyncScopes = ["projects", "skills", "chats", "memos"] as const
export type CloudSyncScope = (typeof cloudSyncScopes)[number]

export const projectBackupParts = [
  "chapters",
  "materials",
  "memory",
  "chats",
  "skills",
  "memos",
] as const
export type ProjectBackupPart = (typeof projectBackupParts)[number]

type ProjectRow = typeof project.$inferSelect
type WorkRow = typeof work.$inferSelect
type ChapterRow = typeof chapter.$inferSelect
type CharacterRow = typeof character.$inferSelect
type LocationRow = typeof location.$inferSelect
type LoreRow = typeof lore.$inferSelect
type PlotPointRow = typeof plotPoint.$inferSelect
type DocumentRow = typeof projectDocument.$inferSelect
type StoryFactRow = typeof storyFact.$inferSelect
type WritingSessionRow = typeof writingSession.$inferSelect
type WorkflowRow = typeof writingWorkflowRun.$inferSelect
type GraphNodeRow = typeof graphNode.$inferSelect
type TextBlockRow = typeof textBlock.$inferSelect
type GraphConnectionRow = typeof graphConnection.$inferSelect
type SkillRow = typeof aiSkill.$inferSelect
type SkillFileRow = typeof aiSkillFile.$inferSelect
type ChatSessionRow = typeof aiChatSession.$inferSelect
type ChatMessageRow = typeof aiChatMessage.$inferSelect

interface ArchivedProject {
  chapters: ChapterRow[]
  characters: CharacterRow[]
  connections: GraphConnectionRow[]
  documents: DocumentRow[]
  facts: StoryFactRow[]
  locations: LocationRow[]
  lore: LoreRow[]
  nodes: GraphNodeRow[]
  plotPoints: PlotPointRow[]
  project: ProjectRow
  textBlocks: TextBlockRow[]
  workflows: WorkflowRow[]
  works: WorkRow[]
  writingSessions: WritingSessionRow[]
}

interface ArchivedSkill {
  files: SkillFileRow[]
  skill: SkillRow
}

interface ArchivedChat {
  messages: ChatMessageRow[]
  session: ChatSessionRow
}

interface ArchivedMemos {
  documents: DocumentRow[]
  projectId: string
  projectTitle: string
}

export interface CloudBackupBundle {
  app: "OpenWrite"
  createdAt: string
  data: {
    chats?: ArchivedChat[]
    memos?: ArchivedMemos[]
    projects?: ArchivedProject[]
    skills?: ArchivedSkill[]
  }
  format: "openwrite-cloud-backup"
  projectParts?: ProjectBackupPart[]
  scopes: CloudSyncScope[]
  version: 1
}

export interface RestoreSummary {
  chats: number
  documents: number
  projects: number
  skills: number
  warnings: string[]
}

const MEMO_PATTERN = /(?:备忘录|笔记|memo|note)/iu
const MAX_BACKUP_BYTES = 100 * 1024 * 1024

function asDate(value: unknown): Date {
  const date = value instanceof Date ? value : new Date(String(value))
  return Number.isNaN(date.getTime()) ? new Date() : date
}

function uniqueRestoredTitle(title: string, used: Set<string>): string {
  if (!used.has(title)) {
    used.add(title)
    return title
  }
  const base = `${title}（云端恢复）`
  let candidate = base
  let suffix = 2
  while (used.has(candidate)) {
    candidate = `${base}-${suffix}`
    suffix += 1
  }
  used.add(candidate)
  return candidate
}

function uniqueDocumentPath(path: string, used: Set<string>): string {
  if (!used.has(path)) {
    used.add(path)
    return path
  }
  const extensionIndex = path.lastIndexOf(".")
  const stem = extensionIndex > path.lastIndexOf("/") ? path.slice(0, extensionIndex) : path
  const extension = extensionIndex > path.lastIndexOf("/") ? path.slice(extensionIndex) : ""
  let suffix = 2
  let candidate = `${stem}-云端恢复${extension}`
  while (used.has(candidate)) {
    candidate = `${stem}-云端恢复-${suffix}${extension}`
    suffix += 1
  }
  used.add(candidate)
  return candidate
}

function isMemoDocument(document: DocumentRow): boolean {
  return document.kind === "notes" || MEMO_PATTERN.test(`${document.title} ${document.path}`)
}

async function archiveProject(projectRow: ProjectRow): Promise<ArchivedProject> {
  const works = await db.select().from(work).where(eq(work.projectId, projectRow.id))
  const workIds = works.map((item) => item.id)
  const chapters =
    workIds.length > 0
      ? await db.select().from(chapter).where(inArray(chapter.workId, workIds))
      : []
  const nodes = await db.select().from(graphNode).where(eq(graphNode.projectId, projectRow.id))
  const nodeIds = nodes.map((item) => item.id)

  const [characters, locations, loreEntries, plotPoints, documents, facts, sessions, workflows] =
    await Promise.all([
      db
        .select()
        .from(character)
        .where(
          workIds.length > 0
            ? or(eq(character.projectId, projectRow.id), inArray(character.workId, workIds))
            : eq(character.projectId, projectRow.id)
        ),
      db
        .select()
        .from(location)
        .where(
          workIds.length > 0
            ? or(eq(location.projectId, projectRow.id), inArray(location.workId, workIds))
            : eq(location.projectId, projectRow.id)
        ),
      db
        .select()
        .from(lore)
        .where(
          workIds.length > 0
            ? or(eq(lore.projectId, projectRow.id), inArray(lore.workId, workIds))
            : eq(lore.projectId, projectRow.id)
        ),
      db
        .select()
        .from(plotPoint)
        .where(
          workIds.length > 0
            ? or(eq(plotPoint.projectId, projectRow.id), inArray(plotPoint.workId, workIds))
            : eq(plotPoint.projectId, projectRow.id)
        ),
      db.select().from(projectDocument).where(eq(projectDocument.projectId, projectRow.id)),
      db.select().from(storyFact).where(eq(storyFact.projectId, projectRow.id)),
      db.select().from(writingSession).where(eq(writingSession.projectId, projectRow.id)),
      db.select().from(writingWorkflowRun).where(eq(writingWorkflowRun.projectId, projectRow.id)),
    ])

  return {
    project: projectRow,
    works,
    chapters,
    characters,
    locations,
    lore: loreEntries,
    plotPoints,
    documents,
    facts,
    writingSessions: sessions,
    workflows,
    nodes,
    textBlocks:
      nodeIds.length > 0
        ? await db.select().from(textBlock).where(inArray(textBlock.storyNodeId, nodeIds))
        : [],
    connections: await db
      .select()
      .from(graphConnection)
      .where(eq(graphConnection.projectId, projectRow.id)),
  }
}

function selectProjectArchiveParts(
  archive: ArchivedProject,
  parts: Set<ProjectBackupPart>
): ArchivedProject {
  const includeChapters = parts.has("chapters")
  const includeMaterials = parts.has("materials")
  const includeMemory = parts.has("memory")
  const includeMemos = parts.has("memos")
  return {
    project: archive.project,
    works: includeChapters || includeMaterials ? archive.works : [],
    chapters: includeChapters ? archive.chapters : [],
    writingSessions: includeChapters ? archive.writingSessions : [],
    characters: includeMaterials ? archive.characters : [],
    locations: includeMaterials ? archive.locations : [],
    lore: includeMaterials ? archive.lore : [],
    plotPoints: includeMaterials ? archive.plotPoints : [],
    documents: archive.documents.filter((document) => {
      const memo = isMemoDocument(document)
      return (includeMaterials && !memo) || (includeMemos && memo)
    }),
    facts: includeMemory ? archive.facts : [],
    workflows: includeMemory ? archive.workflows : [],
    nodes: includeMemory ? archive.nodes : [],
    textBlocks: includeMemory ? archive.textBlocks : [],
    connections: includeMemory ? archive.connections : [],
  }
}

export function parseCloudSyncScopes(value: unknown): CloudSyncScope[] {
  if (!Array.isArray(value)) {
    return []
  }
  return [
    ...new Set(value.filter((item): item is CloudSyncScope => cloudSyncScopes.includes(item))),
  ]
}

export function parseProjectBackupParts(value: unknown): ProjectBackupPart[] {
  if (!Array.isArray(value)) {
    return []
  }
  return [
    ...new Set(
      value.filter((item): item is ProjectBackupPart => projectBackupParts.includes(item))
    ),
  ]
}

function assertBackupSize(bundle: CloudBackupBundle): void {
  const size = new TextEncoder().encode(JSON.stringify(bundle)).byteLength
  if (size > MAX_BACKUP_BYTES) {
    throw new Error("备份超过 100MB，请减少同步范围后重试")
  }
}

export async function createCloudBackup(input: {
  organizationId: string
  scopes: CloudSyncScope[]
  userId: string
}): Promise<CloudBackupBundle> {
  const selected = new Set(input.scopes)
  const bundle: CloudBackupBundle = {
    app: "OpenWrite",
    createdAt: new Date().toISOString(),
    data: {},
    format: "openwrite-cloud-backup",
    scopes: input.scopes,
    version: 1,
  }

  const projectRows = await db
    .select()
    .from(project)
    .where(and(eq(project.organizationId, input.organizationId), isNull(project.trashedAt)))
  const ids = activeProjectIds(input.organizationId)

  if (selected.has("projects")) {
    bundle.data.projects = []
    for (const projectRow of projectRows) {
      bundle.data.projects.push(await archiveProject(projectRow))
    }
  }

  if (selected.has("memos") && !selected.has("projects")) {
    bundle.data.memos = []
    for (const projectRow of projectRows) {
      const documents = await db
        .select()
        .from(projectDocument)
        .where(eq(projectDocument.projectId, projectRow.id))
      const memos = documents.filter(isMemoDocument)
      if (memos.length > 0) {
        bundle.data.memos.push({
          projectId: projectRow.id,
          projectTitle: projectRow.title,
          documents: memos,
        })
      }
    }
  }

  if (selected.has("skills")) {
    const skills = await db
      .select()
      .from(aiSkill)
      .where(
        and(
          eq(aiSkill.userId, input.userId),
          or(isNull(aiSkill.projectId), inArray(aiSkill.projectId, ids))
        )
      )
    bundle.data.skills = []
    for (const skill of skills) {
      bundle.data.skills.push({
        skill,
        files: await db.select().from(aiSkillFile).where(eq(aiSkillFile.skillId, skill.id)),
      })
    }
  }

  if (selected.has("chats")) {
    const sessions = await db
      .select()
      .from(aiChatSession)
      .where(
        and(
          eq(aiChatSession.userId, input.userId),
          or(isNull(aiChatSession.projectId), inArray(aiChatSession.projectId, ids))
        )
      )
    bundle.data.chats = []
    for (const session of sessions) {
      bundle.data.chats.push({
        session,
        messages: await db
          .select()
          .from(aiChatMessage)
          .where(eq(aiChatMessage.sessionId, session.id)),
      })
    }
  }

  assertBackupSize(bundle)
  return bundle
}

/** Create a compact, restorable backup for exactly one novel. */
export async function createProjectCloudBackup(input: {
  organizationId: string
  parts: ProjectBackupPart[]
  projectId: string
  userId: string
}): Promise<CloudBackupBundle> {
  const projectRow = await db
    .select()
    .from(project)
    .where(activeProjectScope(input.projectId, input.organizationId))
    .get()
  if (!projectRow) {
    throw new Error("当前小说不存在或无权备份")
  }

  const selected = new Set(input.parts)
  const scopes: CloudSyncScope[] = ["projects"]
  if (selected.has("skills")) {
    scopes.push("skills")
  }
  if (selected.has("chats")) {
    scopes.push("chats")
  }
  const bundle: CloudBackupBundle = {
    app: "OpenWrite",
    createdAt: new Date().toISOString(),
    data: {
      projects: [selectProjectArchiveParts(await archiveProject(projectRow), selected)],
    },
    format: "openwrite-cloud-backup",
    projectParts: input.parts,
    scopes,
    version: 1,
  }

  if (selected.has("skills")) {
    const skills = await db
      .select()
      .from(aiSkill)
      .where(and(eq(aiSkill.userId, input.userId), eq(aiSkill.projectId, input.projectId)))
    bundle.data.skills = []
    for (const skill of skills) {
      bundle.data.skills.push({
        skill,
        files: await db.select().from(aiSkillFile).where(eq(aiSkillFile.skillId, skill.id)),
      })
    }
  }

  if (selected.has("chats")) {
    const sessions = await db
      .select()
      .from(aiChatSession)
      .where(
        and(eq(aiChatSession.userId, input.userId), eq(aiChatSession.projectId, input.projectId))
      )
    bundle.data.chats = []
    for (const session of sessions) {
      bundle.data.chats.push({
        session,
        messages: await db
          .select()
          .from(aiChatMessage)
          .where(eq(aiChatMessage.sessionId, session.id)),
      })
    }
  }

  assertBackupSize(bundle)
  return bundle
}

export function parseCloudBackup(content: string): CloudBackupBundle {
  if (new TextEncoder().encode(content).byteLength > MAX_BACKUP_BYTES) {
    throw new Error("云端备份超过 100MB，无法安全恢复")
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(content)
  } catch {
    throw new Error("云端文件不是有效的天启写作助手备份")
  }
  if (
    !parsed ||
    typeof parsed !== "object" ||
    (parsed as { format?: unknown }).format !== "openwrite-cloud-backup" ||
    (parsed as { version?: unknown }).version !== 1
  ) {
    throw new Error("备份格式或版本不受支持")
  }
  const bundle = parsed as CloudBackupBundle
  bundle.scopes = parseCloudSyncScopes(bundle.scopes)
  if (bundle.projectParts) {
    bundle.projectParts = parseProjectBackupParts(bundle.projectParts)
  }
  if (!bundle.data || typeof bundle.data !== "object") {
    throw new Error("备份数据不完整")
  }
  return bundle
}

async function projectExists(projectId: string, organizationId: string): Promise<boolean> {
  return Boolean(
    await db
      .select({ id: project.id })
      .from(project)
      .where(and(eq(project.id, projectId), eq(project.organizationId, organizationId)))
      .get()
  )
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Restoring a complete novel requires explicit ID remapping for each related table.
async function restoreArchivedProject(input: {
  archive: ArchivedProject
  organizationId: string
  projectMap: Map<string, string>
  title: string
  userId: string
}): Promise<number> {
  const { archive } = input
  const projectId = crypto.randomUUID()
  input.projectMap.set(archive.project.id, projectId)
  await db.insert(project).values({
    ...archive.project,
    id: projectId,
    title: input.title,
    ownerId: input.userId,
    organizationId: input.organizationId,
    createdAt: asDate(archive.project.createdAt),
    updatedAt: new Date(),
    publishedAt: archive.project.publishedAt ? asDate(archive.project.publishedAt) : null,
    trashedAt: archive.project.trashedAt ? asDate(archive.project.trashedAt) : null,
    lastWrittenAt: archive.project.lastWrittenAt ? asDate(archive.project.lastWrittenAt) : null,
  })

  const workMap = new Map<string, string>()
  for (const item of archive.works) {
    const id = crypto.randomUUID()
    workMap.set(item.id, id)
    await db.insert(work).values({
      ...item,
      id,
      projectId,
      createdAt: asDate(item.createdAt),
      updatedAt: asDate(item.updatedAt),
      publishedAt: item.publishedAt ? asDate(item.publishedAt) : null,
      lastWrittenAt: item.lastWrittenAt ? asDate(item.lastWrittenAt) : null,
    })
  }

  const chapterMap = new Map<string, string>()
  for (const item of archive.chapters) {
    const mappedWorkId = workMap.get(item.workId)
    if (!mappedWorkId) {
      continue
    }
    const id = crypto.randomUUID()
    chapterMap.set(item.id, id)
    await db.insert(chapter).values({
      ...item,
      id,
      workId: mappedWorkId,
      createdAt: asDate(item.createdAt),
      updatedAt: asDate(item.updatedAt),
    })
  }

  for (const item of archive.characters) {
    await db.insert(character).values({
      ...item,
      id: crypto.randomUUID(),
      projectId: item.projectId ? projectId : null,
      workId: item.workId ? (workMap.get(item.workId) ?? null) : null,
      createdAt: asDate(item.createdAt),
      updatedAt: asDate(item.updatedAt),
    })
  }
  for (const item of archive.locations) {
    await db.insert(location).values({
      ...item,
      id: crypto.randomUUID(),
      parentLocationId: null,
      projectId: item.projectId ? projectId : null,
      workId: item.workId ? (workMap.get(item.workId) ?? null) : null,
      createdAt: asDate(item.createdAt),
      updatedAt: asDate(item.updatedAt),
    })
  }
  for (const item of archive.lore) {
    await db.insert(lore).values({
      ...item,
      id: crypto.randomUUID(),
      projectId: item.projectId ? projectId : null,
      workId: item.workId ? (workMap.get(item.workId) ?? null) : null,
      createdAt: asDate(item.createdAt),
      updatedAt: asDate(item.updatedAt),
    })
  }
  for (const item of archive.plotPoints) {
    await db.insert(plotPoint).values({
      ...item,
      id: crypto.randomUUID(),
      projectId: item.projectId ? projectId : null,
      workId: item.workId ? (workMap.get(item.workId) ?? null) : null,
      chapterId: item.chapterId ? (chapterMap.get(item.chapterId) ?? null) : null,
      createdAt: asDate(item.createdAt),
      updatedAt: asDate(item.updatedAt),
    })
  }
  for (const item of archive.documents) {
    await db.insert(projectDocument).values({
      ...item,
      id: crypto.randomUUID(),
      projectId,
      createdAt: asDate(item.createdAt),
      updatedAt: asDate(item.updatedAt),
    })
  }
  for (const item of archive.facts) {
    await db.insert(storyFact).values({
      ...item,
      id: crypto.randomUUID(),
      projectId,
      sourceChapterId: item.sourceChapterId ? (chapterMap.get(item.sourceChapterId) ?? null) : null,
      createdAt: asDate(item.createdAt),
      updatedAt: asDate(item.updatedAt),
    })
  }
  for (const item of archive.writingSessions) {
    await db.insert(writingSession).values({
      ...item,
      id: crypto.randomUUID(),
      projectId,
      userId: input.userId,
      workId: item.workId ? (workMap.get(item.workId) ?? null) : null,
      chapterId: item.chapterId ? (chapterMap.get(item.chapterId) ?? null) : null,
      startTime: asDate(item.startTime),
      endTime: item.endTime ? asDate(item.endTime) : null,
      createdAt: asDate(item.createdAt),
    })
  }
  for (const item of archive.workflows) {
    await db.insert(writingWorkflowRun).values({
      ...item,
      id: crypto.randomUUID(),
      projectId,
      userId: input.userId,
      createdAt: asDate(item.createdAt),
      updatedAt: asDate(item.updatedAt),
    })
  }

  const nodeMap = new Map<string, string>()
  for (const item of archive.nodes) {
    const id = crypto.randomUUID()
    nodeMap.set(item.id, id)
    await db.insert(graphNode).values({
      ...item,
      id,
      projectId,
      createdAt: asDate(item.createdAt),
      updatedAt: asDate(item.updatedAt),
    })
  }
  for (const item of archive.textBlocks) {
    const storyNodeId = nodeMap.get(item.storyNodeId)
    if (storyNodeId) {
      await db.insert(textBlock).values({
        ...item,
        id: crypto.randomUUID(),
        storyNodeId,
        createdAt: asDate(item.createdAt),
        updatedAt: asDate(item.updatedAt),
      })
    }
  }
  for (const item of archive.connections) {
    const sourceNodeId = nodeMap.get(item.sourceNodeId)
    const targetNodeId = nodeMap.get(item.targetNodeId)
    if (sourceNodeId && targetNodeId) {
      await db.insert(graphConnection).values({
        ...item,
        id: crypto.randomUUID(),
        projectId,
        sourceNodeId,
        targetNodeId,
        createdAt: asDate(item.createdAt),
        updatedAt: asDate(item.updatedAt),
      })
    }
  }
  return archive.documents.length
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Each independently selected backup scope has its own safe merge strategy.
export async function restoreCloudBackup(input: {
  bundle: CloudBackupBundle
  organizationId: string
  scopes: CloudSyncScope[]
  userId: string
}): Promise<RestoreSummary> {
  const requested = new Set(input.scopes)
  const available = new Set(input.bundle.scopes)
  const shouldRestore = (scope: CloudSyncScope) => requested.has(scope) && available.has(scope)
  const summary: RestoreSummary = { chats: 0, documents: 0, projects: 0, skills: 0, warnings: [] }
  const projectMap = new Map<string, string>()
  const existingProjects = await db
    .select({ id: project.id, title: project.title })
    .from(project)
    .where(and(eq(project.organizationId, input.organizationId), isNull(project.trashedAt)))
  const usedTitles = new Set(existingProjects.map((item) => item.title))

  if (shouldRestore("projects")) {
    for (const archive of input.bundle.data.projects ?? []) {
      const title = uniqueRestoredTitle(archive.project.title, usedTitles)
      summary.documents += await restoreArchivedProject({
        archive,
        title,
        userId: input.userId,
        organizationId: input.organizationId,
        projectMap,
      })
      summary.projects += 1
    }
  }

  if (shouldRestore("memos") && !shouldRestore("projects")) {
    for (const archive of input.bundle.data.memos ?? []) {
      const matching = existingProjects.find(
        (item) => item.id === archive.projectId || item.title === archive.projectTitle
      )
      if (!matching) {
        summary.warnings.push(`未找到小说《${archive.projectTitle}》，已跳过其备忘录`)
        continue
      }
      const current = await db
        .select({ path: projectDocument.path })
        .from(projectDocument)
        .where(eq(projectDocument.projectId, matching.id))
      const usedPaths = new Set(current.map((item) => item.path))
      for (const item of archive.documents) {
        await db.insert(projectDocument).values({
          ...item,
          id: crypto.randomUUID(),
          projectId: matching.id,
          path: uniqueDocumentPath(item.path, usedPaths),
          createdAt: asDate(item.createdAt),
          updatedAt: new Date(),
        })
        summary.documents += 1
      }
    }
  }

  if (shouldRestore("skills")) {
    for (const archive of input.bundle.data.skills ?? []) {
      const id = crypto.randomUUID()
      let projectId = archive.skill.projectId
        ? (projectMap.get(archive.skill.projectId) ?? null)
        : null
      if (
        !projectId &&
        archive.skill.projectId &&
        (await projectExists(archive.skill.projectId, input.organizationId))
      ) {
        projectId = archive.skill.projectId
      }
      await db.insert(aiSkill).values({
        ...archive.skill,
        id,
        userId: input.userId,
        projectId,
        name: `${archive.skill.name}（云端恢复）`.slice(0, 80),
        createdAt: asDate(archive.skill.createdAt),
        updatedAt: new Date(),
      })
      for (const file of archive.files) {
        await db.insert(aiSkillFile).values({
          ...file,
          id: crypto.randomUUID(),
          skillId: id,
          createdAt: asDate(file.createdAt),
        })
      }
      summary.skills += 1
    }
  }

  if (shouldRestore("chats")) {
    for (const archive of input.bundle.data.chats ?? []) {
      const id = crypto.randomUUID()
      let projectId = archive.session.projectId
        ? (projectMap.get(archive.session.projectId) ?? null)
        : null
      if (
        !projectId &&
        archive.session.projectId &&
        (await projectExists(archive.session.projectId, input.organizationId))
      ) {
        projectId = archive.session.projectId
      }
      await db.insert(aiChatSession).values({
        ...archive.session,
        id,
        userId: input.userId,
        projectId,
        title: `${archive.session.title}（云端恢复）`,
        createdAt: asDate(archive.session.createdAt),
        updatedAt: new Date(),
      })
      for (const message of archive.messages) {
        await db.insert(aiChatMessage).values({
          ...message,
          id: crypto.randomUUID(),
          sessionId: id,
          createdAt: asDate(message.createdAt),
        })
      }
      summary.chats += 1
    }
  }
  return summary
}
