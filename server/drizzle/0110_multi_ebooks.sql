CREATE TABLE `__new_book_ebooks` (
	`id` text PRIMARY KEY NOT NULL,
	`book_id` text NOT NULL,
	`label` text,
	`is_primary` integer NOT NULL DEFAULT 0,
	`storage_kind` text NOT NULL DEFAULT 'library',
	`folder_id` text,
	`relative_path` text NOT NULL,
	`filename` text NOT NULL,
	`mime_type` text NOT NULL DEFAULT 'application/epub+zip',
	`size_bytes` integer NOT NULL,
	`mtime_ms` integer NOT NULL,
	`sha256` text NOT NULL,
	`source` text NOT NULL DEFAULT 'scan',
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`book_id`) REFERENCES `books`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`folder_id`) REFERENCES `library_folders`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
INSERT INTO `__new_book_ebooks` (
	`id`,
	`book_id`,
	`label`,
	`is_primary`,
	`storage_kind`,
	`folder_id`,
	`relative_path`,
	`filename`,
	`mime_type`,
	`size_bytes`,
	`mtime_ms`,
	`sha256`,
	`source`,
	`created_at`,
	`updated_at`
)
SELECT
	'ebk-' || `book_id`,
	`book_id`,
	NULL,
	1,
	`storage_kind`,
	`folder_id`,
	`relative_path`,
	`filename`,
	`mime_type`,
	`size_bytes`,
	`mtime_ms`,
	`sha256`,
	`source`,
	`created_at`,
	`updated_at`
FROM `book_ebooks`;
--> statement-breakpoint
DROP TABLE `book_ebooks`;
--> statement-breakpoint
ALTER TABLE `__new_book_ebooks` RENAME TO `book_ebooks`;
--> statement-breakpoint
CREATE INDEX `idx_book_ebooks_book_primary` ON `book_ebooks` (`book_id`, `is_primary`);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_book_ebooks_single_primary` ON `book_ebooks` (`book_id`) WHERE `is_primary` = 1;
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_book_ebooks_book_storage_path` ON `book_ebooks` (`book_id`, `storage_kind`, `relative_path`);
--> statement-breakpoint
CREATE INDEX `idx_book_ebooks_folder_id` ON `book_ebooks` (`folder_id`);
--> statement-breakpoint
CREATE INDEX `idx_book_ebooks_sha256` ON `book_ebooks` (`sha256`);
--> statement-breakpoint
ALTER TABLE `archived_reading_progress` ADD `ebook_filename` text;
--> statement-breakpoint
CREATE TABLE `__new_book_ebook_alignments` (
	`book_id` text NOT NULL,
	`ebook_id` text NOT NULL,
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
	PRIMARY KEY(`ebook_id`, `version_id`),
	FOREIGN KEY (`book_id`) REFERENCES `books`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`ebook_id`) REFERENCES `book_ebooks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_book_ebook_alignments` (
	`book_id`,
	`ebook_id`,
	`version_id`,
	`ebook_sha256`,
	`status`,
	`alignment_path`,
	`cue_count`,
	`matched_ratio`,
	`whisper_model`,
	`duration_ms`,
	`error`,
	`created_at`,
	`updated_at`
)
SELECT
	a.`book_id`,
	e.`id`,
	a.`version_id`,
	a.`ebook_sha256`,
	a.`status`,
	a.`alignment_path`,
	a.`cue_count`,
	a.`matched_ratio`,
	a.`whisper_model`,
	a.`duration_ms`,
	a.`error`,
	a.`created_at`,
	a.`updated_at`
