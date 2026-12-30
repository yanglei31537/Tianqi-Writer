CREATE TABLE "content_revision" (
  "id" text PRIMARY KEY NOT NULL,
  "project_id" text NOT NULL REFERENCES "project" ("id") ON DELETE CASCADE,
  "target_type" text NOT NULL CHECK ("target_type" IN ('chapter', 'document')),
  "target_id" text NOT NULL,
  "content" text NOT NULL,
  "word_count" integer NOT NULL,
  "reason" text NOT NULL CHECK ("reason" IN ('auto', 'before_ai', 'manual', 'restore')),
  "label" text,
  "created_at" integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX "content_revision_target_idx"
  ON "content_revision" ("project_id", "target_type", "target_id", "created_at");
