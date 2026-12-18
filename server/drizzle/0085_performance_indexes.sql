-- Composite, sort/ETag, and foreign-key indexes for large-library scaling
CREATE INDEX IF NOT EXISTS `idx_tracks_book_missing_index` ON `tracks` (`book_id`, `missing_at`, `track_index`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_tracks_version_missing_index` ON `tracks` (`version_id`, `missing_at`, `track_index`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_listening_sessions_user_ended` ON `listening_sessions` (`user_id`, `ended_at`, `started_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_listening_sessions_user_lib_ended` ON `listening_sessions` (`user_id`, `library_id`, `ended_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_progress_user_finished_updated` ON `progress` (`user_id`, `is_finished`, `server_updated_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_book_versions_non_primary` ON `book_versions` (`book_id`, `id`) WHERE `is_primary` = 0;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_books_updated_at` ON `books` (`updated_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_books_created_at` ON `books` (`created_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_books_published_date` ON `books` (`published_date`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_books_duration_sec` ON `books` (`duration_sec`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_authors_updated_at` ON `authors` (`updated_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_series_updated_at` ON `series` (`updated_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_narrators_updated_at` ON `narrators` (`updated_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_progress_track_id` ON `progress` (`track_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_progress_preferred_version_id` ON `progress` (`preferred_version_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_bookmarks_track_id` ON `bookmarks` (`track_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_playback_pos_history_track_id` ON `playback_position_history` (`track_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_listening_sessions_library_id` ON `listening_sessions` (`library_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_scan_run_items_book_id` ON `scan_run_items` (`book_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_inbox_history_book_id` ON `inbox_history` (`book_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_batch_jobs_owner_user_id` ON `batch_jobs` (`owner_user_id`);
