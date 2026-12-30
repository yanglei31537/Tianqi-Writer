import { and, desc, eq, sql } from "drizzle-orm"
import { db } from "../db"
import { work, writingSession } from "../db/schema"

// Saves separated by less than this belong to the same sitting; anything
// longer starts a new writing_session row.
export const SESSION_GAP_MS = 30 * 60 * 1000

interface WritingActivity {
  chapterId: string
  now: Date
  projectId: string
  userId: string
  /** New chapter word count minus the count before this save (may be negative). */
  wordDelta: number
  workId: string
}

/**
 * Roll a content save into the writer's current session, or open a new one.
 *
 * `wordsWritten` accumulates only positive deltas so deletions and rewrites
 * don't erase evidence that writing happened; `timeSpent` is the span of the
 * sitting in minutes. Also stamps `work.lastWrittenAt` (the project-level
 * stamp is handled by syncProjectWordCount).
 */
export async function recordWritingActivity(activity: WritingActivity): Promise<void> {
  const { projectId, workId, chapterId, userId, wordDelta, now } = activity
  const wordsAdded = Math.max(wordDelta, 0)

  const latest = await db
    .select({
      id: writingSession.id,
      startTime: writingSession.startTime,
      endTime: writingSession.endTime,
    })
    .from(writingSession)
    .where(and(eq(writingSession.userId, userId), eq(writingSession.chapterId, chapterId)))
    .orderBy(desc(writingSession.startTime))
    .limit(1)
    .get()

  const lastActivity = latest?.endTime ?? latest?.startTime
  const elapsed = lastActivity ? now.getTime() - lastActivity.getTime() : Number.POSITIVE_INFINITY
  const contiguous = elapsed >= 0 && elapsed <= SESSION_GAP_MS
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  if (latest && contiguous && latest.startTime >= midnight) {
    await db
      .update(writingSession)
      .set({
        endTime: now,
        wordsWritten: sql`coalesce(${writingSession.wordsWritten}, 0) + ${wordsAdded}`,
        timeSpent: Math.round((now.getTime() - latest.startTime.getTime()) / 60_000),
      })
      .where(eq(writingSession.id, latest.id))
  } else {
    // Split a continuous sitting at local midnight. Attribute each positive
    // word delta to the date of the save. Never rewrite historical aggregates.
    const split = latest && lastActivity && contiguous && lastActivity < midnight
    const start = split ? midnight : now
    const insert = db.insert(writingSession).values({
      id: crypto.randomUUID(),
      projectId,
      workId,
      userId,
      chapterId,
      wordsWritten: wordsAdded,
      timeSpent: Math.round((now.getTime() - start.getTime()) / 60_000),
      startTime: start,
      endTime: now,
      createdAt: now,
    })
    if (split) {
      const close = db
        .update(writingSession)
        .set({
          endTime: midnight,
          timeSpent: Math.round((midnight.getTime() - latest.startTime.getTime()) / 60_000),
        })
        .where(eq(writingSession.id, latest.id))
      await db.batch([close, insert])
    } else {
      await insert
    }
  }

  await db.update(work).set({ lastWrittenAt: now }).where(eq(work.id, workId))
}
