/** Find and replace across one chapter or the whole book. */
import { apiCall } from "./base"

export interface SearchOptions {
  chapterId?: string
  matchCase?: boolean
  query: string
  scope: "chapter" | "project"
}

export interface SearchChapterResult {
  chapterId: string
  count: number
  order: number
  samples: Array<{ after: string; before: string; match: string }>
  title: string
}

export interface SearchResult {
  chapters: SearchChapterResult[]
  total: number
}

export interface ReplaceResult {
  /** Each changed chapter, with the history version saved just before the change. */
  chapters: Array<{ chapterId: string; revisionId: string; updatedAt: string }>
  replaced: number
}

export const searchReplaceApi = {
  async search(projectId: string, options: SearchOptions): Promise<SearchResult> {
    return (await apiCall(`/api/projects/${projectId}/search`, {
      method: "POST",
      body: JSON.stringify(options),
    })) as SearchResult
  },

  async replace(
    projectId: string,
    options: SearchOptions & { replacement: string }
  ): Promise<ReplaceResult> {
    return (await apiCall(`/api/projects/${projectId}/replace`, {
      method: "POST",
      body: JSON.stringify(options),
    })) as ReplaceResult
  },
}
