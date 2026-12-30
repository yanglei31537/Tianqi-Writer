/** A chapter's beats: the short list of things this chapter needs to do, in order. */
import { apiCall } from "./base"

export type BeatStatus = "planned" | "in_progress" | "completed"

export interface Beat {
  description: string
  id: string
  order: number
  status: BeatStatus
  title: string
}

export interface BeatDraft {
  description: string
  title: string
}

function base(projectId: string, chapterId: string): string {
  return `/api/projects/${projectId}/chapters/${chapterId}/beats`
}

export const beatsApi = {
  async list(projectId: string, chapterId: string): Promise<Beat[]> {
    const result = (await apiCall(base(projectId, chapterId))) as { beats: Beat[] }
    return result.beats
  },

  async create(
    projectId: string,
    chapterId: string,
    beat: BeatDraft & { status?: BeatStatus }
  ): Promise<Beat> {
    const result = (await apiCall(base(projectId, chapterId), {
      method: "POST",
      body: JSON.stringify(beat),
    })) as { beat: Beat }
    return result.beat
  },

  async update(
    projectId: string,
    chapterId: string,
    beatId: string,
    changes: Partial<BeatDraft> & { status?: BeatStatus }
  ): Promise<Beat> {
    const result = (await apiCall(`${base(projectId, chapterId)}/${beatId}`, {
      method: "PUT",
      body: JSON.stringify(changes),
    })) as { beat: Beat }
    return result.beat
  },

  async remove(projectId: string, chapterId: string, beatId: string): Promise<void> {
    await apiCall(`${base(projectId, chapterId)}/${beatId}`, { method: "DELETE" })
  },

  /** The server requires the chapter's complete list of beat ids, in the new order. */
  async reorder(projectId: string, chapterId: string, beatIds: string[]): Promise<Beat[]> {
    const result = (await apiCall(`${base(projectId, chapterId)}/reorder`, {
      method: "POST",
      body: JSON.stringify({ beatIds }),
    })) as { beats: Beat[] }
    return result.beats
  },

  /** Asks the AI for beat ideas. Nothing is saved until the author adopts one. */
  async suggest(
    projectId: string,
    chapterId: string,
    options: { count?: number; instruction?: string } = {}
  ): Promise<BeatDraft[]> {
    const result = (await apiCall(`${base(projectId, chapterId)}/suggest`, {
      method: "POST",
      body: JSON.stringify(options),
    })) as { beats: BeatDraft[] }
    return result.beats
  },
}
