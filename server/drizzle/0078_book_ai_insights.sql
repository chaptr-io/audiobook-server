CREATE TABLE IF NOT EXISTS `book_ai_insights` (
  `book_id` text PRIMARY KEY NOT NULL REFERENCES `books`(`id`) ON DELETE CASCADE,
  `summary` text,
  `characters_json` text,
  `series_recap` text,
  `model` text,
  `updated_at` text NOT NULL
);
