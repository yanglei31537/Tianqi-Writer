import { and, eq, isNull, sql } from "drizzle-orm"
import { db } from "../db"
import { project } from "../db/schema"

export function activeProjectScope(projectId: string, organizationId: string) {
  return and(
    eq(project.id, projectId),
    eq(project.organizationId, organizationId),
    isNull(project.trashedAt)
  )
}

export function activeProjectIds(organizationId: string) {
  return db
    .select({ id: project.id })
    .from(project)
    .where(and(eq(project.organizationId, organizationId), isNull(project.trashedAt)))
}

// Older imports can contain links across books even when every individual
// foreign key is valid. Refuse the delete if CASCADE or SET NULL would change
// a different book. Keep these checks inside the DELETE to avoid a race.
export function safeProjectCascade(id: string) {
  return sql`(SELECT foreign_keys FROM pragma_foreign_keys) = 1 AND NOT EXISTS (
    WITH volumes AS (SELECT id FROM work WHERE project_id = ${id}),
         chapters AS (SELECT id FROM chapter WHERE work_id IN volumes),
         nodes AS (SELECT id FROM graph_node WHERE project_id = ${id})
    SELECT 1 FROM graph_connection WHERE project_id <> ${id}
      AND (source_node_id IN nodes OR target_node_id IN nodes)
    UNION ALL
    SELECT 1 FROM writing_session WHERE project_id <> ${id}
      AND (work_id IN volumes OR chapter_id IN chapters)
    UNION ALL
    SELECT 1 FROM story_fact WHERE project_id <> ${id} AND source_chapter_id IN chapters
    UNION ALL
    SELECT 1 FROM plot_point WHERE chapter_id IN chapters
      AND (project_id <> ${id} OR work_id NOT IN volumes)
  )`
}

// The Windows preview serves the UI on a separate loopback port. Ordinary
// browsers must not be able to submit a cross-site form to the local API.
const localInterfaces = new Set([
  "http://127.0.0.1:3001",
  "http://localhost:3001",
  "http://tauri.localhost",
  "https://tauri.localhost",
  "tauri://localhost",
])

export function isLocalProjectRequest(request: Request) {
  const url = new URL(request.url)
  const host = request.headers.get("host")
  if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) || (host && host !== url.host)) {
    return false
  }
  const origin = request.headers.get("origin")
  if (origin === null) {
    return request.headers.get("sec-fetch-site") !== "cross-site"
  }
  return origin === url.origin || localInterfaces.has(origin)
}
