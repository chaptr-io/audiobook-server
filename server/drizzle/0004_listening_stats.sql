ALTER TABLE `progress` ADD `credit_duration` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
CREATE TABLE `listening_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`book_id` text,
	`library_id` text,
	`device_session_id` text,
	`book_title` text NOT NULL,
	`book_author` text,
	`started_at` text NOT NULL,
	`ended_at` text NOT NULL,
	`time_listening_sec` real DEFAULT 0 NOT NULL,
	`start_position_sec` real DEFAULT 0 NOT NULL,
	`end_position_sec` real DEFAULT 0 NOT NULL,
	`playback_rate` real DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`book_id`) REFERENCES `books`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`library_id`) REFERENCES `libraries`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`device_session_id`) REFERENCES `sessions`(`id`) ON UPDATE no action ON DELETE set null
);--> statement-breakpoint
CREATE INDEX `idx_listening_sessions_user_started` ON `listening_sessions` (`user_id`,`started_at`);--> statement-breakpoint
CREATE INDEX `idx_listening_sessions_user_book` ON `listening_sessions` (`user_id`,`book_id`);--> statement-breakpoint
CREATE INDEX `idx_listening_sessions_started` ON `listening_sessions` (`started_at`);
