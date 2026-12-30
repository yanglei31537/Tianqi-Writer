/** Turns an AI outline suggestion into things the author keeps: a document, and optionally chapters. */
import { beatsApi } from "@/lib/api/beats"
import { chaptersApi } from "@/lib/api/chapters"
import { novelWorkspaceApi } from "@/lib/api/novel-workspace"
import type { OutlineProposal } from "@/lib/api/outline-templates"

export function outlineToMarkdown(templateName: string, proposals: OutlineProposal[]): string {
  const lines = [`# 大纲（${templateName}）`, ""]
  let chapterNumber = 0
  for (const proposal of proposals) {
    lines.push(`## ${proposal.stage}${proposal.volumeTitle ? `：${proposal.volumeTitle}` : ""}`, "")
    for (const chapter of proposal.chapters) {
      chapterNumber += 1
      lines.push(`### 第 ${chapterNumber} 章 ${chapter.title}`, "", chapter.summary, "")
    }
  }
  return `${lines.join("\n").trimEnd()}\n`
}

export function countChapters(proposals: OutlineProposal[]): number {
  return proposals.reduce((total, proposal) => total + proposal.chapters.length, 0)
}

/** Saves the outline as a project document so the author and the Agent can both read it. */
export async function saveOutlineDocument(
  projectId: string,
  templateName: string,
  proposals: OutlineProposal[]
): Promise<string> {
  const created = await novelWorkspaceApi.createDocument(projectId, `大纲（${templateName}）`)
  const fresh = await novelWorkspaceApi.getDocument(projectId, created.id)
  await novelWorkspaceApi.saveDocument(
    projectId,
    created.id,
    outlineToMarkdown(templateName, proposals),
    fresh.updatedAt
  )
  return created.id
}

/**
 * Creates one empty chapter per outlined chapter, each with its summary as the
 * first beat. Chapters are created in order; `onProgress` reports how many are done.
 */
export async function createOutlinedChapters(
  projectId: string,
  proposals: OutlineProposal[],
  onProgress: (done: number) => void
): Promise<number> {
  let done = 0
  for (const proposal of proposals) {
    for (const chapter of proposal.chapters) {
      const created = await chaptersApi.create(projectId, chapter.title)
      await beatsApi.create(projectId, created.id, {
        title: "这一章要写的事",
        description: chapter.summary,
      })
      done += 1
      onProgress(done)
    }
  }
  return done
}
