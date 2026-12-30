ALTER TABLE `collections` ADD `is_smart` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `collections` ADD `smart_rules_json` text;
