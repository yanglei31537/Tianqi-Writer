import { Check, ChevronDown, FileCheck2, Undo2 } from "lucide-react"
import { type ReactNode, useState } from "react"
import { ManuscriptPreview } from "@/components/manuscript-preview"
import { Button } from "@/components/ui/button"
import { titleFromProposalPath } from "@/lib/agent-changes"
import {
  type AgentDecision,
  type AiProjectMutation,
  type AiReceipt,
  type AiWriteProposal,
  aiApi,
  type BookEdit,
} from "@/lib/api/ai"
import { manuscriptText, parseManuscript } from "@/lib/manuscript"
import { flushPendingWrites } from "@/lib/pending-writes"

interface Props {
  busy: boolean
  messageId: string
  onUpdate: (mutation?: AiProjectMutation, edit?: BookEdit) => Promise<void>
  receipt: Partial<AiReceipt>
  sessionId: string
}
const kinds = { beat: "章节细纲", character: "人物", location: "地点", lore: "世界观" }

function EditPreview({ label, text }: { label: string; text: string }) {
  const caption = <span className="mr-2 inline-block text-muted-foreground text-xs">{label}</span>
  if (text.length <= 100 && text.split("\n", 4).length < 4) {
    return (
      <p className="whitespace-pre-wrap leading-6">
        {caption}
        {text || "（空白）"}
      </p>
    )
  }
  return (
    <details className="group/preview">
      <summary className="cursor-pointer list-none leading-6">
        {caption}
        <span className="inline-flex items-center gap-1 text-xs">
          <ChevronDown className="size-3 transition-transform group-open/preview:rotate-180" />
          <span className="group-open/preview:hidden">展开</span>
          <span className="hidden group-open/preview:inline">收起</span>
        </span>
        <span className="line-clamp-2 group-open/preview:hidden">
          {text.slice(0, 100).toWellFormed()}
          {text.length > 100 && "…"}
        </span>
      </summary>
      <p className="max-h-[30vh] overflow-auto whitespace-pre-wrap leading-6">{text}</p>
    </details>
  )
}

function EditCard({
  edit,
  decision,
  review,
  undo,
}: {
  edit: BookEdit
  decision?: AiReceipt["decisions"][string]
  review: ReactNode
  undo: ReactNode
}) {
  if (decision === "dismissed") {
    return null
  }
  const saved = edit.saved || decision === "accepted"
  const pending = !saved && decision !== "undone"
  let status = saved ? "已写入" : "待采用"
  if (decision === "accepted") {
    status = "已采用"
  } else if (decision === "undone") {
    status = "已撤销"
  }
  return (
    <section
      aria-label={`${status} · ${edit.label}`}
      className={
        pending
          ? "space-y-2 rounded-xl border border-ai/15 bg-ai-soft p-3 text-ai"
          : "space-y-2 rounded-xl border bg-background/80 p-3"
      }
      data-tool={edit.tool}
    >
      <div className="flex items-start justify-between gap-2">
        <strong className="font-medium">{edit.label}</strong>
        <span className="shrink-0 text-xs">{status}</span>
      </div>
      <div className="space-y-1 [overflow-wrap:anywhere]">
        <div className="text-foreground">
          <EditPreview label="修改前" text={edit.before} />
        </div>
        <EditPreview label="修改后" text={edit.after} />
      </div>
      {pending && review}
      {saved && edit.canUndo && decision !== "undone" && undo}
    </section>
  )
}

