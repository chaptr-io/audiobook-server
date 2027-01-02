import type { Database } from 'bun:sqlite';
import { escapeLikePattern, hasCjkCharacters } from '../lib/text-search';

const FTS_SCHEMA_VERSION = '2';

/**
 * Ensures the external-content SQLite FTS5 virtual table (`books_fts`) and its
 * INSERT/UPDATE/DELETE sync triggers exist and are populated.
 */
export function ensureBooksFts(sqlite: Database): void {
  const existingTable = sqlite
    .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'books_fts'")
    .get() as { name?: string } | null;

  // Check whether the books table has the all_series_text column (minimal unit test DBs may omit it)
  const bookColumns = sqlite.query('PRAGMA table_info(books)').all() as Array<{ name?: string }>;
  const hasAllSeriesText = bookColumns.some((col) => col.name === 'all_series_text');
  const ftsExtraCol = hasAllSeriesText ? ',\n      all_series_text' : '';
  const triggerExtraCol = hasAllSeriesText ? ', all_series_text' : '';
  const triggerExtraNew = hasAllSeriesText ? ",\n        coalesce(new.all_series_text, '')" : '';
  const triggerExtraOld = hasAllSeriesText ? ",\n        coalesce(old.all_series_text, '')" : '';

  let versionChanged = false;
  if (existingTable?.name) {
    try {
      const row = sqlite
        .query("SELECT value_json FROM app_settings WHERE key = 'fts_schema_version'")
        .get() as { value_json?: string } | null;
      const storedVersion = row?.value_json ? JSON.parse(row.value_json) : null;
      if (storedVersion !== FTS_SCHEMA_VERSION) {
        versionChanged = true;
      }
    } catch {
      // app_settings may not exist in synthetic unit test DBs
    }
    if (!versionChanged && hasAllSeriesText) {
      const ftsCols = sqlite.query('PRAGMA table_info(books_fts)').all() as Array<{
        name?: string;
      }>;
      if (!ftsCols.some((col) => col.name === 'all_series_text')) {
        versionChanged = true;
      }
    }
  }

  // Drop and recreate virtual table + triggers when schema version changes so trigger/column changes apply
  if (versionChanged) {
    sqlite.exec(`
      DROP TRIGGER IF EXISTS books_fts_ai;
      DROP TRIGGER IF EXISTS books_fts_ad;
      DROP TRIGGER IF EXISTS books_fts_au;
      DROP TABLE IF EXISTS books_fts;
    `);
  }

  sqlite.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS books_fts USING fts5(
      title,
      subtitle,
      author,
      narrator,
      series,
      publisher,
      description,
      genres_json,
      tags_json,
      asin,
      isbn${ftsExtraCol},
      content='books',
      content_rowid='rowid',
      tokenize='unicode61 remove_diacritics 2'
    );

    CREATE TRIGGER IF NOT EXISTS books_fts_ai AFTER INSERT ON books BEGIN
      INSERT INTO books_fts(
        rowid, title, subtitle, author, narrator, series, publisher,
        description, genres_json, tags_json, asin, isbn${triggerExtraCol}
      ) VALUES (
        new.rowid,
        coalesce(new.title, ''),
        coalesce(new.subtitle, ''),
        coalesce(new.author, ''),
        coalesce(new.narrator, ''),
        coalesce(new.series, ''),
        coalesce(new.publisher, ''),
        coalesce(new.description, ''),
        coalesce(new.genres_json, ''),
        coalesce(new.tags_json, ''),
        coalesce(new.asin, ''),
        coalesce(new.isbn, '')${triggerExtraNew}
      );
    END;

    CREATE TRIGGER IF NOT EXISTS books_fts_ad AFTER DELETE ON books BEGIN
      INSERT INTO books_fts(
        books_fts, rowid, title, subtitle, author, narrator, series, publisher,
        description, genres_json, tags_json, asin, isbn${triggerExtraCol}
      ) VALUES (
        'delete',
        old.rowid,
        coalesce(old.title, ''),
        coalesce(old.subtitle, ''),
        coalesce(old.author, ''),
        coalesce(old.narrator, ''),
        coalesce(old.series, ''),
        coalesce(old.publisher, ''),
        coalesce(old.description, ''),
        coalesce(old.genres_json, ''),
        coalesce(old.tags_json, ''),
        coalesce(old.asin, ''),
        coalesce(old.isbn, '')${triggerExtraOld}
      );
    END;

    CREATE TRIGGER IF NOT EXISTS books_fts_au AFTER UPDATE OF
      title, subtitle, author, narrator, series, publisher,
      description, genres_json, tags_json, asin, isbn${triggerExtraCol}
    ON books BEGIN
      INSERT INTO books_fts(
        books_fts, rowid, title, subtitle, author, narrator, series, publisher,
        description, genres_json, tags_json, asin, isbn${triggerExtraCol}
      ) VALUES (
        'delete',
        old.rowid,
        coalesce(old.title, ''),
        coalesce(old.subtitle, ''),
        coalesce(old.author, ''),
        coalesce(old.narrator, ''),
        coalesce(old.series, ''),
        coalesce(old.publisher, ''),
        coalesce(old.description, ''),
        coalesce(old.genres_json, ''),
        coalesce(old.tags_json, ''),
        coalesce(old.asin, ''),
        coalesce(old.isbn, '')${triggerExtraOld}
      );
      INSERT INTO books_fts(
        rowid, title, subtitle, author, narrator, series, publisher,
        description, genres_json, tags_json, asin, isbn${triggerExtraCol}
      ) VALUES (
        new.rowid,
        coalesce(new.title, ''),
        coalesce(new.subtitle, ''),
        coalesce(new.author, ''),
        coalesce(new.narrator, ''),
        coalesce(new.series, ''),
        coalesce(new.publisher, ''),
        coalesce(new.description, ''),
        coalesce(new.genres_json, ''),
        coalesce(new.tags_json, ''),
        coalesce(new.asin, ''),
        coalesce(new.isbn, '')${triggerExtraNew}
      );
    END;
  `);

  // Rebuild index if books_fts was just created, schema version changed, or FTS5 integrity check fails
  let needsRebuild = !existingTable?.name || versionChanged;

  if (!needsRebuild) {
    try {
      sqlite.exec("INSERT INTO books_fts(books_fts) VALUES('integrity-check');");
    } catch {
      needsRebuild = true;
    }
  }

  if (needsRebuild) {
    sqlite.exec("INSERT INTO books_fts(books_fts) VALUES('rebuild');");
    try {
      sqlite
        .query(
          "INSERT INTO app_settings (key, value_json, updated_at) VALUES ('fts_schema_version', ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at"
        )
        .run(JSON.stringify(FTS_SCHEMA_VERSION), new Date().toISOString());
    } catch {
      // ignore if app_settings is unavailable
    }
  }
}

/**
 * Converts arbitrary user search text into a safe FTS5 MATCH expression with prefix matching.
 * Returns null if the input contains no searchable Unicode letter/number tokens.
 */
const MAX_FTS_TOKENS = 20;

export function buildFtsQuery(raw: string): string | null {
  // Fold English possessives ("Ender's" -> "Ender") so we don't emit noisy single-char `"s"*` wildcards
  const folded = raw
    .trim()
    .slice(0, 300)
    .replace(/([\p{L}\p{N}])['\u2018\u2019]s\b/gu, '$1');

  const rawTokens = folded
    .match(/[\p{L}\p{N}]+/gu)
    ?.map((t) => t.trim())
    .filter(Boolean);

  if (!rawTokens || rawTokens.length === 0) {
    return null;
  }

  const tokens = rawTokens.slice(0, MAX_FTS_TOKENS);

  return tokens
    .map((token) => {
      const safe = token.replace(/"/g, '');
      // Avoid single-character prefix wildcards (e.g. "J. R. R. Tolkien" -> "J"* matching every word starting with J)
      return safe.length >= 2 ? `"${safe}"*` : `"${safe}"`;
    })
    .join(' ');
}

export interface FtsBookSearchOptions {
  libraryId?: string;
  includeMissing?: boolean;
  includeTrashed?: boolean;
  limit?: number;
}

/**
 * Searches books via FTS5 and returns matching book IDs ordered by BM25 relevance
 * (most relevant first). Returns null if the query cannot be expressed in FTS5
 * (caller should fall back to LIKE).
 */
export function searchBookIdsFts(
  sqlite: Database,
  rawQuery: string,
  options?: FtsBookSearchOptions
): string[] | null {
  const matchExpr = buildFtsQuery(rawQuery);
  if (!matchExpr) return null;

  try {
    const whereClauses: string[] = ['books_fts MATCH ?'];
    const params: Array<string | number> = [matchExpr];

    if (options?.libraryId) {
      whereClauses.push('b.library_id = ?');
      params.push(options.libraryId);
    }
    if (options?.includeMissing === false) {
      whereClauses.push('b.missing_at IS NULL');
    }
    if (options?.includeTrashed !== true) {
      whereClauses.push('b.trashed_at IS NULL');
    }

    const limitClause = options?.limit !== undefined && options.limit > 0 ? 'LIMIT ?' : '';
    if (limitClause && options?.limit !== undefined) {
      params.push(options.limit);
    }

    // Detect whether books_fts includes the 12th all_series_text column
    const ftsCols = sqlite.query('PRAGMA table_info(books_fts)').all() as Array<{ name?: string }>;
    const bm25Weights =
      ftsCols.length >= 12
        ? '10.0, 6.0, 8.0, 5.0, 7.0, 3.0, 2.0, 4.0, 4.0, 8.0, 8.0, 7.0'
        : '10.0, 6.0, 8.0, 5.0, 7.0, 3.0, 2.0, 4.0, 4.0, 8.0, 8.0';

    // Column weights: title(10), subtitle(6), author(8), narrator(5), series(7),
    // publisher(3), description(2), genres(4), tags(4), asin(8), isbn(8), [all_series_text(7)]
    const rows = sqlite
      .query(
        `
        SELECT b.id
        FROM books_fts
        JOIN books b ON books_fts.rowid = b.rowid
        WHERE ${whereClauses.join(' AND ')}
        ORDER BY bm25(books_fts, ${bm25Weights})
        ${limitClause}
        `
      )
      .all(...params) as Array<{ id: string }>;

    const resultIds = rows.map((r) => r.id);

    // If the query contains CJK characters and FTS5 returned no hits (unicode61 doesn't segment
    // non-initial CJK substrings), return null so the caller falls back to LIKE substring search.
    if (resultIds.length === 0 && hasCjkCharacters(rawQuery)) {
      return null;
    }

    // Also include books matched via secondary series in `book_series JOIN series`
    // (fallback for rows inserted directly in tests without going through syncBookRelations).
    const rawSeriesTokens = rawQuery
      .trim()
      .slice(0, 300)
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu);
    const tokens = rawSeriesTokens
      ? Array.from(new Set(rawSeriesTokens)).slice(0, MAX_FTS_TOKENS)
      : [];
    if (
      tokens &&
      tokens.length > 0 &&
      (options?.limit === undefined || resultIds.length < options.limit)
    ) {
      try {
        const seriesClauses: string[] = [];
        const seriesParams: Array<string | number> = [];
        for (const tok of tokens) {
          seriesClauses.push("s.name_lower LIKE ? ESCAPE '\\'");
          seriesParams.push(`%${escapeLikePattern(tok)}%`);
        }
        if (options?.libraryId) {
          seriesClauses.push('b.library_id = ?');
          seriesParams.push(options.libraryId);
        }
        if (options?.includeMissing === false) {
          seriesClauses.push('b.missing_at IS NULL');
        }
        if (options?.includeTrashed !== true) {
          seriesClauses.push('b.trashed_at IS NULL');
        }
        const secondaryRows = sqlite
          .query(
            `
            SELECT DISTINCT b.id
            FROM book_series bs
            JOIN series s ON s.id = bs.series_id
            JOIN books b ON b.id = bs.book_id
            WHERE ${seriesClauses.join(' AND ')}
            `
          )
          .all(...seriesParams) as Array<{ id: string }>;
        if (secondaryRows.length > 0) {
          const seen = new Set(resultIds);
          for (const row of secondaryRows) {
            if (!seen.has(row.id)) {
              seen.add(row.id);
              resultIds.push(row.id);
              if (options?.limit !== undefined && resultIds.length >= options.limit) {
                break;
              }
            }
          }
        }
      } catch {
        // Ignore if book_series/series tables aren't present in minimal FTS unit tests
      }
    }

    return resultIds;
  } catch {
    return null;
  }
}
