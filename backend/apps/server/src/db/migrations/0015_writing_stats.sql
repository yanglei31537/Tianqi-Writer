ALTER TABLE "user" ADD COLUMN "daily_goal_words" integer NOT NULL DEFAULT 2000 CHECK ("daily_goal_words" >= 0);
--> statement-breakpoint
CREATE INDEX "writing_session_user_project_time_idx" ON "writing_session" ("user_id", "project_id", "start_time");
--> statement-breakpoint
CREATE INDEX "chapter_work_last_idx" ON "chapter" ("work_id", "updated_at" DESC);
