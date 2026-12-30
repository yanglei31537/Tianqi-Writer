export const AUTO_STORY_MIN_WORDS = 2500
export const AUTO_STORY_GROWTH_WORDS = 2000
export const AUTO_STORY_IDLE_MS = 120_000

export interface StoryAnalysisCheckpoint {
  wordCount?: number
}

export function shouldScheduleStoryAnalysis(
  nextWordCount: number,
  checkpoint: StoryAnalysisCheckpoint
): boolean {
  const previousWordCount = checkpoint.wordCount ?? 0
  return (
    nextWordCount >= AUTO_STORY_MIN_WORDS &&
    nextWordCount - previousWordCount >= AUTO_STORY_GROWTH_WORDS
  )
}
