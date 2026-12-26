import { describe, expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { LibraryStatsTab } from '../src/components/stats/LibraryStatsTab';
import type { LibraryStatsResponse } from '../src/types/api';

function createLibraryStatsFixture(): LibraryStatsResponse {
  return {
    libraryId: 'lib-1',
    completion: {
      totalBooks: 10,
      finishedCount: 4,
      inProgressCount: 2,
      unstartedCount: 4,
      totalDurationSec: 360000,
      avgBookDurationSec: 36000,
      finishedDurationSec: 144000,
      inProgressDurationSec: 72000,
      unstartedDurationSec: 144000,
    },
    lengthDistribution: [
      { key: 'short', label: 'Short', sublabel: '< 5h', count: 2, percentage: 20 },
      { key: 'medium', label: 'Medium', sublabel: '5-12h', count: 4, percentage: 40 },
      { key: 'long', label: 'Long', sublabel: '12-20h', count: 3, percentage: 30 },
      { key: 'epic', label: 'Epic', sublabel: '20h+', count: 1, percentage: 10 },
    ],
    topGenres: [],
    seriesSummary: {
      totalSeries: 3,
      completedSeries: 1,
      inProgressSeries: 1,
      unstartedSeries: 1,
      totalMissingAudibleBooks: 5,
      topSeries: [],
    },
    serverHealth: null,
  };
}

describe('LibraryStatsTab', () => {
  it('links missing Audible books badge to the provided library missing-books route instead of dead /missing', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <LibraryStatsTab
          data={createLibraryStatsFixture()}
          missingBooksHref="/library/lib-1/books?issue=missing_released"
        />
      </MemoryRouter>
    );

    expect(html).toContain('href="/library/lib-1/books?issue=missing_released"');
    expect(html).not.toContain('href="/missing"');
    expect(html).toContain('5 missing books on Audible');
  });

  it('renders a non-link badge when no library missingBooksHref is available', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <LibraryStatsTab data={createLibraryStatsFixture()} missingBooksHref={null} />
      </MemoryRouter>
    );

    expect(html).not.toContain('<a ');
    expect(html).toContain('5 missing books on Audible');
  });
});
