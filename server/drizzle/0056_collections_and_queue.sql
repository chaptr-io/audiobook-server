CREATE TABLE IF NOT EXISTS `collections` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`is_shared` integer DEFAULT false NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_collections_user_id` ON `collections` (`user_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_collections_is_shared` ON `collections` (`is_shared`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `collection_books` (
	`collection_id` text NOT NULL,
	`book_id` text NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`added_at` text NOT NULL,
	PRIMARY KEY(`collection_id`, `book_id`),
	FOREIGN KEY (`collection_id`) REFERENCES `collections`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`book_id`) REFERENCES `books`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_collection_books_order` ON `collection_books` (`collection_id`, `sort_order`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_collection_books_book_id` ON `collection_books` (`book_id`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `user_queue_items` (
	`user_id` text NOT NULL,
	`book_id` text NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`added_at` text NOT NULL,
	PRIMARY KEY(`user_id`, `book_id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`book_id`) REFERENCES `books`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_user_queue_items_order` ON `user_queue_items` (`user_id`, `sort_order`);
