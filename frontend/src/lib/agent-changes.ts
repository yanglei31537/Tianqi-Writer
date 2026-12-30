/**
 * Applying and undoing what the Agent did to a project.
 *
 * In "review" mode the server returns proposals instead of writing; the author
 * adopts them here. In "auto" mode the server writes and returns the revision
 * taken just before, which is what undo restores.
 */

import type { AiProjectMutation, AiWriteProposal } from "@/lib/api/ai"
import { chaptersApi } from "@/lib/api/chapters"
import { novelWorkspaceApi } from "@/lib/api/novel-workspace"
import { revisionsApi } from "@/lib/api/revisions"
import { manuscriptHtml, parseManuscript } from "@/lib/manuscript"

const ORDER_PREFIX_PATTERN = /^\d+[-_.\s]+/
const MARKDOWN_EXTENSION_PATTERN = /\.md$/i
const HTML_BREAK_PATTERN = /<\/(?:p|h[1-6]|li|blockquote|div)>|<br\s*\/?>/gi
const TRAILING_SPACES_PATTERN = /[ \t]+\n/g
const EXTRA_BLANK_LINES_PATTERN = /\n{3,}/g

export function plainTextToEditorHtml(text: string, title?: string): string {
  return manuscriptHtml(parseManuscript(text, title))
}

/** Readable text for previews; never used to build markup. */
export function editorHtmlToPlainText(html: string): string {
  const withBreaks = html.replace(HTML_BREAK_PATTERN, "\n")
  const parsed = new DOMParser().parseFromString(withBreaks, "text/html")
  return (parsed.body.textContent ?? "")
    .replace(TRAILING_SPACES_PATTERN, "\n")
    .replace(EXTRA_BLANK_LINES_PATTERN, "\n\n")
    .trim()
}

export function titleFromProposalPath(path: string): string {
  const basename = path.split("/").at(-1) ?? path
  return (
    basename.replace(MARKDOWN_EXTENSION_PATTERN, "").replace(ORDER_PREFIX_PATTERN, "").trim() ||
    "未命名"
  )
}

const BEFORE_ADOPT_LABEL = "采用 AI 草稿之前"

async function adoptChapter(
  projectId: string,
  proposal: AiWriteProposal
): Promise<AiProjectMutation> {
  const title = titleFromProposalPath(proposal.path)
  const html = plainTextToEditorHtml(proposal.content, title)
  if (!html && (proposal.id || proposal.content.trim())) {
    throw new Error("草稿没有正文，未写入章节。")
  }
  if (!proposal.id) {
    // Creating a chapter only stores its title; the text needs a second, versioned save.
    const created = await chaptersApi.create(projectId, title)
    const fresh = await chaptersApi.getContent(projectId, created.id)
    await chaptersApi.saveContent(projectId, created.id, html, fresh.updatedAt)
    return { id: created.id, kind: "chapter", path: proposal.path, revisionId: null }
  }
  const current = await chaptersApi.getContent(projectId, proposal.id)
  const hasText = current.content.trim().length > 0
  // Keep the author's current text recoverable before it is replaced or extended.
  const snapshot = hasText
    ? await revisionsApi.create(
        projectId,
        { targetType: "chapter", targetId: proposal.id },
        BEFORE_ADOPT_LABEL
      )
    : null
  const next = proposal.mode === "append" && hasText ? `${current.content}${html}` : html
  await chaptersApi.saveContent(projectId, proposal.id, next, current.updatedAt)
  return {
    id: proposal.id,
    kind: "chapter",
    path: proposal.path,
    revisionId: snapshot?.id ?? null,
  }
}

async function adoptDocument(
  projectId: string,
  proposal: AiWriteProposal
): Promise<AiProjectMutation> {
  if (!proposal.id) {
    const created = await novelWorkspaceApi.createDocument(
      projectId,
      titleFromProposalPath(proposal.path)
    )
    const fresh = await novelWorkspaceApi.getDocument(projectId, created.id)
    await novelWorkspaceApi.saveDocument(projectId, created.id, proposal.content, fresh.updatedAt)
    return { id: created.id, kind: "document", path: proposal.path, revisionId: null }
  }
  const current = await novelWorkspaceApi.getDocument(projectId, proposal.id)
  const hasText = current.content.trim().length > 0
  const snapshot = hasText
    ? await revisionsApi.create(
        projectId,
        { targetType: "document", targetId: proposal.id },
        BEFORE_ADOPT_LABEL
      )
    : null
  const next =
    proposal.mode === "append" && hasText
      ? `${current.content.trimEnd()}\n\n${proposal.content}`
      : proposal.content
  await novelWorkspaceApi.saveDocument(projectId, proposal.id, next, current.updatedAt)
  return {
    id: proposal.id,
    kind: "document",
    path: proposal.path,
    revisionId: snapshot?.id ?? null,
  }
}

/** Save a reviewed proposal into the project. Returns what changed so the UI can offer undo. */
export async function adoptProposal(
  projectId: string,
  proposal: AiWriteProposal
): Promise<AiProjectMutation> {
  return proposal.kind === "chapter"
    ? await adoptChapter(projectId, proposal)
    : await adoptDocument(projectId, proposal)
}

/** Bring a chapter or document back to how it was before the Agent wrote to it. */
export async function undoMutation(projectId: string, mutation: AiProjectMutation): Promise<void> {
  if (!mutation.revisionId) {
    throw new Error("这是新建的内容，没有可以恢复的旧版本")
  }
  const current =
    mutation.kind === "chapter"
      ? await chaptersApi.getContent(projectId, mutation.id)
      : await novelWorkspaceApi.getDocument(projectId, mutation.id)
  await revisionsApi.restore(projectId, mutation.revisionId, current.updatedAt)
}
