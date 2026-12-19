ALTER TABLE `series` ADD COLUMN `tracked` integer DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE `series` ADD COLUMN `tracked_library_id` text REFERENCES `libraries`(`id`) ON DELETE set null;
--> statement-breakpoint
ALTER TABLE `series` ADD COLUMN `tracked_author_hint` text;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_series_tracked_library` ON `series` (`tracked`, `tracked_library_id`);
