-- Wave A & D Data Integrity Hardening Migration
-- 1. Drop orphaned legacy table server_settings (replaced by app_settings in 0016)
DROP TABLE IF EXISTS `server_settings`;
--> statement-breakpoint
-- 2. Create indexes previously only created out-of-band in db/index.ts
CREATE INDEX IF NOT EXISTS `idx_books_library_created` ON `books` (`library_id`, `created_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_progress_book_id` ON `progress` (`book_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_listening_sessions_book_id` ON `listening_sessions` (`book_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_listening_sessions_device_session_id` ON `listening_sessions` (`device_session_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_scan_runs_started_at` ON `scan_runs` (`started_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_scan_runs_library_started_at` ON `scan_runs` (`library_id`, `started_at`);
--> statement-breakpoint
-- 3. Drop redundant prefix-shadowed non-unique indexes
DROP INDEX IF EXISTS `idx_books_library_missing_trashed`;
--> statement-breakpoint
DROP INDEX IF EXISTS `idx_books_library_id`;
--> statement-breakpoint
DROP INDEX IF EXISTS `idx_tracks_book_id`;
--> statement-breakpoint
DROP INDEX IF EXISTS `idx_tracks_version_id`;
--> statement-breakpoint
DROP INDEX IF EXISTS `idx_book_versions_book_id`;
--> statement-breakpoint
DROP INDEX IF EXISTS `idx_library_folders_library_id`;
--> statement-breakpoint
DROP INDEX IF EXISTS `idx_scan_run_items_run_id`;
--> statement-breakpoint
DROP INDEX IF EXISTS `idx_scan_runs_library_id`;
--> statement-breakpoint
DROP INDEX IF EXISTS `idx_user_book_ratings_user_id`;
--> statement-breakpoint
DROP INDEX IF EXISTS `idx_user_dismissed_batch_jobs_user_id`;
--> statement-breakpoint
-- 4. Repair multi-dot book_versions.format values corrupted by 0070 INSTR(filename, '.')
UPDATE `book_versions`
SET `format` = COALESCE(
  (
    SELECT CASE
      WHEN LOWER(t.`filename`) LIKE '%.m4b' THEN 'm4b'
      WHEN LOWER(t.`filename`) LIKE '%.m4a' THEN 'm4a'
      WHEN LOWER(t.`filename`) LIKE '%.mp3' THEN 'mp3'
      WHEN LOWER(t.`filename`) LIKE '%.mp4' THEN 'mp4'
      WHEN LOWER(t.`filename`) LIKE '%.opus' THEN 'opus'
      WHEN LOWER(t.`filename`) LIKE '%.ogg' THEN 'ogg'
      WHEN LOWER(t.`filename`) LIKE '%.flac' THEN 'flac'
      WHEN LOWER(t.`filename`) LIKE '%.aac' THEN 'aac'
      WHEN LOWER(t.`filename`) LIKE '%.wav' THEN 'wav'
      WHEN LOWER(t.`filename`) LIKE '%.wma' THEN 'wma'
      WHEN LOWER(t.`filename`) LIKE '%.webm' THEN 'webm'
      WHEN LOWER(t.`filename`) LIKE '%.aiff' THEN 'aiff'
      WHEN LOWER(t.`filename`) LIKE '%.aif' THEN 'aif'
      ELSE NULL
    END
    FROM `tracks` t
    WHERE t.`version_id` = `book_versions`.`id`
    ORDER BY t.`track_index` ASC
    LIMIT 1
  ),
  'unknown'
)
WHERE LOWER(`format`) NOT IN (
  'mp3', 'm4b', 'm4a', 'mp4', 'ogg', 'opus', 'flac', 'aac', 'wav', 'wma', 'webm', 'aiff', 'aif', 'unknown'
);
--> statement-breakpoint
-- 5. Rebuild book_versions to enforce FK on source_version_id (ON DELETE SET NULL)
UPDATE `book_versions`
SET `source_version_id` = NULL
WHERE `source_version_id` IS NOT NULL
  AND `source_version_id` NOT IN (SELECT `id` FROM `book_versions`);
--> statement-breakpoint
CREATE TABLE `__new_book_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`book_id` text NOT NULL,
	`label` text NOT NULL,
	`format` text NOT NULL,
	`codec` text,
	`bitrate` integer,
	`mono` integer DEFAULT false NOT NULL,
	`is_primary` integer DEFAULT false NOT NULL,
	`storage_subdir` text,
	`track_count` integer DEFAULT 0 NOT NULL,
	`total_size_bytes` integer DEFAULT 0 NOT NULL,
	`duration_sec` real DEFAULT 0 NOT NULL,
	`source_version_id` text,
	`created_from` text DEFAULT 'scan' NOT NULL,
	`trashed_at` text,
	`trashed_recycle_dir` text,
	`trashed_by_user_id` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`book_id`) REFERENCES `books`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`source_version_id`) REFERENCES `book_versions`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`trashed_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
INSERT INTO `__new_book_versions` (
	`id`, `book_id`, `label`, `format`, `codec`, `bitrate`, `mono`, `is_primary`,
	`storage_subdir`, `track_count`, `total_size_bytes`, `duration_sec`, `source_version_id`,
	`created_from`, `trashed_at`, `trashed_recycle_dir`, `trashed_by_user_id`, `created_at`, `updated_at`
)
SELECT
	`id`, `book_id`, `label`, `format`, `codec`, `bitrate`, `mono`, `is_primary`,
	`storage_subdir`, `track_count`, `total_size_bytes`, `duration_sec`, `source_version_id`,
	`created_from`, `trashed_at`, `trashed_recycle_dir`, `trashed_by_user_id`, `created_at`, `updated_at`
FROM `book_versions`;
--> statement-breakpoint
DROP TABLE `book_versions`;
--> statement-breakpoint
ALTER TABLE `__new_book_versions` RENAME TO `book_versions`;
--> statement-breakpoint
CREATE INDEX `idx_book_versions_book_primary` ON `book_versions` (`book_id`, `is_primary`);
--> statement-breakpoint
CREATE INDEX `idx_book_versions_trashed_at` ON `book_versions` (`trashed_at`);
--> statement-breakpoint
CREATE INDEX `idx_book_versions_updated_at` ON `book_versions` (`updated_at`);
--> statement-breakpoint
CREATE INDEX `idx_book_versions_trashed_by_user_id` ON `book_versions` (`trashed_by_user_id`);
--> statement-breakpoint
CREATE INDEX `idx_book_versions_source_version_id` ON `book_versions` (`source_version_id`);
--> statement-breakpoint
CREATE INDEX `idx_book_versions_non_primary` ON `book_versions` (`book_id`, `id`) WHERE `is_primary` = 0;
--> statement-breakpoint
-- 6. Rebuild user_hardcover_settings to align min_progress_percent default (5) with schema.ts
CREATE TABLE `__new_user_hardcover_settings` (
	`user_id` text PRIMARY KEY NOT NULL,
	`encrypted_token` text,
	`hardcover_user_id` integer,
	`hardcover_username` text,
	`enabled` integer DEFAULT false NOT NULL,
	`auto_sync` integer DEFAULT true NOT NULL,
	`sync_reviews` integer DEFAULT false NOT NULL,
	`min_progress_percent` real DEFAULT 5 NOT NULL,
	`min_match_confidence` real DEFAULT 0.85 NOT NULL,
	`last_synced_at` text,
	`last_error` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_user_hardcover_settings` (
	`user_id`, `encrypted_token`, `hardcover_user_id`, `hardcover_username`, `enabled`,
	`auto_sync`, `sync_reviews`, `min_progress_percent`, `min_match_confidence`,
	`last_synced_at`, `last_error`, `created_at`, `updated_at`
)
SELECT
	`user_id`, `encrypted_token`, `hardcover_user_id`, `hardcover_username`, `enabled`,
	`auto_sync`, `sync_reviews`, `min_progress_percent`, `min_match_confidence`,
	`last_synced_at`, `last_error`, `created_at`, `updated_at`
FROM `user_hardcover_settings`;
--> statement-breakpoint
DROP TABLE `user_hardcover_settings`;
--> statement-breakpoint
ALTER TABLE `__new_user_hardcover_settings` RENAME TO `user_hardcover_settings`;
--> statement-breakpoint
-- 7. Rebuild user_preferences to align theme default ('warm-stone') with schema.ts
CREATE TABLE `__new_user_preferences` (
	`user_id` text PRIMARY KEY NOT NULL,
	`use_chapter_track` integer DEFAULT true NOT NULL,
	`show_chapter_skip_buttons` integer DEFAULT false NOT NULL,
	`rewind_sec` integer DEFAULT 15 NOT NULL,
	`forward_sec` integer DEFAULT 15 NOT NULL,
	`long_rewind_sec` integer DEFAULT 300 NOT NULL,
	`long_forward_sec` integer DEFAULT 300 NOT NULL,
	`smart_rewind_enabled` integer DEFAULT false NOT NULL,
	`smart_rewind_max_sec` integer DEFAULT 30 NOT NULL,
	`auto_play_next_in_series` integer DEFAULT true NOT NULL,
	`auto_play_next_include_decimals` integer DEFAULT true NOT NULL,
	`shake_to_reset_sleep_timer` integer DEFAULT false NOT NULL,
	`shake_to_reset_intensity` integer DEFAULT 50 NOT NULL,
	`shake_to_reset_window_sec` integer DEFAULT 0 NOT NULL,
	`sleep_timer_reset_tone_enabled` integer DEFAULT true NOT NULL,
	`sleep_timer_reset_tone_preset` text DEFAULT 'soft_chime' NOT NULL,
	`sleep_timer_reset_tone_loudness` integer,
	`sleep_timer_reset_tone_duck_percent` integer DEFAULT 0 NOT NULL,
	`sleep_timer_warning_tone_enabled` integer DEFAULT false NOT NULL,
	`sleep_timer_warning_lead_sec` integer DEFAULT 30 NOT NULL,
	`sleep_timer_warning_tone_preset` text DEFAULT 'soft_chime' NOT NULL,
	`sleep_timer_warning_tone_loudness` integer,
	`sleep_timer_warning_tone_duck_percent` integer DEFAULT 0 NOT NULL,
	`sleep_timer_fade_out_enabled` integer DEFAULT false NOT NULL,
	`sleep_timer_fade_out_sec` integer DEFAULT 30 NOT NULL,
	`headset_rewind_tone_enabled` integer DEFAULT false NOT NULL,
	`headset_rewind_tone_preset` text DEFAULT 'soft_ping' NOT NULL,
	`headset_rewind_tone_loudness` integer,
	`headset_rewind_tone_duck_percent` integer DEFAULT 0 NOT NULL,
	`page_transition_ms` integer DEFAULT 0 NOT NULL,
	`theme` text DEFAULT 'warm-stone' NOT NULL,
	`custom_themes` text DEFAULT '[]' NOT NULL,
	`favorite_themes` text DEFAULT '[]' NOT NULL,
	`theme_style` text,
	`android_theme` text,
	`android_theme_style` text,
	`eq_preset` text DEFAULT 'off' NOT NULL,
	`eq_bands` text DEFAULT '[0,0,0,0,0]' NOT NULL,
	`default_playback_rate` real DEFAULT 1 NOT NULL,
	`default_volume_boost_db` integer DEFAULT 0 NOT NULL,
	`auto_normalize_enabled` integer DEFAULT true NOT NULL,
	`drc_enabled` integer DEFAULT false NOT NULL,
	`custom_search_links` text DEFAULT '[]' NOT NULL,
	`search_links_layout` text,
	`search_all_libraries` integer DEFAULT false NOT NULL,
	`daily_goal_minutes` integer DEFAULT 30 NOT NULL,
	`annual_books_goal` integer DEFAULT 0 NOT NULL,
	`home_layout` text,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_user_preferences` (
	`user_id`, `use_chapter_track`, `show_chapter_skip_buttons`, `rewind_sec`, `forward_sec`,
	`long_rewind_sec`, `long_forward_sec`, `smart_rewind_enabled`, `smart_rewind_max_sec`,
	`auto_play_next_in_series`, `auto_play_next_include_decimals`,
	`shake_to_reset_sleep_timer`, `shake_to_reset_intensity`, `shake_to_reset_window_sec`,
	`sleep_timer_reset_tone_enabled`, `sleep_timer_reset_tone_preset`, `sleep_timer_reset_tone_loudness`,
	`sleep_timer_reset_tone_duck_percent`, `sleep_timer_warning_tone_enabled`, `sleep_timer_warning_lead_sec`,
	`sleep_timer_warning_tone_preset`, `sleep_timer_warning_tone_loudness`, `sleep_timer_warning_tone_duck_percent`,
	`sleep_timer_fade_out_enabled`, `sleep_timer_fade_out_sec`,
	`headset_rewind_tone_enabled`, `headset_rewind_tone_preset`, `headset_rewind_tone_loudness`,
	`headset_rewind_tone_duck_percent`, `page_transition_ms`, `theme`, `custom_themes`, `favorite_themes`,
	`theme_style`, `android_theme`, `android_theme_style`, `eq_preset`, `eq_bands`,
	`default_playback_rate`, `default_volume_boost_db`, `auto_normalize_enabled`, `drc_enabled`,
	`custom_search_links`, `search_links_layout`, `search_all_libraries`, `daily_goal_minutes`,
	`annual_books_goal`, `home_layout`, `updated_at`
)
SELECT
	`user_id`, `use_chapter_track`, `show_chapter_skip_buttons`, `rewind_sec`, `forward_sec`,
	`long_rewind_sec`, `long_forward_sec`, `smart_rewind_enabled`, `smart_rewind_max_sec`,
	`auto_play_next_in_series`, `auto_play_next_include_decimals`,
	`shake_to_reset_sleep_timer`, `shake_to_reset_intensity`, `shake_to_reset_window_sec`,
	`sleep_timer_reset_tone_enabled`, `sleep_timer_reset_tone_preset`, `sleep_timer_reset_tone_loudness`,
	`sleep_timer_reset_tone_duck_percent`, `sleep_timer_warning_tone_enabled`, `sleep_timer_warning_lead_sec`,
	`sleep_timer_warning_tone_preset`, `sleep_timer_warning_tone_loudness`, `sleep_timer_warning_tone_duck_percent`,
	`sleep_timer_fade_out_enabled`, `sleep_timer_fade_out_sec`,
	`headset_rewind_tone_enabled`, `headset_rewind_tone_preset`, `headset_rewind_tone_loudness`,
	`headset_rewind_tone_duck_percent`, `page_transition_ms`, `theme`, `custom_themes`, `favorite_themes`,
	`theme_style`, `android_theme`, `android_theme_style`, `eq_preset`, `eq_bands`,
	`default_playback_rate`, `default_volume_boost_db`, `auto_normalize_enabled`, `drc_enabled`,
	`custom_search_links`, `search_links_layout`, `search_all_libraries`, `daily_goal_minutes`,
	`annual_books_goal`, `home_layout`, `updated_at`
FROM `user_preferences`;
--> statement-breakpoint
DROP TABLE `user_preferences`;
--> statement-breakpoint
ALTER TABLE `__new_user_preferences` RENAME TO `user_preferences`;
--> statement-breakpoint
-- 8. Wave D archival schema extensions: overall_position_sec, archived_book_collections, archived_user_hardcover_books
ALTER TABLE `archived_book_progress` ADD COLUMN `overall_position_sec` real;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `archived_book_collections` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`collection_id` text NOT NULL,
	`asin` text,
	`isbn` text,
	`normalized_title` text NOT NULL,
	`normalized_author` text,
	`relative_path` text NOT NULL,
	`duration_sec` real DEFAULT 0 NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`added_at` text NOT NULL,
	`archived_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`collection_id`) REFERENCES `collections`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_archived_collections_user_id` ON `archived_book_collections` (`user_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_archived_collections_collection_id` ON `archived_book_collections` (`collection_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_archived_collections_asin` ON `archived_book_collections` (`asin`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_archived_collections_isbn` ON `archived_book_collections` (`isbn`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_archived_collections_rel_path` ON `archived_book_collections` (`relative_path`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_archived_collections_title_author` ON `archived_book_collections` (`normalized_title`, `normalized_author`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `archived_user_hardcover_books` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`asin` text,
	`isbn` text,
	`normalized_title` text NOT NULL,
	`normalized_author` text,
	`relative_path` text NOT NULL,
	`duration_sec` real DEFAULT 0 NOT NULL,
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
	`last_synced_finished` integer DEFAULT false NOT NULL,
	`last_synced_rating` real,
	`last_synced_review` text,
	`last_synced_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`archived_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_archived_hardcover_user_id` ON `archived_user_hardcover_books` (`user_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_archived_hardcover_asin` ON `archived_user_hardcover_books` (`asin`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_archived_hardcover_isbn` ON `archived_user_hardcover_books` (`isbn`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_archived_hardcover_rel_path` ON `archived_user_hardcover_books` (`relative_path`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_archived_hardcover_title_author` ON `archived_user_hardcover_books` (`normalized_title`, `normalized_author`);
