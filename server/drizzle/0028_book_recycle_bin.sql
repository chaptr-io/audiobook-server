ALTER TABLE `books` ADD `trashed_at` text;--> statement-breakpoint
ALTER TABLE `books` ADD `trashed_original_relative_path` text;--> statement-breakpoint
ALTER TABLE `books` ADD `trashed_by_user_id` text REFERENCES users(id) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE `books` ADD `trashed_files_moved` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `books` ADD `trashed_size_bytes` integer;--> statement-breakpoint
CREATE INDEX `idx_books_trashed_at` ON `books` (`trashed_at`);
