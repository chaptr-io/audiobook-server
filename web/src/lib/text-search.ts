/**
 * Shared client-side search normalization and multi-token matching utilities
 * (mirrors server/src/lib/text-search.ts for consistent diacritic and apostrophe handling).
 */

const DIACRITIC_MARKS_RE = /\p{M}/gu;
const SMART_APOSTROPHE_RE = /[\u2018\u2019\u201A\u201B\u2032\u02BC`]/g;
const SMART_QUOTES_RE = /[\u201C\u201D\u201E\u201F\u2033]/g;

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

export function tokenizeSearchQuery(raw: string | null | undefined): string[] {
  const norm = normalizeSearchText(raw);
  if (!norm) return [];
  return norm.split(/\s+/).filter(Boolean);
}

export function matchesAllSearchTokens(haystack: string, tokens: readonly string[]): boolean {
  if (tokens.length === 0) return true;
  if (!haystack) return false;
  for (const token of tokens) {
    if (!haystack.includes(token)) return false;
  }
  return true;
}
