CREATE TABLE `user_hardcover_settings` (
	`user_id` text PRIMARY KEY NOT NULL,
	`encrypted_token` text,
	`hardcover_user_id` integer,
	`hardcover_username` text,
	`enabled` integer DEFAULT 0 NOT NULL,
	`auto_sync` integer DEFAULT 1 NOT NULL,
	`min_progress_percent` real DEFAULT 1 NOT NULL,
	`last_synced_at` text,
	`last_error` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `user_hardcover_books` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`book_id` text NOT NULL,
	`hardcover_book_id` integer NOT NULL,
	`hardcover_edition_id` integer,
	`hardcover_slug` text,
	`hardcover_title` text,
	`hardcover_user_book_id` integer,
	`hardcover_read_id` integer,
	`match_method` text NOT NULL,
	`edition_audio_seconds` integer,
	`edition_pages` integer,
	`last_synced_position_sec` real,
	`last_synced_finished` integer DEFAULT 0 NOT NULL,
	`last_synced_at` text,
	`last_error` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`book_id`) REFERENCES `books`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_user_hardcover_books_user_book` ON `user_hardcover_books` (`user_id`,`book_id`);
--> statement-breakpoint
CREATE INDEX `idx_user_hardcover_books_book_id` ON `user_hardcover_books` (`book_id`);
