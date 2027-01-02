/**
 * Shared text normalization, LIKE escaping, and multi-token search matching utilities
 * used across FTS5, `/api/search`, `/api/books`, browse endpoints, and discovery.
 */

const DIACRITIC_MARKS_RE = /\p{M}/gu;
const SMART_APOSTROPHE_RE = /[\u2018\u2019\u201A\u201B\u2032\u02BC`]/g;
const SMART_QUOTES_RE = /[\u201C\u201D\u201E\u201F\u2033]/g;
const NON_WORD_UNICODE_RE = /[^\p{L}\p{N}]+/gu;
const JSON_SYNTAX_ONLY_RE = /^[\s[\]{}",:]+$/;
const CJK_CHAR_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

/**
 * Escapes SQL LIKE wildcards (`%`, `_`, `\`) for use with `ESCAPE '\\'`.
 */
export function escapeLikePattern(raw: string): string {
  return raw.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

/**
 * Returns true when a raw query contains only JSON structural punctuation
 * (e.g. `[`, `]`, `"`, `{`, `}`, `,`, `:`) that would spuriously match raw JSON columns.
 */
export function isJsonSyntaxOnlyQuery(raw: string): boolean {
  const trimmed = raw.trim();
  return trimmed.length > 0 && JSON_SYNTAX_ONLY_RE.test(trimmed);
}

/**
 * Returns true if the query contains CJK characters that FTS5 `unicode61` does not segment
 * on non-initial boundaries.
 */
export function hasCjkCharacters(raw: string): boolean {
  return CJK_CHAR_RE.test(raw);
}

/**
 * Normalizes text for accent-insensitive, apostrophe-consistent substring/token matching
 * while preserving Unicode letters and digits (including CJK, Cyrillic, Greek, etc.).
 */
export function normalizeSearchText(value: string | null | undefined): string {
  if (!value) return '';
  return value
    .normalize('NFKD')
    .replace(DIACRITIC_MARKS_RE, '')
    .replace(SMART_APOSTROPHE_RE, "'")
    .replace(SMART_QUOTES_RE, '"')
    .trim()
    .toLowerCase();
}

/**
 * Normalizes text into a compact Unicode alphanumeric key (space-separated words)
 * suitable for deduplication and fuzzy matching across all scripts (Latin, CJK, Cyrillic, etc.).
 */
export function normalizeUnicodeWordKey(value: string | null | undefined): string {
  if (!value) return '';
  return normalizeSearchText(value).replace(NON_WORD_UNICODE_RE, ' ').trim();
}

/**
 * Splits a query into normalized whitespace tokens.
 */
export function tokenizeSearchQuery(raw: string | null | undefined): string[] {
  const norm = normalizeSearchText(raw);
  if (!norm) return [];
  return norm.split(/\s+/).filter(Boolean);
}

/**
 * Returns true when every token in `tokens` appears in the normalized `haystack`.
 */
export function matchesAllSearchTokens(haystack: string, tokens: readonly string[]): boolean {
  if (tokens.length === 0) return true;
  if (!haystack) return false;
  for (const token of tokens) {
    if (!haystack.includes(token)) return false;
  }
  return true;
}
