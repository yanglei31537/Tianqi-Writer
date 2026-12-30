import { useQuery } from "@tanstack/react-query"
import { useMemo, useState } from "react"
import { toast } from "sonner"
import { getActiveEditor } from "@/lib/active-editor"
import { editorHtmlToPlainText } from "@/lib/agent-changes"
import { api } from "@/lib/api"
import { chaptersApi } from "@/lib/api/chapters"
import { type EntityType, type Mention, mentionsApi } from "@/lib/api/mentions"
import { novelWorkspaceApi } from "@/lib/api/novel-workspace"
import { chapterLabel } from "@/lib/chapter-label"
import { buildTextIndex, locateQuote } from "@/lib/editor-text"
import { cn } from "@/lib/utils"

interface ReferencePanelProps {
  chapterId: string | null
  projectId: string
}

interface MentionedEntity {
  count: number
  first: Mention
  id: string
  name: string
  type: EntityType
}

const TYPE_NAMES: Record<EntityType, string> = { character: "人物", location: "地点", lore: "设定" }

function groupMentions(mentions: Mention[]): MentionedEntity[] {
  const groups = new Map<string, MentionedEntity>()
  for (const mention of mentions) {
    const key = `${mention.entityType}:${mention.entityId}`
    const group = groups.get(key)
    if (group) {
      group.count += 1
    } else {
      groups.set(key, {
        id: mention.entityId,
        type: mention.entityType,
        name: mention.name,
        count: 1,
        first: mention,
      })
    }
  }
  return [...groups.values()].sort((a, b) => b.count - a.count)
}

async function loadEntity(projectId: string, entity: MentionedEntity) {
  if (entity.type === "character") {
    return await api.characters.get(projectId, entity.id)
  }
  if (entity.type === "location") {
    return await api.locations.get(projectId, entity.id)
  }
  return await api.lore.get(projectId, entity.id)
}

function EntityCard({ entity, projectId }: { entity: MentionedEntity; projectId: string }) {
  const { data: detail, isLoading } = useQuery({
    queryKey: ["entity", projectId, entity.type, entity.id],
    queryFn: async () => await loadEntity(projectId, entity),
  })
  const { data: appearances = [] } = useQuery({
    queryKey: ["entity-appearances", projectId, entity.type, entity.id],
    queryFn: async () => await mentionsApi.appearances(projectId, entity.type, entity.id),
  })

  if (isLoading) {
    return <p className="pb-3 text-muted-foreground text-xs">正在读取…</p>
  }
  return (
    <div className="flex flex-col gap-2 pb-3 text-xs leading-5">
      {(detail?.aliases?.length ?? 0) > 0 && (
        <p className="text-muted-foreground">别名：{detail?.aliases?.join("、")}</p>
      )}
      <p className="whitespace-pre-wrap">{detail?.description || "这一条还没有写描述。"}</p>
      {appearances.length > 0 && (
        <p className="text-muted-foreground">
          出现在：
          {appearances
            .map(
              (chapter) => `${chapterLabel(chapter.order, chapter.title)}（${chapter.count} 次）`
            )
            .join("、")}
        </p>
      )}
    </div>
  )
}

