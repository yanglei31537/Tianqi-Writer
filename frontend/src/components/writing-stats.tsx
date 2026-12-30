import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { writingStatsApi } from "@/lib/api/writing-stats"
import { cn } from "@/lib/utils"

const DAYS = 30

function shortDate(date: string): string {
  const [, month, day] = date.split("-")
  return `${Number(month)} 月 ${Number(day)} 日`
}

/** Today's words against the daily goal, the streak, and a month of daily totals. */
export function WritingStats() {
  const queryClient = useQueryClient()
  const [goalDraft, setGoalDraft] = useState<string | null>(null)
  const { data: stats, isError } = useQuery({
    queryKey: ["writing-stats", DAYS],
    queryFn: async () => await writingStatsApi.get(DAYS),
  })

  const saveGoal = useMutation({
    mutationFn: async (nextGoal: number) => await writingStatsApi.setGoal(nextGoal),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["writing-stats"] })
      setGoalDraft(null)
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "目标没有保存成功"),
  })

  if (isError || !stats) {
    // The shelf is still useful without the numbers; stay out of the way.
    return null
  }

  const goal = stats.dailyGoalWords
  const reached = goal > 0 && stats.today.words >= goal
  const peak = Math.max(goal, ...stats.days.map((day) => day.words), 1)
  const submitGoal = () => {
    const value = Number(goalDraft)
    if (goalDraft?.trim() && Number.isSafeInteger(value) && value >= 0) {
      saveGoal.mutate(value)
    }
  }

  return (
    <section
      aria-label="写作统计"
      className="mt-6 flex flex-wrap items-center gap-x-8 gap-y-4 border-y py-5 sm:mt-8 lg:gap-x-12"
    >
      <div className="flex max-w-full items-center gap-4">
        <svg
          aria-hidden="true"
          className="hidden size-12 shrink-0 -rotate-90 sm:block"
          fill="none"
          strokeWidth="4.5"
          viewBox="0 0 48 48"
        >
          <circle className="stroke-muted" cx="24" cy="24" r="21" />
          {goal > 0 && stats.today.words > 0 && (
            <circle
              className="stroke-primary"
              cx="24"
              cy="24"
              pathLength="100"
              r="21"
              strokeDasharray={`${Math.min((stats.today.words / goal) * 100, 100)} 100`}
              strokeLinecap="round"
            />
          )}
        </svg>
        <div>
          <p className="text-muted-foreground text-xs">今天写了</p>
          <p className="font-semibold text-2xl tabular-nums tracking-tight">
            {stats.today.words.toLocaleString()}
            <span className="ml-1 font-normal text-muted-foreground text-sm">字</span>
          </p>
          {goalDraft === null ? (
            <button
              className="mt-1 text-ai text-xs hover:underline"
              onClick={() => setGoalDraft(String(goal))}
              type="button"
            >
              {reached ? "今天的目标达到了" : `目标 ${goal.toLocaleString()} 字`} · 改目标
            </button>
          ) : (
            <form
              className="mt-1 flex flex-wrap items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault()
                submitGoal()
              }}
            >
              <Input
                aria-label="每天的目标字数"
                autoFocus
                className="h-8 w-28 bg-background text-sm"
                inputMode="numeric"
                min={0}
                onChange={(event) => setGoalDraft(event.target.value)}
                required
                step="1"
                type="number"
                value={goalDraft}
              />
              <Button className="h-8" disabled={saveGoal.isPending} size="sm" type="submit">
                保存
              </Button>
              <Button
                className="h-8"
                onClick={() => setGoalDraft(null)}
                size="sm"
                type="button"
                variant="ghost"
              >
                取消
              </Button>
            </form>
          )}
        </div>
      </div>
      <div>
        <p className="text-muted-foreground text-xs">连续写作</p>
        <p className="font-semibold text-2xl tabular-nums tracking-tight">
          {stats.streakDays}
          <span className="ml-1 font-normal text-muted-foreground text-sm">天</span>
        </p>
        <p className="mt-1 text-muted-foreground text-xs">今天用时 {stats.today.minutes} 分钟</p>
      </div>
      <div className="min-w-[min(100%,13rem)] max-w-full flex-1 sm:ml-auto sm:max-w-96">
        <p className="text-muted-foreground text-xs">最近 {DAYS} 天</p>
        <ol
          aria-label={`最近 ${DAYS} 天每天写的字数`}
          className="mt-2 flex h-10 items-end gap-[3px]"
        >
          {stats.days.map((day) => (
            <li
              className={cn(
                "min-h-[3px] flex-1 rounded-full",
                day.words >= goal && goal > 0 ? "bg-primary" : "bg-primary/35",
                day.words === 0 && "bg-border"
              )}
              key={day.date}
              style={{ height: `${Math.round((day.words / peak) * 100)}%` }}
              title={`${shortDate(day.date)}：${day.words.toLocaleString()} 字`}
            >
              <span className="sr-only">
                {shortDate(day.date)}：{day.words.toLocaleString()} 字
              </span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  )
}
