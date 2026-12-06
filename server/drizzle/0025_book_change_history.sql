CREATE TABLE IF NOT EXISTS `book_history` (
	`id` text PRIMARY KEY NOT NULL,
	`book_id` text NOT NULL,
	`action` text NOT NULL,
	`source` text NOT NULL,
	`summary` text NOT NULL,
	`changes_json` text DEFAULT '[]' NOT NULL,
	`actor_user_id` text,
	`actor_username` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`book_id`) REFERENCES `books`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`actor_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_book_history_book_created` ON `book_history` (`book_id`,`created_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_book_history_created` ON `book_history` (`created_at`);
