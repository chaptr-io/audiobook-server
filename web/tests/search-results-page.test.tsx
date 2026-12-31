import { describe, expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { SearchResultsPage } from '../src/pages/SearchResultsPage';
import type { AuthorSummary, BookSummary, NarratorSummary, SeriesSummary } from '../src/types/api';

function stripMarkup(fragment: string): string {
  return fragment
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTabLabels(html: string): string[] {
  const tabMatches = html.matchAll(/<button\b[^>]*role="tab"[^>]*>([\s\S]*?)<\/button>/g);
  const labels: string[] = [];
  for (const match of tabMatches) {
    const inner = match[1] ?? '';
    const firstSpan = inner.match(/<span[^>]*>([\s\S]*?)<\/span>/);
    if (firstSpan?.[1]) {
      labels.push(stripMarkup(firstSpan[1]));
    }
  }
  return labels;
}

function extractSectionHeadings(html: string): string[] {
  const headingMatches = html.matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>/g);
  const headings: string[] = [];
  for (const match of headingMatches) {
    headings.push(stripMarkup(match[1] ?? ''));
  }
  return headings;
}

const mockBook: BookSummary = {
  id: 'book-1',
  libraryId: 'lib-1',
  title: 'Reborn: Apocalypse',
  subtitle: null,
  author: 'L. M. Kerr',
  narrator: 'Adam Stubbs',
  series: 'Reborn',
  seriesIndex: '1',
  authors: [{ id: 'author-1', name: 'L. M. Kerr' }],
  narrators: [{ id: 'narrator-1', name: 'Adam Stubbs' }],
  seriesList: [{ id: 'series-1', name: 'Reborn', sequence: '1' }],
  publisher: null,
  description: null,
  publishedYear: 2019,
  publishedDate: '2019-06-01',
  genres: [],
  tags: [],
  language: 'en',
  asin: 'B0OWNED1',
  isbn: null,
  explicit: false,
  abridged: false,
  durationSec: 36000,
  sizeBytes: 1000,
  chapterCount: 0,
  isSingleFile: true,
  isOrganized: null,
  organizedAt: null,
  fileMetadataSynced: null,
  fileMetadataDiffCount: null,
  hasCover: false,
  coverUrl: null,
  loudness: null,
  rating: null,
  ratingCount: null,
  ratingSource: null,
  isMatched: true,
  matchedSource: 'audible',
  matchedMethod: 'quick',
  matchedAt: null,
  missingAt: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  progress: null,
};

const mockSeries: SeriesSummary = {
  id: 'series-1',
  name: 'Reborn',
  description: null,
  fallbackDescription: null,
  fallbackDescriptionBookTitle: null,
  audibleMissingCount: 2,
  audibleCheckedAt: '2026-01-01T00:00:00.000Z',
  audibleCheckedRegion: 'us',
  audibleMissingBooks: [
    {
      asin: 'B0UPCOMING1',
      title: 'Reborn Future',
      subtitle: null,
      authors: ['L. M. Kerr'],
      narrators: ['Adam Stubbs'],
      sequence: '6',
      coverUrl: null,
      publishedDate: '2099-11-15',
      durationSec: null,
      region: 'us',
      audibleUrl: 'https://www.audible.com/pd/B0UPCOMING1',
    },
    {
      asin: 'B0MISSING1',
      title: 'Reborn Past',
      subtitle: null,
      authors: ['L. M. Kerr'],
      narrators: ['Adam Stubbs'],
      sequence: '2',
      coverUrl: null,
      publishedDate: '2018-03-04',
      durationSec: 36000,
      region: 'us',
      audibleUrl: 'https://www.audible.com/pd/B0MISSING1',
    },
  ],
  ignoreMissingReleased: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  bookCount: 1,
  completedCount: 0,
  totalDurationSec: 36000,
  books: [],
};

const mockAuthor: AuthorSummary = {
  id: 'author-1',
  name: 'Reborn Author',
  bio: null,
  imageUrl: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  bookCount: 1,
  completedCount: 0,
  totalDurationSec: 36000,
  audibleMissingBooks: null,
  previewBooks: [],
};

const mockNarrator: NarratorSummary = {
  id: 'narrator-1',
  name: 'Reborn Narrator',
  bookCount: 1,
  totalDurationSec: 36000,
  previewBooks: [],
};

describe('SearchResultsPage ordering', () => {
  it('places Series pill next to Books and Series section directly below Books', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/library/lib-1/search?q=Reborn']}>
        <SearchResultsPage
          libraryId="lib-1"
          books={[mockBook]}
          seriesList={[mockSeries]}
          authorsList={[mockAuthor]}
          narratorsList={[mockNarrator]}
          coverVersions={{}}
        />
      </MemoryRouter>
    );

    expect(extractTabLabels(html)).toEqual([
      'All',
      'Books',
      'Series',
      'Upcoming',
      'Missing',
      'Authors',
      'Narrators',
    ]);

    expect(extractSectionHeadings(html)).toEqual([
      'Books (1)',
      'Series (1)',
      'Upcoming (1)',
      'Missing (1)',
      'Authors (1)',
      'Narrators (1)',
    ]);
  });

  it('selects the Series tab and renders only the Series section when type=series', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/library/lib-1/search?q=Reborn&type=series']}>
        <SearchResultsPage
          libraryId="lib-1"
          books={[mockBook]}
          seriesList={[mockSeries]}
          authorsList={[mockAuthor]}
          narratorsList={[mockNarrator]}
          coverVersions={{}}
        />
      </MemoryRouter>
    );

    expect(html).toMatch(
      /<button\b[^>]*role="tab"[^>]*aria-selected="true"[^>]*><span>Series<\/span>/
    );
    expect(extractSectionHeadings(html)).toEqual(['Series (1)']);
  });

  it('does not render Unmonitor buttons on missing or upcoming search result cards', () => {
    const nonAdminHtml = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/library/lib-1/search?q=Reborn']}>
        <SearchResultsPage
          libraryId="lib-1"
          isAdmin={false}
          books={[mockBook]}
          seriesList={[mockSeries]}
          authorsList={[mockAuthor]}
          narratorsList={[mockNarrator]}
          coverVersions={{}}
        />
      </MemoryRouter>
    );

    expect(nonAdminHtml).not.toContain('Unmonitor Reborn Future');
    expect(nonAdminHtml).not.toContain('Unmonitor Reborn Past');

    const adminHtml = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/library/lib-1/search?q=Reborn']}>
        <SearchResultsPage
          libraryId="lib-1"
          isAdmin={true}
          books={[mockBook]}
          seriesList={[mockSeries]}
          authorsList={[mockAuthor]}
          narratorsList={[mockNarrator]}
          coverVersions={{}}
        />
      </MemoryRouter>
    );

    expect(adminHtml).not.toContain('Unmonitor Reborn Future');
    expect(adminHtml).not.toContain('Unmonitor Reborn Past');
  });
});
