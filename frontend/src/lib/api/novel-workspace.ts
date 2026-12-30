import { apiCall } from "./base"

export interface ProjectDocumentSummary {
  id: string
  kind: "world" | "characters" | "summaries" | "notes" | "custom"
  path: string
  sortOrder: number
  title: string
  updatedAt: string
}

export interface ProjectDocument extends ProjectDocumentSummary {
  content: string
  projectId: string
}

export const novelWorkspaceApi = {
  async listDocuments(projectId: string): Promise<ProjectDocumentSummary[]> {
    const result = (await apiCall(`/api/projects/${projectId}/documents`)) as {
      documents: ProjectDocumentSummary[]
    }
    return result.documents
  },

  async getDocument(projectId: string, documentId: string): Promise<ProjectDocument> {
    const result = (await apiCall(`/api/projects/${projectId}/documents/${documentId}`)) as {
      document: ProjectDocument
    }
    return result.document
  },

  async saveDocument(
    projectId: string,
    documentId: string,
    content: string,
    baseUpdatedAt?: string
  ): Promise<{ success: boolean; savedAt: string }> {
    return (await apiCall(`/api/projects/${projectId}/documents/${documentId}`, {
      method: "PUT",
      body: JSON.stringify({ content, baseUpdatedAt }),
    })) as { success: boolean; savedAt: string }
  },

  async createDocument(
    projectId: string,
    title: string
  ): Promise<{ success: boolean; id: string }> {
    return (await apiCall(`/api/projects/${projectId}/documents`, {
      method: "POST",
      body: JSON.stringify({ title }),
    })) as { success: boolean; id: string }
  },

  async reindex(projectId: string): Promise<{ success: boolean; chunks: number }> {
    return (await apiCall(`/api/projects/${projectId}/reindex`, {
      method: "POST",
      body: "{}",
    })) as { success: boolean; chunks: number }
  },
}
