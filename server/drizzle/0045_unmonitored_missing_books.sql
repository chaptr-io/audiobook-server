CREATE TABLE `unmonitored_missing_books` (
	`key` text PRIMARY KEY NOT NULL,
	`asin` text,
	`series_id` text,
	`sequence` text,
	`title` text NOT NULL,
	`author_label` text,
	`series_name` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`series_id`) REFERENCES `series`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_unmonitored_missing_books_series_id` ON `unmonitored_missing_books` (`series_id`);
