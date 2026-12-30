import { apiCall } from "./base"

export type StoryFactCategory =
  | "foreshadowing"
  | "character_state"
  | "relationship"
  | "timeline"
  | "world_rule"
  | "continuity_issue"

export type StoryFactStatus = "active" | "resolved" | "superseded" | "warning"

export interface StoryFact {
  category: StoryFactCategory
  content: string
  createdAt: string
  evidence: string | null
  fingerprint: string
  firstSeenOrder: number | null
  id: string
  lastSeenOrder: number | null
  projectId: string
  severity: number
  sourceChapterId: string | null
  status: StoryFactStatus
  subject: string
  updatedAt: string
}

export interface ChapterAnalysisResult {
  analysis: {
    chapterId: string
    extractedCount: number
    model: string | null
    provider: string
    summary: string
  }
  facts: StoryFact[]
}

export const storyIntelligenceApi = {
  async listFacts(projectId: string): Promise<StoryFact[]> {
    const result = (await apiCall(`/api/projects/${projectId}/story-facts`)) as {
      facts: StoryFact[]
    }
    return result.facts
  },

  async analyzeChapter(projectId: string, chapterId: string): Promise<ChapterAnalysisResult> {
    return (await apiCall(`/api/projects/${projectId}/story-facts/analyze`, {
      method: "POST",
      body: JSON.stringify({ chapterId }),
    })) as ChapterAnalysisResult
  },

  async updateFactStatus(
    projectId: string,
    factId: string,
    status: StoryFactStatus
  ): Promise<void> {
    await apiCall(`/api/projects/${projectId}/story-facts/${factId}`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    })
  },

  async deleteFact(projectId: string, factId: string): Promise<void> {
    await apiCall(`/api/projects/${projectId}/story-facts/${factId}`, { method: "DELETE" })
  },
}
