ALTER TABLE `progress` ADD `playback_rate` real;
--> statement-breakpoint
ALTER TABLE `progress` ADD `volume_boost_db` integer;
--> statement-breakpoint
ALTER TABLE `user_preferences` ADD `eq_preset` text DEFAULT 'off' NOT NULL;
--> statement-breakpoint
ALTER TABLE `user_preferences` ADD `eq_bands` text DEFAULT '[0,0,0,0,0]' NOT NULL;
--> statement-breakpoint
CREATE TABLE `playback_position_history` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`book_id` text NOT NULL,
	`track_id` text,
	`position_sec` real NOT NULL,
	`chapter_title` text,
	`reason` text DEFAULT 'seek' NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`book_id`) REFERENCES `books`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`track_id`) REFERENCES `tracks`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_playback_history_user_book_created` ON `playback_position_history` (`user_id`,`book_id`,`created_at`);
