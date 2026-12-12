import { describe, expect, it } from 'bun:test';
import { buildOrganizeUrl, parseOrganizeSearchParams } from '../src/lib/organize-route';
import type { BookSummary, LibrarySummary } from '../src/types/api';

function makeLibrary(id: string): LibrarySummary {
  return { id, name: `Library ${id}` } as LibrarySummary;
}

function makeBook(id: string): BookSummary {
  return { id, title: `Book ${id}` } as BookSummary;
}

describe('organize-route', () => {
  it('round-trips library scope URLs', () => {
    const url = buildOrganizeUrl({ mode: 'library', library: makeLibrary('lib-1') });
    expect(url).toBe('/organize?scope=library&libraryId=lib-1');

    const parsed = parseOrganizeSearchParams(new URLSearchParams(url.split('?')[1]));
    expect(parsed).toEqual({ mode: 'library', libraryId: 'lib-1' });
  });

  it('round-trips series scope URLs with optional libraryId and intent', () => {
    const url = buildOrganizeUrl({
      mode: 'series',
      seriesId: 'ser-42',
      seriesName: 'Dune',
      libraryId: 'lib-1',
      initialIntent: 'move',
    });
    expect(url).toBe('/organize?scope=series&seriesId=ser-42&libraryId=lib-1&intent=move');

    const parsed = parseOrganizeSearchParams(new URLSearchParams(url.split('?')[1]));
    expect(parsed).toEqual({
      mode: 'series',
      seriesId: 'ser-42',
      libraryId: 'lib-1',
      initialIntent: 'move',
    });
  });

  it('round-trips single book scope URLs', () => {
    const url = buildOrganizeUrl({
      mode: 'book',
      book: makeBook('book-9'),
      initialIntent: 'organize',
    });
    expect(url).toBe('/organize?scope=book&bookId=book-9&intent=organize');

    const parsed = parseOrganizeSearchParams(new URLSearchParams(url.split('?')[1]));
    expect(parsed).toEqual({
      mode: 'book',
      bookId: 'book-9',
      initialIntent: 'organize',
    });
  });

  it('round-trips selection scope URLs and deduplicates book IDs', () => {
    const url = buildOrganizeUrl({
      mode: 'selection',
      books: [makeBook('b1'), makeBook('b2'), makeBook('b1')],
      initialIntent: 'move',
    });
    expect(url).toBe('/organize?scope=selection&bookIds=b1%2Cb2&intent=move');

    const parsed = parseOrganizeSearchParams(new URLSearchParams(url.split('?')[1]));
    expect(parsed).toEqual({
      mode: 'selection',
      bookIds: ['b1', 'b2'],
      initialIntent: 'move',
    });
  });

  it('falls back to library scope when query params are empty or invalid', () => {
    expect(parseOrganizeSearchParams(new URLSearchParams())).toEqual({
      mode: 'library',
      libraryId: undefined,
    });
    expect(parseOrganizeSearchParams(new URLSearchParams('scope=book'))).toEqual({
      mode: 'library',
      libraryId: undefined,
    });
    expect(parseOrganizeSearchParams(new URLSearchParams('scope=series'))).toEqual({
      mode: 'library',
      libraryId: undefined,
    });
    expect(parseOrganizeSearchParams(new URLSearchParams('scope=selection'))).toEqual({
      mode: 'library',
      libraryId: undefined,
    });
  });
});
