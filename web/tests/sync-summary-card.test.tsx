import { describe, expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  getSyncDirectionLabels,
  SyncSummaryCard,
  USER_DATA_SYNC_CATEGORY_OPTIONS,
} from '../src/components/settings/SyncSummaryCard';
import type { UserDataImportResult } from '../src/types/api';

function makeResult(overrides: Partial<UserDataImportResult> = {}): UserDataImportResult {
  return {
    dryRun: true,
    mode: 'merge',
    categories: USER_DATA_SYNC_CATEGORY_OPTIONS.map((c) => c.id),
    bookMatching: {
      totalSourceBooks: 126,
      matchedBooks: 125,
      unmatchedBooks: 1,
      matchBreakdown: {
        fingerprint: 125,
        path: 0,
        asin: 0,
        isbn: 0,
        titleAuthor: 0,
      },
      unmatchedSamples: [
        {
          title: 'Fuzzy Nation',
          author: 'John Scalzi',
          relativePath: '.recycle-bin/05fa1ae2-fuzzy-nation',
        },
      ],
    },
    stats: {
      preferences: { created: 0, updated: 1, skipped: 0, unmatched: 0 },
      progress: { created: 125, updated: 0, skipped: 0, unmatched: 1 },
      readingProgress: { created: 0, updated: 0, skipped: 0, unmatched: 0 },
      listeningSessions: { created: 483, updated: 0, skipped: 0, unmatched: 2 },
      bookmarks: { created: 3, updated: 0, skipped: 0, unmatched: 0 },
      playbackHistory: { created: 221, updated: 0, skipped: 0, unmatched: 2 },
      collections: { created: 1, updated: 0, skipped: 0, unmatched: 0 },
      notes: { created: 1, updated: 0, skipped: 0, unmatched: 0 },
      userRatings: { created: 0, updated: 0, skipped: 0, unmatched: 0 },
      archivedUserData: { created: 0, updated: 0, skipped: 0, unmatched: 0 },
      hardcoverMappings: { created: 0, updated: 0, skipped: 0, unmatched: 0 },
      missingAndUpcoming: { created: 0, updated: 0, skipped: 0, unmatched: 0 },
      ratings: { created: 0, updated: 0, skipped: 0, unmatched: 0 },
      loudness: { created: 0, updated: 0, skipped: 0, unmatched: 0 },
      bookMetadata: { created: 0, updated: 0, skipped: 0, unmatched: 0 },
      chapters: { created: 0, updated: 0, skipped: 0, unmatched: 0 },
      bookCovers: { created: 0, updated: 0, skipped: 0, unmatched: 0 },
      authorSeriesProfiles: { created: 0, updated: 0, skipped: 0, unmatched: 0 },
      serverConfig: { created: 0, updated: 0, skipped: 0, unmatched: 0 },
    },
    ...overrides,
  };
}

describe('SyncSummaryCard', () => {
  it('renders mobile stacked rows and desktop table with full category labels and totals', () => {
    const html = renderToStaticMarkup(
      <SyncSummaryCard
        title="Push to http://usrv2.local.lan:53842 (@admin)"
        result={makeResult()}
        onApply={() => {}}
        applyLabel="Apply Push to Remote"
      />
    );

    expect(html).toContain('Preview (No Changes Yet)');
    expect(html).toContain('Push to http://usrv2.local.lan:53842 (@admin)');
    expect(html).toContain('834');
    expect(html).toContain('125 / 126');
    expect(html).toContain('1 not found on target');
    expect(html).toContain('Fingerprint: 125');
    expect(html).toContain('Apply Push to Remote');

    // Both mobile stacked view (sm:hidden) and desktop table (hidden ... sm:table) render full labels
    expect(html).toContain('sm:hidden');
    expect(html).toContain('sm:table');
    for (const cat of USER_DATA_SYNC_CATEGORY_OPTIONS) {
      expect(html).toContain(cat.label.replace(/&/g, '&amp;'));
    }
  });

  it('renders unmatched book title, author, and full relative path when expanded', () => {
    const html = renderToStaticMarkup(
      <SyncSummaryCard
        title="Push to http://usrv2.local.lan:53842 (@admin)"
        result={makeResult()}
        initialShowUnmatched
      />
    );

    expect(html).toContain('Hide unmatched books (1)');
    expect(html).toContain('Fuzzy Nation');
    expect(html).toContain('John Scalzi');
    expect(html).toContain('.recycle-bin/05fa1ae2-fuzzy-nation');
  });

  it('renders completed badge and omits apply button when dryRun is false', () => {
    const html = renderToStaticMarkup(
      <SyncSummaryCard
        title="Push to http://usrv2.local.lan:53842 (@admin)"
        result={makeResult({ dryRun: false })}
        onApply={() => {}}
        applyLabel="Apply Push to Remote"
      />
    );

    expect(html).toContain('Completed');
    expect(html).not.toContain('Preview (No Changes Yet)');
    expect(html).not.toContain('Apply Push to Remote');
  });

  it('returns consistent direction-aware run and apply labels', () => {
    expect(getSyncDirectionLabels('bidirectional')).toEqual({
      runLabel: 'Bi-directional Sync',
      applyLabel: 'Apply Bi-directional Sync',
    });
    expect(getSyncDirectionLabels('push')).toEqual({
      runLabel: 'Push Now',
      applyLabel: 'Apply Push',
    });
    expect(getSyncDirectionLabels('pull')).toEqual({
      runLabel: 'Pull Now',
      applyLabel: 'Apply Pull',
    });
  });
});
