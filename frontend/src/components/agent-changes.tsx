import { useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { adoptProposal, titleFromProposalPath, undoMutation } from "@/lib/agent-changes"
import type { AiProjectMutation, AiWriteProposal } from "@/lib/api/ai"
import { manuscriptText, parseManuscript } from "@/lib/manuscript"

interface AgentChangesProps {
  mutations: AiProjectMutation[]
  /** Called after the project changed so open editors and lists can refresh. */
  onChanged: (mutation: AiProjectMutation) => void
  /** Called when a proposal was adopted or dismissed and should no longer be offered. */
  onProposalSettled: (index: number, adopted: AiProjectMutation | null) => void
  onUndone: (index: number) => void
  projectId: string
  proposals: AiWriteProposal[]
}

const PREVIEW_CHARS = 220

function previewText(proposal: AiWriteProposal) {
  const text =
    proposal.kind === "chapter" && !proposal.patch && !proposal.formatSummary
      ? manuscriptText(parseManuscript(proposal.content, titleFromProposalPath(proposal.path)))
      : proposal.content
  return text.length > PREVIEW_CHARS ? `${text.slice(0, PREVIEW_CHARS).toWellFormed()}…` : text
}

function modeText(proposal: AiWriteProposal): string {
  if (!proposal.id) {
    return "新建"
  }
  return proposal.mode === "append" ? "接在后面" : "替换原文"
}

export function AgentChanges({
  mutations,
  onChanged,
  onProposalSettled,
  onUndone,
  projectId,
  proposals,
}: AgentChangesProps) {
  const [working, setWorking] = useState<string | null>(null)

  if (proposals.length === 0 && mutations.length === 0) {
    return null
  }

  const adopt = async (proposal: AiWriteProposal, index: number) => {
    setWorking(`p${index}`)
    try {
      const mutation = await adoptProposal(projectId, proposal)
      onProposalSettled(index, mutation)
      onChanged(mutation)
      toast.success(`已采用：${proposal.path}`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "采用失败，草稿还在这里")
    } finally {
      setWorking(null)
    }
  }

  const undo = async (mutation: AiProjectMutation, index: number) => {
    setWorking(`m${index}`)
    try {
      await undoMutation(projectId, mutation)
      onUndone(index)
      onChanged(mutation)
      toast.success(`已撤销：${mutation.path}`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "撤销失败，可以到历史版本里恢复")
    } finally {
      setWorking(null)
    }
  }

  return (
    <div className="space-y-2">
      {proposals.map((proposal, index) => (
        <section
          aria-label={`待采用的草稿：${proposal.path}`}
          className="space-y-2 rounded-2xl bg-ai-soft p-4 text-sm"
          key={`${proposal.path}:${proposal.mode}:${proposal.content.length}`}
        >
          <div className="flex items-baseline justify-between gap-3">
            <strong className="min-w-0 truncate font-semibold text-ai">{proposal.path}</strong>
            <span className="shrink-0 text-ai text-xs">{modeText(proposal)}</span>
          </div>
          <p className="line-clamp-5 whitespace-pre-wrap text-ai leading-6">
            {previewText(proposal)}
          </p>
          <div className="flex gap-2 pt-1">
            <Button
              disabled={working !== null}
              onClick={() => adopt(proposal, index)}
              size="sm"
              type="button"
            >
              {working === `p${index}` ? "正在写入…" : "采用"}
            </Button>
            <Button
              disabled={working !== null}
              onClick={() => onProposalSettled(index, null)}
              size="sm"
              type="button"
              variant="ghost"
            >
              不要
            </Button>
          </div>
        </section>
      ))}

      {mutations.map((mutation, index) => (
        <section
          aria-label={`已写入：${mutation.path}`}
          className="flex items-center justify-between gap-3 rounded-2xl bg-muted px-4 py-3 text-sm"
          key={`${mutation.kind}:${mutation.id}`}
        >
          <span className="min-w-0">
            <span className="block truncate font-medium">{mutation.path}</span>
            <span className="text-muted-foreground text-xs">
              {mutation.revisionId ? "已写入，写入前存了一版" : "新建的内容"}
            </span>
          </span>
          {mutation.revisionId && (
            <Button
              disabled={working !== null}
              onClick={() => undo(mutation, index)}
              size="sm"
              type="button"
              variant="secondary"
            >
              {working === `m${index}` ? "正在撤销…" : "撤销"}
            </Button>
          )}
        </section>
      ))}
    </div>
  )
}
