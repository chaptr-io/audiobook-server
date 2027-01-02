ALTER TABLE `books` ADD `all_series_text` text;
--> statement-breakpoint
UPDATE `books`
SET `all_series_text` = COALESCE(
  (
    SELECT group_concat(s.`name`, ' | ')
    FROM (
      SELECT bs.`book_id`, s2.`name`
      FROM `book_series` bs
      INNER JOIN `series` s2 ON s2.`id` = bs.`series_id`
      ORDER BY bs.`position` ASC, s2.`name` ASC
    ) s
    WHERE s.`book_id` = `books`.`id`
  ),
  `series`
);
