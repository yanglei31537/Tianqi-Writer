import { apiCall } from "./base"

export type DistillationCategory =
  | "overview"
  | "characters"
  | "locations"
  | "lore"
  | "factions"
  | "events"

export interface DistilledEntity {
  aliases: string[]
  description: string
  details: string[]
  evidence: string[]
  name: string
  sourceChapterIds: string[]
  type?: string
}

export interface ChapterDistillation {
  chapterId: string
  chapterTitle: string
  characters: DistilledEntity[]
  chunkCount: number
  chunkIndex: number
  contradictions: string[]
  events: DistilledEntity[]
  factions: DistilledEntity[]
  locations: DistilledEntity[]
  lore: DistilledEntity[]
  styleNotes: string[]
  summary: string
  themes: string[]
}

export interface DistillationManifestChapter {
  charCount: number
  chunkCount: number
  id: string
  order: number
  title: string
  wordCount: number
}

export interface DistillationManifest {
  chapters: DistillationManifestChapter[]
  genre: string | null
  projectTitle: string
  totalChunks: number
  totalWords: number
}

export interface NovelDistillationReport {
  chapterSummaries: Array<{ chapterId: string; chapterTitle: string; summary: string }>
  characters: DistilledEntity[]
  contradictions: string[]
  events: DistilledEntity[]
  factions: DistilledEntity[]
  generatedAt: string
  locations: DistilledEntity[]
  lore: DistilledEntity[]
  openQuestions: string[]
  sourceChapterCount: number
  sourceChunkCount: number
  styleNotes: string[]
  summary: string
  synthesisWarning?: string
  themes: string[]
}

export interface ApplyDistillationResult {
  created: {
    characters: number
    events: number
    locations: number
    lore: number
  }
  skipped: number
  success: boolean
}

export const distillationApi = {
  async manifest(projectId: string): Promise<DistillationManifest> {
    return (await apiCall(
      `/api/projects/${projectId}/distillation/manifest`
    )) as DistillationManifest
  },

  async extract(
    projectId: string,
    data: { chapterId: string; chunkIndex: number; model?: string },
    signal?: AbortSignal
  ): Promise<{ model: string | null; provider: string; result: ChapterDistillation }> {
    return (await apiCall(`/api/projects/${projectId}/distillation/extract`, {
      body: JSON.stringify(data),
      method: "POST",
      signal,
    })) as { model: string | null; provider: string; result: ChapterDistillation }
  },

  async finalize(
    projectId: string,
    results: ChapterDistillation[],
    signal?: AbortSignal
  ): Promise<{ report: NovelDistillationReport }> {
    return (await apiCall(`/api/projects/${projectId}/distillation/finalize`, {
      body: JSON.stringify({ results }),
      method: "POST",
      signal,
    })) as { report: NovelDistillationReport }
  },

  async apply(
    projectId: string,
    report: NovelDistillationReport,
    include: DistillationCategory[]
  ): Promise<ApplyDistillationResult> {
    return (await apiCall(`/api/projects/${projectId}/distillation/apply`, {
      body: JSON.stringify({ include, report }),
      method: "POST",
    })) as ApplyDistillationResult
  },
}
