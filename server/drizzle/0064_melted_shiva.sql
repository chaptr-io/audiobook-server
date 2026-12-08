CREATE TABLE `archived_book_bookmarks` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`asin` text,
	`isbn` text,
	`normalized_title` text NOT NULL,
	`normalized_author` text,
	`relative_path` text NOT NULL,
	`duration_sec` real DEFAULT 0 NOT NULL,
	`track_index` integer,
	`position_sec` real DEFAULT 0 NOT NULL,
	`time_sec` real DEFAULT 0 NOT NULL,
	`title` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`archived_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_archived_bookmarks_user_id` ON `archived_book_bookmarks` (`user_id`);--> statement-breakpoint
CREATE INDEX `idx_archived_bookmarks_asin` ON `archived_book_bookmarks` (`asin`);--> statement-breakpoint
CREATE INDEX `idx_archived_bookmarks_isbn` ON `archived_book_bookmarks` (`isbn`);--> statement-breakpoint
CREATE INDEX `idx_archived_bookmarks_rel_path` ON `archived_book_bookmarks` (`relative_path`);--> statement-breakpoint
CREATE INDEX `idx_archived_bookmarks_title_author` ON `archived_book_bookmarks` (`normalized_title`,`normalized_author`);--> statement-breakpoint
CREATE TABLE `archived_book_progress` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`asin` text,
	`isbn` text,
	`normalized_title` text NOT NULL,
	`normalized_author` text,
	`relative_path` text NOT NULL,
	`duration_sec` real DEFAULT 0 NOT NULL,
	`track_index` integer,
	`position_sec` real DEFAULT 0 NOT NULL,
	`is_finished` integer DEFAULT false NOT NULL,
	`finished_at` text,
	`credit_duration` integer DEFAULT true NOT NULL,
	`playback_rate` real,
	`volume_boost_db` integer,
	`auto_normalize_enabled` integer,
	`drc_enabled` integer,
	`eq_preset` text,
	`eq_bands` text,
	`client_updated_at` text NOT NULL,
	`server_updated_at` text NOT NULL,
	`archived_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_archived_progress_user_id` ON `archived_book_progress` (`user_id`);--> statement-breakpoint
CREATE INDEX `idx_archived_progress_asin` ON `archived_book_progress` (`asin`);--> statement-breakpoint
CREATE INDEX `idx_archived_progress_isbn` ON `archived_book_progress` (`isbn`);--> statement-breakpoint
CREATE INDEX `idx_archived_progress_rel_path` ON `archived_book_progress` (`relative_path`);--> statement-breakpoint
CREATE INDEX `idx_archived_progress_title_author` ON `archived_book_progress` (`normalized_title`,`normalized_author`);