ALTER TABLE `user_hardcover_settings` ADD `sync_reviews` integer DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE `user_hardcover_books` ADD `last_synced_review` text;
