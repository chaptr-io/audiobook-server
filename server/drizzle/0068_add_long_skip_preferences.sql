ALTER TABLE `user_preferences` ADD `long_rewind_sec` integer DEFAULT 300 NOT NULL;--> statement-breakpoint
ALTER TABLE `user_preferences` ADD `long_forward_sec` integer DEFAULT 300 NOT NULL;