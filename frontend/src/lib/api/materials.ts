/** The material library: clippings, research and ideas the Agent can draw on while writing. */
import { apiCall } from "./base"

export interface Material {
  content: string
  id: string
  source: string | null
  tags: string[]
  title: string
  updatedAt: string
}

export interface MaterialInput {
  content?: string
  source?: string | null
  tags?: string[]
  title: string
}

export const materialsApi = {
  async list(projectId: string): Promise<Material[]> {
    const result = (await apiCall(`/api/projects/${projectId}/materials`)) as {
      materials: Material[]
    }
    return result.materials
  },

  async create(projectId: string, input: MaterialInput): Promise<Material> {
    const result = (await apiCall(`/api/projects/${projectId}/materials`, {
      method: "POST",
      body: JSON.stringify(input),
    })) as { material: Material }
    return result.material
  },

  async update(
    projectId: string,
    materialId: string,
    input: Partial<MaterialInput> & { baseUpdatedAt?: string }
  ): Promise<Material> {
    const result = (await apiCall(`/api/projects/${projectId}/materials/${materialId}`, {
      method: "PUT",
      body: JSON.stringify(input),
    })) as { material: Material }
    return result.material
  },

  async remove(projectId: string, materialId: string): Promise<void> {
    await apiCall(`/api/projects/${projectId}/materials/${materialId}`, { method: "DELETE" })
  },
}
