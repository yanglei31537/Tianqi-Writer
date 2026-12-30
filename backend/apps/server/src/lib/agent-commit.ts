import { and, eq, sql } from "drizzle-orm"
import type { BatchItem } from "drizzle-orm/batch"
import { db } from "../db"
import { aiChatMessage } from "../db/schema"
import type { AgentMessageMetadata, AgentMutation } from "./agent-journal"
import type { StoryAddition } from "./agent-story"

import type { BookChange } from "./book-change"

export interface SavedEffect {
  addition?: StoryAddition
  edit?: BookChange
  label: string
  mutation?: AgentMutation
  stamp?: number
}
export type SaveReceipt = (effect: SavedEffect, keys: string[]) => BatchItem<"sqlite">

// A receipt must follow its data write in the same SQLite transaction. An
// optimistic write that matched zero rows must not mark a change as complete.
export function receiptUpdate(id: string, metadata: AgentMessageMetadata) {
  return db
    .update(aiChatMessage)
    .set({ metadata: JSON.stringify(metadata) })
    .where(and(eq(aiChatMessage.id, id), eq(aiChatMessage.role, "assistant"), sql`changes() = 1`))
}

export async function createWithReceipt(
  insert: BatchItem<"sqlite">,
  receipt?: BatchItem<"sqlite">
) {
  if (receipt) {
    await db.batch([insert, receipt])
  } else {
    await db.batch([insert])
  }
}
