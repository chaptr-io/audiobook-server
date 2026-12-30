import { afterEach, describe, expect, it } from 'bun:test';
import { eq } from 'drizzle-orm';
import { createTestContext, registerUser, type TestContext } from '../../tests/helpers/test-app';
import {
  bookmarks,
  books,
  chapters,
  collectionBooks,
  collections,
  libraries,
  libraryFolders,
  listeningSessions,
  playbackPositionHistory,
  progress,
  tracks,
  userNotes,
  userPreferences,
} from '../db/schema';
import {
  exportUserData,
  importUserData,
  matchPortableBooks,
  type UserDataImportResult,
} from './user-data-sync';

function seedBook(
  ctx: TestContext,
  opts: {
    id: string;
    trackId: string;
    title: string;
    author?: string | null;
    relativePath: string;
    asin?: string | null;
    isbn?: string | null;
    fingerprint: string;
    filename?: string;
    durationSec?: number;
  }
) {
  const lib = ctx.deps.db.select().from(libraries).limit(1).get()!;
  const folder = ctx.deps.db.select().from(libraryFolders).limit(1).get()!;
  const now = new Date().toISOString();

  ctx.deps.db
    .insert(books)
    .values({
      id: opts.id,
      libraryId: lib.id,
      folderId: folder.id,
      title: opts.title,
      author: opts.author ?? null,
      relativePath: opts.relativePath,
      asin: opts.asin ?? null,
      isbn: opts.isbn ?? null,
      durationSec: opts.durationSec ?? 3600,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  const filename = opts.filename ?? 'part1.m4b';
  ctx.deps.db
    .insert(tracks)
    .values({
      id: opts.trackId,
      bookId: opts.id,
      folderId: folder.id,
      relativePath: `${opts.relativePath}/${filename}`,
      filename,
      title: 'Part 1',
      trackIndex: 0,
      durationSec: opts.durationSec ?? 3600,
      sizeBytes: 1024,
      mtimeMs: Date.now(),
      fingerprint: opts.fingerprint,
      mimeType: 'audio/mp4',
      createdAt: now,
      updatedAt: now,
    })
    .run();
}

describe('user-data-sync service & routes', () => {
  const contexts: TestContext[] = [];

  function makeCtx(overrides?: Parameters<typeof createTestContext>[0]): TestContext {
    const ctx = createTestContext(overrides);
    contexts.push(ctx);
    return ctx;
  }

  afterEach(() => {
    while (contexts.length > 0) {
      contexts.pop()?.cleanup();
    }
  });

  it('matches books across instances by fingerprint, relativePath, ASIN, ISBN, and title+author', () => {
    const targetBooks = [
      {
        id: 't-fp',
        libraryId: 'lib1',
        relativePath: 'Reorganized/Dune',
        asin: null,
        isbn: null,
        title: 'Dune',
        author: 'Frank Herbert',
        durationSec: 72000,
        missingAt: null,
        trashedAt: null,
      },
      {
        id: 't-path',
        libraryId: 'lib1',
        relativePath: 'Brandon Sanderson/Mistborn',
        asin: null,
        isbn: null,
        title: 'Mistborn',
        author: 'Brandon Sanderson',
        durationSec: 80000,
        missingAt: null,
        trashedAt: null,
      },
      {
        id: 't-asin',
        libraryId: 'lib1',
        relativePath: 'Other/Project Hail Mary',
        asin: 'B08G9PRS1K',
        isbn: null,
        title: 'Project Hail Mary (Unabridged)',
        author: 'Andy Weir',
        durationSec: 58000,
        missingAt: null,
        trashedAt: null,
      },
      {
        id: 't-isbn',
        libraryId: 'lib1',
        relativePath: 'SciFi/Foundation',
        asin: null,
        isbn: '978-0-553-29335-7',
        title: 'Foundation',
        author: 'Isaac Asimov',
        durationSec: 30000,
        missingAt: null,
        trashedAt: null,
      },
      {
        id: 't-title',
        libraryId: 'lib1',
        relativePath: 'Misc/The Hobbit',
        asin: null,
        isbn: null,
        title: 'The Hobbit',
        author: 'J.R.R. Tolkien',
        durationSec: 40000,
        missingAt: null,
        trashedAt: null,
      },
    ];

    const targetTracks = [
      {
        id: 'tr-fp',
        bookId: 't-fp',
        fingerprint: 'sha256-dune-track-1',
        relativePath: 'Reorganized/Dune/dune.m4b',
        filename: 'dune.m4b',
        trackIndex: 0,
      },
    ];

    const res = matchPortableBooks(targetBooks, targetTracks, {
      'src-1': {
        relativePath: 'OldPath/Dune',
        asin: null,
        isbn: null,
        title: 'Dune',
        author: 'Frank Herbert',
        durationSec: 72000,
        trackFingerprints: ['sha256-dune-track-1'],
        tracks: {
          'src-tr-1': {
            fingerprint: 'sha256-dune-track-1',
            relativePath: 'OldPath/Dune/dune.m4b',
            filename: 'dune.m4b',
            trackIndex: 0,
          },
        },
      },
      'src-2': {
        relativePath: 'brandon sanderson/mistborn',
        asin: null,
        isbn: null,
        title: 'Mistborn: The Final Empire',
        author: 'Brandon Sanderson',
        durationSec: 80000,
        trackFingerprints: ['different-fp'],
      },
      'src-3': {
        relativePath: 'CompletelyDifferent/PHM',
        asin: 'b08g9prs1k',
        isbn: null,
        title: 'PHM',
        author: 'A. Weir',
        durationSec: 58000,
        trackFingerprints: [],
      },
      'src-4': {
        relativePath: 'Different/Foundation',
        asin: null,
        isbn: '9780553293357',
        title: 'Foundation (Classic)',
        author: 'Asimov',
        durationSec: 30000,
        trackFingerprints: [],
      },
      'src-5': {
        relativePath: 'AnotherFolder/Hobbit',
        asin: null,
        isbn: null,
        title: '  the   hobbit ',
        author: 'j.r.r. tolkien',
        durationSec: 40000,
        trackFingerprints: [],
      },
      'src-missing': {
        relativePath: 'DoesNotExist/Book',
        asin: null,
        isbn: null,
        title: 'Missing Book',
        author: 'Unknown',
        durationSec: 1200,
        trackFingerprints: [],
      },
    });

    expect(res.summary.totalSourceBooks).toBe(6);
    expect(res.summary.matchedBooks).toBe(5);
    expect(res.summary.unmatchedBooks).toBe(1);
    expect(res.summary.matchBreakdown).toEqual({
      fingerprint: 1,
      path: 1,
      asin: 1,
      isbn: 1,
      titleAuthor: 1,
    });
    expect(res.bookMap.get('src-1')?.bookId).toBe('t-fp');
    expect(res.trackMap.get('src-1:src-tr-1')).toBe('tr-fp');
    expect(res.bookMap.get('src-2')?.bookId).toBe('t-path');
    expect(res.bookMap.get('src-3')?.bookId).toBe('t-asin');
    expect(res.bookMap.get('src-4')?.bookId).toBe('t-isbn');
    expect(res.bookMap.get('src-5')?.bookId).toBe('t-title');
    expect(res.summary.unmatchedSamples).toHaveLength(1);
    expect(res.summary.unmatchedSamples[0]?.title).toBe('Missing Book');
  });

  it('exports from dev and imports into prod across different UUIDs with dry-run, merge, idempotency, and homeLayout remapping', async () => {
    const devCtx = makeCtx();
    const prodCtx = makeCtx();

    const devUser = await registerUser(devCtx.app, 'alice');
    const prodUser = await registerUser(prodCtx.app, 'alice');
    const devUserId = devUser.body.user.id;
    const prodUserId = prodUser.body.user.id;

    // Seed matching book (different UUIDs, different path, same fingerprint) + dev-only book
    seedBook(devCtx, {
      id: 'dev-book-1',
      trackId: 'dev-track-1',
      title: 'Dune',
      author: 'Frank Herbert',
      relativePath: 'SciFi/Dune',
      fingerprint: 'fp-dune-shared',
    });
    seedBook(devCtx, {
      id: 'dev-book-only',
      trackId: 'dev-track-only',
      title: 'Dev Only Book',
      author: 'Test Author',
      relativePath: 'DevOnly/Book',
      fingerprint: 'fp-dev-only',
    });
    seedBook(prodCtx, {
      id: 'prod-book-1',
      trackId: 'prod-track-1',
      title: 'Dune',
      author: 'Frank Herbert',
      relativePath: 'Library/Frank Herbert/Dune',
      fingerprint: 'fp-dune-shared',
    });

    // Seed dev user data across all 7 categories
    const devColId = 'dev-col-favorites';
    devCtx.deps.db
      .insert(collections)
      .values({
        id: devColId,
        userId: devUserId,
        name: 'Favorites',
        description: 'Top sci-fi listens',
        isShared: true,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-02T00:00:00.000Z',
      })
      .run();
    devCtx.deps.db
      .insert(collectionBooks)
      .values({
        collectionId: devColId,
        bookId: 'dev-book-1',
        sortOrder: 0,
        addedAt: '2026-01-02T00:00:00.000Z',
      })
      .run();

    devCtx.deps.db
      .insert(userPreferences)
      .values({
        userId: devUserId,
        useChapterTrack: false,
        showChapterSkipButtons: true,
        rewindSec: 20,
        forwardSec: 45,
        smartRewindEnabled: true,
        smartRewindMaxSec: 45,
        autoPlayNextInSeries: false,
        autoPlayNextIncludeDecimals: false,
        shakeToResetSleepTimer: false,
        shakeToResetIntensity: 60,
        shakeToResetWindowSec: 30,
        sleepTimerResetToneEnabled: true,
        sleepTimerResetTonePreset: 'soft_chime',
        sleepTimerResetToneLoudness: 75,
        sleepTimerWarningToneEnabled: false,
        sleepTimerWarningLeadSec: 30,
        sleepTimerWarningTonePreset: 'soft_chime',
        sleepTimerWarningToneLoudness: null,
        headsetRewindToneEnabled: false,
        headsetRewindTonePreset: 'soft_ping',
        headsetRewindToneLoudness: null,
        pageTransitionMs: 150,
        theme: 'warm-stone',
        customThemes: '[]',
        themeStyle: null,
        androidTheme: 'oled-black',
        androidThemeStyle: null,
        eqPreset: 'voice_boost',
        eqBands: '[0,2,3,2,0]',
        defaultPlaybackRate: 1.5,
        defaultVolumeBoostDb: 3,
        autoNormalizeEnabled: true,
        drcEnabled: true,
        customSearchLinks: JSON.stringify([
          {
            id: 'cat',
            label: 'Catalog',
            urlTemplate: 'https://catalog.example.org/?q={title}',
          },
        ]),
        searchLinksLayout: JSON.stringify([
          { id: 'custom:cat', enabled: true },
          { id: 'audible', enabled: true },
          { id: 'goodreads', enabled: false },
        ]),
        searchAllLibraries: true,
        narratorDiscoveryIncludeHardcover: true,
        dailyGoalMinutes: 45,
        annualBooksGoal: 24,
        homeLayout: JSON.stringify([
          { id: 'hero', visible: true },
          { id: `collection:${devColId}`, visible: true },
        ]),
        uiLocale: 'es',
        readerSettings: JSON.stringify({
          fontFamily: 'sans',
          fontSize: 130,
          lineHeight: 1.8,
          marginSize: 'wide',
          flow: 'scrolled',
          themeMode: 'sepia',
          autoSync: 'forward',
        }),
        updatedAt: '2026-02-01T12:00:00.000Z',
      })
      .run();

    devCtx.deps.db
      .insert(progress)
      .values([
        {
          userId: devUserId,
          bookId: 'dev-book-1',
          trackId: 'dev-track-1',
          positionSec: 1234.5,
          isFinished: false,
          finishedAt: null,
          creditDuration: true,
          playbackRate: 1.35,
          volumeBoostDb: 2,
          autoNormalizeEnabled: true,
          drcEnabled: false,
          eqPreset: 'voice_boost',
          eqBands: '[0,1,2,1,0]',
          clientUpdatedAt: '2026-02-02T10:00:00.000Z',
          serverUpdatedAt: '2026-02-02T10:00:05.000Z',
        },
        {
          userId: devUserId,
          bookId: 'dev-book-only',
          trackId: 'dev-track-only',
          positionSec: 500,
          isFinished: true,
          finishedAt: '2026-01-15T00:00:00.000Z',
          creditDuration: true,
          clientUpdatedAt: '2026-01-15T00:00:00.000Z',
          serverUpdatedAt: '2026-01-15T00:00:00.000Z',
        },
      ])
      .run();

    devCtx.deps.db
      .insert(listeningSessions)
      .values([
        {
          id: 'sess-matched',
          userId: devUserId,
          bookId: 'dev-book-1',
          bookTitle: 'Dune',
          bookAuthor: 'Frank Herbert',
          startedAt: '2026-02-02T09:00:00.000Z',
          endedAt: '2026-02-02T09:30:00.000Z',
          timeListeningSec: 1800,
          startPositionSec: 0,
          endPositionSec: 1234.5,
          playbackRate: 1.35,
          createdAt: '2026-02-02T09:30:00.000Z',
          updatedAt: '2026-02-02T09:30:00.000Z',
        },
        {
          id: 'sess-unmatched',
          userId: devUserId,
          bookId: 'dev-book-only',
          bookTitle: 'Dev Only Book',
          bookAuthor: 'Test Author',
          startedAt: '2026-01-15T08:00:00.000Z',
          endedAt: '2026-01-15T08:20:00.000Z',
          timeListeningSec: 1200,
          startPositionSec: 0,
          endPositionSec: 500,
          playbackRate: 1,
          createdAt: '2026-01-15T08:20:00.000Z',
          updatedAt: '2026-01-15T08:20:00.000Z',
        },
      ])
      .run();

    devCtx.deps.db
      .insert(bookmarks)
      .values({
        id: 'bm-1',
        userId: devUserId,
        bookId: 'dev-book-1',
        trackId: 'dev-track-1',
        positionSec: 600,
        timeSec: 600,
        title: 'Fear is the mind-killer',
        createdAt: '2026-02-02T09:10:00.000Z',
        updatedAt: '2026-02-02T09:10:00.000Z',
      })
      .run();

    devCtx.deps.db
      .insert(playbackPositionHistory)
      .values({
        id: 'hist-1',
        userId: devUserId,
        bookId: 'dev-book-1',
        trackId: 'dev-track-1',
        positionSec: 600,
        chapterTitle: 'Chapter 3',
        reason: 'pause',
        createdAt: '2026-02-02T09:10:00.000Z',
      })
      .run();

    devCtx.deps.db
      .insert(userNotes)
      .values({
        userId: devUserId,
        content: 'Remember to finish Dune Messiah next.',
        updatedAt: '2026-02-02T11:00:00.000Z',
      })
      .run();

    // Export from dev
    const snapshot = await exportUserData(devCtx.deps, devUserId);
    expect(snapshot.format).toBe('audiobook-server-user-data');
    expect(snapshot.version).toBe(1);
    expect(Object.keys(snapshot.books)).toHaveLength(2);

    // 1. Dry-run import into prod leaves prod DB untouched
    const dryRunRes = await importUserData(prodCtx.deps, prodUserId, snapshot, {
      mode: 'merge',
      dryRun: true,
    });
    expect(dryRunRes.dryRun).toBe(true);
    expect(dryRunRes.bookMatching.matchedBooks).toBe(1);
    expect(dryRunRes.bookMatching.unmatchedBooks).toBe(1);
    expect(dryRunRes.stats.progress.created).toBe(1);
    expect(dryRunRes.stats.progress.unmatched).toBe(1);
    expect(dryRunRes.stats.listeningSessions.created).toBe(2);
    expect(dryRunRes.stats.preferences.created).toBe(1);
    expect(dryRunRes.stats.collections.created).toBe(1);
    expect(dryRunRes.stats.notes.created).toBe(1);

    expect(
      prodCtx.deps.db.select().from(progress).where(eq(progress.userId, prodUserId)).all()
    ).toHaveLength(0);

    // 2. Real import into prod
    const applyRes = await importUserData(prodCtx.deps, prodUserId, snapshot, {
      mode: 'merge',
      dryRun: false,
    });
    expect(applyRes.dryRun).toBe(false);
    expect(applyRes.stats.progress.created).toBe(1);
    expect(applyRes.stats.listeningSessions.created).toBe(2);
    expect(applyRes.stats.bookmarks.created).toBe(1);
    expect(applyRes.stats.playbackHistory.created).toBe(1);

    // Verify remapped prod data
    const prodProg = prodCtx.deps.db
      .select()
      .from(progress)
      .where(eq(progress.userId, prodUserId))
      .all();
    expect(prodProg).toHaveLength(1);
    expect(prodProg[0]?.bookId).toBe('prod-book-1');
    expect(prodProg[0]?.trackId).toBe('prod-track-1');
    expect(prodProg[0]?.positionSec).toBe(1234.5);
    expect(prodProg[0]?.playbackRate).toBe(1.35);

    const prodSessions = prodCtx.deps.db
      .select()
      .from(listeningSessions)
      .where(eq(listeningSessions.userId, prodUserId))
      .all();
    expect(prodSessions).toHaveLength(2);
    const matchedSess = prodSessions.find((s) => s.bookTitle === 'Dune');
    const unmatchedSess = prodSessions.find((s) => s.bookTitle === 'Dev Only Book');
    expect(matchedSess?.bookId).toBe('prod-book-1');
    expect(unmatchedSess?.bookId).toBeNull();

    // Verify homeLayout collection ID was remapped to prod's new collection ID
    const prodCol = prodCtx.deps.db
      .select()
      .from(collections)
      .where(eq(collections.userId, prodUserId))
      .get();
    expect(prodCol?.name).toBe('Favorites');
    expect(prodCol?.id).toBe(devColId);
    const prodPrefs = prodCtx.deps.db
      .select()
      .from(userPreferences)
      .where(eq(userPreferences.userId, prodUserId))
      .get();
    expect(prodPrefs?.theme).toBe('warm-stone');
    expect(prodPrefs?.rewindSec).toBe(20);
    expect(prodPrefs?.narratorDiscoveryIncludeHardcover).toBe(true);
    expect(prodPrefs?.uiLocale).toBe('es');
    expect(JSON.parse(prodPrefs?.readerSettings ?? 'null')).toEqual({
      fontFamily: 'sans',
      fontSize: 130,
      lineHeight: 1.8,
      marginSize: 'wide',
      flow: 'scrolled',
      themeMode: 'sepia',
      autoSync: 'forward',
    });
    expect(prodPrefs?.homeLayout).toContain(`collection:${prodCol!.id}`);
    expect(JSON.parse(prodPrefs?.searchLinksLayout ?? 'null')).toEqual([
      { id: 'custom:cat', enabled: true },
      { id: 'audible', enabled: true },
      { id: 'goodreads', enabled: false },
    ]);

    // 3. Re-importing in overwrite mode preserves searchLinksLayout too
    const overwriteRes = await importUserData(prodCtx.deps, prodUserId, snapshot, {
      mode: 'overwrite',
      dryRun: false,
    });
    expect(overwriteRes.stats.preferences.updated).toBe(1);
    const prodPrefsAfterOverwrite = prodCtx.deps.db
      .select()
      .from(userPreferences)
      .where(eq(userPreferences.userId, prodUserId))
      .get();
    expect(prodPrefsAfterOverwrite?.narratorDiscoveryIncludeHardcover).toBe(true);
    expect(prodPrefsAfterOverwrite?.uiLocale).toBe('es');
    expect(JSON.parse(prodPrefsAfterOverwrite?.readerSettings ?? 'null')).toEqual({
      fontFamily: 'sans',
      fontSize: 130,
      lineHeight: 1.8,
      marginSize: 'wide',
      flow: 'scrolled',
      themeMode: 'sepia',
      autoSync: 'forward',
    });
    expect(JSON.parse(prodPrefsAfterOverwrite?.searchLinksLayout ?? 'null')).toEqual([
      { id: 'custom:cat', enabled: true },
      { id: 'audible', enabled: true },
      { id: 'goodreads', enabled: false },
    ]);

    // 4. Re-importing in merge mode is 100% idempotent (0 created/updated)
    const secondRun = await importUserData(prodCtx.deps, prodUserId, snapshot, {
      mode: 'merge',
      dryRun: false,
    });
    expect(secondRun.stats.preferences.skipped).toBe(1);
    expect(secondRun.stats.progress.skipped).toBe(1);
    expect(secondRun.stats.listeningSessions.skipped).toBe(2);
    expect(secondRun.stats.bookmarks.skipped).toBe(1);
    expect(secondRun.stats.playbackHistory.skipped).toBe(1);
    expect(secondRun.stats.collections.skipped).toBe(1);
    expect(secondRun.stats.notes.skipped).toBe(1);
  });

  it('respects merge (newer wins) vs overwrite (source wins) on progress conflicts', async () => {
    const devCtx = makeCtx();
    const prodCtx = makeCtx();
    const devUser = await registerUser(devCtx.app, 'bob');
    const prodUser = await registerUser(prodCtx.app, 'bob');

    seedBook(devCtx, {
      id: 'd1',
      trackId: 'dt1',
      title: 'Shared Book',
      relativePath: 'Shared/Book',
      fingerprint: 'fp-shared',
    });
    seedBook(prodCtx, {
      id: 'p1',
      trackId: 'pt1',
      title: 'Shared Book',
      relativePath: 'Shared/Book',
      fingerprint: 'fp-shared',
    });

    // Dev has OLDER progress (position 100), Prod has NEWER progress (position 900)
    devCtx.deps.db
      .insert(progress)
      .values({
        userId: devUser.body.user.id,
        bookId: 'd1',
        trackId: 'dt1',
        positionSec: 100,
        isFinished: false,
        creditDuration: true,
        clientUpdatedAt: '2026-01-01T10:00:00.000Z',
        serverUpdatedAt: '2026-01-01T10:00:00.000Z',
      })
      .run();
    prodCtx.deps.db
      .insert(progress)
      .values({
        userId: prodUser.body.user.id,
        bookId: 'p1',
        trackId: 'pt1',
        positionSec: 900,
        isFinished: false,
        creditDuration: true,
        clientUpdatedAt: '2026-02-01T10:00:00.000Z',
        serverUpdatedAt: '2026-02-01T10:00:00.000Z',
      })
      .run();

    const snapshot = await exportUserData(devCtx.deps, devUser.body.user.id, {
      categories: ['progress'],
    });

    // Merge keeps prod's newer progress
    const mergeRes = await importUserData(prodCtx.deps, prodUser.body.user.id, snapshot, {
      mode: 'merge',
      categories: ['progress'],
    });
    expect(mergeRes.stats.progress.skipped).toBe(1);
    const afterMerge = prodCtx.deps.db
      .select()
      .from(progress)
      .where(eq(progress.userId, prodUser.body.user.id))
      .get();
    expect(afterMerge?.positionSec).toBe(900);

    // Overwrite replaces prod's progress with dev's
    const overwriteRes = await importUserData(prodCtx.deps, prodUser.body.user.id, snapshot, {
      mode: 'overwrite',
      categories: ['progress'],
    });
    expect(overwriteRes.stats.progress.updated).toBe(1);
    const afterOverwrite = prodCtx.deps.db
      .select()
      .from(progress)
      .where(eq(progress.userId, prodUser.body.user.id))
      .get();
    expect(afterOverwrite?.positionSec).toBe(100);
  });

  it('supports direct server-to-server pull and push via /api/user-data/remote-sync and cleans up remote session', async () => {
    const devCtx = makeCtx();
    const devUser = await registerUser(devCtx.app, 'syncuser', 'SyncPass123!');
    seedBook(devCtx, {
      id: 'dev-b1',
      trackId: 'dev-t1',
      title: 'Sync Book',
      author: 'Author',
      relativePath: 'Author/Sync Book',
      fingerprint: 'fp-sync-book',
    });
    devCtx.deps.db
      .insert(progress)
      .values({
        userId: devUser.body.user.id,
        bookId: 'dev-b1',
        trackId: 'dev-t1',
        positionSec: 777,
        isFinished: false,
        creditDuration: true,
        clientUpdatedAt: '2026-03-01T00:00:00.000Z',
        serverUpdatedAt: '2026-03-01T00:00:00.000Z',
      })
      .run();

    let logoutCalled = false;
    const prodCtx = makeCtx();
    prodCtx.deps.fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      );
      if (url.pathname === '/api/auth/logout') {
        logoutCalled = true;
      }
      return devCtx.app.request(`${url.pathname}${url.search}`, {
        method: init?.method ?? 'GET',
        headers: init?.headers,
        body: init?.body,
      });
    }) as typeof fetch;

    const prodUser = await registerUser(prodCtx.app, 'syncuser', 'SyncPass123!');
    seedBook(prodCtx, {
      id: 'prod-b1',
      trackId: 'prod-t1',
      title: 'Sync Book',
      author: 'Author',
      relativePath: 'Author/Sync Book',
      fingerprint: 'fp-sync-book',
    });

    const res = await prodCtx.app.request('/api/user-data/remote-sync', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${prodUser.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        remoteUrl: 'https://dev-server.example.com:3000',
        username: 'syncuser',
        password: 'SyncPass123!',
        direction: 'pull',
        mode: 'merge',
        dryRun: false,
      }),
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      direction: 'pull';
      remoteUser: { username: string };
      result: UserDataImportResult;
    };
    expect(body.direction).toBe('pull');
    expect(body.remoteUser.username).toBe('syncuser');
    expect(body.result.stats.progress.created).toBe(1);
    expect(logoutCalled).toBe(true);

    const syncedProdProgress = prodCtx.deps.db
      .select()
      .from(progress)
      .where(eq(progress.userId, prodUser.body.user.id))
      .get();
    expect(syncedProdProgress?.positionSec).toBe(777);
  });

  it('blocks SSRF targets, DNS-resolved private IPs, redirects, and oversized bodies in remote sync', async () => {
    const ctx = makeCtx();
    const user = await registerUser(ctx.app, 'ssrfuser', 'SyncPass123!');
    let fetchCalled = false;
    ctx.deps.fetchFn = async () => {
      fetchCalled = true;
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    const sendRemoteSync = (remoteUrl: string) =>
      ctx.app.request('/api/user-data/remote-sync', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${user.body.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          remoteUrl,
          username: 'syncuser',
          password: 'SyncPass123!',
          direction: 'pull',
          mode: 'merge',
          dryRun: true,
        }),
      });

    // Loopback, metadata, and IPv6-mapped loopback URLs are always blocked
    for (const blockedUrl of [
      'http://127.0.0.1:3000',
      'http://localhost:3000',
      'http://169.254.169.254/latest/meta-data/',
      'http://[::1]:3000',
      'http://[::ffff:127.0.0.1]:3000',
    ]) {
      const res = await sendRemoteSync(blockedUrl);
      expect(res.status).toBe(400);
      expect(fetchCalled).toBe(false);
    }

    // DNS resolving to a private or metadata IP is blocked before fetch
    ctx.deps.dnsLookupFn = async () => ['169.254.169.254'];
    const dnsBlocked = await sendRemoteSync('https://evil.example.com');
    expect(dnsBlocked.status).toBe(400);
    expect(fetchCalled).toBe(false);

    // Public DNS + 302 redirect response is rejected (redirect: 'error' passed to fetch)
    ctx.deps.dnsLookupFn = async () => ['93.184.216.34'];
    let observedRedirectMode: RequestRedirect | undefined;
    ctx.deps.fetchFn = async (_input, init) => {
      observedRedirectMode = init?.redirect;
      return new Response(null, {
        status: 302,
        headers: { location: 'http://169.254.169.254/latest/meta-data/' },
      });
    };
    const redirectRes = await sendRemoteSync('https://attacker.example.com');
    expect(observedRedirectMode).toBe('error');
    expect(redirectRes.status).toBe(502);

    // Oversized login JSON response is rejected before buffering unbounded memory
    ctx.deps.fetchFn = async () =>
      new Response('x'.repeat(2 * 1024 * 1024), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    const oversizedRes = await sendRemoteSync('https://oversized.example.com');
    expect(oversizedRes.status).toBe(502);
    const oversizedBody = (await oversizedRes.json()) as { error: string };
    expect(oversizedBody.error).toContain('maximum allowed size');

    // RFC1918 LAN sync is permitted for admins by default while still blocking loopback/metadata
    ctx.deps.dnsLookupFn = async () => ['192.168.1.50'];
    ctx.deps.fetchFn = async () =>
      new Response(JSON.stringify({ error: 'Invalid credentials' }), {
        status: 401,
      });

    const lanAllowed = await sendRemoteSync('http://dev-server.local:3000');
    expect(lanAllowed.status).toBe(401);

    const loopbackStillBlocked = await sendRemoteSync('http://127.0.0.1:3000');
    expect(loopbackStillBlocked.status).toBe(400);
  });

  it('restricts all user-data sync endpoints to admin users only', async () => {
    const ctx = makeCtx();
    ctx.deps.config.ALLOW_REGISTRATION = true;
    // First registered user is admin; second is a regular non-admin user
    await registerUser(ctx.app, 'adminuser', 'AdminPass123!');
    const regularUser = await registerUser(ctx.app, 'regularuser', 'RegularPass123!');
    const headers = {
      authorization: `Bearer ${regularUser.body.accessToken}`,
      'content-type': 'application/json',
    };

    const exportRes = await ctx.app.request('/api/user-data/export', { headers });
    expect(exportRes.status).toBe(403);

    const importRes = await ctx.app.request('/api/user-data/import', {
      method: 'POST',
      headers,
      body: JSON.stringify({}),
    });
    expect(importRes.status).toBe(403);

    const remoteSyncRes = await ctx.app.request('/api/user-data/remote-sync', {
      method: 'POST',
      headers,
      body: JSON.stringify({}),
    });
    expect(remoteSyncRes.status).toBe(403);

    const autoSyncGetRes = await ctx.app.request('/api/user-data/auto-sync', { headers });
    expect(autoSyncGetRes.status).toBe(403);
  });

  it('excludes trashed (recycle-bin) books from export while keeping detached listening sessions', async () => {
    const sourceCtx = makeCtx();
    const targetCtx = makeCtx();

    const srcUser = await registerUser(sourceCtx.app, 'alice', 'Password123!');
    const dstUser = await registerUser(targetCtx.app, 'alice', 'Password123!');
    const now = '2026-04-01T12:00:00.000Z';

    seedBook(sourceCtx, {
      id: 'active-b1',
      trackId: 'active-t1',
      title: 'Old Mans War',
      author: 'John Scalzi',
      relativePath: 'John Scalzi/Old Mans War',
      fingerprint: 'fp-active-1',
    });
    seedBook(sourceCtx, {
      id: 'trashed-b1',
      trackId: 'trashed-t1',
      title: 'Fuzzy Nation',
      author: 'John Scalzi',
      relativePath: '.recycle-bin/trashed-b1/John Scalzi-Fuzzy Nation',
      fingerprint: 'fp-trashed-1',
    });
    sourceCtx.deps.db
      .update(books)
      .set({ trashedAt: now, missingAt: now })
      .where(eq(books.id, 'trashed-b1'))
      .run();

    // Target server only has the active book
    seedBook(targetCtx, {
      id: 'target-b1',
      trackId: 'target-t1',
      title: 'Old Mans War',
      author: 'John Scalzi',
      relativePath: 'John Scalzi/Old Mans War',
      fingerprint: 'fp-active-1',
    });

    // Seed user data for both active and trashed books
    sourceCtx.deps.db
      .insert(progress)
      .values([
        {
          userId: srcUser.body.user.id,
          bookId: 'active-b1',
          trackId: 'active-t1',
          positionSec: 120,
          isFinished: false,
          creditDuration: true,
          clientUpdatedAt: now,
          serverUpdatedAt: now,
        },
        {
          userId: srcUser.body.user.id,
          bookId: 'trashed-b1',
          trackId: 'trashed-t1',
          positionSec: 450,
          isFinished: false,
          creditDuration: true,
          clientUpdatedAt: now,
          serverUpdatedAt: now,
        },
      ])
      .run();

    sourceCtx.deps.db
      .insert(bookmarks)
      .values([
        {
          id: 'bm-active',
          userId: srcUser.body.user.id,
          bookId: 'active-b1',
          trackId: 'active-t1',
          positionSec: 60,
          timeSec: 60,
          title: 'Active bookmark',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'bm-trashed',
          userId: srcUser.body.user.id,
          bookId: 'trashed-b1',
          trackId: 'trashed-t1',
          positionSec: 90,
          timeSec: 90,
          title: 'Trashed bookmark',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    sourceCtx.deps.db
      .insert(playbackPositionHistory)
      .values([
        {
          id: 'ph-active',
          userId: srcUser.body.user.id,
          bookId: 'active-b1',
          trackId: 'active-t1',
          positionSec: 120,
          chapterTitle: 'Chapter 1',
          reason: 'pause',
          createdAt: now,
        },
        {
          id: 'ph-trashed',
          userId: srcUser.body.user.id,
          bookId: 'trashed-b1',
          trackId: 'trashed-t1',
          positionSec: 450,
          chapterTitle: 'Chapter 3',
          reason: 'pause',
          createdAt: now,
        },
      ])
      .run();

    sourceCtx.deps.db
      .insert(collections)
      .values({
        id: 'col-1',
        userId: srcUser.body.user.id,
        name: 'Sci-Fi',
        description: null,
        isShared: false,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    sourceCtx.deps.db
      .insert(collectionBooks)
      .values([
        { collectionId: 'col-1', bookId: 'active-b1', sortOrder: 0, addedAt: now },
        { collectionId: 'col-1', bookId: 'trashed-b1', sortOrder: 1, addedAt: now },
      ])
      .run();

    sourceCtx.deps.db
      .insert(listeningSessions)
      .values([
        {
          id: 'ls-active',
          userId: srcUser.body.user.id,
          bookId: 'active-b1',
          bookTitle: 'Old Mans War',
          bookAuthor: 'John Scalzi',
          startedAt: '2026-04-01T10:00:00.000Z',
          endedAt: '2026-04-01T10:30:00.000Z',
          timeListeningSec: 1800,
          startPositionSec: 0,
          endPositionSec: 1800,
          playbackRate: 1,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'ls-trashed',
          userId: srcUser.body.user.id,
          bookId: 'trashed-b1',
          bookTitle: 'Fuzzy Nation',
          bookAuthor: 'John Scalzi',
          startedAt: '2026-04-01T11:00:00.000Z',
          endedAt: '2026-04-01T11:20:00.000Z',
          timeListeningSec: 1200,
          startPositionSec: 0,
          endPositionSec: 1200,
          playbackRate: 1,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    const snapshot = await exportUserData(sourceCtx.deps, srcUser.body.user.id);

    expect(Object.keys(snapshot.books)).toEqual(['active-b1']);
    expect(snapshot.progress?.map((p) => p.bookKey)).toEqual(['active-b1']);
    expect(snapshot.bookmarks?.map((b) => b.bookKey)).toEqual(['active-b1']);
    expect(snapshot.playbackHistory?.map((h) => h.bookKey)).toEqual(['active-b1']);
    expect(snapshot.collections?.[0]?.books.map((cb) => cb.bookKey)).toEqual(['active-b1']);
    expect(snapshot.listeningSessions).toHaveLength(2);
    expect(snapshot.listeningSessions?.find((s) => s.id === 'ls-active')?.bookKey).toBe(
      'active-b1'
    );
    expect(snapshot.listeningSessions?.find((s) => s.id === 'ls-trashed')?.bookKey).toBeNull();
    expect(snapshot.listeningSessions?.find((s) => s.id === 'ls-trashed')?.bookTitle).toBe(
      'Fuzzy Nation'
    );

    const result = await importUserData(targetCtx.deps, dstUser.body.user.id, snapshot, {
      mode: 'merge',
      dryRun: false,
    });

    expect(result.bookMatching.totalSourceBooks).toBe(1);
    expect(result.bookMatching.matchedBooks).toBe(1);
    expect(result.bookMatching.unmatchedBooks).toBe(0);
    expect(result.stats.progress).toEqual({ created: 1, updated: 0, skipped: 0, unmatched: 0 });
    expect(result.stats.bookmarks).toEqual({ created: 1, updated: 0, skipped: 0, unmatched: 0 });
    expect(result.stats.playbackHistory).toEqual({
      created: 1,
      updated: 0,
      skipped: 0,
      unmatched: 0,
    });
    expect(result.stats.listeningSessions).toEqual({
      created: 2,
      updated: 0,
      skipped: 0,
      unmatched: 0,
    });
  });

  it('formats progress sync changes with overall book position and track/chapter label', async () => {
    const srcCtx = makeCtx();
    const dstCtx = makeCtx();
    const srcUser = await registerUser(srcCtx.app, 'alice', 'Password123!');
    const dstUser = await registerUser(dstCtx.app, 'alice', 'Password123!');
    const now = new Date().toISOString();

    // 1. Multi-track book (no embedded chapters): track 0 (600s) + track 1 (600s)
    const seedMultiTrack = (ctx: TestContext, prefix: string) => {
      seedBook(ctx, {
        id: `${prefix}-multi`,
        trackId: `${prefix}-mt1`,
        title: 'Death World',
        author: 'Harry Harrison',
        relativePath: 'Harry Harrison/Death World',
        fingerprint: 'fp-dw-t1',
        filename: '01.mp3',
        durationSec: 600,
      });
      const folder = ctx.deps.db.select().from(libraryFolders).limit(1).get()!;
      ctx.deps.db
        .insert(tracks)
        .values({
          id: `${prefix}-mt2`,
          bookId: `${prefix}-multi`,
          folderId: folder.id,
          relativePath: 'Harry Harrison/Death World/02.mp3',
          filename: '02.mp3',
          title: 'Part 2',
          trackIndex: 1,
          durationSec: 600,
          sizeBytes: 1024,
          mtimeMs: Date.now(),
          fingerprint: 'fp-dw-t2',
          mimeType: 'audio/mpeg',
          createdAt: now,
          updatedAt: now,
        })
        .run();
    };

    seedMultiTrack(srcCtx, 'src');
    seedMultiTrack(dstCtx, 'dst');

    // 2. Single-track book with embedded chapters
    const seedChaptered = (ctx: TestContext, prefix: string) => {
      seedBook(ctx, {
        id: `${prefix}-chap`,
        trackId: `${prefix}-ct1`,
        title: 'Dune',
        author: 'Frank Herbert',
        relativePath: 'Frank Herbert/Dune',
        fingerprint: 'fp-dune-t1',
        filename: 'Dune.m4b',
        durationSec: 3600,
      });
      ctx.deps.db
        .insert(chapters)
        .values([
          {
            id: `${prefix}-ch1`,
            bookId: `${prefix}-chap`,
            trackId: `${prefix}-ct1`,
            chapterIndex: 0,
            title: 'Chapter 1',
            startSec: 0,
            endSec: 600,
          },
          {
            id: `${prefix}-ch2`,
            bookId: `${prefix}-chap`,
            trackId: `${prefix}-ct1`,
            chapterIndex: 1,
            title: 'Chapter 2',
            startSec: 600,
            endSec: 1800,
          },
        ])
        .run();
    };

    seedChaptered(srcCtx, 'src');
    seedChaptered(dstCtx, 'dst');

    // Existing progress on dst:
    // - Death World: track 0 at 210s (3:30)
    // - Dune: chapter 1 at 120s (2:00)
    dstCtx.deps.db
      .insert(progress)
      .values([
        {
          userId: dstUser.body.user.id,
          bookId: 'dst-multi',
          trackId: 'dst-mt1',
          positionSec: 210,
          isFinished: false,
          creditDuration: true,
          clientUpdatedAt: '2026-04-01T10:00:00.000Z',
          serverUpdatedAt: '2026-04-01T10:00:00.000Z',
        },
        {
          userId: dstUser.body.user.id,
          bookId: 'dst-chap',
          trackId: 'dst-ct1',
          positionSec: 120,
          isFinished: false,
          creditDuration: true,
          clientUpdatedAt: '2026-04-01T10:00:00.000Z',
          serverUpdatedAt: '2026-04-01T10:00:00.000Z',
        },
      ])
      .run();

    // Newer progress on src:
    // - Death World: track 1 at 280s (overall 600 + 280 = 880s = 14:40, Part 2)
    // - Dune: still chapter 1 at 300s (5:00)
    srcCtx.deps.db
      .insert(progress)
      .values([
        {
          userId: srcUser.body.user.id,
          bookId: 'src-multi',
          trackId: 'src-mt2',
          positionSec: 280,
          isFinished: false,
          creditDuration: true,
          clientUpdatedAt: '2026-04-01T11:00:00.000Z',
          serverUpdatedAt: '2026-04-01T11:00:00.000Z',
        },
        {
          userId: srcUser.body.user.id,
          bookId: 'src-chap',
          trackId: 'src-ct1',
          positionSec: 300,
          isFinished: false,
          creditDuration: true,
          clientUpdatedAt: '2026-04-01T11:00:00.000Z',
          serverUpdatedAt: '2026-04-01T11:00:00.000Z',
        },
      ])
      .run();

    const snap1 = await exportUserData(srcCtx.deps, srcUser.body.user.id);
    const res1 = await importUserData(dstCtx.deps, dstUser.body.user.id, snap1, {
      mode: 'merge',
      categories: ['progress'],
    });

    const dwChange = res1.changes?.find((c) => c.label === 'Death World');
    expect(dwChange?.detail).toBe('3:30 (Part 1) → 14:40 (Part 2)');

    const duneSameChapChange = res1.changes?.find((c) => c.label === 'Dune');
    expect(duneSameChapChange?.detail).toBe('2:00 → 5:00 (Chapter 1)');

    // Move Dune into Chapter 2 (750s = 12:30) and verify cross-chapter format
    srcCtx.deps.db
      .update(progress)
      .set({
        positionSec: 750,
        clientUpdatedAt: '2026-04-01T12:00:00.000Z',
        serverUpdatedAt: '2026-04-01T12:00:00.000Z',
      })
      .where(eq(progress.bookId, 'src-chap'))
      .run();

    const snap2 = await exportUserData(srcCtx.deps, srcUser.body.user.id);
    const res2 = await importUserData(dstCtx.deps, dstUser.body.user.id, snap2, {
      mode: 'merge',
      categories: ['progress'],
    });

    const duneCrossChapChange = res2.changes?.find((c) => c.label === 'Dune');
    expect(duneCrossChapChange?.detail).toBe('5:00 (Chapter 1) → 12:30 (Chapter 2)');
  });

  it('round-trips per-component shadowOverrides themeStyle across merge and overwrite sync', async () => {
    const srcCtx = createTestContext();
    const dstCtx = createTestContext();
    const srcUser = await registerUser(srcCtx.app, 'srcshadow', 'password1234', 'Browser');
    const dstUser = await registerUser(dstCtx.app, 'dstshadow', 'password1234', 'Browser');
    const srcUserId = srcUser.body.user.id;
    const dstUserId = dstUser.body.user.id;

    try {
      const stylePayload = {
        borders: 'subtle',
        borderStrength: 50,
        borderOverrides: {
          headers: 'subtle',
          cards: 'none',
        },
        shadows: 'none',
        shadowStrength: 0,
        shadowTint: 'default',
        shadowOverrides: {
          cards: { shadows: 'dramatic', shadowStrength: 165, shadowTint: '#22d3ee' },
          modals: { shadows: 'default', shadowStrength: 100, shadowTint: 'accent' },
        },
        radius: 'sharp',
        ambientGlow: 100,
      };
      const patchRes = await srcCtx.app.request('/api/preferences', {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${srcUser.body.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ themeStyle: stylePayload }),
      });
      expect(patchRes.status).toBe(200);

      const snapshot = await exportUserData(srcCtx.deps, srcUserId);

      // Merge into empty destination
      await importUserData(dstCtx.deps, dstUserId, snapshot, {
        mode: 'merge',
        categories: ['preferences'],
      });
      const mergedRes = await dstCtx.app.request('/api/preferences', {
        headers: { Authorization: `Bearer ${dstUser.body.accessToken}` },
      });
      expect(mergedRes.status).toBe(200);
      expect(await mergedRes.json()).toMatchObject({
        themeStyle: stylePayload,
      });

      // Mutate destination, then overwrite from snapshot
      await dstCtx.app.request('/api/preferences', {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${dstUser.body.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          themeStyle: {
            borderOverrides: {},
            shadows: 'dramatic',
            shadowStrength: 165,
            shadowOverrides: {},
          },
        }),
      });
      await importUserData(dstCtx.deps, dstUserId, snapshot, {
        mode: 'overwrite',
        categories: ['preferences'],
      });
      const overwrittenRes = await dstCtx.app.request('/api/preferences', {
        headers: { Authorization: `Bearer ${dstUser.body.accessToken}` },
      });
      expect(overwrittenRes.status).toBe(200);
      expect(await overwrittenRes.json()).toMatchObject({
        themeStyle: stylePayload,
      });
    } finally {
      srcCtx.cleanup();
      dstCtx.cleanup();
    }
  });

  it('generates fresh UUIDs on cross-user primary-key collision instead of dropping listeningSessions, bookmarks, and playbackHistory', async () => {
    const srcCtx = makeCtx();
    const dstCtx = makeCtx();
    try {
      const srcUser = await registerUser(srcCtx.app, 'srcu', 'Password123!');
      const dstUserA = await registerUser(dstCtx.app, 'usera', 'Password123!');
      const dstUserB = await registerUser(dstCtx.app, 'userb', 'Password123!');
      const { users } = await import('../db/schema');
      dstCtx.deps.db
        .update(users)
        .set({ role: 'admin', canAccessAllLibraries: true })
        .where(eq(users.id, dstUserB.body.user.id))
        .run();
      const now = new Date().toISOString();

      seedBook(srcCtx, {
        id: 'src-b1',
        trackId: 'src-t1',
        title: 'Shared Book',
        author: 'Author',
        relativePath: 'Author/Shared Book',
        fingerprint: 'fp-shared-b1',
        filename: '01.mp3',
        durationSec: 600,
      });
      seedBook(dstCtx, {
        id: 'dst-b1',
        trackId: 'dst-t1',
        title: 'Shared Book',
        author: 'Author',
        relativePath: 'Author/Shared Book',
        fingerprint: 'fp-shared-b1',
        filename: '01.mp3',
        durationSec: 600,
      });

      const sharedSessionId = crypto.randomUUID();
      const sharedBookmarkId = crypto.randomUUID();
      const sharedHistoryId = crypto.randomUUID();
      srcCtx.deps.db
        .insert(listeningSessions)
        .values({
          id: sharedSessionId,
          userId: srcUser.body.user.id,
          bookId: 'src-b1',
          bookTitle: 'Shared Book',
          startedAt: now,
          endedAt: now,
          timeListeningSec: 120,
          startPositionSec: 0,
          endPositionSec: 120,
          playbackRate: 1,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      srcCtx.deps.db
        .insert(bookmarks)
        .values({
          id: sharedBookmarkId,
          userId: srcUser.body.user.id,
          bookId: 'src-b1',
          trackId: 'src-t1',
          positionSec: 60,
          timeSec: 60,
          title: 'Key moment',
          createdAt: now,
          updatedAt: now,
        })
        .run();
      srcCtx.deps.db
        .insert(playbackPositionHistory)
        .values({
          id: sharedHistoryId,
          userId: srcUser.body.user.id,
          bookId: 'src-b1',
          trackId: 'src-t1',
          positionSec: 90,
          reason: 'pause',
          createdAt: now,
        })
        .run();

      const snapshot = await exportUserData(srcCtx.deps, srcUser.body.user.id, {
        categories: ['listeningSessions', 'bookmarks', 'playbackHistory'],
      });

      await importUserData(dstCtx.deps, dstUserA.body.user.id, snapshot, {
        mode: 'merge',
        categories: ['listeningSessions', 'bookmarks', 'playbackHistory'],
      });
      const resB = await importUserData(dstCtx.deps, dstUserB.body.user.id, snapshot, {
        mode: 'merge',
        categories: ['listeningSessions', 'bookmarks', 'playbackHistory'],
      });

      expect(resB.stats.listeningSessions.created).toBe(1);
      expect(resB.stats.bookmarks.created).toBe(1);
      expect(resB.stats.playbackHistory.created).toBe(1);

      // User B must actually have persisted rows in SQLite (not silently dropped by PK collision)
      const sessionsB = dstCtx.deps.db
        .select()
        .from(listeningSessions)
        .where(eq(listeningSessions.userId, dstUserB.body.user.id))
        .all();
      const bookmarksB = dstCtx.deps.db
        .select()
        .from(bookmarks)
        .where(eq(bookmarks.userId, dstUserB.body.user.id))
        .all();
      const historyB = dstCtx.deps.db
        .select()
        .from(playbackPositionHistory)
        .where(eq(playbackPositionHistory.userId, dstUserB.body.user.id))
        .all();
      expect(sessionsB).toHaveLength(1);
      expect(bookmarksB).toHaveLength(1);
      expect(historyB).toHaveLength(1);
      expect(sessionsB[0]?.id).not.toBe(sharedSessionId);
      expect(bookmarksB[0]?.id).not.toBe(sharedBookmarkId);
      expect(historyB[0]?.id).not.toBe(sharedHistoryId);
    } finally {
      srcCtx.cleanup();
      dstCtx.cleanup();
    }
  });

  it('round-trips smart collections in both merge and overwrite sync modes', async () => {
    const srcCtx = makeCtx();
    const dstCtx = makeCtx();
    const srcUser = await registerUser(srcCtx.app, 'smart_src', 'Password123!');
    const dstUser = await registerUser(dstCtx.app, 'smart_dst', 'Password123!');
    const t1 = '2026-06-01T10:00:00.000Z';
    const t2 = '2026-06-02T10:00:00.000Z';

    const rulesV1 = {
      match: 'all' as const,
      conditions: [
        { field: 'status' as const, operator: 'is' as const, value: 'unfinished' },
        { field: 'durationHours' as const, operator: 'lt' as const, numberValue: 10 },
      ],
      sortBy: 'duration_asc' as const,
      limit: 20,
      libraryId: null,
    };

    srcCtx.deps.db
      .insert(collections)
      .values({
        id: 'smart-col-1',
        userId: srcUser.body.user.id,
        name: 'Quick Listens',
        description: 'Under 10h',
        isShared: false,
        isSmart: true,
        smartRulesJson: JSON.stringify(rulesV1),
        createdAt: t1,
        updatedAt: t1,
      })
      .run();

    const snapshot1 = await exportUserData(srcCtx.deps, srcUser.body.user.id, {
      categories: ['collections'],
    });
    expect(snapshot1.collections).toHaveLength(1);
    expect(snapshot1.collections?.[0]?.isSmart).toBe(true);
    expect(snapshot1.collections?.[0]?.smartRules).toEqual(rulesV1);

    const mergeCreate = await importUserData(dstCtx.deps, dstUser.body.user.id, snapshot1, {
      mode: 'merge',
      categories: ['collections'],
    });
    expect(mergeCreate.stats.collections.created).toBe(1);

    const dstRow1 = dstCtx.deps.db
      .select()
      .from(collections)
      .where(eq(collections.userId, dstUser.body.user.id))
      .get();
    expect(dstRow1?.isSmart).toBe(true);
    expect(JSON.parse(dstRow1!.smartRulesJson!)).toEqual(rulesV1);

    // Update rules on source and verify merge updates rules when newer
    const rulesV2 = {
      ...rulesV1,
      limit: 15,
    };
    srcCtx.deps.db
      .update(collections)
      .set({ smartRulesJson: JSON.stringify(rulesV2), updatedAt: t2 })
      .where(eq(collections.id, 'smart-col-1'))
      .run();

    const snapshot2 = await exportUserData(srcCtx.deps, srcUser.body.user.id, {
      categories: ['collections'],
    });
    const mergeUpdate = await importUserData(dstCtx.deps, dstUser.body.user.id, snapshot2, {
      mode: 'merge',
      categories: ['collections'],
    });
    expect(mergeUpdate.stats.collections.updated).toBe(1);

    const dstRow2 = dstCtx.deps.db
      .select()
      .from(collections)
      .where(eq(collections.userId, dstUser.body.user.id))
      .get();
    expect(JSON.parse(dstRow2!.smartRulesJson!)).toEqual(rulesV2);

    // Overwrite mode preserves smart rules and keeps collection_books empty
    const overwriteRes = await importUserData(dstCtx.deps, dstUser.body.user.id, snapshot1, {
      mode: 'overwrite',
      categories: ['collections'],
    });
    expect(overwriteRes.stats.collections.updated).toBe(1);
    const dstRow3 = dstCtx.deps.db
      .select()
      .from(collections)
      .where(eq(collections.userId, dstUser.body.user.id))
      .get();
    expect(dstRow3?.isSmart).toBe(true);
    expect(JSON.parse(dstRow3!.smartRulesJson!)).toEqual(rulesV1);
    const dstColBooks = dstCtx.deps.db
      .select()
      .from(collectionBooks)
      .where(eq(collectionBooks.collectionId, dstRow3!.id))
      .all();
    expect(dstColBooks).toHaveLength(0);
  });
});
