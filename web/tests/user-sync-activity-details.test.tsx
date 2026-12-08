import { describe, expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import {
  isUserDataSyncActivity,
  UserSyncActivityDetails,
} from '../src/components/history/UserSyncActivityDetails';
import type { ActivityLogEntry } from '../src/lib/api/activity';

function makeEntry(overrides: Partial<ActivityLogEntry> = {}): ActivityLogEntry {
  return {
    id: 'act-1',
    category: 'sync',
    action: 'user_data_auto_sync',
    status: 'completed',
    summary:
      'Auto-sync (bidirectional) with https://prod.example.com: Pulled 1 change, pushed 1 change',
    actorUserId: 'u-1',
    actorUsername: 'alice',
    targetType: null,
    targetId: null,
    targetLabel: null,
    details: {
      trigger: 'scheduled',
      direction: 'bidirectional',
      mode: 'merge',
      categories: ['preferences', 'progress'],
      remoteUrl: 'https://prod.example.com',
      remoteUsername: 'alice',
      durationMs: 420,
      pull: {
        bookMatching: {
          totalSourceBooks: 10,
          matchedBooks: 9,
          unmatchedBooks: 1,
          matchBreakdown: { fingerprint: 9, path: 0, asin: 0, isbn: 0, titleAuthor: 0 },
          unmatchedSamples: [
            { title: 'Missing Book', author: 'Someone', relativePath: 'Missing/Book' },
          ],
        },
        stats: {
          preferences: { created: 0, updated: 0, skipped: 1, unmatched: 0 },
          progress: { created: 0, updated: 1, skipped: 8, unmatched: 1 },
        },
        changes: [
          {
            category: 'progress',
            action: 'updated',
            label: 'Dune',
            bookId: 'local-book-dune',
            detail: '12:30 → 45:10',
          },
        ],
        totalChangeItems: 1,
      },
      push: {
        bookMatching: {
          totalSourceBooks: 10,
          matchedBooks: 10,
          unmatchedBooks: 0,
          matchBreakdown: { fingerprint: 10, path: 0, asin: 0, isbn: 0, titleAuthor: 0 },
          unmatchedSamples: [],
        },
        stats: {
          preferences: { created: 0, updated: 1, skipped: 0, unmatched: 0 },
          progress: { created: 0, updated: 0, skipped: 10, unmatched: 0 },
        },
        changes: [
          {
            category: 'preferences',
            action: 'updated',
            label: 'Settings & Themes',
            detail: 'theme, rewindSec',
          },
        ],
        totalChangeItems: 1,
      },
    },
    createdAt: '2026-12-08T06:00:00.000Z',
    ...overrides,
  };
}

describe('UserSyncActivityDetails', () => {
  it('detects user data sync activity entries accurately', () => {
    expect(isUserDataSyncActivity(makeEntry())).toBe(true);
    expect(
      isUserDataSyncActivity(makeEntry({ category: 'user', action: 'user_data_import' }))
    ).toBe(true);
    expect(isUserDataSyncActivity(makeEntry({ action: 'login', category: 'auth' }))).toBe(false);
  });

  it('renders enriched bi-directional sync details with Pull & Push breakdowns and local book links', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <UserSyncActivityDetails entry={makeEntry()} />
      </MemoryRouter>
    );

    expect(html).toContain('Scheduled Auto-Sync');
    expect(html).toContain('Bi-directional');
    expect(html).toContain('Smart Merge');
    expect(html).toContain('@alice · https://prod.example.com');
    expect(html).toContain('420ms');
    expect(html).toContain('Pull ← Remote (Applied Locally)');
    expect(html).toContain('Push → Remote (Applied on Remote)');
    expect(html).toContain('9 / 10');
    expect(html).toContain('Fingerprint: 9');
    expect(html).toContain('/books/local-book-dune');
    expect(html).toContain('Dune');
    expect(html).toContain('12:30 → 45:10');
    expect(html).toContain('Settings &amp; Themes');
    expect(html).toContain('theme, rewindSec');
  });

  it('renders legacy summary-only sync entries gracefully without crashing', () => {
    const legacy = makeEntry({
      details: {
        trigger: 'scheduled',
        direction: 'bidirectional',
        remoteUrl: 'https://prod.example.com',
        pulledChanges: 2,
        pushedChanges: 1,
      },
    });
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <UserSyncActivityDetails entry={legacy} />
      </MemoryRouter>
    );

    expect(html).toContain('Scheduled Auto-Sync');
    expect(html).toContain('Pulled:');
    expect(html).toContain('Pushed:');
  });
});
