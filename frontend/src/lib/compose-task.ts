import { ApiError } from "@/lib/api"
import {
  type ComposeAction,
  type ComposeContextItem,
  type ComposeEvent,
  type ComposeLength,
  composeApi,
} from "@/lib/api/compose"
import { type ComposeAnchor, needsSelection } from "@/lib/compose-context"
import { createTaskStore } from "@/lib/task-store"

export interface ComposeInput {
  action: ComposeAction
  anchor: ComposeAnchor
  beatId?: string
  instruction: string
  label: string
}

interface ComposeSettings {
  length: ComposeLength
  model: { model: string; providerId: string } | null
  variantCount: 1 | 2 | 3
}

interface Run extends ComposeInput {
  active: number
  context: ComposeContextItem[]
  controller: AbortController
  problem?: { message: string; needsProvider: boolean }
  settings: ComposeSettings
  status: "streaming" | "done" | "stopped" | "failed"
  texts: string[]
}

const drafts = createTaskStore<Run | null>(null)

export function composeTask(projectId: string, chapterId: string) {
  return drafts.forKey(JSON.stringify([projectId, chapterId]))
}

export function isComposingBook(projectId: string) {
  return drafts.some((run, key) => run?.status === "streaming" && JSON.parse(key)[0] === projectId)
}

function receive(run: Run, event: ComposeEvent): Run {
  if (event.type === "context") {
    return { ...run, context: event.items }
  }
  if (event.type === "delta") {
    const texts = [...run.texts]
    texts[event.variant] = `${texts[event.variant] ?? ""}${event.text}`
    return { ...run, texts }
  }
  if (event.type === "done") {
    const finished = event.variants.map((variant) => variant.text)
    const texts = finished.some((text) => text.trim()) ? finished : run.texts
    return { ...run, status: "done", texts, active: texts[run.active] ? run.active : 0 }
  }
  return run
}

export async function startCompose(
  projectId: string,
  chapterId: string,
  input: ComposeInput,
  settings: ComposeSettings
) {
  const task = composeTask(projectId, chapterId)
  if (task.getSnapshot()?.status === "streaming") {
    return
  }
  const controller = new AbortController()
  task.set({
    ...input,
    settings,
    controller,
    active: 0,
    context: [],
    status: "streaming",
    texts: Array.from({ length: settings.variantCount }, () => ""),
  })

  // A stopped or replaced request can still deliver buffered events or a late rejection.
  function update(change: (run: Run) => Run) {
    task.update((run) =>
      run?.controller === controller && run.status === "streaming" ? change(run) : run
    )
  }
  try {
    await composeApi.stream(
      {
        projectId,
        chapterId,
        action: input.action,
        before: input.anchor.before,
        after: input.anchor.after || undefined,
        selection: needsSelection(input.action) ? input.anchor.selection : undefined,
        beatId: input.beatId,
        instruction: input.instruction.trim() || undefined,
        length: settings.length,
        variants: settings.variantCount,
        model: settings.model?.model,
        providerId: settings.model?.providerId,
      },
      (event) => update((run) => receive(run, event)),
      controller.signal
    )
  } catch (error) {
    update((run) => ({
      ...run,
      status: "failed",
      texts: [],
      problem: {
        message: error instanceof Error ? error.message : "AI 没有写完，请重试",
        needsProvider: error instanceof ApiError && error.code === "no_provider",
      },
    }))
  }
}

export function stopCompose(task: ReturnType<typeof composeTask>, controller: AbortController) {
  const run = task.getSnapshot()
  if (run?.controller !== controller || run.status !== "streaming") {
    return
  }
  // Only an explicit stop allows the author to keep a partial draft.
  task.set(run.texts.some((text) => text.trim()) ? { ...run, status: "stopped" } : null)
  controller.abort()
}
