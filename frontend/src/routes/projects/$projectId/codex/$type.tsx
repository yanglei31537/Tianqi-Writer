import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, Link } from "@tanstack/react-router"
import { FileText, MapPin, Pencil, Plus, Scroll, Search, Trash2, Users } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"
import { CodexEntryDialog, type CodexEntryValues } from "@/components/codex-entry-dialog"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { api } from "@/lib/api"

export const Route = createFileRoute("/projects/$projectId/codex/$type")({
  component: CodexTypeInterface,
})

// A codex entry, normalized across the four underlying entities so a single
// view can render any of them.
interface CodexEntry {
  aliases?: string[]
  description: string
  id: string
  label: string
  order?: number
}

interface CodexConfig {
  description: string
  icon: typeof Users
  nameLabel: string
  nounLabel: string
  title: string
}

interface CodexBinding {
  create: (values: CodexEntryValues, currentCount: number) => Promise<unknown>
  list: () => Promise<CodexEntry[]>
  remove: (id: string) => Promise<unknown>
  update: (id: string, values: CodexEntryValues) => Promise<unknown>
}

const CODEX_CONFIG: Record<string, CodexConfig> = {
  characters: {
    title: "角色",
    description: "记下人物的来历、性格和想要的东西。",
    icon: Users,
    nounLabel: "角色",
    nameLabel: "名称",
  },
  locations: {
    title: "地点",
    description: "记下故事发生在哪儿，那里有什么特别之处。",
    icon: MapPin,
    nounLabel: "地点",
    nameLabel: "名称",
  },
  lore: {
    title: "世界观",
    description: "记下这个世界的历史、规则和习俗。",
    icon: Scroll,
    nounLabel: "世界观条目",
    nameLabel: "名称",
  },
  plot: {
    title: "情节线",
    description: "理清每条线索的起点、转折和结局。",
    icon: FileText,
    nounLabel: "情节线",
    nameLabel: "标题",
  },
}

const FALLBACK_CONFIG: CodexConfig = {
  title: "设定集",
  description: "管理作品中的故事元素",
  icon: FileText,
  nounLabel: "条目",
  nameLabel: "名称",
}

// Maps the generic codex form onto the right API client for the active type.
function getBinding(type: string, projectId: string): CodexBinding | null {
  switch (type) {
    case "characters":
      return {
        list: async () =>
          (await api.characters.list(projectId)).map((c) => ({
            id: c.id,
            label: c.name,
            description: c.description ?? "",
            aliases: c.aliases ?? [],
          })),
        create: (values) => api.characters.create(projectId, values),
        update: (id, values) => api.characters.update(projectId, id, values),
        remove: (id) => api.characters.delete(projectId, id),
      }
    case "locations":
      return {
        list: async () =>
          (await api.locations.list(projectId)).map((l) => ({
            id: l.id,
            label: l.name,
            description: l.description ?? "",
            aliases: l.aliases ?? [],
          })),
        create: (values) => api.locations.create(projectId, values),
        update: (id, values) => api.locations.update(projectId, id, values),
        remove: (id) => api.locations.delete(projectId, id),
      }
    case "lore":
      return {
        list: async () =>
          (await api.lore.list(projectId)).map((l) => ({
            id: l.id,
            label: l.name,
            description: l.description ?? "",
            aliases: l.aliases ?? [],
          })),
        create: (values) => api.lore.create(projectId, values),
        update: (id, values) => api.lore.update(projectId, id, values),
        remove: (id) => api.lore.delete(projectId, id),
      }
    case "plot":
      return {
        list: async () =>
          (await api.plot.list(projectId)).map((p) => ({
            id: p.id,
            label: p.title,
            order: p.order,
            description: p.description ?? "",
          })),
        create: (values, currentCount) =>
          api.plot.create(projectId, {
            title: values.name,
            description: values.description,
            order: currentCount + 1,
          }),
        update: (id, values) =>
          api.plot.update(projectId, id, {
            title: values.name,
            description: values.description,
          }),
        remove: (id) => api.plot.delete(projectId, id),
      }
    default:
      return null
  }
}

function CodexTypeInterface() {
  const { type, projectId } = Route.useParams()
  return <CodexEntries key={`${projectId}:${type}`} projectId={projectId} type={type} />
}

