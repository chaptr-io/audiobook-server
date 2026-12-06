CREATE TABLE `recycled_inbox_items` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`author` text,
	`source_kind` text NOT NULL,
	`original_relative_path` text NOT NULL,
	`bin_relative_path` text NOT NULL,
	`inbox_root_path` text NOT NULL,
	`duration_sec` real DEFAULT 0 NOT NULL,
	`size_bytes` integer,
	`files_moved` integer DEFAULT 1 NOT NULL,
	`trashed_at` text NOT NULL,
	`trashed_by_user_id` text,
	FOREIGN KEY (`trashed_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_recycled_inbox_items_trashed_at` ON `recycled_inbox_items` (`trashed_at`);
