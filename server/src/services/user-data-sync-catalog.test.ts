import { afterEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { createTestContext, registerUser, type TestContext } from '../../tests/helpers/test-app';
import {
  appSettings,
  archivedBookBookmarks,
  archivedBookProgress,
  authors,
  bookAuthors,
  bookNarrators,
  bookSeries,
  books,
  bookVersions,
  chapters,
  libraries,
  libraryFolders,
  narrators,
  progress,
  series,
  trackedBooks,
  tracks,
  unmonitoredMissingBooks,
  userHardcoverBooks,
  userHardcoverSettings,
} from '../db/schema';
import { getScanUsePathFallback, setScanUsePathFallback } from '../lib/app-settings';
import { inspectImageBytes } from '../lib/image-info';
import { toCoverHashToken } from '../lib/serializers';
import { exportUserData, importUserData, USER_DATA_SYNC_CATEGORIES } from './user-data-sync';

// Minimal valid 1x1 JPEG bytes
const TINY_JPEG_A = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
  0x00, 0x01, 0x00, 0x00, 0xff, 0xdb, 0x00, 0x43, 0x00, 0x08, 0x06, 0x06, 0x07, 0x06, 0x05, 0x08,
  0x07, 0x07, 0x07, 0x09, 0x09, 0x08, 0x0a, 0x0c, 0x14, 0x0d, 0x0c, 0x0b, 0x0b, 0x0c, 0x19, 0x12,
  0x13, 0x0f, 0x14, 0x1d, 0x1a, 0x1f, 0x1e, 0x1d, 0x1a, 0x1c, 0x1c, 0x20, 0x24, 0x2e, 0x27, 0x20,
  0x22, 0x2c, 0x23, 0x1c, 0x1c, 0x28, 0x37, 0x29, 0x2c, 0x30, 0x31, 0x34, 0x34, 0x34, 0x1f, 0x27,
  0x39, 0x3d, 0x38, 0x32, 0x3c, 0x2e, 0x33, 0x34, 0x32, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01,
  0x00, 0x01, 0x01, 0x01, 0x11, 0x00, 0xff, 0xc4, 0x00, 0x14, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x08, 0xff, 0xda, 0x00, 0x08,
  0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x7f, 0x00, 0xff, 0xd9,
]);

const TINY_JPEG_B = new Uint8Array([...TINY_JPEG_A.slice(0, -2), 0x01, 0xff, 0xd9]);

function seedBookWithTrack(
  ctx: TestContext,
  opts: {
    id: string;
    trackId: string;
    title: string;
    relativePath: string;
    fingerprint: string;
    updatedAt?: string;
    asin?: string;
  }
) {
  const lib = ctx.deps.db.select().from(libraries).limit(1).get()!;
  const folder = ctx.deps.db.select().from(libraryFolders).limit(1).get()!;
  const now = opts.updatedAt ?? '2026-01-01T00:00:00.000Z';

  ctx.deps.db
    .insert(books)
    .values({
      id: opts.id,
      libraryId: lib.id,
      folderId: folder.id,
      title: opts.title,
      relativePath: opts.relativePath,
      asin: opts.asin ?? null,
      durationSec: 3600,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  ctx.deps.db
    .insert(tracks)
    .values({
      id: opts.trackId,
      bookId: opts.id,
      folderId: folder.id,
      relativePath: `${opts.relativePath}/book.m4b`,
      filename: 'book.m4b',
      title: 'Part 1',
      trackIndex: 0,
      durationSec: 3600,
      sizeBytes: 1024,
      mtimeMs: Date.now(),
      fingerprint: opts.fingerprint,
      mimeType: 'audio/mp4',
      createdAt: now,
      updatedAt: now,
    })
    .run();
}

function wireFetchToRemote(localCtx: TestContext, remoteCtx: TestContext) {
  localCtx.deps.fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    );
    return remoteCtx.app.request(`${url.pathname}${url.search}`, {
      method: init?.method ?? 'GET',
      headers: init?.headers,
      body: init?.body,
    });
  }) as typeof fetch;
}

