import { apiCall } from "./base"

export interface StyleDimension {
  finding: string
  name: string
}

export interface StyleDistillationResult {
  model: string | null
  profile: {
    dimensions: StyleDimension[]
    skillInstructions: string
    summary: string
  }
  provider: string
  sampledCharCount: number
  skill: { description: string; id: string; name: string }
  sourceCharCount: number
  success: boolean
}

export interface ChapterBreakdown {
  characters: string[]
  hook: string
  plotBeats: string[]
  summary: string
  title: string
}

export type NamingCategory =
  | "male"
  | "female"
  | "technique"
  | "place"
  | "sect"
  | "weapon"
  | "artifact"

export interface GeneratedName {
  meaning: string
  name: string
}

export interface NamingResult {
  category: NamingCategory
  model: string | null
  names: GeneratedName[]
  provider: string
  success: boolean
}

export const creativeToolsApi = {
  async generateNames(
    projectId: string,
    data: {
      category: NamingCategory
      model: string
      providerId: string
      requirements: string
    }
  ): Promise<NamingResult> {
    return (await apiCall(`/api/projects/${projectId}/tools/names`, {
      method: "POST",
      body: JSON.stringify(data),
    })) as NamingResult
  },

  async distillStyle(
    projectId: string,
    data: {
      model: string
      providerId: string
      sourceName: string
      styleName: string
      text: string
    }
  ): Promise<StyleDistillationResult> {
    return (await apiCall(`/api/projects/${projectId}/tools/style-distill`, {
      method: "POST",
      body: JSON.stringify(data),
    })) as StyleDistillationResult
  },

  async decompose(
    projectId: string,
    data: {
      chapters: Array<{ content: string; title: string }>
      model: string
      providerId: string
    }
  ): Promise<{ chapters: ChapterBreakdown[]; success: boolean }> {
    return (await apiCall(`/api/projects/${projectId}/tools/decompose`, {
      method: "POST",
      body: JSON.stringify(data),
    })) as { chapters: ChapterBreakdown[]; success: boolean }
  },
}
