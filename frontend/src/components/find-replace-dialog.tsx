import { useMutation } from "@tanstack/react-query"
import { useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { type SearchOptions, type SearchResult, searchReplaceApi } from "@/lib/api/search-replace"
import { chapterLabel } from "@/lib/chapter-label"
import { cn } from "@/lib/utils"

interface FindReplaceDialogProps {
  /** The chapter open in the editor; "this chapter" is offered only when there is one. */
  chapterId: string | null
  onOpenChange: (open: boolean) => void
  /** Called with the ids of the chapters that changed so open editors can reload. */
  onReplaced: (chapterIds: string[]) => void
  open: boolean
  projectId: string
  /** Replacing rewrites saved chapters, so it waits until the latest typing is saved. */
  unsaved: boolean
}

export function FindReplaceDialog({
  chapterId,
  onOpenChange,
  onReplaced,
  open,
  projectId,
  unsaved,
}: FindReplaceDialogProps) {
  const [query, setQuery] = useState("")
  const [replacement, setReplacement] = useState("")
  const [wholeBook, setWholeBook] = useState(true)
  const [matchCase, setMatchCase] = useState(false)
  const [found, setFound] = useState<SearchResult | null>(null)
  const [confirming, setConfirming] = useState(false)

  const scope = wholeBook || !chapterId ? "project" : "chapter"
  const options: SearchOptions = {
    query,
    scope,
    matchCase,
    ...(scope === "chapter" && chapterId ? { chapterId } : {}),
  }

  // Any change to what is being searched makes the listed results out of date.
  const edit =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      set(value)
      setFound(null)
      setConfirming(false)
    }

  const search = useMutation({
    mutationFn: async () => await searchReplaceApi.search(projectId, options),
    onSuccess: setFound,
    onError: (error) => toast.error(error instanceof Error ? error.message : "没有查成，请重试"),
  })

  const replace = useMutation({
    mutationFn: async () => await searchReplaceApi.replace(projectId, { ...options, replacement }),
    onSuccess: (result) => {
      setFound(null)
      setConfirming(false)
      onReplaced(result.chapters.map((chapter) => chapter.chapterId))
      toast.success(`已替换 ${result.replaced} 处`, {
        description: `改动了 ${result.chapters.length} 章，每章替换前都存了一版，可以在“历史版本”里恢复。`,
      })
    },
    onError: (error) => {
      setConfirming(false)
      toast.error(error instanceof Error ? error.message : "没有替换成功，正文没有改动")
    },
  })

  const total = found?.total ?? 0

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="flex max-h-[86vh] flex-col gap-4 sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>查找和替换</DialogTitle>
          <DialogDescription>
            改人名、地名时最有用。替换前每一章都会先存一版，改错了可以恢复。
          </DialogDescription>
        </DialogHeader>

        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            if (query) {
              search.mutate()
            }
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="find-query">查找</Label>
              <Input
                autoFocus
                id="find-query"
                onChange={(event) => edit(setQuery)(event.target.value)}
                placeholder="要找的文字"
                value={query}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="find-replacement">替换成</Label>
              <Input
                id="find-replacement"
                onChange={(event) => edit(setReplacement)(event.target.value)}
                placeholder="留空就是删掉"
                value={replacement}
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-sm">
            <fieldset className="flex rounded-full bg-muted p-0.5">
              <legend className="sr-only">范围</legend>
              {[
                { whole: true, name: "全书" },
                { whole: false, name: "只在这一章" },
              ].map((item) => (
                <button
                  aria-pressed={wholeBook === item.whole}
                  className={cn(
                    "h-7 rounded-full px-3 text-xs disabled:opacity-40",
                    wholeBook === item.whole && "bg-background font-medium shadow-sm"
                  )}
                  disabled={!(item.whole || chapterId)}
                  key={item.name}
                  onClick={() => edit(setWholeBook)(item.whole)}
                  type="button"
                >
                  {item.name}
                </button>
              ))}
            </fieldset>
            <label className="flex items-center gap-2" htmlFor="find-match-case">
              <Checkbox
                checked={matchCase}
                id="find-match-case"
                onCheckedChange={(checked) => edit(setMatchCase)(checked === true)}
              />
              区分大小写
            </label>
            <Button
              className="ml-auto"
              disabled={!query || search.isPending}
              size="sm"
              type="submit"
            >
              {search.isPending ? "正在找…" : "查找"}
            </Button>
          </div>
        </form>

        {found && (
          <div className="flex min-h-0 flex-1 flex-col gap-3">
            <p className="text-sm" role="status">
              {total === 0 ? "没有找到。" : `找到 ${total} 处，在 ${found.chapters.length} 章里。`}
            </p>
            {total > 0 && (
              <ul className="min-h-0 flex-1 overflow-y-auto rounded-2xl bg-muted px-4">
                {found.chapters.map((chapter, index) => (
                  <li className={cn("py-3", index > 0 && "border-t")} key={chapter.chapterId}>
                    <p className="font-medium text-sm">
                      {chapterLabel(chapter.order, chapter.title)}
                      <span className="ml-2 font-normal text-muted-foreground text-xs">
                        {chapter.count} 处
                      </span>
                    </p>
                    {chapter.samples.map((sample, sampleIndex) => (
                      <p
                        className="mt-1 text-muted-foreground text-xs leading-5"
                        // biome-ignore lint/suspicious/noArrayIndexKey: samples are a fixed, ordered excerpt list.
                        key={sampleIndex}
                      >
                        …{sample.before}
                        <mark className="rounded bg-ai-soft px-0.5 text-foreground">
                          {sample.match}
                        </mark>
                        {sample.after}…
                      </p>
                    ))}
                  </li>
                ))}
              </ul>
            )}
            {total > 0 && (
              <div className="flex flex-wrap items-center justify-end gap-3">
                {unsaved && (
                  <span className="mr-auto text-muted-foreground text-xs">
                    正在保存你刚写的内容，保存完就可以替换。
                  </span>
                )}
                {confirming ? (
                  <>
                    <span className="mr-auto text-sm">
                      把 {total} 处“{query}”{replacement ? `换成“${replacement}”` : "删掉"}？
                    </span>
                    <Button onClick={() => setConfirming(false)} size="sm" variant="ghost">
                      先不换
                    </Button>
                    <Button
                      disabled={replace.isPending || unsaved}
                      onClick={() => replace.mutate()}
                      size="sm"
                      variant="destructive"
                    >
                      {replace.isPending ? "正在替换…" : "确定替换"}
                    </Button>
                  </>
                ) : (
                  <Button
                    disabled={unsaved}
                    onClick={() => setConfirming(true)}
                    size="sm"
                    variant="secondary"
                  >
                    全部替换
                  </Button>
                )}
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
