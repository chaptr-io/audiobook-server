CREATE TABLE `activity_log` (
	`id` text PRIMARY KEY NOT NULL,
	`category` text NOT NULL,
	`action` text NOT NULL,
	`status` text DEFAULT 'completed' NOT NULL,
	`summary` text NOT NULL,
	`actor_user_id` text,
	`actor_username` text,
	`target_type` text,
	`target_id` text,
	`target_label` text,
	`toast_kind` text,
	`details_json` text DEFAULT '{}' NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`actor_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_activity_log_created` ON `activity_log` (`created_at`);
--> statement-breakpoint
CREATE INDEX `idx_activity_log_category_created` ON `activity_log` (`category`,`created_at`);
--> statement-breakpoint
CREATE INDEX `idx_activity_log_status_created` ON `activity_log` (`status`,`created_at`);
--> statement-breakpoint
CREATE INDEX `idx_activity_log_toast_created` ON `activity_log` (`toast_kind`,`created_at`);
--> statement-breakpoint
CREATE INDEX `idx_activity_log_actor_created` ON `activity_log` (`actor_user_id`,`created_at`);
