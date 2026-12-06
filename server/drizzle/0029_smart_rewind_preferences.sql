ALTER TABLE `user_preferences` ADD `smart_rewind_enabled` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `user_preferences` ADD `smart_rewind_max_sec` integer DEFAULT 30 NOT NULL;
