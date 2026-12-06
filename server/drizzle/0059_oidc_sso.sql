CREATE TABLE `sso_providers` (
	`id` text PRIMARY KEY NOT NULL,
	`slug` text NOT NULL,
	`display_name` text NOT NULL,
	`preset` text DEFAULT 'generic' NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`display_order` integer DEFAULT 0 NOT NULL,
	`issuer_url` text NOT NULL,
	`client_id` text NOT NULL,
	`client_secret_encrypted` text,
	`scopes` text DEFAULT 'openid email profile' NOT NULL,
	`auto_register` integer DEFAULT false NOT NULL,
	`allowed_emails_json` text DEFAULT '[]' NOT NULL,
	`allowed_domains_json` text DEFAULT '[]' NOT NULL,
	`allowed_groups_json` text DEFAULT '[]' NOT NULL,
	`groups_claim` text DEFAULT 'groups' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sso_providers_slug_unique` ON `sso_providers` (`slug`);--> statement-breakpoint
CREATE INDEX `idx_sso_providers_enabled_order` ON `sso_providers` (`enabled`,`display_order`);--> statement-breakpoint
CREATE TABLE `user_identities` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`subject` text NOT NULL,
	`email` text,
	`created_at` text NOT NULL,
	`last_login_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`provider_id`) REFERENCES `sso_providers`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_user_identities_provider_subject` ON `user_identities` (`provider_id`,`subject`);--> statement-breakpoint
CREATE INDEX `idx_user_identities_user_id` ON `user_identities` (`user_id`);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_users` (
	`id` text PRIMARY KEY NOT NULL,
	`username` text NOT NULL,
	`username_lower` text NOT NULL,
	`email` text,
	`email_lower` text,
	`password_hash` text,
	`role` text DEFAULT 'user' NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`can_access_all_libraries` integer DEFAULT true NOT NULL,
	`can_download` integer DEFAULT true NOT NULL,
	`can_access_explicit` integer DEFAULT true NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
INSERT INTO `__new_users`("id", "username", "username_lower", "email", "email_lower", "password_hash", "role", "is_active", "can_access_all_libraries", "can_download", "can_access_explicit", "created_at", "updated_at") SELECT "id", "username", "username_lower", NULL, NULL, "password_hash", "role", "is_active", "can_access_all_libraries", "can_download", "can_access_explicit", "created_at", "updated_at" FROM `users`;--> statement-breakpoint
DROP TABLE `users`;--> statement-breakpoint
ALTER TABLE `__new_users` RENAME TO `users`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `users_username_lower_unique` ON `users` (`username_lower`);--> statement-breakpoint
CREATE UNIQUE INDEX `users_email_lower_unique` ON `users` (`email_lower`);