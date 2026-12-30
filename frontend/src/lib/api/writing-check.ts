/** Typo and sensitive-word checks for one chapter, plus the author's own word list. */
import { ApiError, apiCall, apiFetch } from "./base"

export type CheckKind = "typo" | "sensitive"

export interface CheckIssue {
  end: number
  id: string
  kind: CheckKind
  quote: string
  reason: string
  start: number
  suggestion?: string
}

export interface CheckResult {
  issues: CheckIssue[]
  /** Set when part of the check could not run, e.g. no AI service for the typo check. */
  notice?: { code: string; message: string }
}

export interface SensitiveLexicon {
  builtinEnabled: boolean
  words: string[]
}

export const writingCheckApi = {
  /**
   * Sensitive words are matched locally; typos need an AI service. Without one
   * the server still returns the local findings alongside the error, and they
   * are passed through here instead of being thrown away.
   */
  async check(projectId: string, chapterId: string, kinds: CheckKind[]): Promise<CheckResult> {
    const response = await apiFetch(`/api/projects/${projectId}/chapters/${chapterId}/check`, {
      method: "POST",
      body: JSON.stringify({ kinds }),
    })
    const body = (await response.json().catch(() => ({}))) as {
      code?: string
      error?: string
      issues?: CheckIssue[]
    }
    if (response.ok) {
      return { issues: body.issues ?? [] }
    }
    if (Array.isArray(body.issues)) {
      return {
        issues: body.issues,
        notice: { code: body.code ?? "check_failed", message: body.error ?? "有一部分没有查成" },
      }
    }
    throw new ApiError(body.error ?? `检查失败（${response.status}）`, response.status, body.code)
  },

  async getLexicon(): Promise<SensitiveLexicon> {
    return (await apiCall("/api/lexicon/sensitive")) as SensitiveLexicon
  },

  async saveLexicon(lexicon: SensitiveLexicon): Promise<SensitiveLexicon> {
    return (await apiCall("/api/lexicon/sensitive", {
      method: "PUT",
      body: JSON.stringify(lexicon),
    })) as SensitiveLexicon
  },
}
