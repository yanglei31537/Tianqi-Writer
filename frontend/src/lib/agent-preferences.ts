import { useQuery } from "@tanstack/react-query"
import { useState } from "react"
import { toast } from "sonner"
import { agentToolsApi } from "@/lib/api/agent-tools"

export const MAX_PINNED_SKILLS = 8

export interface AgentPreferences {
  autoSkills: boolean
  deepThinking: boolean
  skillIds: string[]
  webSearch: boolean
}

const defaults: AgentPreferences = {
  autoSkills: true,
  deepThinking: true,
  skillIds: [],
  webSearch: true,
}

function readPreferences(key: string): AgentPreferences {
  try {
    const raw = window.localStorage.getItem(key)
    const parsed: Partial<AgentPreferences> = raw ? JSON.parse(raw) : {}
    const ids = Array.isArray(parsed.skillIds)
      ? parsed.skillIds.filter((id) => typeof id === "string" && id.trim())
      : []
    return {
      autoSkills: parsed.autoSkills !== false,
      deepThinking: parsed.deepThinking !== false,
      skillIds: [...new Set(ids)].slice(0, MAX_PINNED_SKILLS),
      webSearch: parsed.webSearch !== false,
    }
  } catch {
    return defaults
  }
}

// ChatView is keyed by project. Write synchronously so navigating straight to
// the writing sidebar after a click restores the same pins and switches.
export function useAgentPreferences(projectId?: string) {
  const key = `openwrite:agent-preferences:${projectId ?? "global"}`
  const [stored, setStored] = useState(() => readPreferences(key))
  const catalog = useQuery({
    queryKey: ["agent-skills", projectId ?? null, "library"],
    queryFn: () => agentToolsApi.listSkills(projectId, true),
    refetchOnMount: "always",
  })
  const skills = catalog.data
  const skillIds = skills
    ? stored.skillIds.filter((id) =>
        skills.some((skill) => skill.id === id && skill.isEnabled !== false)
      )
    : stored.skillIds
  const preferences = { ...stored, skillIds }

  function updatePreferences(patch: Partial<AgentPreferences>) {
    const next = { ...preferences, ...patch }
    setStored(next)
    try {
      window.localStorage.setItem(key, JSON.stringify(next))
    } catch {
      toast.warning("无法保存偏好，本次设置仅在当前页面有效。")
    }
  }

  return { preferences, updatePreferences, catalog }
}

export type AgentPreferenceControls = ReturnType<typeof useAgentPreferences>
