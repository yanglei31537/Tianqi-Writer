/** How much the author wrote: today, the current streak, and the last few weeks. */
import { apiCall } from "./base"

export interface WritingStats {
  dailyGoalWords: number
  days: Array<{ date: string; words: number }>
  streakDays: number
  today: { minutes: number; words: number }
}

export const writingStatsApi = {
  async get(days = 30, projectId?: string): Promise<WritingStats> {
    const query = new URLSearchParams({ days: String(days) })
    if (projectId) {
      query.set("projectId", projectId)
    }
    return (await apiCall(`/api/stats/writing?${query}`)) as WritingStats
  },

  async setGoal(dailyGoalWords: number): Promise<void> {
    await apiCall("/api/stats/writing/goal", {
      method: "PUT",
      body: JSON.stringify({ dailyGoalWords }),
    })
  },
}
