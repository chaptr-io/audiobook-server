import type { BookSummary } from '../types/api';

export type ConvertTarget =
  | {
      mode: 'series';
      seriesId: string;
      seriesName: string;
      libraryId?: string;
    }
  | {
      mode: 'book';
      book: BookSummary;
      sourceVersionId?: string | null;
    }
  | {
      mode: 'selection';
      books: BookSummary[];
    };

export type ParsedConvertScope =
  | { mode: 'series'; seriesId: string; libraryId?: string }
  | { mode: 'book'; bookId: string; sourceVersionId?: string }
  | { mode: 'selection'; bookIds: string[] };

const MAX_INLINE_BOOK_IDS = 50;
const SELECTION_STORAGE_PREFIX = 'audiobook-server:convert-selection:';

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

export function buildConvertUrl(target: ConvertTarget): string {
  const params = new URLSearchParams();

  switch (target.mode) {
    case 'series':
      params.set('scope', 'series');
      params.set('seriesId', target.seriesId);
      if (target.libraryId) params.set('libraryId', target.libraryId);
      break;
    case 'book':
      params.set('scope', 'book');
      params.set('bookId', target.book.id);
      if (target.sourceVersionId) params.set('sourceVersionId', target.sourceVersionId);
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
      break;
    }
  }

  return `/convert?${params.toString()}`;
}

export function parseConvertSearchParams(searchParams: URLSearchParams): ParsedConvertScope {
  const scope = searchParams.get('scope');

  if (scope === 'series') {
    const seriesId = searchParams.get('seriesId')?.trim();
    if (seriesId) {
      const libraryId = searchParams.get('libraryId')?.trim() || undefined;
      return { mode: 'series', seriesId, libraryId };
    }
  }

  if (scope === 'book') {
    const bookId = searchParams.get('bookId')?.trim();
    if (bookId) {
      const sourceVersionId = searchParams.get('sourceVersionId')?.trim() || undefined;
      return { mode: 'book', bookId, sourceVersionId };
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
      return { mode: 'selection', bookIds: ids };
    }
  }

  return { mode: 'selection', bookIds: [] };
}
