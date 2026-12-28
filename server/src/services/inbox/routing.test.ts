import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase, type DatabaseConnection, runMigrations } from '../../db';
import { books, libraries, libraryFolders, series } from '../../db/schema';
import type { InboxRoutingRule } from '../../lib/app-settings';
import {
  buildLibraryLookupContext,
  suggestLibraryForDiscovery,
  suggestTargetLibrary,
} from './routing';

let tempDir: string;
let conn: DatabaseConnection;

const LIB_SCIFI = '11111111-1111-4111-8111-111111111111';
const LIB_LITRPG = '22222222-2222-4222-8222-222222222222';
const LIB_FICTION = '33333333-3333-4333-8333-333333333333';
const LIB_MAIN = '44444444-4444-4444-8444-444444444444';
const FOLDER_SCIFI = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const FOLDER_LITRPG = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'audiobook-routing-test-'));
  conn = createDatabase(join(tempDir, 'test.db'));
  runMigrations(conn.db);
});

afterEach(() => {
  conn.sqlite.close();
  rmSync(tempDir, { recursive: true, force: true });
});

function seedLibrary(id: string, name: string, displayOrder: number, folderId?: string) {
  const now = new Date().toISOString();
  conn.db
    .insert(libraries)
    .values({ id, name, displayOrder, createdAt: now, updatedAt: now })
    .run();
  if (folderId) {
    conn.db
      .insert(libraryFolders)
      .values({ id: folderId, libraryId: id, fullPath: join(tempDir, name), createdAt: now })
      .run();
  }
}

function seedBook(
  overrides: Partial<typeof books.$inferInsert> & { id: string; libraryId: string; title: string }
) {
  const now = new Date().toISOString();
  conn.db
    .insert(books)
    .values({
      relativePath: `author/${overrides.id}`,
      genresJson: '[]',
      tagsJson: '[]',
      createdAt: now,
      updatedAt: now,
      ...overrides,
    })
    .run();
}

