import { ApiError, apiCall, apiFetch } from "./base"

export interface AgentSkill {
  builtIn: boolean
  capabilities?: string[]
  category: string
  description: string
  fileCount?: number
  id: string
  instructions?: string
  isEnabled: boolean
  manualOnly: boolean
  manualOnlyLocked?: boolean
  name: string
  projectId: string | null
  resourcePaths?: string[]
  sourceFormat?: string
  triggers?: string[]
}

export interface ProjectContextFile {
  description: string
  kind: "project" | "world" | "character" | "plot" | "summary" | "chapter"
  name: string
  ref: string
}

export interface CreateAgentSkillData {
  category?: string
  description?: string
  instructions: string
  isEnabled?: boolean
  manualOnly?: boolean
  name: string
  projectId?: string
}

export const agentToolsApi = {
  async listSkills(projectId?: string, includeDisabled = false): Promise<AgentSkill[]> {
    const query = new URLSearchParams()
    if (projectId) {
      query.set("projectId", projectId)
    }
    if (includeDisabled) {
      query.set("includeDisabled", "1")
    }
    const result = (await apiCall(`/api/agent/skills${query.size ? `?${query}` : ""}`)) as {
      skills: AgentSkill[]
    }
    return result.skills
  },

  async createSkill(data: CreateAgentSkillData): Promise<{ id: string; success: boolean }> {
    return (await apiCall("/api/agent/skills", {
      method: "POST",
      body: JSON.stringify(data),
    })) as { id: string; success: boolean }
  },

  async importSkill(
    file: File,
    projectId?: string,
    manualOnly = false
  ): Promise<{
    id: string
    success: boolean
    skill: { id: string; name: string; description: string; fileCount: number }
  }> {
    const form = new FormData()
    form.append("file", file)
    if (manualOnly) {
      form.append("manualOnly", "true")
    }
    if (projectId) {
      form.append("projectId", projectId)
    }
    const response = await apiFetch("/api/agent/skills/import", {
      method: "POST",
      body: form,
    })
    if (!response.ok) {
      const body = (await response.json().catch(() => ({}))) as { error?: string }
      throw new ApiError(body.error || "技能导入失败", response.status)
    }
    return (await response.json()) as {
      id: string
      success: boolean
      skill: { id: string; name: string; description: string; fileCount: number }
    }
  },

  async updateSkill(
    skillId: string,
    data: Partial<Omit<CreateAgentSkillData, "projectId">>
  ): Promise<{ success: boolean }> {
    return (await apiCall(`/api/agent/skills/${encodeURIComponent(skillId)}`, {
      method: "PUT",
      body: JSON.stringify(data),
    })) as { success: boolean }
  },

  async deleteSkill(skillId: string): Promise<{ success: boolean }> {
    return (await apiCall(`/api/agent/skills/${skillId}`, {
      method: "DELETE",
    })) as { success: boolean }
  },

  async listContextFiles(projectId: string): Promise<ProjectContextFile[]> {
    const result = (await apiCall(`/api/projects/${projectId}/context-files`)) as {
      files: ProjectContextFile[]
    }
    return result.files
  },
}
