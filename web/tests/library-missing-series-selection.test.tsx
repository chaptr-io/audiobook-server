import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { CollapsedSeriesGridCard } from '../src/components/library/CollapsedSeriesGridCard';
import type { CollapsedSeriesGroup } from '../src/lib/library-display';
import { getSeriesSelectionState } from '../src/pages/LibraryPage';
import type { BookSummary } from '../src/types/api';

function makeBook(overrides: Partial<BookSummary>): BookSummary {
  return {
    id: 'book-1',
    libraryId: 'lib-1',
    title: 'Book 1',
    subtitle: null,
    author: 'Author',
    authors: [],
    narrator: null,
    narrators: [],
    series: [],
    description: null,
    publishedYear: 2026,
    publishedDate: '2026-01-01',
    publisher: null,
    language: 'en',
    isbn: null,
    asin: null,
    genres: [],
    tags: [],
    durationSec: 3600,
    sizeBytes: 1000,
    trackCount: 1,
    hasCover: false,
    coverUpdatedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    progress: null,
    rating: null,
    ratingCount: null,
    ratingSource: null,
    ...overrides,
  } as BookSummary;
}

function makeSeriesGroup(id: string, name: string, books: BookSummary[]): CollapsedSeriesGroup {
  return {
    kind: 'series',
    key: `series:${id}`,
    seriesId: id,
    name,
    author: books[0]?.author ?? null,
    books,
    totalDurationSec: books.reduce((sum, b) => sum + b.durationSec, 0),
    totalSizeBytes: books.reduce((sum, b) => sum + b.sizeBytes, 0),
    completedCount: 0,
    avgRating: null,
    totalRatingCount: 0,
    minPublishedKey: '2026-01-01',
    maxPublishedKey: '2026-01-01',
    minCreatedAt: '2026-01-01T00:00:00.000Z',
    maxCreatedAt: '2026-01-01T00:00:00.000Z',
    maxLastPlayedKey: null,
  };
}

describe('Library missing released series selection', () => {
  it('computes none, some, and all selection states for series books', () => {
    const b1 = makeBook({ id: 'b1' });
    const b2 = makeBook({ id: 'b2' });

    expect(getSeriesSelectionState([], new Set(['b1']))).toBe('none');
    expect(getSeriesSelectionState([b1, b2], new Set())).toBe('none');
    expect(getSeriesSelectionState([b1, b2], new Set(['b1']))).toBe('some');
    expect(getSeriesSelectionState([b1, b2], new Set(['b1', 'b2']))).toBe('all');
  });

  it('shows selection affordances on CollapsedSeriesGridCard when selectionMode is active', () => {
    const books = [makeBook({ id: 'b1' }), makeBook({ id: 'b2' })];
    const group = makeSeriesGroup('s1', 'Frontiers Saga', books);

    const unselectedInSelectionMode = renderToStaticMarkup(
      <MemoryRouter>
        <CollapsedSeriesGridCard
          group={group}
          libraryId="lib-1"
          coverVersions={{}}
          compact={false}
          metaLine="1 missing"
          selectionMode={true}
          selectionState="none"
          onToggleSelectBooks={() => {}}
        />
      </MemoryRouter>
    );

    const selectedInSelectionMode = renderToStaticMarkup(
      <MemoryRouter>
        <CollapsedSeriesGridCard
          group={group}
          libraryId="lib-1"
          coverVersions={{}}
          compact={false}
          metaLine="1 missing"
          selectionMode={true}
          selectionState="all"
          onToggleSelectBooks={() => {}}
        />
      </MemoryRouter>
    );

    expect(unselectedInSelectionMode).toContain('aria-label="Select all books in Frontiers Saga"');
    expect(unselectedInSelectionMode).toContain('opacity-100');
    expect(unselectedInSelectionMode).not.toContain('[@media(hover:none)]:pointer-events-none');

    expect(selectedInSelectionMode).toContain('aria-label="Deselect all books in Frontiers Saga"');
    expect(selectedInSelectionMode).toContain('aria-pressed="true"');
    expect(selectedInSelectionMode).toContain('ring-2 ring-amber-400');
  });

  it('does not hardcode selectionMode={false} on CollapsedSeriesGridCard in LibraryPage', () => {
    const source = readFileSync(join(import.meta.dir, '../src/pages/LibraryPage.tsx'), 'utf8');
    expect(source).not.toContain('selectionMode={false}');
    expect(source).not.toContain('selectionState="none"');
  });
});
