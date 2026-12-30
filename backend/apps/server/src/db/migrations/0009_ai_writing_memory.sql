CREATE TABLE `ai_chat_session` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`project_id` text,
	`title` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `ai_chat_session_user_project_updated_idx` ON `ai_chat_session` (`user_id`,`project_id`,`updated_at`);
--> statement-breakpoint
CREATE TABLE `ai_chat_message` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`role` text NOT NULL,
	`content` text NOT NULL,
	`position` integer NOT NULL,
	`provider` text,
	`model` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `ai_chat_session`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `ai_chat_message_session_position_idx` ON `ai_chat_message` (`session_id`,`position`);
--> statement-breakpoint
CREATE TABLE `story_fact` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`source_chapter_id` text,
	`category` text NOT NULL,
	`subject` text NOT NULL,
	`content` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`severity` integer DEFAULT 1 NOT NULL,
	`evidence` text,
	`fingerprint` text NOT NULL,
	`first_seen_order` integer,
	`last_seen_order` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`source_chapter_id`) REFERENCES `chapter`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `story_fact_project_fingerprint_unique` ON `story_fact` (`project_id`,`fingerprint`);
--> statement-breakpoint
CREATE INDEX `story_fact_project_category_status_idx` ON `story_fact` (`project_id`,`category`,`status`);
--> statement-breakpoint
CREATE TABLE `writing_workflow_run` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`project_id` text NOT NULL,
	`request` text NOT NULL,
	`status` text DEFAULT 'running' NOT NULL,
	`current_stage` text DEFAULT 'planning' NOT NULL,
	`plan` text,
	`draft` text,
	`review` text,
	`revision` text,
	`provider` text,
	`model` text,
	`error` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `writing_workflow_project_created_idx` ON `writing_workflow_run` (`project_id`,`created_at`);
