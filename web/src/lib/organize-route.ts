import type { BookSummary, LibrarySummary } from '../types/api';

export type OrganizeIntent = 'organize' | 'move';

export type OrganizeTarget =
  | { mode: 'library'; library: LibrarySummary }
  | {
      mode: 'series';
      seriesId: string;
      seriesName: string;
      libraryId?: string;
      initialIntent?: OrganizeIntent;
    }
  | { mode: 'book'; book: BookSummary; initialIntent?: OrganizeIntent }
  | { mode: 'selection'; books: BookSummary[]; initialIntent?: OrganizeIntent };

export type ParsedOrganizeScope =
  | { mode: 'library'; libraryId?: string }
  | { mode: 'series'; seriesId: string; libraryId?: string; initialIntent?: OrganizeIntent }
  | { mode: 'book'; bookId: string; initialIntent?: OrganizeIntent }
  | { mode: 'selection'; bookIds: string[]; initialIntent?: OrganizeIntent };

const MAX_INLINE_BOOK_IDS = 50;
const SELECTION_STORAGE_PREFIX = 'audiobook-server:organize-selection:';

function normalizeIntent(value: string | null): OrganizeIntent | undefined {
  return value === 'move' || value === 'organize' ? value : undefined;
}

function storeSelectionIds(bookIds: string[]): string | null {
  try {
    const key = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    window.sessionStorage.setItem(`${SELECTION_STORAGE_PREFIX}${key}`, JSON.stringify(bookIds));
    return key;
  } catch {
    return null;
  }
}

function readSelectionIds(key: string): string[] {
  try {
    const raw = window.sessionStorage.getItem(`${SELECTION_STORAGE_PREFIX}${key}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is string => typeof id === 'string' && id.trim().length > 0);
  } catch {
    return [];
  }
}

export function buildOrganizeUrl(target: OrganizeTarget): string {
  const params = new URLSearchParams();

  switch (target.mode) {
    case 'library':
      params.set('scope', 'library');
      params.set('libraryId', target.library.id);
      break;
    case 'series':
      params.set('scope', 'series');
      params.set('seriesId', target.seriesId);
      if (target.libraryId) params.set('libraryId', target.libraryId);
      if (target.initialIntent) params.set('intent', target.initialIntent);
      break;
    case 'book':
      params.set('scope', 'book');
      params.set('bookId', target.book.id);
      if (target.initialIntent) params.set('intent', target.initialIntent);
      break;
    case 'selection': {
      params.set('scope', 'selection');
      const ids = Array.from(new Set(target.books.map((b) => b.id).filter(Boolean)));
      if (ids.length > MAX_INLINE_BOOK_IDS) {
        const key = storeSelectionIds(ids);
        if (key) {
          params.set('selectionKey', key);
        } else {
          params.set('bookIds', ids.join(','));
        }
      } else if (ids.length > 0) {
        params.set('bookIds', ids.join(','));
      }
      if (target.initialIntent) params.set('intent', target.initialIntent);
      break;
    }
  }

  return `/organize?${params.toString()}`;
}

export function parseOrganizeSearchParams(searchParams: URLSearchParams): ParsedOrganizeScope {
  const scope = searchParams.get('scope');
  const intent = normalizeIntent(searchParams.get('intent'));

  if (scope === 'series') {
    const seriesId = searchParams.get('seriesId')?.trim();
    if (seriesId) {
      const libraryId = searchParams.get('libraryId')?.trim() || undefined;
      return { mode: 'series', seriesId, libraryId, initialIntent: intent };
    }
  }

  if (scope === 'book') {
    const bookId = searchParams.get('bookId')?.trim();
    if (bookId) {
      return { mode: 'book', bookId, initialIntent: intent };
    }
  }

  if (scope === 'selection') {
    const selectionKey = searchParams.get('selectionKey')?.trim();
    const rawIds = searchParams.get('bookIds')?.trim();
    const ids = selectionKey
      ? readSelectionIds(selectionKey)
      : rawIds
        ? Array.from(
            new Set(
              rawIds
                .split(',')
                .map((id) => id.trim())
                .filter(Boolean)
            )
          )
        : [];
    if (ids.length > 0) {
      return { mode: 'selection', bookIds: ids, initialIntent: intent };
    }
  }

  const libraryId = searchParams.get('libraryId')?.trim() || undefined;
  return { mode: 'library', libraryId };
}
