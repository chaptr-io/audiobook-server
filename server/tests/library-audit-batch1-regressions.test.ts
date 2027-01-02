import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { eq } from 'drizzle-orm';
import {
  bookEbooks,
  books,
  bookSeries,
  libraries,
  libraryFolders,
  listeningSessions,
  progress,
  readingProgress,
  series,
  tracks,
} from '../src/db/schema';
import { generateId } from '../src/lib/crypto';
import {
  listBookLibraryFiles,
  listBookScopedDirectory,
  resolveBookOwnedFile,
} from '../src/lib/library-files';
import { buildLibraryStats } from '../src/services/stats/library-stats';
import { createMp3Fixture } from './helpers/fixtures';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

describe('Library Audit Batch 1 Server Regressions', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('H1/H2/M2/M4: prevents folder ID/path collisions, blocks unsafe & overlapping paths, guards active jobs, and excludes trashed books from bookCount', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const headers = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };
    const tempRoot = dirname(ctx.audiobooksDir);
    const disk1 = join(tempRoot, 'disk1');
    const disk2 = join(tempRoot, 'disk2');
    const disk3 = join(tempRoot, 'disk3');
    const nested = join(disk1, 'nested');
    mkdirSync(nested, { recursive: true });
    mkdirSync(disk2, { recursive: true });
    mkdirSync(disk3, { recursive: true });

    // H2: reject filesystem root, DATA_DIR, and nested sibling folders
    const rootRes = await ctx.app.request('/api/libraries', {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'Root', icon: 'folder', folders: [{ fullPath: '/' }] }),
    });
    expect(rootRes.status).toBe(400);

    const dataDirRes = await ctx.app.request('/api/libraries', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'DataDir',
        icon: 'folder',
        folders: [{ fullPath: ctx.deps.config.DATA_DIR }],
      }),
    });
    expect(dataDirRes.status).toBe(400);

    const nestedRes = await ctx.app.request('/api/libraries', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Nested',
        icon: 'folder',
        folders: [{ fullPath: disk1 }, { fullPath: nested }],
      }),
    });
    expect(nestedRes.status).toBe(400);

    // Create valid two-folder library
    const createRes = await ctx.app.request('/api/libraries', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'MultiDisk',
        icon: 'headphones',
        folders: [{ fullPath: disk1 }, { fullPath: disk2 }],
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      id: string;
      folders: Array<{ id: string; fullPath: string }>;
    };
    const folderB = created.folders.find((f) => f.fullPath === disk2)!;

    // H2: reject cross-library overlapping folder
    const crossOverlapRes = await ctx.app.request('/api/libraries', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'CrossOverlap',
        icon: 'folder',
        folders: [{ fullPath: nested }],
      }),
    });
    expect(crossOverlapRes.status).toBe(400);

    // H1: reject duplicate folder IDs
    const dupIdRes = await ctx.app.request(`/api/libraries/${created.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        folders: [
          { id: folderB.id, fullPath: disk1 },
          { id: folderB.id, fullPath: disk3 },
        ],
      }),
    });
    expect(dupIdRes.status).toBe(400);

    // H1: shifting folderB from disk2 -> disk3 while adding disk2 without an ID must keep BOTH
    const shiftRes = await ctx.app.request(`/api/libraries/${created.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        folders: [{ fullPath: disk2 }, { id: folderB.id, fullPath: disk3 }],
      }),
    });
    expect(shiftRes.status).toBe(200);
    const shifted = (await shiftRes.json()) as {
      folders: Array<{ id: string; fullPath: string }>;
    };
    expect(shifted.folders.map((f) => f.fullPath).sort()).toEqual([disk2, disk3].sort());
    expect(shifted.folders.find((f) => f.id === folderB.id)?.fullPath).toBe(disk3);

    // M2: trashed books must not inflate LibrarySummary.bookCount
    const nowIso = new Date().toISOString();
    ctx.deps.db
      .insert(books)
      .values([
        {
          id: generateId(),
          libraryId: created.id,
          folderId: folderB.id,
          title: 'Active Book',
          relativePath: 'active',
          durationSec: 120,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        {
          id: generateId(),
          libraryId: created.id,
          folderId: folderB.id,
          title: 'Trashed Book',
          relativePath: 'trashed',
          durationSec: 120,
          trashedAt: nowIso,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
      ])
      .run();

    const libDetail = (await (
      await ctx.app.request(`/api/libraries/${created.id}`, { headers })
    ).json()) as { bookCount: number };
    expect(libDetail.bookCount).toBe(1);

    // M4: block structural PATCH and DELETE when hasScanConflictingJob returns true
    const origHasConflict = ctx.deps.batchJobs.hasScanConflictingJob.bind(ctx.deps.batchJobs);
    ctx.deps.batchJobs.hasScanConflictingJob = (libId?: string) => libId === created.id;
    try {
      const patchConflict = await ctx.app.request(`/api/libraries/${created.id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ folders: [{ fullPath: disk1 }] }),
      });
      expect(patchConflict.status).toBe(409);

      const deleteConflict = await ctx.app.request(`/api/libraries/${created.id}`, {
        method: 'DELETE',
        headers,
      });
      expect(deleteConflict.status).toBe(409);
    } finally {
      ctx.deps.batchJobs.hasScanConflictingJob = origHasConflict;
    }
  });

  it('H3/L2: detects subfolder track deletion (durationSec, booksUpdated) and counts sidecar chapter updates', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const headers = { Authorization: `Bearer ${admin.body.accessToken}` };

    const bookDir = join(ctx.audiobooksDir, 'MultiDisc Book');
    const cd1 = join(bookDir, 'CD1');
    const cd2 = join(bookDir, 'CD2');
    mkdirSync(cd1, { recursive: true });
    mkdirSync(cd2, { recursive: true });
    await createMp3Fixture(join(cd1, '01.mp3'), { title: 'Part 1', durationSec: 2 });
    const track2Path = join(cd2, '02.mp3');
    await createMp3Fixture(track2Path, { title: 'Part 2', durationSec: 2 });

    const firstScan = await ctx.deps.scanner.scan();
    expect(firstScan.run.status).toBe('completed');
    expect(firstScan.run.booksAdded).toBe(1);

    const beforeBook = ctx.deps.db.select().from(books).get()!;
    const beforeDuration = beforeBook.durationSec;
    expect(beforeDuration).toBeGreaterThan(2.5);

    // Delete track inside subfolder CD2 (does not touch top-level bookDir mtime)
    rmSync(track2Path);
    const secondScan = await ctx.deps.scanner.scan();
    expect(secondScan.run.status).toBe('completed');
    expect(secondScan.run.booksUpdated).toBe(1);

    const afterBook = ctx.deps.db.select().from(books).where(eq(books.id, beforeBook.id)).get()!;
    expect(afterBook.durationSec).toBeLessThan(beforeDuration - 0.5);

    // L2: sidecar chapters update increments chaptersUpdated in scan summary
    writeFileSync(
      join(bookDir, 'metadata.json'),
      JSON.stringify({
        title: afterBook.title,
        chapters: [{ id: 0, start: 0, end: afterBook.durationSec, title: 'Opening Chapter' }],
      })
    );
    let observedChaptersUpdated = 0;
    const unsub = ctx.deps.events.subscribe((ev) => {
      if (ev.type === 'scan_progress' && ev.progress.librariesScanned) {
        for (const lib of ev.progress.librariesScanned) {
          observedChaptersUpdated = Math.max(observedChaptersUpdated, lib.chaptersUpdated);
        }
      }
    });
    try {
      const thirdScan = await ctx.deps.scanner.scan();
      expect(thirdScan.run.status).toBe('completed');
      expect(observedChaptersUpdated).toBe(1);
    } finally {
      unsub();
    }

    // Ensure API reflects updated duration
    const listRes = await ctx.app.request('/api/books', { headers });
    expect(listRes.status).toBe(200);
  });

  it('M1: allows ellipsis (...) in book folder/file paths while still blocking .. traversal', async () => {
    ctx = createTestContext();
    const bookRel = 'Author/Book 1 - Wait... What';
    const bookAbs = join(ctx.audiobooksDir, bookRel);
    mkdirSync(bookAbs, { recursive: true });
    await createMp3Fixture(join(bookAbs, '01 - Wait... Really.mp3'), { title: 'Ch 1' });

    const files = await listBookLibraryFiles(ctx.audiobooksDir, 'b1', bookRel);
    expect(files.length).toBe(1);

    const resolved = await resolveBookOwnedFile(
      ctx.audiobooksDir,
      'b1',
      bookRel,
      files[0]!.relativePath
    );
    expect(resolved).not.toBeNull();

    const scoped = await listBookScopedDirectory(ctx.audiobooksDir, bookRel, bookRel);
    expect(scoped).not.toBeNull();

    const traversal = await resolveBookOwnedFile(
      ctx.audiobooksDir,
      'b1',
      bookRel,
      'Author/../secret.txt'
    );
    expect(traversal).toBeNull();
  });

  it('M3/M5/L1: fixes GET /api/books inProgress/LIKE/format, ABS missing books & filter decoding, and library stats', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const headers = { Authorization: `Bearer ${admin.body.accessToken}` };
    const defaultLib = ctx.deps.db.select().from(libraries).get()!;
    const defaultFolder = ctx.deps.db.select().from(libraryFolders).get()!;
    const nowIso = new Date().toISOString();

    const bookActiveId = generateId();
    const bookZeroTrack0Id = generateId();
    const bookPercentId = generateId();
    const bookMissingId = generateId();
    const track1Id = generateId();
    const track2Id = generateId();
    const track3Id = generateId();

    ctx.deps.db
      .insert(books)
      .values([
        {
          id: bookActiveId,
          libraryId: defaultLib.id,
          folderId: defaultFolder.id,
          title: 'Active Listening Book',
          author: 'Jane Doe',
          relativePath: 'active-listening',
          durationSec: 600,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        {
          id: bookZeroTrack0Id,
          libraryId: defaultLib.id,
          folderId: defaultFolder.id,
          title: 'Opened At Zero',
          author: 'John Smith',
          relativePath: 'opened-zero',
          durationSec: 600,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        {
          id: bookPercentId,
          libraryId: defaultLib.id,
          folderId: defaultFolder.id,
          title: '100% Literal Title',
          author: '100%_Author',
          relativePath: 'literal-percent',
          durationSec: 0,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        {
          id: bookMissingId,
          libraryId: defaultLib.id,
          folderId: defaultFolder.id,
          title: 'Missing Book',
          author: 'Ghost',
          relativePath: 'missing-book',
          durationSec: 300,
          missingAt: nowIso,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
      ])
      .run();

    ctx.deps.db
      .insert(tracks)
      .values([
        {
          id: track1Id,
          bookId: bookActiveId,
          folderId: defaultFolder.id,
          relativePath: 'active-listening/01.mp3',
          filename: '01.mp3',
          trackIndex: 0,
          durationSec: 600,
          sizeBytes: 1000,
          mtimeMs: 1,
          fingerprint: 'fp1',
          mimeType: 'audio/mpeg',
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        {
          id: track2Id,
          bookId: bookZeroTrack0Id,
          folderId: defaultFolder.id,
          relativePath: 'opened-zero/01.mp3',
          filename: '01.mp3',
          trackIndex: 0,
          durationSec: 600,
          sizeBytes: 1000,
          mtimeMs: 1,
          fingerprint: 'fp2',
          mimeType: 'audio/mpeg',
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        {
          id: track3Id,
          bookId: bookMissingId,
          folderId: defaultFolder.id,
          relativePath: 'missing-book/01.mp3',
          filename: '01.mp3',
          trackIndex: 0,
          durationSec: 300,
          sizeBytes: 1000,
          mtimeMs: 1,
          fingerprint: 'fp3',
          mimeType: 'audio/mpeg',
          createdAt: nowIso,
          updatedAt: nowIso,
        },
      ])
      .run();

    ctx.deps.db
      .insert(progress)
      .values([
        {
          userId: admin.body.user.id,
          bookId: bookActiveId,
          trackId: track1Id,
          positionSec: 45,
          isFinished: false,
          clientUpdatedAt: nowIso,
          serverUpdatedAt: nowIso,
        },
        {
          userId: admin.body.user.id,
          bookId: bookZeroTrack0Id,
          trackId: track2Id,
          positionSec: 0,
          isFinished: false,
          clientUpdatedAt: nowIso,
          serverUpdatedAt: nowIso,
        },
      ])
      .run();

    // M3: inProgress=true excludes Track-0 0:00, and inProgress=false excludes active in-progress books
    const inProgRes = (await (
      await ctx.app.request('/api/books?inProgress=true', { headers })
    ).json()) as { items: Array<{ id: string }> };
    expect(inProgRes.items.map((b) => b.id)).toEqual([bookActiveId]);

    const notInProgRes = (await (
      await ctx.app.request('/api/books?inProgress=false', { headers })
    ).json()) as { items: Array<{ id: string }> };
    expect(notInProgRes.items.map((b) => b.id)).not.toContain(bookActiveId);
    expect(notInProgRes.items.map((b) => b.id)).toContain(bookZeroTrack0Id);

    // M3: escaped LIKE wildcards in author filter
    const likeRes = (await (
      await ctx.app.request('/api/books?author=100%25_', { headers })
    ).json()) as { items: Array<{ id: string }> };
    expect(likeRes.items.map((b) => b.id)).toEqual([bookPercentId]);

    // M3: SQL format=audio excludes books without tracks
    const audioRes = (await (
      await ctx.app.request('/api/books?format=audio', { headers })
    ).json()) as { items: Array<{ id: string }> };
    expect(audioRes.items.map((b) => b.id)).not.toContain(bookPercentId);
    expect(audioRes.items.map((b) => b.id)).toContain(bookActiveId);

    // M5: ABS items excludes missingAt books even for admin, and parses unencoded filter values (requires ABS-scoped token per F-10)
    const absLoginRes = await ctx.app.request('/abs/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'password1234' }),
    });
    expect(absLoginRes.status).toBe(200);
    const absLogin = (await absLoginRes.json()) as { user: { token: string } };
    const absHeaders = { Authorization: `Bearer ${absLogin.user.token}` };
    const absItems = (await (
      await ctx.app.request(
        `/abs/api/libraries/${defaultLib.id}/items?filter=progress.in-progress`,
        {
          headers: absHeaders,
        }
      )
    ).json()) as { results: Array<{ id: string }> };
    expect(absItems.results.map((b) => b.id)).toEqual([bookActiveId]);

    const absAllItems = (await (
      await ctx.app.request(`/abs/api/libraries/${defaultLib.id}/items`, { headers: absHeaders })
    ).json()) as { results: Array<{ id: string }> };
    expect(absAllItems.results.map((b) => b.id)).not.toContain(bookMissingId);

    // L1: series with in-progress book is inProgressSeries, ignoreMissingReleased zeroes missing,
    // readingProgress counts as in-progress, and sub-second sessions excluded from totalSessions
    const seriesId = generateId();
    ctx.deps.db
      .insert(series)
      .values({
        id: seriesId,
        name: 'In-Progress Series',
        nameLower: 'in-progress series',
        audibleMissingCount: 3,
        ignoreMissingReleased: true,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();
    ctx.deps.db.insert(bookSeries).values({ bookId: bookActiveId, seriesId, position: 0 }).run();
    ctx.deps.db
      .insert(bookEbooks)
      .values({
        id: `ebk-${bookPercentId}`,
        bookId: bookPercentId,
        isPrimary: true,
        storageKind: 'library',
        relativePath: 'Percent Book/book.epub',
        filename: 'book.epub',
        mimeType: 'application/epub+zip',
        sizeBytes: 100,
        mtimeMs: Date.now(),
        sha256: 'sha-percent-book',
        source: 'scan',
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();
    ctx.deps.db
      .insert(readingProgress)
      .values({
        userId: admin.body.user.id,
        bookId: bookPercentId,
        ebookId: `ebk-${bookPercentId}`,
        fraction: 0.25,
        clientUpdatedAt: nowIso,
        serverUpdatedAt: nowIso,
      })
      .run();
    ctx.deps.db
      .insert(listeningSessions)
      .values([
        {
          id: generateId(),
          userId: admin.body.user.id,
          bookId: bookActiveId,
          libraryId: defaultLib.id,
          bookTitle: 'Active Listening Book',
          startedAt: nowIso,
          endedAt: nowIso,
          createdAt: nowIso,
          updatedAt: nowIso,
          timeListeningSec: 0.4,
          startPositionSec: 0,
          endPositionSec: 0.4,
        },
        {
          id: generateId(),
          userId: admin.body.user.id,
          bookId: bookActiveId,
          libraryId: defaultLib.id,
          bookTitle: 'Active Listening Book',
          startedAt: nowIso,
          endedAt: nowIso,
          createdAt: nowIso,
          updatedAt: nowIso,
          timeListeningSec: 30,
          startPositionSec: 0,
          endPositionSec: 30,
        },
      ])
      .run();

    const stats = buildLibraryStats(
      ctx.deps.db,
      {
        userId: admin.body.user.id,
        username: admin.body.user.username,
        role: 'admin',
        sessionId: 'test',
        permissions: {
          canAccessAllLibraries: true,
          allowedLibraryIds: null,
          canDownload: true,
          canAccessExplicit: true,
        },
      },
      { libraryId: defaultLib.id }
    );
    expect(stats.completion.inProgressCount).toBe(2); // bookActiveId (audio) + bookPercentId (readingProgress)
    expect(stats.seriesSummary.inProgressSeries).toBe(1);
    expect(stats.seriesSummary.unstartedSeries).toBe(0);
    expect(stats.seriesSummary.totalMissingAudibleBooks).toBe(0);
    expect(stats.serverHealth?.multiUser.serverSessionsCount30d).toBe(1);
  });
});
