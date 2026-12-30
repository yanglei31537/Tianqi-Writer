import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, Link } from "@tanstack/react-router"
import { ChevronLeft, Plus } from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import { toast } from "sonner"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { ApiError } from "@/lib/api"
import { type Material, materialsApi } from "@/lib/api/materials"
import { cn } from "@/lib/utils"

export const Route = createFileRoute("/projects/$projectId/materials")({
  component: MaterialsPage,
})

const TAG_SEPARATOR_PATTERN = /[、，,\s]+/

interface Draft {
  content: string
  source: string
  tags: string
  title: string
}

const EMPTY_DRAFT: Draft = { title: "", tags: "", source: "", content: "" }

function toDraft(material: Material): Draft {
  return {
    title: material.title,
    tags: material.tags.join("、"),
    source: material.source ?? "",
    content: material.content,
  }
}

function parseTags(input: string): string[] {
  return [...new Set(input.split(TAG_SEPARATOR_PATTERN).map((tag) => tag.trim()))].filter(Boolean)
}

function matches(material: Material, keyword: string): boolean {
  const needle = keyword.trim().toLowerCase()
  return (
    !needle ||
    [material.title, material.content, material.source ?? "", ...material.tags].some((field) =>
      field.toLowerCase().includes(needle)
    )
  )
}

