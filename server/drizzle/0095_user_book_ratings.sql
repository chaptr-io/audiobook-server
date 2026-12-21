CREATE TABLE IF NOT EXISTS `user_book_ratings` (
	`user_id` text NOT NULL,
	`book_id` text NOT NULL,
	`rating` real,
	`review` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`user_id`, `book_id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`book_id`) REFERENCES `books`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_user_book_ratings_user_id` ON `user_book_ratings` (`user_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_user_book_ratings_book_id` ON `user_book_ratings` (`book_id`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `archived_user_book_ratings` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`asin` text,
	`isbn` text,
	`normalized_title` text NOT NULL,
	`normalized_author` text,
	`relative_path` text NOT NULL,
	`duration_sec` real DEFAULT 0 NOT NULL,
	`rating` real,
	`review` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`archived_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_archived_user_ratings_user_id` ON `archived_user_book_ratings` (`user_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_archived_user_ratings_asin` ON `archived_user_book_ratings` (`asin`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_archived_user_ratings_isbn` ON `archived_user_book_ratings` (`isbn`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_archived_user_ratings_rel_path` ON `archived_user_book_ratings` (`relative_path`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_archived_user_ratings_title_author` ON `archived_user_book_ratings` (`normalized_title`,`normalized_author`);
--> statement-breakpoint
ALTER TABLE `user_hardcover_books` ADD `last_synced_rating` real;
