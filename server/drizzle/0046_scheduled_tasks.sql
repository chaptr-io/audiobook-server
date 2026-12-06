CREATE TABLE `scheduled_tasks` (
  `id` text PRIMARY KEY NOT NULL,
  `name` text NOT NULL,
  `task_type` text NOT NULL,
  `enabled` integer NOT NULL DEFAULT 0,
  `cron_expression` text NOT NULL,
  `schedule_config_json` text,
  `options_json` text NOT NULL DEFAULT '{}',
  `last_run_at` text,
  `last_status` text,
  `last_summary` text,
  `next_run_at` text,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_scheduled_tasks_enabled_next` ON `scheduled_tasks` (`enabled`, `next_run_at`);
--> statement-breakpoint
CREATE TABLE `scheduled_task_runs` (
  `id` text PRIMARY KEY NOT NULL,
  `task_id` text NOT NULL REFERENCES `scheduled_tasks`(`id`) ON DELETE CASCADE,
  `trigger` text NOT NULL,
  `status` text NOT NULL,
  `summary` text,
  `error` text,
  `started_at` text NOT NULL,
  `finished_at` text
);
--> statement-breakpoint
CREATE INDEX `idx_scheduled_task_runs_task_started` ON `scheduled_task_runs` (`task_id`, `started_at`);
