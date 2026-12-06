ALTER TABLE `books` ADD `organized_at` text;
--> statement-breakpoint
CREATE TABLE `book_path_history` (
	`id` text PRIMARY KEY NOT NULL,
	`book_id` text NOT NULL,
	`action` text NOT NULL,
	`previous_relative_path` text,
	`new_relative_path` text NOT NULL,
	`track_changes_json` text DEFAULT '[]' NOT NULL,
	`actor_user_id` text,
	`actor_username` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`book_id`) REFERENCES `books`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`actor_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_book_path_history_book_id_created_at` ON `book_path_history` (`book_id`,`created_at`);
--> statement-breakpoint
UPDATE `books`
SET `organized_at` = (
	SELECT MAX(`bh`.`created_at`)
	FROM `book_history` `bh`
	WHERE `bh`.`book_id` = `books`.`id`
	  AND `bh`.`action` = 'organize'
)
WHERE `organized_at` IS NULL;
