/** Story-structure templates and AI outline suggestions built from them. */
import { apiCall } from "./base"

export interface OutlineTemplate {
  description: string
  id: string
  name: string
  stages: Array<{ description: string; name: string }>
}

export interface OutlineProposal {
  chapters: Array<{ summary: string; title: string }>
  stage: string
  volumeTitle?: string
}

export const outlineTemplatesApi = {
  async list(): Promise<OutlineTemplate[]> {
    const result = (await apiCall("/api/outline-templates")) as { templates: OutlineTemplate[] }
    return result.templates
  },

  /** Returns suggestions only; nothing is saved until the author adopts them. */
  async propose(
    projectId: string,
    options: { instruction?: string; premise?: string; templateId: string }
  ): Promise<OutlineProposal[]> {
    const result = (await apiCall(`/api/projects/${projectId}/outline/from-template`, {
      method: "POST",
      body: JSON.stringify(options),
    })) as { proposals: OutlineProposal[] }
    return result.proposals
  },
}
