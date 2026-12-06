CREATE TABLE `scan_run_items` (
	`id` text PRIMARY KEY NOT NULL,
	`scan_run_id` text NOT NULL,
	`book_id` text,
	`library_id` text,
	`title` text NOT NULL,
	`author` text,
	`action` text NOT NULL,
	`reasons_json` text DEFAULT '[]' NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`scan_run_id`) REFERENCES `scan_runs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`book_id`) REFERENCES `books`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`library_id`) REFERENCES `libraries`(`id`) ON UPDATE no action ON DELETE set null
);--> statement-breakpoint
CREATE INDEX `idx_scan_run_items_run_id` ON `scan_run_items` (`scan_run_id`);--> statement-breakpoint
CREATE INDEX `idx_scan_run_items_run_action` ON `scan_run_items` (`scan_run_id`,`action`);
