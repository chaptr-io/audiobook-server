import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { BookMatchPanel } from '../src/components/library/BookMatchPanel';
import { MetadataInspectorAccordion } from '../src/components/library/MetadataInspectorAccordion';
import { RecentUpcomingReleasesView } from '../src/components/library/RecentUpcomingReleasesView';
import { SeriesMetadataHeader } from '../src/components/library/SeriesMetadataHeader';
import { PlayerProvider } from '../src/context/PlayerContext';
import { api } from '../src/lib/api';
import { buildReleaseWindowEntries, saveReleaseViewSettings } from '../src/lib/release-window';
import { mergeSeriesBooksWithMissing } from '../src/lib/series-missing';
import type {
  BookDetail,
  BookSummary,
  MetadataSnapshot,
  MetadataSourcesResponse,
  SeriesDetail,
} from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

let activeDom: DomTestEnvironment | null = null;

afterEach(async () => {
  await act(async () => {
    cleanup();
  });
  activeDom?.cleanup();
  activeDom = null;
});

describe('metadata inspector, release window, and series missing UI', () => {
  it('buildReleaseWindowEntries preserves distinct ASINs, prevents out-of-window shadowing, and counts unmonitored per tab', () => {
    const todayIso = '2026-06-15';
    const owned = {
      id: 'b1',
      title: 'Shared Title',
      author: 'Jane Doe',
      authors: [{ id: 'a1', name: 'Jane Doe' }],
      seriesList: [],
      series: null,
      seriesIndex: null,
      asin: 'B0OWNED',
      publishedDate: '2026-06-10',
      libraryId: 'lib1',
    } as unknown as BookSummary;

    const res = buildReleaseWindowEntries({
      books: [owned],
      seriesMissing: [
        {
          key: 's1:out',
          seriesId: 's1',
          seriesName: 'Saga',
          seriesHref: '/series/s1',
          missing: {
            key: 'asin:B0OLD',
            source: 'audible',
            title: 'Shadow Test',
            sequence: '1',
            sequenceSort: 1,
            authorLabel: 'Jane Doe',
            publishedYear: 2020,
            publishedDate: '2020-01-01',
            durationSec: 3600,
            coverUrl: null,
            asin: null,
            audibleUrl: 'https://www.audible.com/pd/B0OLD',
            audibleTld: 'com',
            customSearchLinks: [],
            isUpcoming: false,
            isUnmonitored: false,
          },
        },
        {
          key: 's1:in',
          seriesId: 's1',
          seriesName: 'Saga',
          seriesHref: '/series/s1',
          missing: {
            key: 'asin:B0NEW',
            source: 'audible',
            title: 'Shadow Test',
            sequence: '2',
            sequenceSort: 2,
            authorLabel: 'Jane Doe',
            publishedYear: 2026,
            publishedDate: '2026-06-12',
            durationSec: 3600,
            coverUrl: null,
            asin: null,
            audibleUrl: 'https://www.audible.com/pd/B0NEW',
            audibleTld: 'com',
            customSearchLinks: [],
            isUpcoming: false,
            isUnmonitored: false,
          },
        },
        {
          key: 's1:diff',
          seriesId: 's1',
          seriesName: 'Saga',
          seriesHref: '/series/s1',
          missing: {
            key: 'asin:B0DIFF',
            source: 'audible',
            title: 'Shared Title',
            sequence: '3',
            sequenceSort: 3,
            authorLabel: 'Jane Doe',
            publishedYear: 2026,
            publishedDate: '2026-06-14',
            durationSec: 3600,
            coverUrl: null,
            asin: 'B0DIFF',
            audibleUrl: 'https://www.audible.com/pd/B0DIFF',
            audibleTld: 'com',
            customSearchLinks: [],
            isUpcoming: false,
            isUnmonitored: false,
          },
        },
        {
          key: 's1:unmon-up',
          seriesId: 's1',
          seriesName: 'Saga',
          seriesHref: '/series/s1',
          missing: {
            key: 'asin:B0UNMON',
            source: 'audible',
            title: 'Hidden Upcoming',
            sequence: '4',
            sequenceSort: 4,
            authorLabel: 'Jane Doe',
            publishedYear: 2026,
            publishedDate: '2026-07-10',
            durationSec: 3600,
            coverUrl: null,
            asin: 'B0UNMON',
            audibleUrl: 'https://www.audible.com/pd/B0UNMON',
            audibleTld: 'com',
            customSearchLinks: [],
            isUpcoming: true,
            isUnmonitored: false,
          },
        },
      ],
      pastDays: 30,
      futureDays: 90,
      sourceFilter: 'all',
      includeUnmonitored: false,
      unmonitoredKeys: new Set(['asin:B0UNMON']),
      todayIso,
    });

    expect(res.recent.map((e) => e.title)).toEqual(
      expect.arrayContaining(['Shared Title', 'Shadow Test'])
    );
    expect(res.recent.some((e) => e.asin === 'B0DIFF')).toBe(true);
    expect(res.unmonitoredRecentCount).toBe(0);
    expect(res.unmonitoredUpcomingCount).toBe(1);
    expect(res.unmonitoredInWindowCount).toBe(1);
  });

  it('mergeSeriesBooksWithMissing derives audibleTld from getAudibleTldForRegion', () => {
    const { items } = mergeSeriesBooksWithMissing(
      [],
      [],
      [
        {
          asin: 'B0UK1',
          title: 'UK Book',
          subtitle: null,
          authors: ['Author'],
          narrators: [],
          sequence: '1',
          coverUrl: null,
          publishedDate: '2024-01-01',
          durationSec: 3600,
          region: 'uk',
          audibleUrl: 'https://www.audible.co.uk/pd/B0UK1',
        },
        {
          asin: 'B0JP1',
          title: 'JP Book',
          subtitle: null,
          authors: ['Author'],
          narrators: [],
          sequence: '2',
          coverUrl: null,
          publishedDate: '2024-02-01',
          durationSec: 3600,
          region: 'jp',
          audibleUrl: 'https://www.audible.co.jp/pd/B0JP1',
        },
      ],
      { name: 'UK Series', authors: [{ name: 'Author' }] },
      'us',
      []
    );
    const missing = items.filter((i) => i.kind === 'missing');
    expect(missing[0]?.kind === 'missing' && missing[0].missing.audibleTld).toBe('co.uk');
    expect(missing[1]?.kind === 'missing' && missing[1].missing.audibleTld).toBe('co.jp');
  });

  it('SeriesMetadataHeader does not fall back to audibleMissingCount when audibleMissingBooks is an empty array', () => {
    activeDom = setupDomEnvironment();
    const detail = {
      id: 's1',
      name: 'Empty Missing',
      description: null,
      audibleMissingCount: 3,
      audibleMissingBooks: [],
      audibleCheckedAt: '2026-06-01T00:00:00.000Z',
      audibleCheckedRegion: 'us',
      ignoreMissingReleased: false,
      tracked: false,
      trackedLibraryId: null,
      trackedAuthorHint: null,
      books: [],
      authors: [],
      narrators: [],
      genres: [],
      bookCount: 0,
      ownedCount: 0,
      totalDurationSec: 0,
    } as unknown as SeriesDetail;

    const { queryByText } = render(
      <MemoryRouter>
        <SeriesMetadataHeader
          detail={detail}
          libraries={[]}
          isAdmin={false}
          canDownload={false}
          isOnline
          seriesAuthors={[]}
          seriesBookStatus={{
            totalCount: 0,
            unmatchedBooks: [],
            organizationConfigured: false,
            unorganizedBooks: [],
            unanalyzedLoudnessBooks: [],
            unsyncedFileMetadataBooks: [],
            narrators: [],
            genres: [],
            publishedRange: null,
            totalSizeBytes: 0,
            audioCodecSummary: {
              hasCodecData: false,
              allOpus: false,
              uniformCodec: null,
              groups: [],
              nonOpusBooks: [],
            },
          }}
          downloadSummary={null}
          missingSequences={[]}
          missingBooks={[]}
          missingCount={0}
          upcomingCount={0}
          unmonitoredCount={0}
          showUnmonitored={false}
          onToggleShowUnmonitored={() => {}}
          activeFilter="all"
          onFilterChange={() => {}}
          filterCounts={{ all: 0, missing: 0, upcoming: 0 }}
          audibleRegion="us"
          onAudibleRegionChange={() => {}}
          customSearchLinks={[]}
          onCustomSearchLinksChange={() => {}}
          audibleChecked
          checkingAudible={false}
          audibleCheckError={null}
          onDismissAudibleCheckError={() => {}}
          onCheckAudible={() => {}}
          togglingIgnoreMissing={false}
          onToggleIgnoreMissing={() => {}}
          isQuickMatching={false}
          isCancellingQuickMatch={false}
          onOpenDownloadModal={() => {}}
          onCancelDownloads={() => {}}
          onRequestDelete={() => {}}
          editing={false}
          onToggleEdit={() => {}}
          name="Empty Missing"
          onNameChange={() => {}}
          trackedAuthorHint=""
          onTrackedAuthorHintChange={() => {}}
          trackedLibraryId=""
          onTrackedLibraryIdChange={() => {}}
          saving={false}
          error={null}
          onSave={() => {}}
          viewMode="grid"
          onViewModeChange={() => {}}
          cardSizePx={180}
          canShrinkCardSize
          canGrowCardSize
          onShrinkCardSize={() => {}}
          onGrowCardSize={() => {}}
        />
      </MemoryRouter>
    );
    expect(queryByText('Missing')).toBeNull();
  });

  it('RecentUpcomingReleasesView targets only monitorable series missing items when unmonitoring grouped cards', () => {
    activeDom = setupDomEnvironment();
    saveReleaseViewSettings({ groupBySeries: true, activeTab: 'recent', sourceFilter: 'all' });
    const unmonitorCalls: string[] = [];
    const todayIso = new Date().toISOString().slice(0, 10);
    render(
      <MemoryRouter>
        <RecentUpcomingReleasesView
          books={[]}
          seriesMissing={[
            {
              key: 's1:mon',
              seriesId: 's1',
              seriesName: 'Grouped Saga',
              seriesHref: '/series/s1',
              missing: {
                key: 'asin:B0MON',
                source: 'audible',
                title: 'Monitorable Missing',
                sequence: '2',
                sequenceSort: 2,
                authorLabel: 'Jane Doe',
                publishedYear: 2026,
                publishedDate: todayIso,
                durationSec: 3600,
                coverUrl: null,
                asin: 'B0MON',
                audibleUrl: 'https://www.audible.com/pd/B0MON',
                audibleTld: 'com',
                customSearchLinks: [],
                isUpcoming: false,
                isUnmonitored: false,
              },
            },
          ]}
          trackedBooks={[
            {
              id: 'tb-1',
              libraryId: 'lib-1',
              title: 'Tracked Single',
              subtitle: null,
              authors: ['Jane Doe'],
              narrators: [],
              seriesName: 'Grouped Saga',
              seriesSequence: '3',
              existingSeriesId: 's1',
              description: null,
              publishedDate: todayIso,
              publishedYear: 2026,
              durationSec: 3600,
              coverUrl: null,
              asin: 'B0TB1',
              isbn: null,
              audibleUrl: 'https://www.audible.com/pd/B0TB1',
              region: 'us',
              source: 'audible',
              externalId: 'B0TB1',
              rating: null,
              ratingCount: null,
              isUpcoming: false,
              createdAt: todayIso,
              updatedAt: todayIso,
            },
          ]}
          customSearchLinks={[]}
          libraryId="lib-1"
          pastDays={30}
          onPastDaysChange={() => {}}
          futureDays={90}
          onFutureDaysChange={() => {}}
          libraryScope="current"
          onLibraryScopeChange={() => {}}
          showUnmonitoredMissing={false}
          onToggleShowUnmonitored={() => {}}
          unmonitoredKeys={new Set()}
          search=""
          selectedAuthor=""
          coverVersions={{}}
          isAdmin
          viewMode="grid"
          cardSizePx={180}
          isCompactCard={false}
          togglingKey={null}
          onToggleUnmonitor={(item) => unmonitorCalls.push(item.title)}
        />
      </MemoryRouter>
    );
    const btn = document.querySelector('button[aria-label="Unmonitor Monitorable Missing"]');
    expect(btn).not.toBeNull();
    fireEvent.click(btn!);
    expect(unmonitorCalls).toEqual(['Monitorable Missing']);
  });

  it('MetadataInspectorAccordion passes AbortSignal and discards stale book response when bookId changes', async () => {
    activeDom = setupDomEnvironment();
    const emptySnapshot: MetadataSnapshot = {
      title: null,
      subtitle: null,
      authors: [],
      narrators: [],
      series: [],
      publisher: null,
      publishedYear: null,
      publishedDate: null,
      genres: [],
      tags: [],
      language: null,
      asin: null,
      isbn: null,
      explicit: null,
      abridged: null,
      description: null,
      hasCover: null,
    };
    const emptySources: MetadataSourcesResponse = {
      database: emptySnapshot,
      databaseCover: null,
      sidecar: {
        exists: false,
        relativePath: null,
        fullPath: null,
        metadata: null,
        cover: null,
        rawJson: null,
        error: null,
      },
      file: {
        trackId: null,
        filename: null,
        relativePath: null,
        fullPath: null,
        exists: false,
        metadata: null,
        cover: null,
        rawTags: {},
        codec: null,
        bitrate: null,
        durationSec: null,
        chapterCount: 0,
        error: null,
      },
    };
    let passedSignal: AbortSignal | undefined;
    let resolveFirst!: (val: MetadataSourcesResponse) => void;
    const spy = spyOn(api, 'refreshMetadataSources').mockImplementation((_id, _trackId, signal) => {
      passedSignal = signal;
      return new Promise<MetadataSourcesResponse>((resolve) => {
        resolveFirst = resolve;
      });
    });

    try {
      const { getByRole, rerender } = render(
        <MetadataInspectorAccordion bookId="book-1" tracks={[]} refreshTrigger={0} />
      );
      fireEvent.click(getByRole('button'));
      await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
      expect(passedSignal).toBeDefined();

      rerender(<MetadataInspectorAccordion bookId="book-2" tracks={[]} refreshTrigger={0} />);
      expect(passedSignal?.aborted).toBe(true);
      await act(async () => {
        resolveFirst(emptySources);
      });
    } finally {
      spy.mockRestore();
    }
  });

  it('BookMatchPanel preserves user-edited search inputs on non-detail.id rerenders and forwards ASIN in auto mode', async () => {
    activeDom = setupDomEnvironment();
    const calls: Array<{
      mode?: string;
      author?: string;
      narrator?: string;
      asin?: string;
      provider?: string;
    }> = [];
    const spy = spyOn(api, 'searchBookAudible').mockImplementation(async (_id, opts) => {
      calls.push({
        mode: opts.mode,
        author: opts.author,
        narrator: opts.narrator,
        asin: opts.asin,
        provider: opts.provider,
      });
      return {
        items: [],
        confidences: {},
        suggestedQueries: [],
        searchInfo: {
          appliedTitle: opts.title ?? '',
          appliedAuthor: opts.author ?? '',
          mode: 'title',
          fallbackUsed: false,
          note: null,
          attempts: 1,
        },
      };
    });

    const baseDetail = {
      id: 'book-1',
      title: 'Dune',
      author: 'Frank Herbert',
      asin: 'B000DUNE',
      isbn: null,
      durationSec: 3600,
      authors: [],
      narrators: [],
      seriesList: [],
      genres: [],
      tags: [],
      tracks: [],
    } as unknown as BookDetail;

    try {
      const { rerender } = render(
        <PlayerProvider>
          <MemoryRouter>
            <BookMatchPanel
              detail={baseDetail}
              initialRegion="us"
              onClose={() => {}}
              onApplied={() => {}}
            />
          </MemoryRouter>
        </PlayerProvider>
      );

      await waitFor(() => expect(calls).toHaveLength(1));
      const titleInput = document.getElementById('audible-match-title') as HTMLTextAreaElement;
      expect(titleInput).not.toBeNull();
      fireEvent.change(titleInput, { target: { value: 'Custom Query' } });

      // Rerender with updated detail metadata (same id) and new initialRegion -> must NOT wipe Custom Query or re-search
      rerender(
        <PlayerProvider>
          <MemoryRouter>
            <BookMatchPanel
              detail={{ ...baseDetail, title: 'Dune Updated' }}
              initialRegion="uk"
              onClose={() => {}}
              onApplied={() => {}}
            />
          </MemoryRouter>
        </PlayerProvider>
      );
      expect(titleInput.value).toBe('Custom Query');
      expect(calls).toHaveLength(1);

      // Submit manual search in default 'auto' mode -> forwards ASIN, and ASIN/ISBN input is rendered
      expect(document.getElementById('audible-match-auto-id')).not.toBeNull();
      const form = titleInput.closest('form')!;
      fireEvent.submit(form);
      await waitFor(() => expect(calls).toHaveLength(2));
      expect(calls[1]?.asin).toBe('B000DUNE');

      // Empty-state "Retry without author" preserves narrator field
      const narratorInput = document.getElementById('audible-match-narrator') as HTMLInputElement;
      fireEvent.change(narratorInput, { target: { value: 'Scott Brick' } });
      const retryNoAuthorBtn = Array.from(document.querySelectorAll('button')).find((btn) =>
        btn.textContent?.includes('Retry without author')
      ) as HTMLButtonElement | undefined;
      expect(retryNoAuthorBtn).toBeTruthy();
      fireEvent.click(retryNoAuthorBtn!);
      await waitFor(() => expect(calls).toHaveLength(3));
      expect(calls[2]?.mode).toBe('manual');
      expect(calls[2]?.author).toBe('');
      expect(calls[2]?.narrator).toBe('Scott Brick');
    } finally {
      spy.mockRestore();
    }
  });

  it('RecentUpcomingReleasesView keeps Upcoming tab badge count accurate when Recent sourceFilter is owned', () => {
    activeDom = setupDomEnvironment();
    saveReleaseViewSettings({ groupBySeries: false, activeTab: 'recent', sourceFilter: 'owned' });
    const todayIso = new Date().toISOString().slice(0, 10);
    const futureDate = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const { getByRole } = render(
      <MemoryRouter>
        <RecentUpcomingReleasesView
          books={[]}
          seriesMissing={[
            {
              key: 's1:up1',
              seriesId: 's1',
              seriesName: 'Future Saga',
              seriesHref: '/series/s1',
              missing: {
                key: 'asin:B0FUT1',
                source: 'audible',
                title: 'Upcoming Book',
                sequence: '2',
                sequenceSort: 2,
                authorLabel: 'Jane Doe',
                publishedYear: Number(futureDate.slice(0, 4)),
                publishedDate: futureDate,
                durationSec: 3600,
                coverUrl: null,
                asin: 'B0FUT1',
                audibleUrl: 'https://www.audible.com/pd/B0FUT1',
                audibleTld: 'com',
                customSearchLinks: [],
                isUpcoming: true,
                isUnmonitored: false,
              },
            },
          ]}
          trackedBooks={[]}
          customSearchLinks={[]}
          libraryId="lib-1"
          pastDays={30}
          onPastDaysChange={() => {}}
          futureDays={90}
          onFutureDaysChange={() => {}}
          libraryScope="current"
          onLibraryScopeChange={() => {}}
          showUnmonitoredMissing={false}
          onToggleShowUnmonitored={() => {}}
          unmonitoredKeys={new Set()}
          search=""
          selectedAuthor=""
          coverVersions={{}}
          isAdmin
          viewMode="grid"
          cardSizePx={180}
          isCompactCard={false}
          togglingKey={null}
          onToggleUnmonitor={() => {}}
          libraryNamesById={{ 'lib-1': 'Main' }}
        />
      </MemoryRouter>
    );
    const upcomingTab = getByRole('tab', { name: /Upcoming Releases/i });
    expect(upcomingTab.textContent).toContain('1');
    expect(todayIso.length).toBe(10);
  });
});
