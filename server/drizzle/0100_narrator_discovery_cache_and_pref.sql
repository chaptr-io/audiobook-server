ALTER TABLE `narrators` ADD `audible_missing_count` integer;--> statement-breakpoint
ALTER TABLE `narrators` ADD `audible_missing_json` text;--> statement-breakpoint
ALTER TABLE `narrators` ADD `audible_checked_at` text;--> statement-breakpoint
ALTER TABLE `narrators` ADD `audible_checked_region` text;--> statement-breakpoint
ALTER TABLE `narrators` ADD `audible_include_hardcover` integer;--> statement-breakpoint
ALTER TABLE `user_preferences` ADD `narrator_discovery_include_hardcover` integer DEFAULT 0 NOT NULL;
