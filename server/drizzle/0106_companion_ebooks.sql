CREATE TABLE `book_ebooks` (
	`book_id` text PRIMARY KEY NOT NULL,
	`storage_kind` text NOT NULL DEFAULT 'library',
	`folder_id` text,
	`relative_path` text NOT NULL,
	`filename` text NOT NULL,
	`mime_type` text NOT NULL DEFAULT 'application/epub+zip',
	`size_bytes` integer NOT NULL,
	`mtime_ms` integer NOT NULL,
	`sha256` text NOT NULL,
	`source` text NOT NULL DEFAULT 'scan',
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`book_id`) REFERENCES `books`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`folder_id`) REFERENCES `library_folders`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_book_ebooks_folder_id` ON `book_ebooks` (`folder_id`);
--> statement-breakpoint
CREATE INDEX `idx_book_ebooks_sha256` ON `book_ebooks` (`sha256`);
--> statement-breakpoint
CREATE TABLE `reading_progress` (
	`user_id` text NOT NULL,
	`book_id` text NOT NULL,
	`cfi` text,
	`fraction` real NOT NULL DEFAULT 0,
	`chapter_index` integer,
	`chapter_title` text,
	`chapter_fraction` real,
	`ebook_sha256` text,
	`client_updated_at` text NOT NULL,
	`server_updated_at` text NOT NULL,
	PRIMARY KEY(`user_id`, `book_id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`book_id`) REFERENCES `books`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_reading_progress_user_updated` ON `reading_progress` (`user_id`,`server_updated_at`);
--> statement-breakpoint
CREATE INDEX `idx_reading_progress_book_id` ON `reading_progress` (`book_id`);
--> statement-breakpoint
ALTER TABLE `user_preferences` ADD `reader_settings` text;
