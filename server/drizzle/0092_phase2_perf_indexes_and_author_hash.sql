ALTER TABLE `authors` ADD COLUMN `image_hash` text;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_playback_pos_history_book_id` ON `playback_position_history` (`book_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_user_dismissed_batch_jobs_job_id` ON `user_dismissed_batch_jobs` (`job_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_books_trashed_by_user_id` ON `books` (`trashed_by_user_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_book_versions_trashed_by_user_id` ON `book_versions` (`trashed_by_user_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_scan_runs_triggered_by` ON `scan_runs` (`triggered_by`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_scan_run_items_library_id` ON `scan_run_items` (`library_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_series_tracked_library_id` ON `series` (`tracked_library_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_book_history_actor_user_id` ON `book_history` (`actor_user_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_inbox_history_library_id` ON `inbox_history` (`library_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_inbox_history_actor_user_id` ON `inbox_history` (`actor_user_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_book_path_history_actor_user_id` ON `book_path_history` (`actor_user_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_recycled_inbox_items_trashed_by_user_id` ON `recycled_inbox_items` (`trashed_by_user_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_books_author` ON `books` (`author`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_books_library_missing_trashed_title` ON `books` (`library_id`, `missing_at`, `trashed_at`, `title`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_books_has_file_metadata` ON `books` (`library_id`) WHERE `file_metadata_json` IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_book_versions_updated_at` ON `book_versions` (`updated_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_libraries_updated_at` ON `libraries` (`updated_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_user_hardcover_books_user_updated` ON `user_hardcover_books` (`user_id`, `updated_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_tracked_books_updated_at` ON `tracked_books` (`updated_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_tracked_books_published_date` ON `tracked_books` (`published_date`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_unmonitored_missing_books_created_at` ON `unmonitored_missing_books` (`created_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_sessions_expires_at` ON `sessions` (`expires_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_batch_jobs_status_started_at` ON `batch_jobs` (`status`, `started_at`);
