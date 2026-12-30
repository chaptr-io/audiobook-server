CREATE TABLE IF NOT EXISTS archived_reading_progress (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  asin TEXT,
  isbn TEXT,
  ebook_sha256 TEXT,
  title_norm TEXT NOT NULL,
  author_norm TEXT,
  relative_path_norm TEXT,
  cfi TEXT,
  fraction REAL NOT NULL DEFAULT 0,
  chapter_index INTEGER,
  chapter_title TEXT,
  chapter_fraction REAL,
  client_updated_at TEXT NOT NULL,
  server_updated_at TEXT NOT NULL,
  archived_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_archived_reading_progress_user ON archived_reading_progress(user_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_archived_reading_progress_sha ON archived_reading_progress(user_id, ebook_sha256);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_archived_reading_progress_title ON archived_reading_progress(user_id, title_norm);
