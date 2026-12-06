ALTER TABLE `books` ADD `matched_source` text;
--> statement-breakpoint
ALTER TABLE `books` ADD `matched_method` text;
--> statement-breakpoint
ALTER TABLE `books` ADD `matched_at` text;
--> statement-breakpoint
CREATE INDEX `idx_books_matched_at` ON `books` (`matched_at`);
