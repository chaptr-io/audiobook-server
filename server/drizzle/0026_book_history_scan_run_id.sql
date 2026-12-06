ALTER TABLE `book_history` ADD `scan_run_id` text REFERENCES `scan_runs`(`id`) ON DELETE SET NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_book_history_scan_run_id` ON `book_history` (`scan_run_id`);
