ALTER TABLE `books` ADD `loudness_i` real;
--> statement-breakpoint
ALTER TABLE `books` ADD `loudness_tp` real;
--> statement-breakpoint
ALTER TABLE `books` ADD `loudness_lra` real;
--> statement-breakpoint
ALTER TABLE `books` ADD `loudness_analyzed_at` text;
--> statement-breakpoint
ALTER TABLE `user_preferences` ADD `auto_normalize_enabled` integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE `user_preferences` ADD `voice_leveler_enabled` integer DEFAULT 0 NOT NULL;
