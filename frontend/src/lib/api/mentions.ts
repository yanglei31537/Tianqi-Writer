/** Which characters, places and lore entries a chapter mentions, and where each one appears. */
import { apiCall } from "./base"

export type EntityType = "character" | "location" | "lore"

export interface Mention {
  end: number
  entityId: string
  entityType: EntityType
  /** The text that matched: the entry's name or one of its aliases. */
  matched: string
  name: string
  start: number
}

export interface EntityAppearance {
  chapterId: string
  count: number
  order: number
  title: string
}

export const mentionsApi = {
  async forChapter(projectId: string, chapterId: string): Promise<Mention[]> {
    const result = (await apiCall(`/api/projects/${projectId}/chapters/${chapterId}/mentions`)) as {
      mentions: Mention[]
    }
    return result.mentions
  },

  async appearances(
    projectId: string,
    entityType: EntityType,
    entityId: string
  ): Promise<EntityAppearance[]> {
    const result = (await apiCall(
      `/api/projects/${projectId}/entities/${entityType}/${entityId}/appearances`
    )) as { chapters: EntityAppearance[] }
    return result.chapters
  },
}
