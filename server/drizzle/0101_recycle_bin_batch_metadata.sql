ALTER TABLE `books` ADD `trashed_batch_id` text;
--> statement-breakpoint
ALTER TABLE `books` ADD `trashed_batch_label` text;
--> statement-breakpoint
CREATE INDEX `idx_books_trashed_batch_id` ON `books` (`trashed_batch_id`);
--> statement-breakpoint
ALTER TABLE `recycled_inbox_items` ADD `trashed_batch_id` text;
--> statement-breakpoint
ALTER TABLE `recycled_inbox_items` ADD `trashed_batch_label` text;
--> statement-breakpoint
CREATE INDEX `idx_recycled_inbox_items_trashed_batch_id` ON `recycled_inbox_items` (`trashed_batch_id`);