function ProposalText({ proposal }: { proposal: AiWriteProposal }) {
  const { content, patch } = proposal
  if (proposal.formatSummary) {
    return (
      <>
        <p className="whitespace-pre-wrap leading-6">{proposal.formatSummary}</p>
        {content && content !== proposal.formatSummary && (
          <div className="text-foreground">
            <EditPreview label="原文" text={content} />
          </div>
        )}
      </>
    )
  }
  if (patch) {
    return (
      <div className="space-y-1.5 whitespace-pre-wrap leading-6">
        <p className="text-foreground">
          <span className="mr-2 inline-block text-muted-foreground text-xs">原文</span>
          {patch.oldText}
        </p>
        <p className="text-ai">
          <span className="mr-2 inline-block text-xs">修改后</span>
          {patch.newText || "删去这一段"}
        </p>
      </div>
    )
  }
  const blocks =
    proposal.kind === "chapter"
      ? parseManuscript(content, titleFromProposalPath(proposal.path))
      : null
  const text = blocks ? manuscriptText(blocks) : content
  const preview = blocks ? (
    <ManuscriptPreview blocks={blocks} />
  ) : (
    <p className="whitespace-pre-wrap leading-6">{content || "空白资料"}</p>
  )
  if (text.length < 240) {
    return preview
  }
  return (
    <details className="group/draft">
      <summary className="cursor-pointer list-none">
        <span className="line-clamp-4 whitespace-pre-wrap leading-6 group-open/draft:hidden">
          {text.slice(0, 240).toWellFormed()}
        </span>
        <span className="mt-1.5 inline-flex items-center gap-1 text-xs">
          <ChevronDown className="size-3 transition-transform group-open/draft:rotate-180" />
          <span className="group-open/draft:hidden">阅读完整草稿</span>
          <span className="hidden group-open/draft:inline">收起草稿</span> · {text.length} 字符
        </span>
      </summary>
      <div className="mt-2 max-h-[45vh] overflow-auto">{preview}</div>
    </details>
  )
}
function typeText(proposal: AiWriteProposal) {
  if (proposal.formatSummary) {
    return "仅调整格式"
  }
  if (proposal.patch) {
    return "局部修改"
  }
  if (!proposal.id) {
    return "新建"
  }
  return proposal.mode === "append" ? "接在末尾" : "替换全文"
}
export function AgentReceipts({ receipt, sessionId, messageId, busy, onUpdate }: Props) {
  const [notice, setNotice] = useState<string>()
  const [pending, setPending] = useState<string>()
  const { proposals = [], mutations = [], additions = [], edits = [], decisions = {} } = receipt
  const disabled = busy || !!pending
  const run = async (choice: AgentDecision) => {
    if (disabled) {
      return
    }
    setNotice(undefined)
    setPending(`${choice.kind}-${choice.index}`)
    try {
      if (choice.action !== "dismiss" && !(await flushPendingWrites())) {
        throw new Error("请先处理写作页的保存提示，原稿不会被覆盖。")
      }
      const result = await aiApi.decide(sessionId, messageId, choice)
      if (choice.kind === "edit" && choice.action !== "dismiss") {
        await onUpdate(undefined, result.metadata.edits?.[choice.index] ?? edits[choice.index])
      } else {
        await onUpdate(result.mutation)
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "操作未完成，请检查当前版本。")
      await onUpdate()
    } finally {
      setPending(undefined)
    }
  }
  const actions = (kind: "proposal" | "addition" | "edit", index: number) => (
    <div className="flex gap-1.5 pt-1">
      <Button
        disabled={disabled}
        onClick={() => run({ kind, index, action: "adopt" })}
        size="sm"
        type="button"
      >
        {pending === `${kind}-${index}` ? "处理中…" : "采用"}
      </Button>
      <Button
        disabled={disabled}
        onClick={() => run({ kind, index, action: "dismiss" })}
        size="sm"
        type="button"
        variant="ghost"
      >
        不要
      </Button>
    </div>
  )
  const undo = (kind: "mutation" | "edit", index: number) => (
    <Button
      disabled={disabled}
      onClick={() => run({ kind, index, action: "undo" })}
      size="sm"
      type="button"
      variant="outline"
    >
      <Undo2 className="size-3.5" />
      {pending === `${kind}-${index}` ? "撤销中…" : "撤销"}
    </Button>
  )
  if (!(proposals.length || mutations.length || additions.length || edits.length)) {
    return null
  }
  return (
    <div className="mt-3 space-y-2 text-sm">
      {notice && (
        <p className="rounded-xl bg-destructive/5 p-2 text-destructive text-xs" role="alert">
          {notice}
        </p>
      )}
      {proposals.map((proposal, index) => {
        const key = `proposal-${index}`
        if (decisions[key]) {
          return null
        }
        return (
          <section
            aria-label={`待采用的${proposal.formatSummary ? "格式" : "草稿"} · ${proposal.path}`}
            className="space-y-2.5 rounded-xl border border-ai/15 bg-ai-soft p-3 text-ai"
            key={key}
          >
            <div className="flex items-start justify-between gap-2">
              <strong className="font-medium">{proposal.path}</strong>
              <span className="shrink-0 text-xs">{typeText(proposal)}</span>
            </div>
            <ProposalText proposal={proposal} />
            {actions("proposal", index)}
          </section>
        )
      })}
      {additions.map((item, index) => {
        const key = `addition-${index}`
        if (decisions[key] === "dismissed") {
          return null
        }
        return (
          <section
            className={
              item.id
                ? "space-y-1.5 rounded-xl bg-background p-3"
                : "space-y-1.5 rounded-xl bg-ai-soft p-3 text-ai"
            }
            key={key}
          >
            <p className="flex items-center gap-1 text-xs">
              {item.id && <Check className="size-3.5" />}
              {item.id ? "已添加" : "待采用"} · {kinds[item.kind]} {item.path}
            </p>
            <strong className="block font-medium">
              {item.title}
              {item.aliases?.length ? `（${item.aliases.join("、")}）` : ""}
            </strong>
            <p className="whitespace-pre-wrap leading-6">{item.description}</p>
            {!item.id && actions("addition", index)}
          </section>
        )
      })}
      {edits.map((edit, index) => (
        <EditCard
          decision={decisions[`edit-${index}`]}
          edit={edit}
          key={edit.id}
          review={actions("edit", index)}
          undo={undo("edit", index)}
        />
      ))}
      {mutations.map((mutation, index) => {
        const key = `mutation-${index}`
        const undone = decisions[key] === "undone"
        let status = mutation.revisionId ? "已写入，修改前存了一版" : "已新建"
        if (undone) {
          status = "已撤销"
        }
        return (
          <section
            aria-label={`写入记录 · ${mutation.path}`}
            className="flex items-center justify-between gap-2 rounded-xl border bg-background/80 px-3 py-2.5"
            key={key}
          >
            <FileCheck2 className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium" title={mutation.path}>
                {mutation.path}
              </span>
              <span className="text-muted-foreground text-xs">{status}</span>
            </span>
            {!undone && mutation.revisionId && undo("mutation", index)}
          </section>
        )
      })}
    </div>
  )
}
