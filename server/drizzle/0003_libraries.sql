CREATE TABLE `libraries` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`icon` text DEFAULT 'headphones' NOT NULL,
	`display_order` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);--> statement-breakpoint
CREATE TABLE `library_folders` (
	`id` text PRIMARY KEY NOT NULL,
	`library_id` text NOT NULL,
	`full_path` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`library_id`) REFERENCES `libraries`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE INDEX `idx_library_folders_library_id` ON `library_folders` (`library_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_library_folders_library_path` ON `library_folders` (`library_id`,`full_path`);--> statement-breakpoint
DROP INDEX `books_relative_path_unique`;--> statement-breakpoint
ALTER TABLE `books` ADD `library_id` text REFERENCES `libraries`(`id`) ON DELETE cascade;--> statement-breakpoint
ALTER TABLE `books` ADD `folder_id` text REFERENCES `library_folders`(`id`) ON DELETE cascade;--> statement-breakpoint
CREATE INDEX `idx_books_library_id` ON `books` (`library_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_books_folder_relative_path` ON `books` (`folder_id`,`relative_path`);--> statement-breakpoint
DROP INDEX `tracks_relative_path_unique`;--> statement-breakpoint
ALTER TABLE `tracks` ADD `folder_id` text REFERENCES `library_folders`(`id`) ON DELETE cascade;--> statement-breakpoint
CREATE UNIQUE INDEX `idx_tracks_folder_relative_path` ON `tracks` (`folder_id`,`relative_path`);--> statement-breakpoint
ALTER TABLE `scan_runs` ADD `library_id` text REFERENCES `libraries`(`id`) ON DELETE set null;--> statement-breakpoint
CREATE INDEX `idx_scan_runs_library_id` ON `scan_runs` (`library_id`);
