ALTER TABLE `user_preferences` ADD `daily_goal_minutes` integer DEFAULT 30 NOT NULL;
--> statement-breakpoint
ALTER TABLE `user_preferences` ADD `annual_books_goal` integer DEFAULT 0 NOT NULL;
