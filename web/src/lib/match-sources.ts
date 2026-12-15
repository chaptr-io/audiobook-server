import type { MatchMethod } from '../types/api';

export type LibraryMatchFilter = '' | 'matched' | 'unmatched';

export const LIBRARY_MATCH_LABELS: Record<Exclude<LibraryMatchFilter, ''>, string> = {
  matched: 'Matched',
  unmatched: 'Unmatched',
};

export function isValidLibraryMatchFilter(
  val: string | null | undefined
): val is Exclude<LibraryMatchFilter, ''> {
  return val === 'matched' || val === 'unmatched';
}

export function matchesBookMatchFilter(
  book: { isMatched: boolean },
  filter: LibraryMatchFilter
): boolean {
  if (filter === 'matched') return book.isMatched;
  if (filter === 'unmatched') return !book.isMatched;
  return true;
}

const KNOWN_MATCH_SOURCE_LABELS: Record<string, string> = {
  audible: 'Audible',
  itunes: 'iTunes',
  google_books: 'Google Books',
  open_library: 'Open Library',
  hardcover: 'Hardcover',
  librivox: 'LibriVox',
  internet_archive: 'Internet Archive',
  manual: 'Manual',
};

export function formatMatchSourceLabel(source: string | null | undefined): string {
  if (!source) return 'Unknown source';
  const key = source.trim().toLowerCase();
  if (!key) return 'Unknown source';
  const known = KNOWN_MATCH_SOURCE_LABELS[key];
  if (known) return known;
  if (key.startsWith('audible:')) {
    const region = key.slice('audible:'.length).trim().toUpperCase();
    return region ? `Audible (${region})` : 'Audible';
  }
  return key
    .split(/[_-]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

export function formatMatchMethodLabel(method: MatchMethod | null | undefined): string | null {
  if (method === 'quick') return 'Quick Match';
  if (method === 'manual') return 'Manual';
  return null;
}

export function formatMatchDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return null;
  return new Date(ts).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function formatMatchDateTime(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return null;
  return new Date(ts).toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}
