CREATE TABLE IF NOT EXISTS `tracked_books` (
	`id` text PRIMARY KEY NOT NULL,
	`library_id` text REFERENCES `libraries`(`id`) ON DELETE set null,
	`title` text NOT NULL,
	`subtitle` text,
	`authors_json` text DEFAULT '[]' NOT NULL,
	`narrators_json` text DEFAULT '[]' NOT NULL,
	`series_name` text,
	`series_sequence` text,
	`description` text,
	`published_date` text,
	`published_year` integer,
	`duration_sec` real,
	`cover_url` text,
	`asin` text,
	`isbn` text,
	`audible_url` text,
	`region` text DEFAULT 'us' NOT NULL,
	`source` text DEFAULT 'audible' NOT NULL,
	`external_id` text,
	`rating` real,
	`rating_count` integer,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_tracked_books_library_id` ON `tracked_books` (`library_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_tracked_books_asin` ON `tracked_books` (`asin`);
