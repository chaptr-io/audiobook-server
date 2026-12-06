ALTER TABLE `user_preferences` ADD `default_playback_rate` real DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE `user_preferences` ADD `default_volume_boost_db` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `progress` ADD `auto_normalize_enabled` integer;
--> statement-breakpoint
ALTER TABLE `progress` ADD `drc_enabled` integer;
