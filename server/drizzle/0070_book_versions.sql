CREATE TABLE `book_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`book_id` text NOT NULL,
	`label` text NOT NULL,
	`format` text NOT NULL,
	`codec` text,
	`bitrate` integer,
	`mono` integer DEFAULT false NOT NULL,
	`is_primary` integer DEFAULT false NOT NULL,
	`storage_subdir` text,
	`track_count` integer DEFAULT 0 NOT NULL,
	`total_size_bytes` integer DEFAULT 0 NOT NULL,
	`duration_sec` real DEFAULT 0 NOT NULL,
	`source_version_id` text,
	`created_from` text DEFAULT 'scan' NOT NULL,
	`trashed_at` text,
	`trashed_recycle_dir` text,
	`trashed_by_user_id` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`book_id`) REFERENCES `books`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`trashed_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_book_versions_book_id` ON `book_versions` (`book_id`);
--> statement-breakpoint
CREATE INDEX `idx_book_versions_book_primary` ON `book_versions` (`book_id`,`is_primary`);
--> statement-breakpoint
CREATE INDEX `idx_book_versions_trashed_at` ON `book_versions` (`trashed_at`);
--> statement-breakpoint
ALTER TABLE `tracks` ADD `version_id` text REFERENCES `book_versions`(`id`) ON DELETE cascade;
--> statement-breakpoint
CREATE INDEX `idx_tracks_version_id` ON `tracks` (`version_id`);
--> statement-breakpoint
ALTER TABLE `progress` ADD `preferred_version_id` text REFERENCES `book_versions`(`id`) ON DELETE set null;
--> statement-breakpoint
INSERT INTO `book_versions` (
	`id`,
	`book_id`,
	`label`,
	`format`,
	`codec`,
	`bitrate`,
	`mono`,
	`is_primary`,
	`storage_subdir`,
	`track_count`,
	`total_size_bytes`,
	`duration_sec`,
	`created_from`,
	`created_at`,
	`updated_at`
)
SELECT
	'ver-' || `b`.`id`,
	`b`.`id`,
	'Original',
	COALESCE(
		(
			SELECT LOWER(REPLACE(SUBSTR(`t`.`filename`, INSTR(`t`.`filename`, '.') + 1), '.', ''))
			FROM `tracks` `t`
			WHERE `t`.`book_id` = `b`.`id` AND `t`.`missing_at` IS NULL
			ORDER BY `t`.`track_index` ASC
			LIMIT 1
		),
		'audio'
	),
	(
		SELECT `t`.`codec`
		FROM `tracks` `t`
		WHERE `t`.`book_id` = `b`.`id` AND `t`.`missing_at` IS NULL
		ORDER BY `t`.`track_index` ASC
		LIMIT 1
	),
	(
		SELECT `t`.`bitrate`
		FROM `tracks` `t`
		WHERE `t`.`book_id` = `b`.`id` AND `t`.`missing_at` IS NULL
		ORDER BY `t`.`track_index` ASC
		LIMIT 1
	),
	0,
	1,
	NULL,
	(SELECT COUNT(*) FROM `tracks` `t` WHERE `t`.`book_id` = `b`.`id` AND `t`.`missing_at` IS NULL),
	COALESCE((SELECT SUM(`t`.`size_bytes`) FROM `tracks` `t` WHERE `t`.`book_id` = `b`.`id` AND `t`.`missing_at` IS NULL), 0),
	COALESCE(`b`.`duration_sec`, 0),
	'scan',
	`b`.`created_at`,
	`b`.`updated_at`
FROM `books` `b`
WHERE EXISTS (SELECT 1 FROM `tracks` `t` WHERE `t`.`book_id` = `b`.`id`);
--> statement-breakpoint
UPDATE `tracks`
SET `version_id` = 'ver-' || `book_id`
WHERE `version_id` IS NULL
  AND EXISTS (SELECT 1 FROM `book_versions` `v` WHERE `v`.`id` = 'ver-' || `tracks`.`book_id`);
