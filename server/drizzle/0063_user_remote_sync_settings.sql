CREATE TABLE `user_remote_sync_settings` (
	`user_id` text PRIMARY KEY NOT NULL,
	`remote_url` text NOT NULL,
	`remote_username` text NOT NULL,
	`encrypted_refresh_token` text,
	`direction` text DEFAULT 'bidirectional' NOT NULL,
	`categories_json` text NOT NULL,
	`auto_sync_enabled` integer DEFAULT false NOT NULL,
	`interval_minutes` integer DEFAULT 60 NOT NULL,
	`next_sync_at` text,
	`last_synced_at` text,
	`last_status` text,
	`last_summary` text,
	`last_error` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_user_remote_sync_due` ON `user_remote_sync_settings` (`auto_sync_enabled`,`next_sync_at`);