CREATE TABLE IF NOT EXISTS `batch_jobs` (
	`job_id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`owner_user_id` text REFERENCES `users`(`id`) ON DELETE cascade,
	`status` text NOT NULL,
	`started_at` text NOT NULL,
	`finished_at` text,
	`state_json` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_batch_jobs_started_at` ON `batch_jobs` (`started_at`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `user_dismissed_batch_jobs` (
	`user_id` text NOT NULL REFERENCES `users`(`id`) ON DELETE cascade,
	`job_id` text NOT NULL REFERENCES `batch_jobs`(`job_id`) ON DELETE cascade,
	`dismissed_at` text NOT NULL,
	PRIMARY KEY(`user_id`, `job_id`)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_user_dismissed_batch_jobs_user_id` ON `user_dismissed_batch_jobs` (`user_id`);