function CodexEntries({ projectId, type }: { projectId: string; type: string }) {
  const queryClient = useQueryClient()
  const [search, setSearch] = useState("")

  const config = Object.hasOwn(CODEX_CONFIG, type) ? CODEX_CONFIG[type] : FALLBACK_CONFIG
  const IconComponent = config.icon
  const binding = getBinding(type, projectId)

  const [dialogOpen, setDialogOpen] = useState(false)
  const [editingEntry, setEditingEntry] = useState<CodexEntry | null>(null)
  const [deletingEntry, setDeletingEntry] = useState<CodexEntry | null>(null)

  const queryKey = ["codex", type, projectId]

  const {
    data: entries = [],
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey,
    queryFn: () => (binding ? binding.list() : Promise.resolve([])),
    enabled: Boolean(binding),
  })

  const invalidate = () => {
    for (const key of [
      queryKey,
      [type, projectId],
      ["mentions", projectId],
      ["beats", projectId],
    ]) {
      queryClient.invalidateQueries({ queryKey: key })
    }
  }

  const createMutation = useMutation({
    mutationFn: (values: CodexEntryValues) => {
      if (!binding) {
        throw new Error("未知的设定类型")
      }
      return binding.create(
        values,
        entries.reduce((last, entry) => Math.max(last, entry.order ?? 0), 0)
      )
    },
    onSuccess: () => {
      invalidate()
      toast.success(`${config.nounLabel}已添加`)
      setSearch("")
      setDialogOpen(false)
    },
    onError: (error) => toast.error(`添加${config.nounLabel}失败：${error.message}`),
  })

  const updateMutation = useMutation({
    mutationFn: ({ id, values }: { id: string; values: CodexEntryValues }) => {
      if (!binding) {
        throw new Error("未知的设定类型")
      }
      return binding.update(id, values)
    },
    onSuccess: () => {
      invalidate()
      toast.success(`${config.nounLabel}已更新`)
      setDialogOpen(false)
      setEditingEntry(null)
    },
    onError: (error) => toast.error(`更新${config.nounLabel}失败：${error.message}`),
  })

  const deleteMutation = useMutation({
    mutationFn: (id: string) => {
      if (!binding) {
        throw new Error("未知的设定类型")
      }
      return binding.remove(id)
    },
    onSuccess: () => {
      invalidate()
      toast.success(`${config.nounLabel}已删除`)
      setDeletingEntry(null)
    },
    onError: (error) => toast.error(`删除${config.nounLabel}失败：${error.message}`),
  })

  const handleSubmit = (values: CodexEntryValues) => {
    if (editingEntry) {
      updateMutation.mutate({ id: editingEntry.id, values })
    } else {
      createMutation.mutate(values)
    }
  }

  const query = search.trim().toLowerCase()
  const visible = query
    ? entries.filter((entry) =>
        [entry.label, entry.description, ...(entry.aliases ?? [])].some((value) =>
          value.toLowerCase().includes(query)
        )
      )
    : entries

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-4xl space-y-6 px-4 py-6 sm:px-8 sm:py-10">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-bold text-3xl tracking-tight">设定</h1>
            <p className="mt-1 text-muted-foreground">{config.description}</p>
          </div>
          {binding && (
            <Button onClick={() => setDialogOpen(true)} type="button">
              <Plus />
              添加{config.nounLabel}
            </Button>
          )}
        </header>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <nav
            aria-label="设定分类"
            className="flex max-w-full flex-wrap gap-1 rounded-2xl bg-muted p-1"
          >
            {Object.entries(CODEX_CONFIG).map(([key, { icon: Icon, title }]) => (
              <Link
                aria-current={key === type ? "page" : undefined}
                className="flex items-center gap-1.5 rounded-xl px-3 py-1.5 font-medium text-muted-foreground text-sm hover:text-foreground aria-[current=page]:bg-background aria-[current=page]:text-foreground aria-[current=page]:shadow-sm"
                key={key}
                params={{ projectId, type: key }}
                to="/projects/$projectId/codex/$type"
              >
                <Icon className="size-4" />
                {title}
              </Link>
            ))}
          </nav>
          {binding && (
            <div className="relative w-full max-w-64">
              <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground" />
              <Input
                aria-label="搜索当前分类"
                className="rounded-full border-0 bg-muted pl-9 shadow-none"
                onChange={(e) => setSearch(e.target.value)}
                placeholder={type === "plot" ? "搜索标题、描述" : "搜索名称、别名、描述"}
                type="search"
                value={search}
              />
            </div>
          )}
        </div>
        {isLoading && <Skeleton className="h-24 w-full rounded-2xl" />}
        {isError && (
          <div className="text-center text-sm">
            读取设定失败{" "}
            <Button onClick={() => refetch()} variant="ghost">
              重试
            </Button>
          </div>
        )}
        {!(isLoading || isError) && visible.length === 0 && (
          <div className="rounded-3xl bg-muted/70 px-4 py-14 text-center">
            <IconComponent className="mx-auto mb-3 size-8 text-primary" />
            <p className="font-semibold text-lg">
              {emptyTitle(Boolean(binding), query, config.title)}
            </p>
            {query && (
              <Button className="mt-2 text-primary" onClick={() => setSearch("")} variant="ghost">
                清除搜索
              </Button>
            )}
          </div>
        )}
        <div className="divide-y divide-border/70">
          {visible.map((entry) => (
            <EntryRow
              entry={entry}
              key={entry.id}
              onDelete={() => setDeletingEntry(entry)}
              onEdit={() => {
                setEditingEntry(entry)
                setDialogOpen(true)
              }}
            />
          ))}
        </div>
      </div>

      {binding && (
        <CodexEntryDialog
          initialAliases={editingEntry?.aliases}
          initialDescription={editingEntry?.description ?? ""}
          initialName={editingEntry?.label ?? ""}
          isSaving={createMutation.isPending || updateMutation.isPending}
          key={editingEntry?.id ?? "new"}
          mode={editingEntry ? "edit" : "create"}
          nameLabel={config.nameLabel}
          nounLabel={config.nounLabel}
          onOpenChange={(open) => {
            setDialogOpen(open)
            if (!open) {
              setEditingEntry(null)
            }
          }}
          onSubmit={handleSubmit}
          open={dialogOpen}
          showAliases={type !== "plot"}
        />
      )}

      <AlertDialog
        onOpenChange={(open) => !open && setDeletingEntry(null)}
        open={Boolean(deletingEntry)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除{config.nounLabel}</AlertDialogTitle>
            <AlertDialogDescription className="max-h-[40vh] overflow-y-auto [overflow-wrap:anywhere]">
              确定要删除 <strong>{deletingEntry?.label}</strong> 吗？此操作无法撤销。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteMutation.isPending}>取消</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={deleteMutation.isPending}
              onClick={() => deletingEntry && deleteMutation.mutate(deletingEntry.id)}
            >
              {deleteMutation.isPending ? "删除中…" : "删除"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

function emptyTitle(valid: boolean, query: string, title: string) {
  if (!valid) {
    return "请在上方选择一个分类"
  }
  return query ? "没有匹配的设定" : `还没有${title}`
}

function EntryRow({
  entry,
  onEdit,
  onDelete,
}: {
  entry: CodexEntry
  onEdit: () => void
  onDelete: () => void
}) {
  const [expanded, setExpanded] = useState(false)
  const long = entry.description.length > 150 || entry.description.split("\n").length > 3
  return (
    <article className="flex items-start gap-3 py-5 first:pt-1">
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <h2 className="font-semibold text-lg">
          <button className="text-left hover:text-primary" onClick={onEdit} type="button">
            {entry.label}
          </button>
        </h2>
        {Boolean(entry.aliases?.length) && (
          <p className="mt-0.5 text-muted-foreground text-sm">又名 {entry.aliases?.join("、")}</p>
        )}
        <p
          className={`mt-2 whitespace-pre-wrap text-sm leading-6 ${long && !expanded ? "line-clamp-3" : ""}`}
        >
          {entry.description || "暂无描述"}
        </p>
        {long && (
          <button
            aria-expanded={expanded}
            className="mt-1 text-primary text-sm"
            onClick={() => setExpanded(!expanded)}
            type="button"
          >
            {expanded ? "收起" : "展开全文"}
          </button>
        )}
      </div>
      <div className="flex shrink-0 text-muted-foreground">
        <Button
          aria-label={`编辑${entry.label}`}
          onClick={onEdit}
          size="icon"
          title="编辑"
          variant="ghost"
        >
          <Pencil />
        </Button>
        <Button
          aria-label={`删除${entry.label}`}
          className="hover:text-destructive"
          onClick={onDelete}
          size="icon"
          title="删除"
          variant="ghost"
        >
          <Trash2 />
        </Button>
      </div>
    </article>
  )
}
