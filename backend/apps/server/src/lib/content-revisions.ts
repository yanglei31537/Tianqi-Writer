import { and, eq, exists, gte, inArray, isNull, not, or, type SQL, sql } from "drizzle-orm"
import type { BatchItem } from "drizzle-orm/batch"
import { db } from "../db"
import { chapter, contentRevision, projectDocument, work } from "../db/schema"
import { secondResolutionNow } from "./optimistic-concurrency"
import { countWordsInHtml } from "./word-count"

const AUTO_INTERVAL_MS = 10 * 60 * 1000
type Revision = typeof contentRevision.$inferSelect

interface SnapshotTarget {
  current: { id: string; content: string | null; updatedAt: Date }
  projectId: string
  targetType: Revision["targetType"]
}

interface ContentWrite extends SnapshotTarget {
  content: string
  reason: Exclude<Revision["reason"], "manual">
  receipt?: (revisionId: string, updatedAt: Date) => BatchItem<"sqlite"> | undefined
  title?: string
}

// A second-resolution content token can advance ahead of the wall clock when
// two saves land within the same second. Metadata must never wind it back.
export function chapterMetadataTimestamp(now = new Date()) {
  return sql`max(${chapter.updatedAt}, ${Math.floor(now.getTime() / 1000)})`
}

function matchesOriginal({ current, projectId, targetType }: SnapshotTarget) {
  const table = targetType === "chapter" ? chapter : projectDocument
  return and(
    eq(table.id, current.id),
    eq(table.updatedAt, current.updatedAt),
    current.content === null ? isNull(table.content) : eq(table.content, current.content),
    targetType === "chapter"
      ? inArray(
          chapter.workId,
          db.select({ id: work.id }).from(work).where(eq(work.projectId, projectId))
        )
      : eq(projectDocument.projectId, projectId)
  )
}

function snapshotQuery(target: SnapshotTarget, revision: Revision, skip?: SQL) {
  const table = target.targetType === "chapter" ? chapter : projectDocument
  return db.insert(contentRevision).select(
    db
      .select({
        id: sql`${revision.id}`.as("id"),
        projectId: sql`${revision.projectId}`.as("projectId"),
        targetType: sql`${revision.targetType}`.as("targetType"),
        targetId: table.id,
        content: sql`coalesce(${table.content}, '')`.as("content"),
        wordCount: sql`${revision.wordCount}`.as("wordCount"),
        reason: sql`${revision.reason}`.as("reason"),
        label: sql`${revision.label}`.as("label"),
        createdAt: sql`${revision.createdAt.getTime()}`.as("createdAt"),
      })
      .from(table)
      .where(and(matchesOriginal(target), skip && not(skip)))
  )
}

function snapshot(
  target: SnapshotTarget,
  reason: Revision["reason"],
  label: string | null = null
): Revision {
  const { current, projectId, targetType } = target
  const content = current.content ?? ""
  return {
    id: crypto.randomUUID(),
    projectId,
    targetType,
    targetId: current.id,
    content,
    wordCount: countWordsInHtml(content),
    reason,
    label,
    createdAt: new Date(),
  }
}

export async function createManualRevision(target: SnapshotTarget, label: string | null) {
  const revision = snapshot(target, "manual", label)
  const [saved] = await snapshotQuery(target, revision).returning({ id: contentRevision.id })
  return saved ? revision : null
}

function skipAutoRevision(revision: Revision, incoming: string) {
  if (revision.content === incoming) {
    return sql`1`
  }
  return exists(
    db
      .select({ id: contentRevision.id })
      .from(contentRevision)
      .where(
        and(
          eq(contentRevision.projectId, revision.projectId),
          eq(contentRevision.targetType, revision.targetType),
          eq(contentRevision.targetId, revision.targetId),
          eq(contentRevision.reason, "auto"),
          gte(contentRevision.createdAt, new Date(revision.createdAt.getTime() - AUTO_INTERVAL_MS))
        )
      )
  )
}

export const staleContent = {
  error: "内容已有更新，请重新载入后再试。",
  code: "stale_content",
} as const

// libSQL runs a batch on a single connection in one transaction. Checking the
// original row inside both statements closes the race after the caller's read.
// Requiring a snapshot also covers silently ignored inserts (e.g. RAISE(IGNORE)).
export async function writeWithRevision(input: ContentWrite) {
  const { content, current, reason, targetType, title } = input
  const revision = snapshot(input, reason)
  const skip = reason === "auto" ? skipAutoRevision(revision, content) : undefined
  const insert = snapshotQuery(input, revision, skip).returning({ id: contentRevision.id })
  const recorded = exists(
    db
      .select({ id: contentRevision.id })
      .from(contentRevision)
      .where(eq(contentRevision.id, revision.id))
  )
  const guard = and(matchesOriginal(input), or(recorded, skip))
  const updatedAt = new Date(
    Math.max(secondResolutionNow().getTime(), current.updatedAt.getTime() + 1000)
  )
  const wordCount = countWordsInHtml(content)
  const update =
    targetType === "chapter"
      ? db
          .update(chapter)
          .set({ content, wordCount, updatedAt })
          .where(guard)
          .returning({ id: chapter.id })
      : db
          .update(projectDocument)
          .set({ content, title, updatedAt })
          .where(guard)
          .returning({ id: projectDocument.id })

  try {
    const receipt = input.receipt?.(revision.id, updatedAt)
    const [snapshots, updated] = receipt
      ? await db.batch([insert, update, receipt])
      : await db.batch([insert, update])
    if (!updated.length) {
      return { ok: false, status: 409, problem: staleContent } as const
    }
    return { ok: true, wordCount, updatedAt, revisionId: snapshots[0]?.id ?? null } as const
  } catch {
    return {
      ok: false,
      status: 500,
      problem: { error: "保存历史版本或正文失败，原文已保留。", code: "revision_failed" },
    } as const
  }
}
