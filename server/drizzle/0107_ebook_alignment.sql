CREATE TABLE `book_ebook_alignments` (
	`book_id` text NOT NULL,
	`version_id` text NOT NULL,
	`ebook_sha256` text NOT NULL,
	`status` text NOT NULL DEFAULT 'ready',
	`alignment_path` text NOT NULL,
	`cue_count` integer NOT NULL DEFAULT 0,
	`matched_ratio` real NOT NULL DEFAULT 0,
	`whisper_model` text,
	`duration_ms` integer,
	`error` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`book_id`, `version_id`),
	FOREIGN KEY (`book_id`) REFERENCES `books`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_book_ebook_alignments_book_id` ON `book_ebook_alignments` (`book_id`);