function MaterialsPage() {
  const { projectId } = Route.useParams()
  const queryClient = useQueryClient()
  const queryKey = useMemo(() => ["materials", projectId], [projectId])
  /** "new" while writing a material that is not saved yet. */
  const [selectedId, setSelectedId] = useState<string | "new" | null>(null)
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT)
  const [keyword, setKeyword] = useState("")

  const { data: materials = [], isLoading } = useQuery({
    queryKey,
    queryFn: async () => await materialsApi.list(projectId),
  })
  const selected = materials.find((material) => material.id === selectedId) ?? null

  // Open the first material once the list arrives, so the page is never an empty form.
  useEffect(() => {
    if (selectedId === null && materials[0]) {
      setSelectedId(materials[0].id)
      setDraft(toDraft(materials[0]))
    }
  }, [materials, selectedId])

  const open = (material: Material) => {
    setSelectedId(material.id)
    setDraft(toDraft(material))
  }

  const save = useMutation({
    mutationFn: async () => {
      const input = {
        title: draft.title.trim(),
        content: draft.content,
        tags: parseTags(draft.tags),
        source: draft.source.trim() || null,
      }
      return selected
        ? await materialsApi.update(projectId, selected.id, {
            ...input,
            baseUpdatedAt: selected.updatedAt,
          })
        : await materialsApi.create(projectId, input)
    },
    onSuccess: async (material) => {
      await queryClient.invalidateQueries({ queryKey })
      open(material)
      toast.success("已保存")
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === "stale_content") {
        toast.error("这条素材在别处改过了，请刷新后再改。你写的内容还在这里，可以先复制出来。")
        return
      }
      toast.error(error instanceof Error ? error.message : "没有保存成功")
    },
  })

  const remove = useMutation({
    mutationFn: async (id: string) => await materialsApi.remove(projectId, id),
    onSuccess: async () => {
      setSelectedId(null)
      setDraft(EMPTY_DRAFT)
      await queryClient.invalidateQueries({ queryKey })
      toast.success("已删除")
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "没有删掉"),
  })

  const visible = materials.filter((material) => matches(material, keyword))
  const editing = selectedId !== null
  const changed = selected
    ? JSON.stringify(toDraft(selected)) !== JSON.stringify(draft)
    : Boolean(draft.title.trim())

  return (
    <div className="flex h-full min-w-0">
      <aside className="flex w-72 shrink-0 flex-col gap-3 border-r p-4">
        <Link
          className="flex w-fit items-center gap-1 text-primary text-sm"
          params={{ projectId }}
          to="/projects/$projectId/tools"
        >
          <ChevronLeft className="size-4" />
          工具
        </Link>
        <div className="flex items-center justify-between">
          <h1 className="font-bold text-2xl tracking-tight">素材库</h1>
          <Button
            aria-label="新建素材"
            className="h-8 w-8 p-0"
            onClick={() => {
              setSelectedId("new")
              setDraft(EMPTY_DRAFT)
            }}
            size="sm"
            variant="secondary"
          >
            <Plus className="size-4" />
          </Button>
        </div>
        <Input
          aria-label="在素材里找"
          onChange={(event) => setKeyword(event.target.value)}
          placeholder="找标题、内容、标签"
          value={keyword}
        />
        <div className="min-h-0 flex-1 overflow-y-auto">
          {isLoading && <p className="text-muted-foreground text-sm">正在读取…</p>}
          {!isLoading && materials.length === 0 && (
            <p className="text-muted-foreground text-sm leading-6">
              还没有素材。查到的资料、想到的桥段、喜欢的句子都可以放这里，Agent 写作时会来翻。
            </p>
          )}
          {!isLoading && materials.length > 0 && visible.length === 0 && (
            <p className="text-muted-foreground text-sm">没有找到。</p>
          )}
          <ul className="flex flex-col gap-0.5">
            {visible.map((material) => (
              <li key={material.id}>
                <button
                  aria-current={material.id === selectedId ? "true" : undefined}
                  className={cn(
                    "flex w-full flex-col gap-0.5 rounded-xl px-3 py-2 text-left hover:bg-muted",
                    material.id === selectedId && "bg-muted"
                  )}
                  onClick={() => open(material)}
                  type="button"
                >
                  <span className="truncate font-medium text-sm">{material.title}</span>
                  <span className="truncate text-muted-foreground text-xs">
                    {material.tags.length > 0 ? material.tags.join(" · ") : "没有标签"}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      </aside>

      <main className="min-w-0 flex-1 overflow-y-auto">
        {editing ? (
          <form
            className="mx-auto flex max-w-3xl flex-col gap-4 px-8 py-8"
            onSubmit={(event) => {
              event.preventDefault()
              if (draft.title.trim()) {
                save.mutate()
              }
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="material-title">标题</Label>
              <Input
                id="material-title"
                onChange={(event) => setDraft({ ...draft, title: event.target.value })}
                placeholder="例如：八十年代验潮站的日常"
                value={draft.title}
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="material-tags">标签</Label>
                <Input
                  id="material-tags"
                  onChange={(event) => setDraft({ ...draft, tags: event.target.value })}
                  placeholder="用顿号隔开，例如：年代、海边"
                  value={draft.tags}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="material-source">来源</Label>
                <Input
                  id="material-source"
                  onChange={(event) => setDraft({ ...draft, source: event.target.value })}
                  placeholder="可不填。书名、网址、谁说的"
                  value={draft.source}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="material-content">内容</Label>
              <Textarea
                className="min-h-[22rem] text-[15px] leading-7"
                id="material-content"
                onChange={(event) => setDraft({ ...draft, content: event.target.value })}
                placeholder="把素材贴在这里"
                value={draft.content}
              />
            </div>
            <div className="flex items-center gap-2">
              <Button disabled={!(changed && draft.title.trim()) || save.isPending} type="submit">
                {save.isPending ? "正在保存…" : "保存"}
              </Button>
              {selected && (
                <ConfirmDialog
                  cancelText="取消"
                  confirmText="删除"
                  description={`“${selected.title}”会被删掉，不能恢复。`}
                  onConfirm={() => remove.mutate(selected.id)}
                  title="删掉这条素材？"
                  variant="destructive"
                >
                  <Button disabled={remove.isPending} type="button" variant="ghost">
                    删除
                  </Button>
                </ConfirmDialog>
              )}
              {changed && <span className="text-muted-foreground text-xs">有没保存的修改</span>}
            </div>
          </form>
        ) : (
          <div className="flex h-full items-center justify-center p-8 text-muted-foreground text-sm">
            {isLoading ? "正在读取…" : "点左上角的 + 新建一条素材。"}
          </div>
        )}
      </main>
    </div>
  )
}