describe('suggestLibraryForDiscovery', () => {
  test('returns null when only one library exists', () => {
    seedLibrary(LIB_SCIFI, 'scifi', 0);
    const ctx = buildLibraryLookupContext(conn.db);
    expect(
      suggestLibraryForDiscovery(ctx, [], {
        title: 'Dune',
        authors: ['Frank Herbert'],
        genres: ['Science Fiction'],
      })
    ).toBeNull();
  });

  test('works without library_folders rows and applies priority cascade', () => {
    seedLibrary(LIB_SCIFI, 'scifi', 0);
    seedLibrary(LIB_LITRPG, 'litrpg', 1);
    seedLibrary(LIB_FICTION, 'Fiction', 2);

    const now = new Date().toISOString();
    conn.db
      .insert(series)
      .values({
        id: '55555555-5555-4555-8555-555555555555',
        name: 'Tracked Space Saga',
        nameLower: 'tracked space saga',
        tracked: true,
        trackedLibraryId: LIB_SCIFI,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    seedBook({
      id: 'b-owned-series',
      libraryId: LIB_LITRPG,
      title: 'Owned Book 1',
      series: 'Owned LitRPG Series',
      author: 'Shared Author',
      genresJson: JSON.stringify(['Science Fiction & Fantasy']),
      tagsJson: JSON.stringify(['LitRPG']),
    });
    seedBook({
      id: 'b-author-only',
      libraryId: LIB_FICTION,
      title: 'Thriller One',
      author: 'Jane Thriller',
      genresJson: JSON.stringify(['Mystery, Thriller & Suspense']),
      tagsJson: JSON.stringify(['Suspense']),
    });

    const ctx = buildLibraryLookupContext(conn.db);
    const rules: InboxRoutingRule[] = [
      {
        id: 'r1',
        libraryId: LIB_FICTION,
        field: 'publisher',
        pattern: 'Special Press',
        enabled: true,
      },
    ];

    // 1. Existing owned series beats custom routing rules and author
    const ownedSeriesHit = suggestLibraryForDiscovery(ctx, rules, {
      title: 'Owned Book 2',
      series: 'Owned LitRPG Series',
      authors: ['Jane Thriller'],
      publisher: 'Special Press',
      genres: ['Science Fiction'],
    });
    expect(ownedSeriesHit?.libraryId).toBe(LIB_LITRPG);
    expect(ownedSeriesHit?.matchType).toBe('series');

    // 2. Tracked 0-book series beats custom routing rules and author
    const trackedSeriesHit = suggestLibraryForDiscovery(ctx, rules, {
      title: 'Tracked Book 1',
      series: 'Tracked Space Saga',
      authors: ['Jane Thriller'],
      publisher: 'Special Press',
    });
    expect(trackedSeriesHit?.libraryId).toBe(LIB_SCIFI);
    expect(trackedSeriesHit?.matchType).toBe('series');
    expect(trackedSeriesHit?.reason).toContain('Tracked Space Saga');

    // 3. Custom routing rule beats existing author and genre
    const ruleHit = suggestLibraryForDiscovery(ctx, rules, {
      title: 'New Rule Book',
      series: 'Brand New Series',
      authors: ['Shared Author'],
      publisher: 'Special Press',
      genres: ['Science Fiction'],
    });
    expect(ruleHit?.libraryId).toBe(LIB_FICTION);
    expect(ruleHit?.matchType).toBe('rule');

    // 4. Existing author beats genre
    const authorHit = suggestLibraryForDiscovery(ctx, rules, {
      title: 'New Book',
      authors: ['Jane Thriller'],
      genres: ['Science Fiction'],
    });
    expect(authorHit?.libraryId).toBe(LIB_FICTION);
    expect(authorHit?.matchType).toBe('author');
  });

  test('routes compound Audible category_ladders using sub-category genre affinity and excludes trashed books', () => {
    seedLibrary(LIB_SCIFI, 'scifi', 0);
    seedLibrary(LIB_LITRPG, 'litrpg', 1);

    // Seed 3 sci-fi books and 3 litrpg books sharing top-level "Science Fiction & Fantasy"
    for (let i = 1; i <= 3; i++) {
      seedBook({
        id: `sf-${i}`,
        libraryId: LIB_SCIFI,
        title: `Space Book ${i}`,
        author: `SF Author ${i}`,
        genresJson: JSON.stringify(['Science Fiction & Fantasy']),
        tagsJson: JSON.stringify(['Science Fiction', 'Space Opera']),
      });
      seedBook({
        id: `lr-${i}`,
        libraryId: LIB_LITRPG,
        title: `Dungeon Book ${i}`,
        author: `LR Author ${i}`,
        genresJson: JSON.stringify(['Science Fiction & Fantasy']),
        tagsJson: JSON.stringify(['Fantasy', 'LitRPG']),
      });
    }

    // Seed trashed LitRPG books in Sci-Fi — must NOT pollute affinity
    for (let i = 1; i <= 5; i++) {
      seedBook({
        id: `trashed-${i}`,
        libraryId: LIB_SCIFI,
        title: `Trashed ${i}`,
        author: 'Trashed Author',
        trashedAt: '2026-12-01T00:00:00.000Z',
        genresJson: JSON.stringify(['Science Fiction & Fantasy']),
        tagsJson: JSON.stringify(['LitRPG', 'Fantasy']),
      });
    }

    const ctx = buildLibraryLookupContext(conn.db);

    const sfHit = suggestLibraryForDiscovery(ctx, [], {
      title: 'Brand New Star',
      authors: ['New SF Writer'],
      genres: ['Science Fiction & Fantasy'],
      tags: ['Science Fiction', 'Space Opera'],
    });
    expect(sfHit?.libraryId).toBe(LIB_SCIFI);
    expect(sfHit?.matchType).toBe('genre');

    const litHit = suggestLibraryForDiscovery(ctx, [], {
      title: 'Brand New Quest',
      authors: ['New LitRPG Writer'],
      genres: ['Science Fiction & Fantasy'],
      tags: ['Fantasy', 'LitRPG'],
    });
    expect(litHit?.libraryId).toBe(LIB_LITRPG);
    expect(litHit?.matchType).toBe('genre');

    // Trashed author must not trigger author match
    expect(
      suggestLibraryForDiscovery(ctx, [], {
        title: 'Another',
        authors: ['Trashed Author'],
      })
    ).toBeNull();
  });

  test('falls back to exact library-name matching for empty libraries without false substring matches or ties', () => {
    seedLibrary(LIB_SCIFI, 'scifi', 0);
    seedLibrary(LIB_FICTION, 'Fiction', 1);
    seedLibrary(LIB_MAIN, 'Main', 2);

    const ctx = buildLibraryLookupContext(conn.db);

    // "scifi" matches "Science Fiction"; "Fiction" must NOT substring-match "Science Fiction"
    const sfHit = suggestLibraryForDiscovery(ctx, [], {
      title: 'Empty Lib Sci-Fi',
      authors: ['Unknown Author'],
      genres: ['Science Fiction & Fantasy'],
    });
    expect(sfHit?.libraryId).toBe(LIB_SCIFI);
    expect(sfHit?.matchType).toBe('genre');

    // Generic library name ("Main") never matches
    expect(
      suggestLibraryForDiscovery(ctx, [], {
        title: 'General Book',
        authors: ['Unknown Author'],
        genres: ['Main'],
      })
    ).toBeNull();

    // Ambiguous match across two libraries returns null
    seedLibrary(LIB_LITRPG, 'Fantasy', 3);
    const ctxWithFantasy = buildLibraryLookupContext(conn.db);
    expect(
      suggestLibraryForDiscovery(ctxWithFantasy, [], {
        title: 'Both SF and Fantasy',
        authors: ['Unknown Author'],
        genres: ['Science Fiction & Fantasy'],
      })
    ).toBeNull();
  });

  test('suggestTargetLibrary still requires folders and uses library-name fallback before default', () => {
    seedLibrary(LIB_SCIFI, 'scifi', 0, FOLDER_SCIFI);
    seedLibrary(LIB_LITRPG, 'litrpg', 1, FOLDER_LITRPG);
    const ctx = buildLibraryLookupContext(conn.db);

    const suggestion = suggestTargetLibrary(ctx, LIB_LITRPG, [], {
      title: 'New Space Novel',
      authors: ['Brand New Author'],
      genres: ['Science Fiction'],
    });
    expect(suggestion.libraryId).toBe(LIB_SCIFI);
    expect(suggestion.folderId).toBe(FOLDER_SCIFI);
    expect(suggestion.matchType).toBe('genre');
  });
});
