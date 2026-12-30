import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core"
import { project } from "./project"

export const contentRevision = sqliteTable(
  "content_revision",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    targetType: text("target_type", { enum: ["chapter", "document"] }).notNull(),
    targetId: text("target_id").notNull(),
    content: text("content").notNull(),
    wordCount: integer("word_count").notNull(),
    reason: text("reason", {
      enum: ["auto", "before_ai", "manual", "restore", "before_replace"],
    }).notNull(),
    label: text("label"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    index("content_revision_target_idx").on(
      table.projectId,
      table.targetType,
      table.targetId,
      table.createdAt
    ),
  ]
)
