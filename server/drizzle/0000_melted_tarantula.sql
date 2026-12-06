CREATE TABLE `books` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`author` text,
	`narrator` text,
	`series` text,
	`series_index` text,
	`description` text,
	`published_year` integer,
	`duration_sec` real DEFAULT 0 NOT NULL,
	`relative_path` text NOT NULL,
	`is_single_file` integer DEFAULT false NOT NULL,
	`cover_path` text,
	`cover_mime` text,
	`missing_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `books_relative_path_unique` ON `books` (`relative_path`);--> statement-breakpoint
CREATE INDEX `idx_books_missing_at` ON `books` (`missing_at`);--> statement-breakpoint
CREATE INDEX `idx_books_title` ON `books` (`title`);--> statement-breakpoint
CREATE TABLE `chapters` (
	`id` text PRIMARY KEY NOT NULL,
	`book_id` text NOT NULL,
	`track_id` text NOT NULL,
	`chapter_index` integer NOT NULL,
	`title` text NOT NULL,
	`start_sec` real NOT NULL,
	`end_sec` real NOT NULL,
	FOREIGN KEY (`book_id`) REFERENCES `books`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`track_id`) REFERENCES `tracks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_chapters_book_id` ON `chapters` (`book_id`);--> statement-breakpoint
CREATE INDEX `idx_chapters_track_id` ON `chapters` (`track_id`);--> statement-breakpoint
CREATE TABLE `progress` (
	`user_id` text NOT NULL,
	`book_id` text NOT NULL,
	`track_id` text,
	`position_sec` real DEFAULT 0 NOT NULL,
	`is_finished` integer DEFAULT false NOT NULL,
	`finished_at` text,
	`client_updated_at` text NOT NULL,
	`server_updated_at` text NOT NULL,
	PRIMARY KEY(`user_id`, `book_id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`book_id`) REFERENCES `books`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`track_id`) REFERENCES `tracks`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_progress_user_updated` ON `progress` (`user_id`,`server_updated_at`);--> statement-breakpoint
CREATE TABLE `scan_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`status` text NOT NULL,
	`triggered_by` text,
	`started_at` text NOT NULL,
	`finished_at` text,
	`books_added` integer DEFAULT 0 NOT NULL,
	`books_updated` integer DEFAULT 0 NOT NULL,
	`books_missing` integer DEFAULT 0 NOT NULL,
	`tracks_scanned` integer DEFAULT 0 NOT NULL,
	`tracks_skipped` integer DEFAULT 0 NOT NULL,
	`tracks_moved` integer DEFAULT 0 NOT NULL,
	`error` text,
	FOREIGN KEY (`triggered_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`refresh_token_hash` text NOT NULL,
	`prev_refresh_token_hash` text,
	`prev_token_grace_until` text,
	`device_name` text,
	`user_agent` text,
	`created_at` text NOT NULL,
	`last_used_at` text NOT NULL,
	`expires_at` text NOT NULL,
	`revoked_at` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sessions_refresh_token_hash_unique` ON `sessions` (`refresh_token_hash`);--> statement-breakpoint
CREATE INDEX `idx_sessions_user_id` ON `sessions` (`user_id`);--> statement-breakpoint
CREATE INDEX `idx_sessions_prev_token_hash` ON `sessions` (`prev_refresh_token_hash`);--> statement-breakpoint
CREATE TABLE `tracks` (
	`id` text PRIMARY KEY NOT NULL,
	`book_id` text NOT NULL,
	`relative_path` text NOT NULL,
	`filename` text NOT NULL,
	`title` text,
	`track_index` integer NOT NULL,
	`disc_number` integer,
	`track_number` integer,
	`duration_sec` real DEFAULT 0 NOT NULL,
	`size_bytes` integer NOT NULL,
	`mtime_ms` integer NOT NULL,
	`fingerprint` text NOT NULL,
	`mime_type` text NOT NULL,
	`codec` text,
	`bitrate` integer,
	`missing_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`book_id`) REFERENCES `books`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tracks_relative_path_unique` ON `tracks` (`relative_path`);--> statement-breakpoint
CREATE INDEX `idx_tracks_book_id` ON `tracks` (`book_id`);--> statement-breakpoint
CREATE INDEX `idx_tracks_fingerprint` ON `tracks` (`fingerprint`);--> statement-breakpoint
CREATE INDEX `idx_tracks_missing_at` ON `tracks` (`missing_at`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`username` text NOT NULL,
	`username_lower` text NOT NULL,
	`password_hash` text NOT NULL,
	`role` text DEFAULT 'user' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_username_lower_unique` ON `users` (`username_lower`);