/** A second chapter or project document, read-only, to keep beside the manuscript. */
function SideBySide({ chapterId, projectId }: ReferencePanelProps) {
  const [target, setTarget] = useState("")
  const { data: chapters = [] } = useQuery({
    queryKey: ["chapters", projectId],
    queryFn: async () => await chaptersApi.list(projectId),
  })
  const { data: documents = [] } = useQuery({
    queryKey: ["project-documents", projectId],
    queryFn: async () => await novelWorkspaceApi.listDocuments(projectId),
  })
  const [kind, id] = target.split(":")
  const { data: text, isLoading } = useQuery({
    queryKey: ["reference-text", projectId, target],
    queryFn: async () =>
      kind === "chapter"
        ? editorHtmlToPlainText((await chaptersApi.getContent(projectId, id)).content)
        : (await novelWorkspaceApi.getDocument(projectId, id)).content,
    enabled: Boolean(id),
  })

  return (
    <section className="flex min-h-0 flex-col gap-2">
      <h3 className="font-semibold text-sm">并排看</h3>
      <select
        aria-label="选一章或一份资料放在旁边看"
        className="h-9 rounded-xl border bg-background px-3 text-sm"
        onChange={(event) => setTarget(event.target.value)}
        value={target}
      >
        <option value="">选一章或一份资料…</option>
        <optgroup label="章节">
          {chapters
            .filter((chapter) => chapter.id !== chapterId)
            .map((chapter) => (
              <option key={chapter.id} value={`chapter:${chapter.id}`}>
                {chapterLabel(chapter.order, chapter.title)}
              </option>
            ))}
        </optgroup>
        <optgroup label="小说资料">
          {documents.map((document) => (
            <option key={document.id} value={`document:${document.id}`}>
              {document.title}
            </option>
          ))}
        </optgroup>
      </select>
      {id && (
        <div className="max-h-[28rem] overflow-y-auto rounded-2xl bg-muted p-4">
          <p className="whitespace-pre-wrap text-sm leading-7">
            {isLoading ? "正在读取…" : text || "这里还是空的。"}
          </p>
        </div>
      )}
    </section>
  )
}

export function ReferencePanel({ chapterId, projectId }: ReferencePanelProps) {
  const [openKey, setOpenKey] = useState<string | null>(null)
  const { data: mentions = [], isLoading } = useQuery({
    queryKey: ["mentions", projectId, chapterId],
    queryFn: async () => (chapterId ? await mentionsApi.forChapter(projectId, chapterId) : []),
    enabled: Boolean(chapterId),
  })
  const entities = useMemo(() => groupMentions(mentions), [mentions])

  const showInText = (entity: MentionedEntity) => {
    const editor = getActiveEditor()
    const range =
      editor &&
      locateQuote(buildTextIndex(editor.state.doc), {
        start: entity.first.start,
        end: entity.first.end,
        quote: entity.first.matched,
      })
    if (editor && range) {
      editor.chain().focus().setTextSelection(range).scrollIntoView().run()
    } else {
      toast.info("正文里现在找不到这个名字了。")
    }
  }

  return (
    <div className="flex h-full flex-col gap-5 overflow-y-auto p-4">
      <section className="flex flex-col gap-2">
        <header>
          <h2 className="font-semibold text-base">这一章提到的设定</h2>
          <p className="text-muted-foreground text-xs leading-5">
            正文里出现人物、地点、设定的名称或别名，就会自动列在这里。保存后更新。
          </p>
        </header>
        {!chapterId && <p className="text-muted-foreground text-sm">先在左边选一章。</p>}
        {chapterId && isLoading && <p className="text-muted-foreground text-sm">正在读取…</p>}
        {chapterId && !isLoading && entities.length === 0 && (
          <p className="rounded-2xl bg-muted p-4 text-muted-foreground text-sm leading-6">
            这一章还没有提到已经建好的设定。给人物加上别名（比如“老罗”），会更容易认出来。
          </p>
        )}
        {entities.length > 0 && (
          <ul className="flex flex-col rounded-2xl bg-muted px-4">
            {entities.map((entity, index) => {
              const key = `${entity.type}:${entity.id}`
              const open = openKey === key
              return (
                <li className={cn(index > 0 && "border-t")} key={key}>
                  <div className="flex items-center gap-2 py-3">
                    <button
                      aria-expanded={open}
                      className="flex min-w-0 flex-1 items-baseline gap-2 text-left"
                      onClick={() => setOpenKey(open ? null : key)}
                      type="button"
                    >
                      <span className="truncate font-medium text-sm">{entity.name}</span>
                      <span className="shrink-0 text-muted-foreground text-xs">
                        {TYPE_NAMES[entity.type]} · {entity.count} 次
                      </span>
                    </button>
                    <button
                      className="shrink-0 text-primary text-xs"
                      onClick={() => showInText(entity)}
                      type="button"
                    >
                      在正文里找
                    </button>
                  </div>
                  {open && <EntityCard entity={entity} projectId={projectId} />}
                </li>
              )
            })}
          </ul>
        )}
      </section>
      <SideBySide chapterId={chapterId} projectId={projectId} />
    </div>
  )
}
