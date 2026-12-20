ALTER TABLE `user_preferences` ADD `auto_play_next_in_series` integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE `user_preferences` ADD `auto_play_next_include_decimals` integer DEFAULT 1 NOT NULL;
