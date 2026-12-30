ALTER TABLE `ai_skill` ADD `source_format` text DEFAULT 'editor' NOT NULL;
--> statement-breakpoint
ALTER TABLE `ai_skill` ADD `source_name` text;
--> statement-breakpoint
ALTER TABLE `ai_skill` ADD `manifest` text;
--> statement-breakpoint
CREATE TABLE `ai_skill_file` (
	`id` text PRIMARY KEY NOT NULL,
	`skill_id` text NOT NULL,
	`path` text NOT NULL,
	`mime_type` text DEFAULT 'text/plain' NOT NULL,
	`content` text NOT NULL,
	`encoding` text DEFAULT 'utf8' NOT NULL,
	`size` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`skill_id`) REFERENCES `ai_skill`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ai_skill_file_skill_path_unique` ON `ai_skill_file` (`skill_id`,`path`);
--> statement-breakpoint
CREATE TABLE `project_document` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`path` text NOT NULL,
	`title` text NOT NULL,
	`kind` text DEFAULT 'custom' NOT NULL,
	`content` text DEFAULT '' NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `project_document_project_path_unique` ON `project_document` (`project_id`,`path`);
--> statement-breakpoint
CREATE INDEX `project_document_project_order_idx` ON `project_document` (`project_id`,`sort_order`);
--> statement-breakpoint
CREATE TABLE `story_chunk` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`source_type` text NOT NULL,
	`source_id` text NOT NULL,
	`source_title` text NOT NULL,
	`source_order` integer DEFAULT 0 NOT NULL,
	`chunk_index` integer NOT NULL,
	`content` text NOT NULL,
	`char_count` integer NOT NULL,
	`fingerprint` text NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `story_chunk_source_index_unique` ON `story_chunk` (`source_type`,`source_id`,`chunk_index`);
--> statement-breakpoint
CREATE INDEX `story_chunk_project_order_idx` ON `story_chunk` (`project_id`,`source_order`);
--> statement-breakpoint
CREATE VIRTUAL TABLE `story_chunk_fts` USING fts5(
	`chunk_id` UNINDEXED,
	`project_id` UNINDEXED,
	`source_type` UNINDEXED,
	`source_id` UNINDEXED,
	`source_title`,
	`content`,
	tokenize='trigram'
);
