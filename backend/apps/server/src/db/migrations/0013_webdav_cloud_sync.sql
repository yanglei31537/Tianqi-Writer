CREATE TABLE `webdav_setting` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`endpoint` text NOT NULL,
	`username` text DEFAULT '' NOT NULL,
	`encrypted_password` text NOT NULL,
	`auth_type` text DEFAULT 'password' NOT NULL,
	`remote_path` text DEFAULT '/TianqiWriter' NOT NULL,
	`last_upload_at` integer,
	`last_download_at` integer,
	`last_success_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `webdav_setting_user_unique` ON `webdav_setting` (`user_id`);
