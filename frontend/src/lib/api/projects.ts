import type { ApiClient } from "./base"
import { apiCall } from "./base"

/**
 * Project data types
 */
export interface Project {
  /** Shelf fields; absent when talking to an older server. */
  chapterCount?: number
  content?: string | null // Content field for writing interface
  coverImage: string | null
  createdAt: string
  currentWordCount: number
  description: string | null
  genre: string | null
  id: string
  lastChapterId?: string | null
  lastChapterOrder?: number | null
  lastChapterTitle?: string | null
  lastWrittenAt: string | null
  status: "draft" | "in_progress" | "completed" | "published" | "archived"
  targetWordCount: number | null
  title: string
  trashedAt?: string | null
  type: "novel" | "trilogy" | "series" | "short_story_collection" | "graphic_novel" | "screenplay"
  updatedAt: string
  visibility: "private" | "organization" | "public"
}

export interface Work {
  coverImage: string | null
  createdAt: string
  currentWordCount: number
  description: string | null
  id: string
  lastWrittenAt: string | null
  metadata: string | null
  order: number
  projectId: string
  publishedAt: string | null
  status: "draft" | "in_progress" | "completed" | "published" | "archived"
  targetWordCount: number | null
  title: string
  updatedAt: string
  workType: "novel" | "short_story" | "novella" | "graphic_novel" | "screenplay"
}

// Legacy type for backward compatibility
export type Novel = Project

export interface CreateProjectData {
  coverImage?: string | null
  description?: string | null
  genre?: string | null
  targetWordCount?: number | null
  title: string
  type?: "novel" | "trilogy" | "series" | "short_story_collection" | "graphic_novel" | "screenplay"
  visibility?: "private" | "organization" | "public"
}

// Legacy type for backward compatibility
export type CreateNovelData = CreateProjectData

export interface UpdateProjectData {
  coverImage?: string | null
  description?: string | null
  genre?: string | null
  targetWordCount?: number | null
  title?: string
  type?: "novel" | "trilogy" | "series" | "short_story_collection" | "graphic_novel" | "screenplay"
  visibility?: "private" | "organization" | "public"
}

// Legacy type for backward compatibility
export type UpdateNovelData = UpdateProjectData

/**
 * Project API client implementation
 */
export const projectApi = {
  async list(): Promise<Project[]> {
    const response = await apiCall("/api/projects")
    if (!response || typeof response !== "object") {
      throw new Error("Invalid response format from projects API")
    }
    return Array.isArray(response.projects) ? response.projects : []
  },

  async get(id: string): Promise<Project> {
    const response = await apiCall(`/api/projects/${id}`)
    if (!response?.project) {
      throw new Error(`Project with id ${id} not found in response`)
    }
    return response.project
  },

  async create(data: CreateProjectData): Promise<Project | { success: boolean; id: string }> {
    return await apiCall("/api/projects", {
      method: "POST",
      body: JSON.stringify(data),
    })
  },

  async update(id: string, data: UpdateProjectData): Promise<{ success: boolean }> {
    return await apiCall(`/api/projects/${id}`, {
      method: "PUT",
      body: JSON.stringify(data),
    })
  },

  delete: (id: string) => changeTrash(id, "trash"),
} satisfies ApiClient<Project, CreateProjectData, UpdateProjectData>

async function changeTrash(id: string, action: "trash" | "restore" | "purge") {
  const path = `/api/projects/${encodeURIComponent(id)}`
  const result =
    action === "purge"
      ? await apiCall(path, {
          method: "DELETE",
          headers: { "X-OpenWrite-Confirm": "permanent-delete" },
        })
      : await apiCall(`${path}/${action}`, { method: "POST" })
  if (result?.success !== true) {
    throw new Error("未能确认操作结果，请刷新书架后重试。")
  }
  return { success: true }
}

export const projectTrashApi = {
  async list(): Promise<Project[]> {
    const data = await apiCall("/api/projects?trashed=1")
    if (
      !(Array.isArray(data?.projects) && data.projects.every((book: Project) => book.trashedAt))
    ) {
      throw new Error("回收站数据异常，请重启天启写作助手后重试。")
    }
    return data.projects
  },
  move: projectApi.delete,
  restore: (id: string) => changeTrash(id, "restore"),
  purge: (id: string) => changeTrash(id, "purge"),
}

// Legacy export for backward compatibility
export const novelApi = projectApi
