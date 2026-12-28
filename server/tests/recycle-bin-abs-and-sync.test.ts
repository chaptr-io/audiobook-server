import { afterEach, describe, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import {
  archivedUserBookRatings,
  books,
  libraries,
  userBookRatings,
  userHardcoverBooks,
  userHardcoverSettings,
} from '../src/db/schema';
import {
  type ActiveAbsPlaybackSession,
  pruneAbsPlaybackSessions,
} from '../src/compat/abs/routes-shared';
import { parseAudiobookCreditsTranscript } from '../src/lib/audio-identify';
import { archiveBooksUserData } from '../src/services/progress-archive';
import { exportUserData, importUserData, matchPortableBooks } from '../src/services/user-data-sync';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

describe('recycle bin filtering, ABS session caps, archive, and sync', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  test('#3 parseAudiobookCreditsTranscript handles "<Publisher> presents <Title>, narrated/read by <Narrator>"', () => {
    const r1 = parseAudiobookCreditsTranscript('Audible presents Dune, narrated by Scott Brick.');
    expect(r1.title).toBe('Dune');
    expect(r1.authors).toEqual([]);
    expect(r1.narrators).toEqual(['Scott Brick']);

    const r2 = parseAudiobookCreditsTranscript(
      'Recorded Books presents The Hobbit. Read by Rob Inglis.'
    );
    expect(r2.title).toBe('The Hobbit');
    expect(r2.authors).toEqual([]);
    expect(r2.narrators).toEqual(['Rob Inglis']);
  });

  test('#6 GET /api/books?includeMissing=true excludes trashed Recycle Bin books', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin', 'password1234', 'Web');
    const headers = { Authorization: `Bearer ${admin.body.accessToken}` };
    const defaultLib = ctx.deps.db.select().from(libraries).get()!;
    const now = new Date().toISOString();

    ctx.deps.db
      .insert(books)
      .values([
        {
          id: 'book-missing-only',
          libraryId: defaultLib.id,
          title: 'Missing Book',
          relativePath: 'Author/Missing Book',
          missingAt: now,
          trashedAt: null,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'book-trashed',
          libraryId: defaultLib.id,
          title: 'Trashed Book',
          relativePath: '.recycle-bin/book-trashed/Trashed Book',
          trashedOriginalRelativePath: 'Author/Trashed Book',
          missingAt: now,
          trashedAt: now,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    const res = await ctx.app.request('/api/books?includeMissing=true', { headers });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: Array<{ id: string }> };
    const ids = body.items.map((b) => b.id);
    expect(ids).toContain('book-missing-only');
    expect(ids).not.toContain('book-trashed');
  });

  test('#7 pruneAbsPlaybackSessions caps per-user sessions without evicting other users', () => {
    const map = new Map<string, ActiveAbsPlaybackSession>();
    const now = Date.now();
    map.set('victim-1', {
      id: 'victim-1',
      userId: 'user-victim',
      authSessionId: 'auth-v',
      bookId: 'book-1',
      startedAtMs: now - 10_000,
      lastUpdatedAtMs: now - 10_000,
    });

    for (let i = 0; i < 60; i++) {
      pruneAbsPlaybackSessions(map, now, 10_000, 'user-attacker', 50);
      map.set(`atk-${i}`, {
        id: `atk-${i}`,
        userId: 'user-attacker',
        authSessionId: 'auth-a',
        bookId: 'book-1',
        startedAtMs: now,
        lastUpdatedAtMs: now,
      });
    }

    expect(map.has('victim-1')).toBe(true);
    const attackerCount = [...map.values()].filter((s) => s.userId === 'user-attacker').length;
    expect(attackerCount).toBeLessThanOrEqual(50);
  });

  test('#12 archiveBooksUserData archives trashedOriginalRelativePath instead of .recycle-bin path', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin', 'password1234', 'Web');
    const defaultLib = ctx.deps.db.select().from(libraries).get()!;
    const now = new Date().toISOString();

    ctx.deps.db
      .insert(books)
      .values({
        id: 'book-purge-orig',
        libraryId: defaultLib.id,
        title: 'Dune',
        author: 'Frank Herbert',
        relativePath: '.recycle-bin/book-purge-orig/Dune',
        trashedOriginalRelativePath: 'Frank Herbert/Dune',
        durationSec: 1200,
        trashedAt: now,
        missingAt: now,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    ctx.deps.db
      .insert(userBookRatings)
      .values({
        userId: admin.body.user.id,
        bookId: 'book-purge-orig',
        rating: 5,
        review: 'Classic',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    archiveBooksUserData(ctx.deps.db, ['book-purge-orig']);
    const archived = ctx.deps.db
      .select()
      .from(archivedUserBookRatings)
      .where(eq(archivedUserBookRatings.userId, admin.body.user.id))
      .all();
    expect(archived).toHaveLength(1);
    expect(archived[0]?.relativePath).toBe('Frank Herbert/Dune');
  });

  test('#11 server-to-server sync round-trips archivedUserBookRatings & Hardcover syncReviews and excludes trashed userRatings', async () => {
    const srcCtx = createTestContext();
    const dstCtx = createTestContext();
    try {
      const srcUser = await registerUser(srcCtx.app, 'alice', 'password1234', 'Web');
      const dstUser = await registerUser(dstCtx.app, 'alice', 'password1234', 'Web');
      const srcLib = srcCtx.deps.db.select().from(libraries).get()!;
      const dstLib = dstCtx.deps.db.select().from(libraries).get()!;
      const now = new Date().toISOString();

      for (const [c, lib] of [
        [srcCtx, srcLib],
        [dstCtx, dstLib],
      ] as const) {
        c.deps.db
          .insert(books)
          .values({
            id: 'book-hc-sync',
            libraryId: lib.id,
            title: 'Dune',
            author: 'Frank Herbert',
            asin: 'B000123456',
            relativePath: 'Frank Herbert/Dune',
            durationSec: 1000,
            createdAt: now,
            updatedAt: now,
          })
          .run();
      }

      // Add a trashed book with a rating on src (must NOT be exported)
      srcCtx.deps.db
        .insert(books)
        .values({
          id: 'book-trashed-rating',
          libraryId: srcLib.id,
          title: 'Trashed Rated',
          relativePath: '.recycle-bin/book-trashed-rating/Trashed Rated',
          trashedAt: now,
          missingAt: now,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      srcCtx.deps.db
        .insert(userBookRatings)
        .values({
          userId: srcUser.body.user.id,
          bookId: 'book-trashed-rating',
          rating: 4,
          review: null,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      // Add archived rating + Hardcover settings/mapping on src
      srcCtx.deps.db
        .insert(archivedUserBookRatings)
        .values({
          id: 'arch-r-1',
          userId: srcUser.body.user.id,
          asin: 'B000999999',
          isbn: null,
          normalizedTitle: 'archived book',
          normalizedAuthor: 'some author',
          relativePath: 'Some Author/Archived Book',
          durationSec: 500,
          rating: 4.5,
          review: 'Loved it',
          createdAt: now,
          updatedAt: now,
          archivedAt: now,
        })
        .run();
      srcCtx.deps.db
        .insert(userHardcoverSettings)
        .values({
          userId: srcUser.body.user.id,
          enabled: true,
          autoSync: true,
          syncReviews: true,
          minProgressPercent: 10,
          minMatchConfidence: 0.9,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      srcCtx.deps.db
        .insert(userHardcoverBooks)
        .values({
          id: 'hc-1',
          userId: srcUser.body.user.id,
          bookId: 'book-hc-sync',
          hardcoverBookId: 42,
          matchMethod: 'manual',
          lastSyncedRating: 4.5,
          lastSyncedReview: 'Great!',
          createdAt: now,
          updatedAt: now,
        })
        .run();

      const snapshot = await exportUserData(srcCtx.deps, srcUser.body.user.id, {
        categories: ['archivedUserData', 'hardcoverMappings', 'userRatings'],
      });
      expect(snapshot.userRatings).toHaveLength(0);
      expect(snapshot.archivedUserData?.userRatings).toHaveLength(1);
      expect(snapshot.hardcoverMappings?.prefs?.syncReviews).toBe(true);
      expect(snapshot.hardcoverMappings?.books[0]?.lastSyncedRating).toBe(4.5);
      expect(snapshot.hardcoverMappings?.books[0]?.lastSyncedReview).toBe('Great!');

      await importUserData(dstCtx.deps, dstUser.body.user.id, snapshot, {
        mode: 'merge',
        dryRun: false,
        categories: ['archivedUserData', 'hardcoverMappings'],
      });

      const dstArchived = dstCtx.deps.db
        .select()
        .from(archivedUserBookRatings)
        .where(eq(archivedUserBookRatings.userId, dstUser.body.user.id))
        .all();
      expect(dstArchived).toHaveLength(1);
      expect(dstArchived[0]?.rating).toBe(4.5);
      expect(dstArchived[0]?.review).toBe('Loved it');

      const dstHcSettings = dstCtx.deps.db
        .select()
        .from(userHardcoverSettings)
        .where(eq(userHardcoverSettings.userId, dstUser.body.user.id))
        .get();
      expect(Boolean(dstHcSettings?.syncReviews)).toBe(true);

      const dstHcBook = dstCtx.deps.db
        .select()
        .from(userHardcoverBooks)
        .where(eq(userHardcoverBooks.userId, dstUser.body.user.id))
        .get();
      expect(dstHcBook?.lastSyncedRating).toBe(4.5);
      expect(dstHcBook?.lastSyncedReview).toBe('Great!');
    } finally {
      srcCtx.cleanup();
      dstCtx.cleanup();
    }
  });

  test('#15 matchPortableBooks skips trackIndex fallback when source and target track counts differ', () => {
    const targetBooks = [
      {
        id: 'dst-book',
        libraryId: 'lib-1',
        title: 'Dune',
        author: 'Frank Herbert',
        asin: 'B000123456',
        isbn: null,
        relativePath: 'Frank Herbert/Dune',
        durationSec: 36000,
      },
    ] as Parameters<typeof matchPortableBooks>[0];

    const targetTracks = Array.from({ length: 10 }, (_, idx) => ({
      id: `dst-t-${idx}`,
      bookId: 'dst-book',
      fingerprint: `dst-fp-${idx}`,
      relativePath: `Frank Herbert/Dune/part-${idx}.m4b`,
      filename: `part-${idx}.m4b`,
      trackIndex: idx,
      durationSec: 3600,
    })) as unknown as Parameters<typeof matchPortableBooks>[1];

    const sourceBooks = {
      'src-book': {
        relativePath: 'Frank Herbert/Dune',
        asin: 'B000123456',
        isbn: null,
        title: 'Dune',
        author: 'Frank Herbert',
        durationSec: 36000,
        // Source edition has 20 tracks (different track count than target's 10)
        trackFingerprints: Array.from({ length: 20 }, (_, i) => `src-fp-${i}`),
        tracks: {
          'src-t-5': {
            fingerprint: 'src-fp-5',
            relativePath: 'Frank Herbert/Dune/ch-05.mp3',
            filename: 'ch-05.mp3',
            trackIndex: 5,
          },
        },
      },
    };

    const { trackMap } = matchPortableBooks(targetBooks, targetTracks, sourceBooks);
    // Must NOT map src-t-5 to dst-t-5 when track counts differ, so resolveCrossEditionPosition uses overallPositionSec
    expect(trackMap.get('src-book:src-t-5')).toBeUndefined();
  });
});
