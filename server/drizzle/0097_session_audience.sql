ALTER TABLE `sessions` ADD `audience` text DEFAULT 'native' NOT NULL;
--> statement-breakpoint
UPDATE `sessions` SET `audience` = 'abs' WHERE `device_name` = 'ABS Client';