FROM `book_ebook_alignments` a
INNER JOIN `book_ebooks` e ON e.`book_id` = a.`book_id`;
--> statement-breakpoint
DROP TABLE `book_ebook_alignments`;
--> statement-breakpoint
ALTER TABLE `__new_book_ebook_alignments` RENAME TO `book_ebook_alignments`;
--> statement-breakpoint
CREATE INDEX `idx_book_ebook_alignments_book_id` ON `book_ebook_alignments` (`book_id`);
--> statement-breakpoint
CREATE INDEX `idx_book_ebook_alignments_ebook_id` ON `book_ebook_alignments` (`ebook_id`);
--> statement-breakpoint
INSERT OR IGNORE INTO `archived_reading_progress` (
	`id`,
	`user_id`,
	`asin`,
	`isbn`,
	`ebook_sha256`,
	`ebook_filename`,
	`title_norm`,
	`author_norm`,
	`relative_path_norm`,
	`cfi`,
	`fraction`,
	`chapter_index`,
	`chapter_title`,
	`chapter_fraction`,
	`client_updated_at`,
	`server_updated_at`,
	`archived_at`
)
SELECT
	'mig-rp-' || rp.`user_id` || '-' || rp.`book_id`,
	rp.`user_id`,
	b.`asin`,
	b.`isbn`,
	rp.`ebook_sha256`,
	NULL,
	lower(trim(b.`title`)),
	CASE WHEN b.`author` IS NOT NULL THEN lower(trim(b.`author`)) ELSE NULL END,
	lower(trim(b.`relative_path`)),
	rp.`cfi`,
	rp.`fraction`,
	rp.`chapter_index`,
	rp.`chapter_title`,
	rp.`chapter_fraction`,
	rp.`client_updated_at`,
	rp.`server_updated_at`,
	rp.`server_updated_at`
FROM `reading_progress` rp
INNER JOIN `users` u ON u.`id` = rp.`user_id`
INNER JOIN `books` b ON b.`id` = rp.`book_id`
LEFT JOIN `book_ebooks` e ON e.`book_id` = rp.`book_id`
WHERE e.`id` IS NULL;
--> statement-breakpoint
CREATE TABLE `__new_reading_progress` (
	`user_id` text NOT NULL,
	`book_id` text NOT NULL,
	`ebook_id` text NOT NULL,
	`cfi` text,
	`fraction` real NOT NULL DEFAULT 0,
	`chapter_index` integer,
	`chapter_title` text,
	`chapter_fraction` real,
	`ebook_sha256` text,
	`client_updated_at` text NOT NULL,
	`server_updated_at` text NOT NULL,
	PRIMARY KEY(`user_id`, `ebook_id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`book_id`) REFERENCES `books`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`ebook_id`) REFERENCES `book_ebooks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_reading_progress` (
	`user_id`,
	`book_id`,
	`ebook_id`,
	`cfi`,
	`fraction`,
	`chapter_index`,
	`chapter_title`,
	`chapter_fraction`,
	`ebook_sha256`,
	`client_updated_at`,
	`server_updated_at`
)
SELECT
	rp.`user_id`,
	rp.`book_id`,
	e.`id`,
	rp.`cfi`,
	rp.`fraction`,
	rp.`chapter_index`,
	rp.`chapter_title`,
	rp.`chapter_fraction`,
	COALESCE(rp.`ebook_sha256`, e.`sha256`),
	rp.`client_updated_at`,
	rp.`server_updated_at`
FROM `reading_progress` rp
INNER JOIN `book_ebooks` e ON e.`book_id` = rp.`book_id`;
--> statement-breakpoint
DROP TABLE `reading_progress`;
--> statement-breakpoint
ALTER TABLE `__new_reading_progress` RENAME TO `reading_progress`;
--> statement-breakpoint
CREATE INDEX `idx_reading_progress_user_updated` ON `reading_progress` (`user_id`, `server_updated_at`);
--> statement-breakpoint
CREATE INDEX `idx_reading_progress_user_book` ON `reading_progress` (`user_id`, `book_id`);
--> statement-breakpoint
CREATE INDEX `idx_reading_progress_book_id` ON `reading_progress` (`book_id`);
--> statement-breakpoint
CREATE INDEX `idx_reading_progress_ebook_id` ON `reading_progress` (`ebook_id`);
