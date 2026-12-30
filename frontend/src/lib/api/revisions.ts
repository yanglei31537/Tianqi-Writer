/**
 * History versions for chapters and project documents.
 *
 * The server snapshots content before every Agent write and before a restore,
 * so anything the Agent changes can be brought back from here.
 */

import { apiCall } from "./base"

export type RevisionReason = "auto" | "before_ai" | "manual" | "restore" | "before_replace"

export interface RevisionTarget {
  targetId: string
  targetType: "chapter" | "document"
}

export interface RevisionSummary {
  createdAt: string
  id: string
  label: string | null
  reason: RevisionReason
  wordCount: number
}

export interface Revision extends RevisionSummary {
  content: string
}

export interface RestoreResult {
  content: string
  updatedAt: string
  wordCount: number
}

export const REVISION_REASON_LABELS: Record<RevisionReason, string> = {
  auto: "自动保存",
  before_ai: "Agent 写入之前",
  manual: "手动保存",
  restore: "恢复之前",
  before_replace: "替换之前",
}

export const revisionsApi = {
  async list(projectId: string, target: RevisionTarget): Promise<RevisionSummary[]> {
    const query = new URLSearchParams({
      targetType: target.targetType,
      targetId: target.targetId,
    })
    const result = (await apiCall(`/api/projects/${projectId}/revisions?${query}`)) as {
      revisions: RevisionSummary[]
    }
    return result.revisions
  },

  async get(projectId: string, revisionId: string): Promise<Revision> {
    const result = (await apiCall(`/api/projects/${projectId}/revisions/${revisionId}`)) as {
      revision: Revision
    }
    return result.revision
  },

  async create(
    projectId: string,
    target: RevisionTarget,
    label?: string
  ): Promise<RevisionSummary> {
    const result = (await apiCall(`/api/projects/${projectId}/revisions`, {
      method: "POST",
      body: JSON.stringify({ ...target, ...(label ? { label } : {}) }),
    })) as { revision: RevisionSummary }
    return result.revision
  },

  async restore(
    projectId: string,
    revisionId: string,
    baseUpdatedAt: string
  ): Promise<RestoreResult> {
    return (await apiCall(`/api/projects/${projectId}/revisions/${revisionId}/restore`, {
      method: "POST",
      body: JSON.stringify({ baseUpdatedAt }),
    })) as RestoreResult
  },
}
