CREATE TABLE `bookmarks` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`book_id` text NOT NULL,
	`track_id` text,
	`position_sec` real DEFAULT 0 NOT NULL,
	`time_sec` real DEFAULT 0 NOT NULL,
	`title` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`book_id`) REFERENCES `books`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`track_id`) REFERENCES `tracks`(`id`) ON UPDATE no action ON DELETE set null
);--> statement-breakpoint
CREATE INDEX `idx_bookmarks_user_book_time` ON `bookmarks` (`user_id`,`book_id`,`time_sec`);--> statement-breakpoint
CREATE INDEX `idx_bookmarks_book_id` ON `bookmarks` (`book_id`);--> statement-breakpoint
CREATE TABLE `user_preferences` (
	`user_id` text PRIMARY KEY NOT NULL,
	`use_chapter_track` integer DEFAULT 0 NOT NULL,
	`rewind_sec` integer DEFAULT 15 NOT NULL,
	`forward_sec` integer DEFAULT 30 NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