describe('Extended Server-to-Server Sync (Catalog, User, Assets & Bidirectional)', () => {
  const contexts: TestContext[] = [];

  function makeCtx(): TestContext {
    const ctx = createTestContext();
    contexts.push(ctx);
    return ctx;
  }

  afterEach(() => {
    while (contexts.length > 0) {
      contexts.pop()?.cleanup();
    }
  });

  it('syncs all new user, catalog, and server config categories with full idempotency', async () => {
    const src = makeCtx();
    const dst = makeCtx();

    const srcAdmin = (await registerUser(src.app, 'admin', 'AdminPass123!')).body;
    const dstAdmin = (await registerUser(dst.app, 'admin', 'AdminPass123!')).body;

    const olderIso = '2026-01-01T00:00:00.000Z';
    const newerIso = '2026-06-01T12:00:00.000Z';

    seedBookWithTrack(src, {
      id: 'src-b1',
      trackId: 'src-t1',
      title: 'The Final Empire',
      relativePath: 'Mistborn/Book 1',
      fingerprint: 'fp-mistborn-1',
      updatedAt: newerIso,
      asin: 'B002V0QR5Q',
    });
    seedBookWithTrack(dst, {
      id: 'dst-b1',
      trackId: 'dst-t1',
      title: 'The Final Empire (Raw)',
      relativePath: 'Mistborn/Book 1',
      fingerprint: 'fp-mistborn-1',
      updatedAt: olderIso,
    });

    // Seed matching book versions on both servers for preferredVersion sync
    src.deps.db
      .insert(bookVersions)
      .values({
        id: 'src-v-mono',
        bookId: 'src-b1',
        label: 'M4B · 64k · Mono',
        format: 'm4b',
        codec: 'aac',
        bitrate: 64000,
        mono: true,
        isPrimary: false,
        trackCount: 1,
        totalSizeBytes: 512,
        durationSec: 3600,
        createdFrom: 'convert',
        createdAt: newerIso,
        updatedAt: newerIso,
      })
      .run();
    dst.deps.db
      .insert(bookVersions)
      .values({
        id: 'dst-v-mono',
        bookId: 'dst-b1',
        label: 'M4B · 64k · Mono',
        format: 'm4b',
        codec: 'aac',
        bitrate: 64000,
        mono: true,
        isPrimary: false,
        trackCount: 1,
        totalSizeBytes: 512,
        durationSec: 3600,
        createdFrom: 'convert',
        createdAt: olderIso,
        updatedAt: olderIso,
      })
      .run();

    // Progress with preferredVersion
    src.deps.db
      .insert(progress)
      .values({
        userId: srcAdmin.user.id,
        bookId: 'src-b1',
        trackId: 'src-t1',
        preferredVersionId: 'src-v-mono',
        positionSec: 420,
        isFinished: false,
        creditDuration: true,
        clientUpdatedAt: newerIso,
        serverUpdatedAt: newerIso,
      })
      .run();

    // Archived progress & bookmarks
    src.deps.db
      .insert(archivedBookProgress)
      .values({
        id: 'arch-p1',
        userId: srcAdmin.user.id,
        asin: 'B099ARCH01',
        normalizedTitle: 'archived book',
        normalizedAuthor: 'some author',
        relativePath: 'Archived/Book',
        durationSec: 1200,
        positionSec: 600,
        isFinished: false,
        creditDuration: true,
        clientUpdatedAt: newerIso,
        serverUpdatedAt: newerIso,
        archivedAt: newerIso,
      })
      .run();
    src.deps.db
      .insert(archivedBookBookmarks)
      .values({
        id: 'arch-bm1',
        userId: srcAdmin.user.id,
        asin: 'B099ARCH01',
        normalizedTitle: 'archived book',
        normalizedAuthor: 'some author',
        relativePath: 'Archived/Book',
        durationSec: 1200,
        positionSec: 300,
        timeSec: 300,
        title: 'Great quote',
        createdAt: newerIso,
        updatedAt: newerIso,
        archivedAt: newerIso,
      })
      .run();

    // Hardcover settings (with secret token that MUST NOT sync) + book mapping
    src.deps.db
      .insert(userHardcoverSettings)
      .values({
        userId: srcAdmin.user.id,
        encryptedToken: 'SUPER-SECRET-TOKEN',
        hardcoverUserId: 99,
        hardcoverUsername: 'hcuser',
        enabled: true,
        autoSync: true,
        minProgressPercent: 10,
        minMatchConfidence: 0.9,
        createdAt: newerIso,
        updatedAt: newerIso,
      })
      .run();
    src.deps.db
      .insert(userHardcoverBooks)
      .values({
        id: 'hc-b1',
        userId: srcAdmin.user.id,
        bookId: 'src-b1',
        hardcoverBookId: 12345,
        hardcoverEditionId: 67890,
        hardcoverSlug: 'the-final-empire',
        hardcoverTitle: 'The Final Empire',
        matchMethod: 'manual',
        lastSyncedPositionSec: 420,
        lastSyncedFinished: false,
        createdAt: newerIso,
        updatedAt: newerIso,
      })
      .run();

    // Series & author missing/upcoming + profiles + unmonitored
    const seriesMissing = [
      {
        asin: 'B002V0QR5Q', // already owned on dst once metadata/asin syncs or matches title
        title: 'The Final Empire',
        sequence: '1',
        authors: ['Brandon Sanderson'],
        narrators: ['Michael Kramer'],
        publishedDate: '2006-07-17',
        runtimeMinutes: 1479,
        imageUrl: null,
        rating: 4.8,
        ratingCount: 50000,
      },
      {
        asin: 'B002V5BA9K',
        title: 'The Well of Ascension',
        sequence: '2',
        authors: ['Brandon Sanderson'],
        narrators: ['Michael Kramer'],
        publishedDate: '2007-08-21',
        runtimeMinutes: 1740,
        imageUrl: null,
        rating: 4.7,
        ratingCount: 40000,
      },
      {
        asin: 'B099FUTURE1',
        title: 'Mistborn Era 3 Book 1',
        sequence: '8',
        authors: ['Brandon Sanderson'],
        narrators: ['Michael Kramer'],
        publishedDate: '2029-11-01',
        runtimeMinutes: null,
        imageUrl: null,
        rating: null,
        ratingCount: null,
      },
    ];
    src.deps.db
      .insert(series)
      .values({
        id: 'src-s1',
        name: 'Mistborn',
        nameLower: 'mistborn',
        description: 'Allomancy epic fantasy series.',
        audibleMissingCount: 2,
        audibleMissingJson: JSON.stringify(seriesMissing),
        audibleCheckedAt: newerIso,
        audibleCheckedRegion: 'us',
        ignoreMissingReleased: true,
        createdAt: olderIso,
        updatedAt: newerIso,
      })
      .run();
    dst.deps.db
      .insert(series)
      .values({
        id: 'dst-s1',
        name: 'Mistborn',
        nameLower: 'mistborn',
        createdAt: olderIso,
        updatedAt: olderIso,
      })
      .run();
    src.deps.db
      .insert(bookSeries)
      .values({ bookId: 'src-b1', seriesId: 'src-s1', sequence: '1', position: 0 })
      .run();
    dst.deps.db
      .insert(bookSeries)
      .values({ bookId: 'dst-b1', seriesId: 'dst-s1', sequence: '1', position: 0 })
      .run();

    src.deps.db
      .insert(authors)
      .values({
        id: 'src-a1',
        name: 'Brandon Sanderson',
        nameLower: 'brandon sanderson',
        bio: 'Author of the Cosmere.',
        audibleMissingCount: 1,
        audibleMissingJson: JSON.stringify([
          { ...seriesMissing[1], seriesName: 'Mistborn' },
          { ...seriesMissing[2], seriesName: 'Mistborn' },
        ]),
        audibleCheckedAt: newerIso,
        audibleCheckedRegion: 'us',
        createdAt: olderIso,
        updatedAt: newerIso,
      })
      .run();
    dst.deps.db
      .insert(authors)
      .values({
        id: 'dst-a1',
        name: 'Brandon Sanderson',
        nameLower: 'brandon sanderson',
        createdAt: olderIso,
        updatedAt: olderIso,
      })
      .run();
    src.deps.db
      .insert(bookAuthors)
      .values({ bookId: 'src-b1', authorId: 'src-a1', position: 0 })
      .run();
    dst.deps.db
      .insert(bookAuthors)
      .values({ bookId: 'dst-b1', authorId: 'dst-a1', position: 0 })
      .run();

    src.deps.db
      .insert(narrators)
      .values({
        id: 'src-n1',
        name: 'Michael Kramer',
        nameLower: 'michael kramer',
        audibleMissingCount: 1,
        audibleMissingJson: JSON.stringify([
          { ...seriesMissing[1], seriesName: 'Mistborn' },
          { ...seriesMissing[2], seriesName: 'Mistborn' },
        ]),
        audibleCheckedAt: newerIso,
        audibleCheckedRegion: 'us',
        audibleIncludeHardcover: true,
        createdAt: olderIso,
        updatedAt: newerIso,
      })
      .run();
    dst.deps.db
      .insert(narrators)
      .values({
        id: 'dst-n1',
        name: 'Michael Kramer',
        nameLower: 'michael kramer',
        createdAt: olderIso,
        updatedAt: olderIso,
      })
      .run();
    src.deps.db
      .insert(bookNarrators)
      .values({ bookId: 'src-b1', narratorId: 'src-n1', position: 0 })
      .run();
    dst.deps.db
      .insert(bookNarrators)
      .values({ bookId: 'dst-b1', narratorId: 'dst-n1', position: 0 })
      .run();

    src.deps.db
      .insert(unmonitoredMissingBooks)
      .values({
        key: 'asin:B002V5BA9K',
        asin: 'B002V5BA9K',
        seriesId: 'src-s1',
        sequence: '2',
        title: 'The Well of Ascension',
        authorLabel: 'Brandon Sanderson',
        seriesName: 'Mistborn',
        createdAt: newerIso,
      })
      .run();

    // Ratings, loudness, metadata, chapters on src-b1
    src.deps.db
      .update(books)
      .set({
        subtitle: 'Mistborn, Book 1',
        description: 'A heist to overthrow the Lord Ruler.',
        publisher: 'Macmillan Audio',
        publishedYear: 2006,
        genresJson: JSON.stringify(['Fantasy', 'Epic Fantasy']),
        tagsJson: JSON.stringify(['cosmere']),
        matchedSource: 'audible',
        matchedSourceUrl: 'https://www.audible.com/pd/B002V0QCYU',
        matchedMethod: 'asin',
        matchedAt: newerIso,
        rating: 4.8,
        ratingCount: 51234,
        ratingSource: 'audible',
        ratingCheckedAt: newerIso,
        loudnessI: -18.4,
        loudnessTp: -1.2,
        loudnessLra: 7.5,
        loudnessAnalyzedAt: newerIso,
        updatedAt: newerIso,
      })
      .where(eq(books.id, 'src-b1'))
      .run();

    src.deps.db
      .insert(chapters)
      .values([
        {
          id: 'src-c1',
          bookId: 'src-b1',
          trackId: 'src-t1',
          chapterIndex: 1,
          title: 'Prologue',
          startSec: 0,
          endSec: 900,
        },
        {
          id: 'src-c2',
          bookId: 'src-b1',
          trackId: 'src-t1',
          chapterIndex: 2,
          title: 'Chapter 1',
          startSec: 900,
          endSec: 3600,
        },
      ])
      .run();

    // Server config (including a secret google_books_settings that must NOT export, and local inboxPath that must be preserved)
    const srcLib = src.deps.db.select().from(libraries).limit(1).get()!;
    const dstLib = dst.deps.db.select().from(libraries).limit(1).get()!;
    src.deps.db
      .update(libraries)
      .set({
        organizationConfigJson: JSON.stringify({
          seriesFolderTemplate: '{author}/{series}',
          standaloneFolderTemplate: '{author}/{title}',
          renameAudioFiles: true,
        }),
        updatedAt: newerIso,
      })
      .where(eq(libraries.id, srcLib.id))
      .run();
    src.deps.db
      .insert(appSettings)
      .values([
        { key: 'recycle_bin_retention_days', valueJson: '45', updatedAt: newerIso },
        { key: 'write_sidecar_metadata', valueJson: 'false', updatedAt: newerIso },
        { key: 'write_sidecar_cover', valueJson: 'false', updatedAt: newerIso },
        {
          key: 'google_books_settings',
          valueJson: JSON.stringify({ apiKeyEncrypted: 'DO-NOT-EXPORT' }),
          updatedAt: newerIso,
        },
        {
          key: 'inbox_config',
          valueJson: JSON.stringify({
            inboxPath: '/src/only/inbox',
            defaultLibraryId: srcLib.id,
            audibleRegion: 'uk',
            autoQuickMatch: true,
            excludeTranslators: true,
            analyzeLoudness: true,
            routingRules: [],
          }),
          updatedAt: newerIso,
        },
      ])
      .run();
    dst.deps.db
      .insert(appSettings)
      .values({
        key: 'inbox_config',
        valueJson: JSON.stringify({
          inboxPath: '/dst/local/inbox',
          defaultLibraryId: dstLib.id,
          audibleRegion: 'us',
          autoQuickMatch: false,
          excludeTranslators: false,
          analyzeLoudness: false,
          routingRules: [],
        }),
        updatedAt: olderIso,
      })
      .run();

    // Export all categories from src
    const snapshot = await exportUserData(src.deps, srcAdmin.user.id, {
      categories: [...USER_DATA_SYNC_CATEGORIES],
    });
    expect(snapshot.supportedCategories).toEqual([...USER_DATA_SYNC_CATEGORIES]);
    expect(snapshot.serverConfig?.appSettings['google_books_settings']).toBeUndefined();
    expect(JSON.stringify(snapshot)).not.toContain('SUPER-SECRET-TOKEN');
    expect(JSON.stringify(snapshot)).not.toContain('DO-NOT-EXPORT');
    expect(JSON.stringify(snapshot)).not.toContain('/src/only/inbox');

    // Import into dst
    const res1 = await importUserData(dst.deps, dstAdmin.user.id, snapshot, {
      mode: 'merge',
      categories: [...USER_DATA_SYNC_CATEGORIES],
    });

    expect(res1.stats.progress.created).toBe(1);
    expect(res1.stats.archivedUserData.created).toBe(2);
    expect(res1.stats.hardcoverMappings.created).toBe(2); // prefs + 1 book
    expect(res1.stats.missingAndUpcoming.created).toBeGreaterThanOrEqual(3); // series + author + unmonitored
    expect(res1.stats.ratings.created).toBe(1);
    expect(res1.stats.loudness.created).toBe(1);
    expect(res1.stats.bookMetadata.updated).toBe(1);
    expect(res1.stats.chapters.created).toBe(1);
    expect(res1.stats.authorSeriesProfiles.created).toBe(2); // author bio + series description
    expect(res1.stats.serverConfig.created + res1.stats.serverConfig.updated).toBe(5);
    expect(
      dst.deps.db
        .select()
        .from(appSettings)
        .where(eq(appSettings.key, 'write_sidecar_metadata'))
        .get()?.valueJson
    ).toBe('false');
    expect(
      dst.deps.db.select().from(appSettings).where(eq(appSettings.key, 'write_sidecar_cover')).get()
        ?.valueJson
    ).toBe('false');

    // Verify preferredVersion resolved to dst-v-mono
    const dstProg = dst.deps.db.select().from(progress).where(eq(progress.bookId, 'dst-b1')).get()!;
    expect(dstProg.preferredVersionId).toBe('dst-v-mono');

    // Verify Hardcover token not set, but prefs & mapping synced
    const dstHcSettings = dst.deps.db
      .select()
      .from(userHardcoverSettings)
      .where(eq(userHardcoverSettings.userId, dstAdmin.user.id))
      .get()!;
    expect(dstHcSettings.encryptedToken).toBeNull();
    expect(dstHcSettings.minProgressPercent).toBe(10);
    const dstHcBook = dst.deps.db
      .select()
      .from(userHardcoverBooks)
      .where(eq(userHardcoverBooks.bookId, 'dst-b1'))
      .get()!;
    expect(dstHcBook.hardcoverBookId).toBe(12345);

    // Verify missing & upcoming synced and re-filtered (sequence 1 owned on dst, so only seq 2 + upcoming seq 8 remain)
    const dstSeries = dst.deps.db.select().from(series).where(eq(series.id, 'dst-s1')).get()!;
    expect(dstSeries.ignoreMissingReleased).toBe(true);
    expect(dstSeries.audibleMissingCount).toBe(1); // seq 2 released, seq 8 upcoming
    expect(dstSeries.description).toBe('Allomancy epic fantasy series.');
    const dstAuthor = dst.deps.db.select().from(authors).where(eq(authors.id, 'dst-a1')).get()!;
    const dstNarrator = dst.deps.db
      .select()
      .from(narrators)
      .where(eq(narrators.id, 'dst-n1'))
      .get()!;
    expect(dstNarrator.audibleCheckedAt).toBe(newerIso);
    expect(dstNarrator.audibleIncludeHardcover).toBe(true);
    expect(dstNarrator.audibleMissingCount).toBe(1);
    expect(dstAuthor.bio).toBe('Author of the Cosmere.');
    expect(dstAuthor.audibleMissingCount).toBe(1);
    const dstUnmonitored = dst.deps.db.select().from(unmonitoredMissingBooks).all();
    expect(dstUnmonitored).toHaveLength(1);
    expect(dstUnmonitored[0]?.seriesId).toBe('dst-s1');

    // Verify book metadata, ratings, loudness, chapters
    const dstBook = dst.deps.db.select().from(books).where(eq(books.id, 'dst-b1')).get()!;
    expect(dstBook.title).toBe('The Final Empire');
    expect(dstBook.matchedSourceUrl).toBe('https://www.audible.com/pd/B002V0QCYU');
    expect(dstBook.rating).toBe(4.8);
    expect(dstBook.loudnessI).toBe(-18.4);
    const dstChapters = dst.deps.db
      .select()
      .from(chapters)
      .where(eq(chapters.bookId, 'dst-b1'))
      .all();
    expect(dstChapters).toHaveLength(2);
    expect(dstChapters[0]?.title).toBe('Prologue');

    // Verify local inboxPath preserved while other inbox settings updated
    const dstInboxRow = dst.deps.db
      .select()
      .from(appSettings)
      .where(eq(appSettings.key, 'inbox_config'))
      .get()!;
    const dstInboxParsed = JSON.parse(dstInboxRow.valueJson) as {
      inboxPath: string;
      audibleRegion: string;
      autoQuickMatch: boolean;
    };
    expect(dstInboxParsed.inboxPath).toBe('/dst/local/inbox');
    expect(dstInboxParsed.audibleRegion).toBe('uk');
    expect(dstInboxParsed.autoQuickMatch).toBe(true);

    // Re-importing the exact same snapshot in merge mode MUST be 100% idempotent (0 created, 0 updated)
    const res2 = await importUserData(dst.deps, dstAdmin.user.id, snapshot, {
      mode: 'merge',
      categories: [...USER_DATA_SYNC_CATEGORIES],
    });
    const totalChangesSecondPass = Object.values(res2.stats).reduce(
      (sum, s) => sum + s.created + s.updated,
      0
    );
    expect(totalChangesSecondPass).toBe(0);
  });

  it('bi-directionally syncs book covers & author portraits as delta binaries and is idempotent', async () => {
    const localCtx = makeCtx();
    const remoteCtx = makeCtx();

    const localAdmin = (await registerUser(localCtx.app, 'admin', 'AdminPass123!')).body;
    await registerUser(remoteCtx.app, 'admin', 'AdminPass123!');
    wireFetchToRemote(localCtx, remoteCtx);

    // Book 1 has cover ONLY on remote (should be pulled to local)
    // Book 2 has cover ONLY on local (should be pushed to remote)
    seedBookWithTrack(localCtx, {
      id: 'local-b1',
      trackId: 'local-t1',
      title: 'Book One',
      relativePath: 'Author/Book One',
      fingerprint: 'fp-1',
    });
    seedBookWithTrack(remoteCtx, {
      id: 'remote-b1',
      trackId: 'remote-t1',
      title: 'Book One',
      relativePath: 'Author/Book One',
      fingerprint: 'fp-1',
    });
    seedBookWithTrack(localCtx, {
      id: 'local-b2',
      trackId: 'local-t2',
      title: 'Book Two',
      relativePath: 'Author/Book Two',
      fingerprint: 'fp-2',
    });
    seedBookWithTrack(remoteCtx, {
      id: 'remote-b2',
      trackId: 'remote-t2',
      title: 'Book Two',
      relativePath: 'Author/Book Two',
      fingerprint: 'fp-2',
    });

    // Write cover on remote-b1
    mkdirSync(remoteCtx.deps.config.coversDir, { recursive: true });
    writeFileSync(join(remoteCtx.deps.config.coversDir, 'remote-b1.jpg'), TINY_JPEG_A);
    const hashA = toCoverHashToken(inspectImageBytes(TINY_JPEG_A).sha256)!;
    remoteCtx.deps.db
      .update(books)
      .set({ coverPath: 'remote-b1.jpg', coverMime: 'image/jpeg', coverHash: hashA })
      .where(eq(books.id, 'remote-b1'))
      .run();

    // Write cover on local-b2
    mkdirSync(localCtx.deps.config.coversDir, { recursive: true });
    writeFileSync(join(localCtx.deps.config.coversDir, 'local-b2.jpg'), TINY_JPEG_B);
    const hashB = toCoverHashToken(inspectImageBytes(TINY_JPEG_B).sha256)!;
    localCtx.deps.db
      .update(books)
      .set({ coverPath: 'local-b2.jpg', coverMime: 'image/jpeg', coverHash: hashB })
      .where(eq(books.id, 'local-b2'))
      .run();

    // Author portrait on remote only
    const nowIso = '2026-06-01T00:00:00.000Z';
    localCtx.deps.db
      .insert(authors)
      .values({
        id: 'local-a1',
        name: 'Ursula K. Le Guin',
        nameLower: 'ursula k. le guin',
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();
    mkdirSync(join(remoteCtx.deps.config.coversDir, 'authors'), { recursive: true });
    writeFileSync(join(remoteCtx.deps.config.coversDir, 'authors', 'remote-a1.jpg'), TINY_JPEG_A);
    remoteCtx.deps.db
      .insert(authors)
      .values({
        id: 'remote-a1',
        name: 'Ursula K. Le Guin',
        nameLower: 'ursula k. le guin',
        bio: 'Earthsea author',
        imagePath: 'authors/remote-a1.jpg',
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();

    // Run bidirectional remote sync
    const syncRes = await localCtx.app.request('/api/user-data/remote-sync', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${localAdmin.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        remoteUrl: 'https://remote.example.com',
        username: 'admin',
        password: 'AdminPass123!',
        direction: 'bidirectional',
        mode: 'merge',
        categories: ['bookCovers', 'authorSeriesProfiles'],
        dryRun: false,
      }),
    });
    expect(syncRes.status).toBe(200);
    const body1 = (await syncRes.json()) as {
      pullResult: { stats: Record<string, { created: number; updated: number }> };
      pushResult: { stats: Record<string, { created: number; updated: number }> };
    };
    expect(body1.pullResult.stats.bookCovers?.created).toBe(1);
    expect(body1.pushResult.stats.bookCovers?.created).toBe(1);
    expect(body1.pullResult.stats.authorSeriesProfiles?.created).toBe(2); // bio + portrait

    // Verify files actually exist on disk with matching bytes & hashes
    const localCoverPath = join(localCtx.deps.config.coversDir, 'local-b1.jpg');
    const remoteCoverPath = join(remoteCtx.deps.config.coversDir, 'remote-b2.jpg');
    const localAuthorImgPath = join(localCtx.deps.config.coversDir, 'authors', 'local-a1.jpg');
    expect(existsSync(localCoverPath)).toBe(true);
    expect(existsSync(remoteCoverPath)).toBe(true);
    expect(existsSync(localAuthorImgPath)).toBe(true);
    expect(new Uint8Array(readFileSync(localCoverPath))).toEqual(TINY_JPEG_A);
    expect(new Uint8Array(readFileSync(remoteCoverPath))).toEqual(TINY_JPEG_B);
    expect(new Uint8Array(readFileSync(localAuthorImgPath))).toEqual(TINY_JPEG_A);

    const localB1 = localCtx.deps.db.select().from(books).where(eq(books.id, 'local-b1')).get()!;
    expect(localB1.coverHash).toBe(hashA);
    const remoteB2 = remoteCtx.deps.db.select().from(books).where(eq(books.id, 'remote-b2')).get()!;
    expect(remoteB2.coverHash).toBe(hashB);

    // Second bidirectional sync MUST transfer 0 covers and 0 portraits (idempotent!)
    const syncRes2 = await localCtx.app.request('/api/user-data/remote-sync', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${localAdmin.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        remoteUrl: 'https://remote.example.com',
        username: 'admin',
        password: 'AdminPass123!',
        direction: 'bidirectional',
        mode: 'merge',
        categories: ['bookCovers', 'authorSeriesProfiles'],
        dryRun: false,
      }),
    });
    expect(syncRes2.status).toBe(200);
    const body2 = (await syncRes2.json()) as {
      pullResult: { stats: Record<string, { created: number; updated: number }> };
      pushResult: { stats: Record<string, { created: number; updated: number }> };
    };
    const total2 =
      (body2.pullResult.stats.bookCovers?.created ?? 0) +
      (body2.pullResult.stats.bookCovers?.updated ?? 0) +
      (body2.pushResult.stats.bookCovers?.created ?? 0) +
      (body2.pushResult.stats.bookCovers?.updated ?? 0) +
      (body2.pullResult.stats.authorSeriesProfiles?.created ?? 0) +
      (body2.pullResult.stats.authorSeriesProfiles?.updated ?? 0);
    expect(total2).toBe(0);
  });

  it('degrades gracefully when syncing (bidirectional and one-way push) against an older remote server', async () => {
    const devCtx = makeCtx();
    const legacyProdCtx = makeCtx();

    const devAdmin = (await registerUser(devCtx.app, 'admin', 'AdminPass123!')).body;
    await registerUser(legacyProdCtx.app, 'admin', 'AdminPass123!');

    const legacySet = new Set([
      'preferences',
      'progress',
      'listeningSessions',
      'bookmarks',
      'playbackHistory',
      'collections',
      'notes',
    ]);

    // Simulate an older prod server: omits supportedCategories on export and returns HTTP 400 if import receives unknown categories
    devCtx.deps.fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      );
      if (url.pathname === '/api/user-data/import' && init?.method === 'POST') {
        const parsed = JSON.parse(String(init.body ?? '{}')) as { categories?: string[] };
        if (parsed.categories?.some((c) => !legacySet.has(c))) {
          return new Response(JSON.stringify({ error: 'Invalid enum value in categories' }), {
            status: 400,
            headers: { 'Content-Type': 'application/json' },
          });
        }
      }
      const res = await legacyProdCtx.app.request(`${url.pathname}${url.search}`, {
        method: init?.method ?? 'GET',
        headers: init?.headers,
        body: init?.body,
      });
      if (url.pathname === '/api/user-data/export' && res.ok) {
        const rawBytes = new Uint8Array(await res.arrayBuffer());
        const decodedBytes = (res.headers.get('content-encoding') ?? '')
          .toLowerCase()
          .includes('gzip')
          ? Bun.gunzipSync(rawBytes)
          : rawBytes;
        const json = JSON.parse(new TextDecoder().decode(decodedBytes)) as Record<string, unknown>;
        delete json.supportedCategories;
        return new Response(JSON.stringify(json), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return res;
    }) as typeof fetch;

    // 1. Bidirectional sync with all 17 categories succeeds by filtering push to legacy 7
    const biRes = await devCtx.app.request('/api/user-data/remote-sync', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${devAdmin.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        remoteUrl: 'https://legacy-prod.example.com',
        username: 'admin',
        password: 'AdminPass123!',
        direction: 'bidirectional',
        mode: 'merge',
        categories: [...USER_DATA_SYNC_CATEGORIES],
        dryRun: false,
      }),
    });
    expect(biRes.status).toBe(200);

    // 2. One-way push with mixed legacy + new categories automatically falls back to legacy subset
    const pushRes = await devCtx.app.request('/api/user-data/remote-sync', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${devAdmin.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        remoteUrl: 'https://legacy-prod.example.com',
        username: 'admin',
        password: 'AdminPass123!',
        direction: 'push',
        mode: 'merge',
        categories: ['notes', 'missingAndUpcoming', 'bookCovers'],
        dryRun: false,
      }),
    });
    expect(pushRes.status).toBe(200);
    const pushBody = (await pushRes.json()) as { pushResult: { categories: string[] } };
    expect(pushBody.pushResult.categories).toEqual(['notes']);

    // 3. One-way push with ONLY new categories returns a clear actionable error
    const newOnlyRes = await devCtx.app.request('/api/user-data/remote-sync', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${devAdmin.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        remoteUrl: 'https://legacy-prod.example.com',
        username: 'admin',
        password: 'AdminPass123!',
        direction: 'push',
        mode: 'merge',
        categories: ['missingAndUpcoming', 'bookCovers'],
        dryRun: false,
      }),
    });
    expect(newOnlyRes.status).toBe(502);
    const errBody = (await newOnlyRes.json()) as { error: string };
    expect(errBody.error).toContain('older version');
  });

  it('round-trip syncs 0-book tracked series across servers in merge and overwrite modes', async () => {
    const srcCtx = makeCtx();
    const dstCtx = makeCtx();

    const srcAdmin = (await registerUser(srcCtx.app, 'admin', 'AdminPass123!')).body;
    const dstAdmin = (await registerUser(dstCtx.app, 'admin', 'AdminPass123!')).body;
    const now = new Date().toISOString();

    const srcLibId = '00000000-0000-4000-8000-000000000911';
    const dstLibId = '00000000-0000-4000-8000-000000000912';
    srcCtx.deps.db
      .insert(libraries)
      .values({ id: srcLibId, name: 'Fantasy', createdAt: now, updatedAt: now })
      .run();
    dstCtx.deps.db
      .insert(libraries)
      .values({ id: dstLibId, name: 'Fantasy', createdAt: now, updatedAt: now })
      .run();

    srcCtx.deps.db
      .insert(series)
      .values({
        id: '00000000-0000-4000-8000-000000000921',
        name: 'The Stormlight Archive',
        nameLower: 'the stormlight archive',
        tracked: true,
        trackedLibraryId: srcLibId,
        trackedAuthorHint: 'Brandon Sanderson',
        audibleCheckedAt: now,
        audibleCheckedRegion: 'us',
        audibleMissingCount: 1,
        audibleMissingJson: JSON.stringify([
          {
            asin: 'B003ZWFO7E',
            title: 'The Way of Kings',
            authors: ['Brandon Sanderson'],
            narrators: ['Michael Kramer'],
            sequence: '1',
            publishedDate: '2010-08-31',
          },
        ]),
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const snapshot = await exportUserData(srcCtx.deps, srcAdmin.user.id, {
      categories: ['missingAndUpcoming'],
    });
    expect(snapshot.missingAndUpcoming?.series).toHaveLength(1);
    expect(snapshot.missingAndUpcoming?.series[0]?.tracked).toBe(true);
    expect(snapshot.missingAndUpcoming?.series[0]?.trackedLibraryName).toBe('Fantasy');

    // Merge import creates the 0-book tracked series and resolves library by name
    const mergeRes = await importUserData(dstCtx.deps, dstAdmin.user.id, snapshot, {
      mode: 'merge',
      categories: ['missingAndUpcoming'],
    });
    expect(mergeRes.stats.missingAndUpcoming.created).toBe(1);
    const dstRow = dstCtx.deps.db
      .select()
      .from(series)
      .where(eq(series.nameLower, 'the stormlight archive'))
      .get();
    expect(dstRow).toBeDefined();
    expect(dstRow?.tracked).toBe(true);
    expect(dstRow?.trackedLibraryId).toBe(dstLibId);
    expect(dstRow?.trackedAuthorHint).toBe('Brandon Sanderson');
    expect(dstRow?.audibleMissingCount).toBe(1);

    // Overwrite import updates author hint cleanly
    const updatedSnapshot = structuredClone(snapshot);
    updatedSnapshot.missingAndUpcoming!.series[0]!.trackedAuthorHint = 'B. Sanderson';
    const overwriteRes = await importUserData(dstCtx.deps, dstAdmin.user.id, updatedSnapshot, {
      mode: 'overwrite',
      categories: ['missingAndUpcoming'],
    });
    expect(overwriteRes.stats.missingAndUpcoming.updated).toBe(1);
    const updatedDstRow = dstCtx.deps.db
      .select()
      .from(series)
      .where(eq(series.nameLower, 'the stormlight archive'))
      .get();
    expect(updatedDstRow?.trackedAuthorHint).toBe('B. Sanderson');
  });

  it('round-trips tracked standalone and single series books under missingAndUpcoming', async () => {
    const srcCtx = makeCtx();
    const dstCtx = makeCtx();

    const srcAdmin = (await registerUser(srcCtx.app, 'admin', 'AdminPass123!')).body;
    const dstAdmin = (await registerUser(dstCtx.app, 'admin', 'AdminPass123!')).body;

    const now = '2026-12-18T12:00:00.000Z';
    const srcLibId = '00000000-0000-4000-8000-000000000911';
    const dstLibId = '00000000-0000-4000-8000-000000000912';
    srcCtx.deps.db
      .insert(libraries)
      .values({ id: srcLibId, name: 'Sci-Fi', createdAt: now, updatedAt: now })
      .run();
    dstCtx.deps.db
      .insert(libraries)
      .values({ id: dstLibId, name: 'Sci-Fi', createdAt: now, updatedAt: now })
      .run();

    srcCtx.deps.db
      .insert(trackedBooks)
      .values({
        id: '00000000-0000-4000-8000-000000000921',
        libraryId: srcLibId,
        title: 'Project Hail Mary',
        subtitle: null,
        authorsJson: JSON.stringify(['Andy Weir']),
        narratorsJson: JSON.stringify(['Ray Porter']),
        seriesName: null,
        seriesSequence: null,
        description: null,
        publishedDate: '2021-05-04',
        publishedYear: 2021,
        durationSec: 58200,
        coverUrl: 'https://m.media-amazon.com/images/phm.jpg',
        asin: 'B08G9PRS1K',
        isbn: null,
        audibleUrl: 'https://www.audible.com/pd/B08G9PRS1K',
        region: 'us',
        source: 'audible',
        externalId: 'B08G9PRS1K',
        rating: 4.9,
        ratingCount: 120000,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const snapshot = await exportUserData(srcCtx.deps, srcAdmin.user.id, {
      categories: ['missingAndUpcoming'],
    });
    expect(snapshot.missingAndUpcoming?.trackedBooks).toHaveLength(1);
    expect(snapshot.missingAndUpcoming?.trackedBooks?.[0]?.libraryName).toBe('Sci-Fi');

    const mergeRes = await importUserData(dstCtx.deps, dstAdmin.user.id, snapshot, {
      mode: 'merge',
      categories: ['missingAndUpcoming'],
    });
    expect(mergeRes.stats.missingAndUpcoming.created).toBe(1);
    const dstTracked = dstCtx.deps.db.select().from(trackedBooks).all();
    expect(dstTracked).toHaveLength(1);
    expect(dstTracked[0]?.title).toBe('Project Hail Mary');
    expect(dstTracked[0]?.libraryId).toBe(dstLibId);
  });

  it('preserves local audioTranscript when omitted by an older peer in merge mode and syncs transcript-only updates', async () => {
    const { UserDataExportV1Schema } = await import('./user-data-sync-schemas');
    const srcCtx = makeCtx();
    const dstCtx = makeCtx();
    const srcAdmin = (await registerUser(srcCtx.app, 'srcadmin')).body;
    const dstAdmin = (await registerUser(dstCtx.app, 'dstadmin')).body;
    const now = new Date().toISOString();
    const newer = new Date(Date.now() + 60_000).toISOString();

    const srcLib = srcCtx.deps.db.select().from(libraries).all()[0]!;
    const dstLib = dstCtx.deps.db.select().from(libraries).all()[0]!;
    const srcBookId = crypto.randomUUID();
    const dstBookId = crypto.randomUUID();

    const baseBook = {
      title: 'Transcript Sync Book',
      author: 'Sync Author',
      asin: 'B0TRANSCRIPT1',
      relativePath: 'Sync Author/Transcript Sync Book',
      durationSec: 1200,
      metadataUpdatedAt: now,
      createdAt: now,
      updatedAt: now,
    };
    srcCtx.deps.db
      .insert(books)
      .values({
        ...baseBook,
        id: srcBookId,
        libraryId: srcLib.id,
        audioTranscript: 'Spoken intro credits.',
      })
      .run();
    dstCtx.deps.db
      .insert(books)
      .values({
        ...baseBook,
        id: dstBookId,
        libraryId: dstLib.id,
        audioTranscript: 'Local existing transcript.',
      })
      .run();

    // 1. Older peer omits audioTranscript with a newer metadataUpdatedAt -> must preserve local transcript in merge mode
    const olderPeerSnapshot = await exportUserData(srcCtx.deps, srcAdmin.user.id, {
      categories: ['bookMetadata'],
    });
    const entry = olderPeerSnapshot.bookMetadata![0]!;
    delete (entry as Record<string, unknown>).audioTranscript;
    entry.metadataUpdatedAt = newer;
    entry.updatedAt = newer;
    entry.publisher = 'Newer Publisher';

    const parsedOlder = UserDataExportV1Schema.parse(olderPeerSnapshot);
    const mergeOlder = await importUserData(dstCtx.deps, dstAdmin.user.id, parsedOlder, {
      mode: 'merge',
      categories: ['bookMetadata'],
    });
    expect(mergeOlder.stats.bookMetadata.updated).toBe(1);
    const afterOlder = dstCtx.deps.db.select().from(books).where(eq(books.id, dstBookId)).get();
    expect(afterOlder?.publisher).toBe('Newer Publisher');
    expect(afterOlder?.audioTranscript).toBe('Local existing transcript.');

    // 2. Transcript-only update (all other fields identical) with newer timestamp -> must update target
    const newest = new Date(Date.now() + 120_000).toISOString();
    srcCtx.deps.db
      .update(books)
      .set({
        publisher: 'Newer Publisher',
        audioTranscript: 'Updated spoken intro credits.',
        metadataUpdatedAt: newest,
        updatedAt: newest,
      })
      .where(eq(books.id, srcBookId))
      .run();

    const transcriptSnapshot = await exportUserData(srcCtx.deps, srcAdmin.user.id, {
      categories: ['bookMetadata'],
    });
    const parsedTranscript = UserDataExportV1Schema.parse(transcriptSnapshot);
    const mergeTranscript = await importUserData(dstCtx.deps, dstAdmin.user.id, parsedTranscript, {
      mode: 'merge',
      categories: ['bookMetadata'],
    });
    expect(mergeTranscript.stats.bookMetadata.updated).toBe(1);
    const afterTranscript = dstCtx.deps.db
      .select()
      .from(books)
      .where(eq(books.id, dstBookId))
      .get();
    expect(afterTranscript?.audioTranscript).toBe('Updated spoken intro credits.');
  });

  it('merge mode does not re-enable custom library organization from an older peer after target explicitly cleared it', async () => {
    const srcCtx = makeCtx();
    const dstCtx = makeCtx();
    const srcAdmin = (await registerUser(srcCtx.app, 'admin_org_src')).body;
    const dstAdmin = (await registerUser(dstCtx.app, 'admin_org_dst')).body;

    const srcLib = srcCtx.deps.db.select().from(libraries).limit(1).get()!;
    const dstLib = dstCtx.deps.db.select().from(libraries).limit(1).get()!;

    const createdIso = '2026-12-20T00:00:00.000Z';
    const olderCustomIso = '2026-12-25T21:29:39.763Z';
    const newerClearedIso = '2026-12-28T04:07:16.825Z';

    // Source (e.g. prod) still has an older custom organization config
    srcCtx.deps.db
      .update(libraries)
      .set({
        organizationConfigJson: JSON.stringify({
          seriesFolderTemplate: '{author}/{series}',
          standaloneFolderTemplate: '{author}/{title}',
          renameAudioFiles: true,
        }),
        createdAt: createdIso,
        updatedAt: olderCustomIso,
      })
      .where(eq(libraries.id, srcLib.id))
      .run();

    // Target (e.g. dev) explicitly unchecked Custom more recently -> organizationConfigJson = null
    dstCtx.deps.db
      .update(libraries)
      .set({
        organizationConfigJson: null,
        createdAt: createdIso,
        updatedAt: newerClearedIso,
      })
      .where(eq(libraries.id, dstLib.id))
      .run();

    // 1. Pull phase (src -> dst): older custom config must NOT overwrite newer cleared null
    const srcSnapshot = await exportUserData(srcCtx.deps, srcAdmin.user.id, {
      categories: ['serverConfig'],
    });
    const pullRes = await importUserData(dstCtx.deps, dstAdmin.user.id, srcSnapshot, {
      mode: 'merge',
      categories: ['serverConfig'],
    });
    expect(pullRes.stats.serverConfig.created).toBe(0);
    expect(pullRes.stats.serverConfig.updated).toBe(0);
    const dstAfterPull = dstCtx.deps.db
      .select()
      .from(libraries)
      .where(eq(libraries.id, dstLib.id))
      .get()!;
    expect(dstAfterPull.organizationConfigJson).toBeNull();
    expect(dstAfterPull.updatedAt).toBe(newerClearedIso);

    // 2. Push phase (dst -> src): newer cleared null propagates to source
    const dstSnapshot = await exportUserData(dstCtx.deps, dstAdmin.user.id, {
      categories: ['serverConfig'],
    });
    const pushRes = await importUserData(srcCtx.deps, srcAdmin.user.id, dstSnapshot, {
      mode: 'merge',
      categories: ['serverConfig'],
    });
    expect(pushRes.stats.serverConfig.updated).toBe(1);
    const srcAfterPush = srcCtx.deps.db
      .select()
      .from(libraries)
      .where(eq(libraries.id, srcLib.id))
      .get()!;
    expect(srcAfterPush.organizationConfigJson).toBeNull();
    expect(srcAfterPush.updatedAt).toBe(newerClearedIso);
  });

  it('syncs global scan_use_path_fallback setting in merge and overwrite modes', async () => {
    const srcCtx = createTestContext();
    const dstCtx = createTestContext();
    contexts.push(srcCtx, dstCtx);

    const srcAdmin = await registerUser(srcCtx.app, 'srcadmin');
    const dstAdmin = await registerUser(dstCtx.app, 'dstadmin');

    setScanUsePathFallback(srcCtx.deps.db, true);
    expect(getScanUsePathFallback(dstCtx.deps.db)).toBe(false);

    // Merge import copies scan_use_path_fallback = true to destination
    const snapshot = await exportUserData(srcCtx.deps, srcAdmin.body.user.id, {
      categories: ['serverConfig'],
    });
    expect(snapshot.serverConfig?.appSettings.scan_use_path_fallback?.valueJson).toBe('true');

    const mergeRes = await importUserData(dstCtx.deps, dstAdmin.body.user.id, snapshot, {
      mode: 'merge',
      categories: ['serverConfig'],
    });
    expect(
      mergeRes.stats.serverConfig.created + mergeRes.stats.serverConfig.updated
    ).toBeGreaterThan(0);
    expect(getScanUsePathFallback(dstCtx.deps.db)).toBe(true);

    // Overwrite import restores scan_use_path_fallback = false when source changes back
    setScanUsePathFallback(srcCtx.deps.db, false);
    const snapshotOff = await exportUserData(srcCtx.deps, srcAdmin.body.user.id, {
      categories: ['serverConfig'],
    });
    expect(snapshotOff.serverConfig?.appSettings.scan_use_path_fallback?.valueJson).toBe('false');

    await importUserData(dstCtx.deps, dstAdmin.body.user.id, snapshotOff, {
      mode: 'overwrite',
      categories: ['serverConfig'],
    });
    expect(getScanUsePathFallback(dstCtx.deps.db)).toBe(false);
  });
});
