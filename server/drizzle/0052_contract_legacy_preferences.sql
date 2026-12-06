UPDATE `user_preferences`
SET `custom_themes` = json_array(json_insert(json(`custom_theme`), '$.id', 'default', '$.name', 'Custom'))
WHERE `custom_theme` IS NOT NULL
  AND trim(`custom_theme`) != ''
  AND json_valid(`custom_theme`) = 1
  AND (`custom_themes` IS NULL OR trim(`custom_themes`) = '' OR trim(`custom_themes`) = '[]');
--> statement-breakpoint
ALTER TABLE `user_preferences` ADD `shake_to_reset_intensity_int` integer DEFAULT 50 NOT NULL;
--> statement-breakpoint
UPDATE `user_preferences`
SET `shake_to_reset_intensity_int` = CASE lower(trim(`shake_to_reset_intensity`))
  WHEN 'light' THEN 20
  WHEN 'medium' THEN 50
  WHEN 'strong' THEN 80
  ELSE CASE
    WHEN trim(`shake_to_reset_intensity`) != '' AND trim(`shake_to_reset_intensity`) GLOB '[0-9]*'
      THEN MIN(100, MAX(0, CAST(trim(`shake_to_reset_intensity`) AS INTEGER)))
    ELSE 50
  END
END;
--> statement-breakpoint
ALTER TABLE `user_preferences` DROP COLUMN `shake_to_reset_intensity`;
--> statement-breakpoint
ALTER TABLE `user_preferences` RENAME COLUMN `shake_to_reset_intensity_int` TO `shake_to_reset_intensity`;
--> statement-breakpoint
ALTER TABLE `user_preferences` DROP COLUMN `custom_theme`;
