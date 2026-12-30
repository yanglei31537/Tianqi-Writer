import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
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
import { Textarea } from "@/components/ui/textarea"
import { ApiError } from "@/lib/api"
import { type OutlineProposal, outlineTemplatesApi } from "@/lib/api/outline-templates"
import { countChapters, createOutlinedChapters, saveOutlineDocument } from "@/lib/outline-adopt"
import { cn } from "@/lib/utils"

interface OutlineTemplateDialogProps {
  onOpenChange: (open: boolean) => void
  open: boolean
  projectId: string
}

export function OutlineTemplateDialog({
  onOpenChange,
  open,
  projectId,
}: OutlineTemplateDialogProps) {
  const queryClient = useQueryClient()
  const [templateId, setTemplateId] = useState<string | null>(null)
  const [premise, setPremise] = useState("")
  const [instruction, setInstruction] = useState("")
  const [proposals, setProposals] = useState<OutlineProposal[] | null>(null)
  const [alsoChapters, setAlsoChapters] = useState(false)
  const [progress, setProgress] = useState(0)
  const [needsProvider, setNeedsProvider] = useState(false)

  const { data: templates = [], isLoading } = useQuery({
    queryKey: ["outline-templates"],
    queryFn: async () => await outlineTemplatesApi.list(),
    enabled: open,
  })
  const template = templates.find((item) => item.id === templateId) ?? null

  const propose = useMutation({
    mutationFn: async () =>
      await outlineTemplatesApi.propose(projectId, {
        templateId: templateId as string,
        premise: premise.trim() || undefined,
        instruction: instruction.trim() || undefined,
      }),
    onMutate: () => setNeedsProvider(false),
    onSuccess: setProposals,
    onError: (error) => {
      setNeedsProvider(error instanceof ApiError && error.code === "no_provider")
      toast.error(error instanceof Error ? error.message : "大纲没有生成出来，请重试")
    },
  })

  const adopt = useMutation({
    mutationFn: async () => {
      if (!(proposals && template)) {
        throw new Error("还没有可以采用的大纲")
      }
      await saveOutlineDocument(projectId, template.name, proposals)
      return alsoChapters ? await createOutlinedChapters(projectId, proposals, setProgress) : 0
    },
    onSuccess: async (created) => {
      await Promise.all(
        ["project-documents", "chapters", "project"].map((key) =>
          queryClient.invalidateQueries({ queryKey: [key, projectId] })
        )
      )
      toast.success("大纲已存进小说资料", {
        description: created > 0 ? `同时建好了 ${created} 章，每章带一条细纲。` : undefined,
      })
      setProposals(null)
      setProgress(0)
      onOpenChange(false)
    },
    onError: (error) => {
      setProgress(0)
      toast.error(error instanceof Error ? error.message : "没有存成，请重试")
    },
  })

  const total = proposals ? countChapters(proposals) : 0

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="flex max-h-[88vh] flex-col gap-4 overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>用模板起大纲</DialogTitle>
          <DialogDescription>
            选一种故事结构，AI 按它给你排一份分章大纲。先给你看，你点“采用”才会保存。
          </DialogDescription>
        </DialogHeader>

        {!proposals && (
          <>
            {isLoading && <p className="text-muted-foreground text-sm">正在读取模板…</p>}
            <fieldset className="grid gap-2 sm:grid-cols-2">
              <legend className="sr-only">故事结构</legend>
              {templates.map((item) => (
                <button
                  aria-pressed={item.id === templateId}
                  className={cn(
                    "flex flex-col gap-1 rounded-2xl border p-4 text-left",
                    item.id === templateId && "border-primary bg-ai-soft"
                  )}
                  key={item.id}
                  onClick={() => setTemplateId(item.id)}
                  type="button"
                >
                  <span className="font-medium text-sm">{item.name}</span>
                  <span className="text-muted-foreground text-xs leading-5">
                    {item.description}
                  </span>
                  <span className="text-muted-foreground text-xs leading-5">
                    {item.stages.map((stage) => stage.name).join(" → ")}
                  </span>
                </button>
              ))}
            </fieldset>
            <div className="space-y-1.5">
              <Label htmlFor="outline-premise">这本书讲什么</Label>
              <Textarea
                className="min-h-20"
                id="outline-premise"
                onChange={(event) => setPremise(event.target.value)}
                placeholder="可不填。不填的话，AI 会按这本书已有的资料来排。"
                value={premise}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="outline-instruction">补充要求</Label>
              <Input
                id="outline-instruction"
                onChange={(event) => setInstruction(event.target.value)}
                placeholder="可不填。例如：一共三十章左右，前三章要有钩子"
                value={instruction}
              />
            </div>
            {needsProvider && (
              <p className="text-sm" role="alert">
                还没有连接 AI 服务。{" "}
                <Link className="text-primary underline underline-offset-4" to="/dashboard/ai">
                  去连接
                </Link>
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button onClick={() => onOpenChange(false)} variant="ghost">
                关闭
              </Button>
              <Button disabled={!templateId || propose.isPending} onClick={() => propose.mutate()}>
                {propose.isPending ? "AI 正在排大纲…" : "生成大纲"}
              </Button>
            </div>
          </>
        )}

        {proposals && (
          <>
            <div className="flex flex-col gap-3">
              {proposals.map((proposal) => (
                <section className="rounded-2xl bg-ai-soft p-4" key={proposal.stage}>
                  <h3 className="font-semibold text-ai text-sm">
                    {proposal.stage}
                    {proposal.volumeTitle ? `：${proposal.volumeTitle}` : ""}
                  </h3>
                  <ol className="mt-2 flex flex-col gap-2">
                    {proposal.chapters.map((chapter) => (
                      <li className="text-ai text-sm leading-6" key={chapter.title}>
                        <span className="font-medium">{chapter.title}</span>
                        <span className="block text-xs leading-5">{chapter.summary}</span>
                      </li>
                    ))}
                  </ol>
                </section>
              ))}
            </div>
            <label className="flex items-center gap-2 text-sm" htmlFor="outline-also-chapters">
              <Checkbox
                checked={alsoChapters}
                id="outline-also-chapters"
                onCheckedChange={(checked) => setAlsoChapters(checked === true)}
              />
              顺便把这 {total} 章建好，每章带一条细纲
            </label>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {adopt.isPending && alsoChapters && (
                <span className="mr-auto text-muted-foreground text-xs">
                  正在建章节：{progress} / {total}
                </span>
              )}
              <Button disabled={adopt.isPending} onClick={() => setProposals(null)} variant="ghost">
                不要，重新来
              </Button>
              <Button
                disabled={adopt.isPending || propose.isPending}
                onClick={() => propose.mutate()}
                variant="secondary"
              >
                {propose.isPending ? "正在重排…" : "换一版"}
              </Button>
              <Button disabled={adopt.isPending} onClick={() => adopt.mutate()}>
                {adopt.isPending ? "正在保存…" : "采用，存进小说资料"}
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
