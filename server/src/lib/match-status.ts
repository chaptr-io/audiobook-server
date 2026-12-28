export const KNOWN_MATCH_SOURCES = {
  audible: 'Audible',
  itunes: 'iTunes',
  google_books: 'Google Books',
  open_library: 'Open Library',
  hardcover: 'Hardcover',
  librivox: 'LibriVox',
  internet_archive: 'Internet Archive',
  manual: 'Manual',
} as const;

export type KnownMatchSource = keyof typeof KNOWN_MATCH_SOURCES;
export type MatchMethod = 'quick' | 'manual';

export function isBookMatched(book: {
  matchedSource?: string | null;
  matchedAt?: string | null;
}): boolean {
  return Boolean(
    (book.matchedAt && book.matchedAt.trim().length > 0) ||
    (book.matchedSource && book.matchedSource.trim().length > 0)
  );
}

export function normalizeMatchSource(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toLowerCase();
  return cleaned.length > 0 && cleaned.length <= 64 ? cleaned : null;
}

export function normalizeMatchSourceUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2000) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const normalized = parsed.toString();
    return normalized.length <= 2000 ? normalized : null;
  } catch {
    return null;
  }
}

export function normalizeMatchMethod(raw: unknown): MatchMethod | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toLowerCase();
  if (cleaned === 'quick' || cleaned === 'manual') return cleaned;
  return null;
}

export function normalizeMatchTimestamp(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

export function formatMatchSourceLabel(source: string | null | undefined): string {
  if (!source) return 'Unknown source';
  const key = source.trim().toLowerCase();
  if (!key) return 'Unknown source';
  if (key in KNOWN_MATCH_SOURCES) {
    return KNOWN_MATCH_SOURCES[key as KnownMatchSource];
  }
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
