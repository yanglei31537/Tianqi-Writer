import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core"
import { user } from "./auth"
import { chapter, project } from "./project"

export const aiChatSession = sqliteTable(
  "ai_chat_session",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    projectId: text("project_id").references(() => project.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [
    index("ai_chat_session_user_project_updated_idx").on(
      table.userId,
      table.projectId,
      table.updatedAt
    ),
  ]
)

export const aiChatMessage = sqliteTable(
  "ai_chat_message",
  {
    id: text("id").primaryKey(),
    sessionId: text("session_id")
      .notNull()
      .references(() => aiChatSession.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["user", "assistant"] }).notNull(),
    content: text("content").notNull(),
    position: integer("position").notNull(),
    provider: text("provider"),
    model: text("model"),
    metadata: text("metadata"),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [index("ai_chat_message_session_position_idx").on(table.sessionId, table.position)]
)

export const storyFactCategoryEnum = [
  "foreshadowing",
  "character_state",
  "relationship",
  "timeline",
  "world_rule",
  "continuity_issue",
] as const

export const storyFactStatusEnum = ["active", "resolved", "superseded", "warning"] as const

export const storyFact = sqliteTable(
  "story_fact",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    sourceChapterId: text("source_chapter_id").references(() => chapter.id, {
      onDelete: "set null",
    }),
    category: text("category", { enum: storyFactCategoryEnum }).notNull(),
    subject: text("subject").notNull(),
    content: text("content").notNull(),
    status: text("status", { enum: storyFactStatusEnum }).notNull().default("active"),
    severity: integer("severity").notNull().default(1),
    evidence: text("evidence"),
    fingerprint: text("fingerprint").notNull(),
    firstSeenOrder: integer("first_seen_order"),
    lastSeenOrder: integer("last_seen_order"),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [
    uniqueIndex("story_fact_project_fingerprint_unique").on(table.projectId, table.fingerprint),
    index("story_fact_project_category_status_idx").on(
      table.projectId,
      table.category,
      table.status
    ),
  ]
)

export const writingWorkflowRun = sqliteTable(
  "writing_workflow_run",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    projectId: text("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    request: text("request").notNull(),
    status: text("status", { enum: ["running", "completed", "failed"] })
      .notNull()
      .default("running"),
    currentStage: text("current_stage", {
      enum: ["planning", "drafting", "reviewing", "revising", "completed"],
    })
      .notNull()
      .default("planning"),
    plan: text("plan"),
    draft: text("draft"),
    review: text("review"),
    revision: text("revision"),
    provider: text("provider"),
    model: text("model"),
    error: text("error"),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [index("writing_workflow_project_created_idx").on(table.projectId, table.createdAt)]
)

/**
 * Reusable prompt/workflow instructions that can be attached to an Agent turn.
 * A null projectId makes the skill available across all projects owned by the
 * user; otherwise it is private to one novel project.
 */
export const aiSkill = sqliteTable(
  "ai_skill",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    projectId: text("project_id").references(() => project.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    instructions: text("instructions").notNull(),
    category: text("category").notNull().default("custom"),
    sourceFormat: text("source_format").notNull().default("editor"),
    sourceName: text("source_name"),
    manifest: text("manifest"),
    isEnabled: integer("is_enabled", { mode: "boolean" }).notNull().default(true),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [
    index("ai_skill_user_project_updated_idx").on(table.userId, table.projectId, table.updatedAt),
  ]
)

export const aiSkillFile = sqliteTable(
  "ai_skill_file",
  {
    id: text("id").primaryKey(),
    skillId: text("skill_id")
      .notNull()
      .references(() => aiSkill.id, { onDelete: "cascade" }),
    path: text("path").notNull(),
    mimeType: text("mime_type").notNull().default("text/plain"),
    content: text("content").notNull(),
    encoding: text("encoding", { enum: ["utf8", "base64"] })
      .notNull()
      .default("utf8"),
    size: integer("size").notNull(),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [uniqueIndex("ai_skill_file_skill_path_unique").on(table.skillId, table.path)]
)

/** Persistent chapter/document chunks used for million-word retrieval. */
export const storyChunk = sqliteTable(
  "story_chunk",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    sourceType: text("source_type", { enum: ["chapter", "document"] }).notNull(),
    sourceId: text("source_id").notNull(),
    sourceTitle: text("source_title").notNull(),
    sourceOrder: integer("source_order").notNull().default(0),
    chunkIndex: integer("chunk_index").notNull(),
    content: text("content").notNull(),
    charCount: integer("char_count").notNull(),
    fingerprint: text("fingerprint").notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [
    uniqueIndex("story_chunk_source_index_unique").on(
      table.sourceType,
      table.sourceId,
      table.chunkIndex
    ),
    index("story_chunk_project_order_idx").on(table.projectId, table.sourceOrder),
  ]
)
