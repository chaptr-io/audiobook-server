ALTER TABLE `user_preferences` ADD `sleep_timer_kind` text DEFAULT 'off' NOT NULL;
--> statement-breakpoint
ALTER TABLE `user_preferences` ADD `sleep_timer_minutes` integer;
--> statement-breakpoint
ALTER TABLE `user_preferences` ADD `shake_to_reset_sleep_timer` integer DEFAULT 0 NOT NULL;
