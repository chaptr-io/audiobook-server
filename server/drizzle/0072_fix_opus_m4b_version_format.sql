UPDATE `book_versions`
SET `format` = 'm4b'
WHERE LOWER(`format`) = 'opus'
  AND EXISTS (
    SELECT 1
    FROM `tracks` `t`
    WHERE `t`.`version_id` = `book_versions`.`id`
      AND LOWER(`t`.`filename`) LIKE '%.m4b'
  )
  AND NOT EXISTS (
    SELECT 1
    FROM `tracks` `t`
    WHERE `t`.`version_id` = `book_versions`.`id`
      AND LOWER(`t`.`filename`) NOT LIKE '%.m4b'
  );
