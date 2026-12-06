ALTER TABLE `user_preferences` ADD `headset_rewind_tone_enabled` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `user_preferences` ADD `headset_rewind_tone_preset` text DEFAULT 'soft_ping' NOT NULL;
--> statement-breakpoint
ALTER TABLE `user_preferences` ADD `headset_rewind_tone_loudness` integer;
