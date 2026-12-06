ALTER TABLE `user_preferences` ADD `tone_loudness` integer DEFAULT 80 NOT NULL;
--> statement-breakpoint
ALTER TABLE `user_preferences` ADD `shake_to_reset_window_sec` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `user_preferences` ADD `sleep_timer_reset_tone_enabled` integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE `user_preferences` ADD `sleep_timer_reset_tone_preset` text DEFAULT 'soft_chime' NOT NULL;
--> statement-breakpoint
ALTER TABLE `user_preferences` ADD `sleep_timer_reset_tone_loudness` integer;
--> statement-breakpoint
ALTER TABLE `user_preferences` ADD `sleep_timer_warning_tone_enabled` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `user_preferences` ADD `sleep_timer_warning_lead_sec` integer DEFAULT 30 NOT NULL;
--> statement-breakpoint
ALTER TABLE `user_preferences` ADD `sleep_timer_warning_tone_preset` text DEFAULT 'soft_chime' NOT NULL;
--> statement-breakpoint
ALTER TABLE `user_preferences` ADD `sleep_timer_warning_tone_loudness` integer;
