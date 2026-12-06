UPDATE `progress`
SET `track_id` = NULL,
    `server_updated_at` = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE `is_finished` = 0
  AND `position_sec` <= 0
  AND `track_id` IS NOT NULL
  AND (
    `track_id` IN (SELECT `id` FROM `tracks` WHERE `track_index` = 0)
    OR `track_id` NOT IN (SELECT `id` FROM `tracks`)
  );
