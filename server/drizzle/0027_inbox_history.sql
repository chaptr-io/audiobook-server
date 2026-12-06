CREATE TABLE IF NOT EXISTS `inbox_history` (
	`id` text PRIMARY KEY NOT NULL,
	`action` text NOT NULL,
	`source_path` text NOT NULL,
	`title` text NOT NULL,
	`author` text,
	`book_id` text,
	`library_id` text,
	`library_name` text,
	`audible_matched` integer DEFAULT false NOT NULL,
	`actor_user_id` text,
	`actor_username` text,
	`error` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`book_id`) REFERENCES `books`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`library_id`) REFERENCES `libraries`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`actor_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_inbox_history_created` ON `inbox_history` (`created_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_inbox_history_action` ON `inbox_history` (`action`);
