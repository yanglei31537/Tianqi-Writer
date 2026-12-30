import { apiCall } from "./base"

export type WebDavAuthType = "digest" | "password"
export type CloudSyncScope = "chats" | "memos" | "projects" | "skills"
export type ProjectBackupPart = "chapters" | "materials" | "memory" | "chats" | "skills" | "memos"

export interface WebDavConfig {
  authType: WebDavAuthType
  configured: boolean
  endpoint: string
  hasPassword: boolean
  lastDownloadAt: string | null
  lastSuccessAt: string | null
  lastUploadAt: string | null
  remotePath: string
  username: string
}

export interface WebDavBackup {
  filename: string
  lastModified: string
  size: number
}

export interface SaveWebDavConfig {
  authType: WebDavAuthType
  endpoint: string
  password?: string
  remotePath: string
  username: string
}

export interface RestoreSummary {
  chats: number
  documents: number
  projects: number
  skills: number
  warnings: string[]
}

export const webdavApi = {
  getConfig: () => apiCall("/api/webdav/config") as Promise<WebDavConfig>,
  saveConfig: (config: SaveWebDavConfig) =>
    apiCall("/api/webdav/config", {
      method: "PUT",
      body: JSON.stringify(config),
    }) as Promise<{ success: boolean }>,
  test: (config?: Partial<SaveWebDavConfig>) =>
    apiCall("/api/webdav/test", {
      method: "POST",
      body: JSON.stringify(config ?? {}),
    }) as Promise<{ message: string; success: boolean }>,
  listBackups: () => apiCall("/api/webdav/backups") as Promise<{ backups: WebDavBackup[] }>,
  upload: (scopes: CloudSyncScope[]) =>
    apiCall("/api/webdav/upload", {
      method: "POST",
      body: JSON.stringify({ scopes }),
    }) as Promise<{ bytes: number; filename: string; success: boolean }>,
  uploadProject: (projectId: string, parts: ProjectBackupPart[]) =>
    apiCall(`/api/webdav/projects/${projectId}/upload`, {
      method: "POST",
      body: JSON.stringify({ parts }),
    }) as Promise<{
      bytes: number
      filename: string
      parts: ProjectBackupPart[]
      success: boolean
    }>,
  download: (filename: string, scopes: CloudSyncScope[]) =>
    apiCall("/api/webdav/download", {
      method: "POST",
      body: JSON.stringify({ filename, scopes }),
    }) as Promise<{ success: boolean; summary: RestoreSummary }>,
}
