PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_user_preferences` (
	`user_id` text PRIMARY KEY NOT NULL,
	`use_chapter_track` integer DEFAULT true NOT NULL,
	`show_chapter_skip_buttons` integer DEFAULT false NOT NULL,
	`rewind_sec` integer DEFAULT 15 NOT NULL,
	`forward_sec` integer DEFAULT 15 NOT NULL,
	`smart_rewind_enabled` integer DEFAULT false NOT NULL,
	`smart_rewind_max_sec` integer DEFAULT 30 NOT NULL,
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
	`headset_rewind_tone_enabled` integer DEFAULT false NOT NULL,
	`headset_rewind_tone_preset` text DEFAULT 'soft_ping' NOT NULL,
	`headset_rewind_tone_loudness` integer,
	`headset_rewind_tone_duck_percent` integer DEFAULT 0 NOT NULL,
	`page_transition_ms` integer DEFAULT 0 NOT NULL,
	`theme` text DEFAULT 'oled-black' NOT NULL,
	`custom_themes` text DEFAULT '[]' NOT NULL,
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
	`search_all_libraries` integer DEFAULT false NOT NULL,
	`daily_goal_minutes` integer DEFAULT 30 NOT NULL,
	`annual_books_goal` integer DEFAULT 0 NOT NULL,
	`home_layout` text,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_user_preferences`("user_id", "use_chapter_track", "show_chapter_skip_buttons", "rewind_sec", "forward_sec", "smart_rewind_enabled", "smart_rewind_max_sec", "shake_to_reset_sleep_timer", "shake_to_reset_intensity", "shake_to_reset_window_sec", "sleep_timer_reset_tone_enabled", "sleep_timer_reset_tone_preset", "sleep_timer_reset_tone_loudness", "sleep_timer_reset_tone_duck_percent", "sleep_timer_warning_tone_enabled", "sleep_timer_warning_lead_sec", "sleep_timer_warning_tone_preset", "sleep_timer_warning_tone_loudness", "sleep_timer_warning_tone_duck_percent", "headset_rewind_tone_enabled", "headset_rewind_tone_preset", "headset_rewind_tone_loudness", "headset_rewind_tone_duck_percent", "page_transition_ms", "theme", "custom_themes", "theme_style", "android_theme", "android_theme_style", "eq_preset", "eq_bands", "default_playback_rate", "default_volume_boost_db", "auto_normalize_enabled", "drc_enabled", "custom_search_links", "search_all_libraries", "daily_goal_minutes", "annual_books_goal", "home_layout", "updated_at") SELECT "user_id", "use_chapter_track", "show_chapter_skip_buttons", "rewind_sec", "forward_sec", "smart_rewind_enabled", "smart_rewind_max_sec", "shake_to_reset_sleep_timer", "shake_to_reset_intensity", "shake_to_reset_window_sec", "sleep_timer_reset_tone_enabled", "sleep_timer_reset_tone_preset", "sleep_timer_reset_tone_loudness", "sleep_timer_reset_tone_duck_percent", "sleep_timer_warning_tone_enabled", "sleep_timer_warning_lead_sec", "sleep_timer_warning_tone_preset", "sleep_timer_warning_tone_loudness", "sleep_timer_warning_tone_duck_percent", "headset_rewind_tone_enabled", "headset_rewind_tone_preset", "headset_rewind_tone_loudness", "headset_rewind_tone_duck_percent", "page_transition_ms", "theme", "custom_themes", "theme_style", "android_theme", "android_theme_style", "eq_preset", "eq_bands", "default_playback_rate", "default_volume_boost_db", "auto_normalize_enabled", "drc_enabled", "custom_search_links", "search_all_libraries", "daily_goal_minutes", "annual_books_goal", "home_layout", "updated_at" FROM `user_preferences`;--> statement-breakpoint
DROP TABLE `user_preferences`;--> statement-breakpoint
ALTER TABLE `__new_user_preferences` RENAME TO `user_preferences`;--> statement-breakpoint
PRAGMA foreign_keys=ON;
--> statement-breakpoint
UPDATE `user_preferences` SET `sleep_timer_reset_tone_duck_percent` = 0, `sleep_timer_warning_tone_duck_percent` = 0, `headset_rewind_tone_duck_percent` = 0;
