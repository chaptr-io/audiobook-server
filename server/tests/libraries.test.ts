import { afterEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createM4bWithChaptersAndCover, createMp3Fixture } from './helpers/fixtures';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

describe('Multi-Library Support (Audiobookshelf-style)', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('auto-creates a default library pointing to AUDIOBOOKS_DIR and enforces admin permissions', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const regular = await registerUser(ctx.app, 'reader');

    const adminHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };
    const userHeaders = { Authorization: `Bearer ${regular.body.accessToken}` };

    // Both admin and regular user can list libraries
    const listRes = await ctx.app.request('/api/libraries', { headers: userHeaders });
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      items: Array<{ id: string; name: string; icon: string; folders: Array<{ fullPath: string }> }>;
    };
    expect(listBody.items.length).toBe(1);
    expect(listBody.items[0]!.name).toBe('Audiobooks');
    expect(listBody.items[0]!.folders[0]!.fullPath).toBe(ctx.audiobooksDir);

    const subDir = join(ctx.audiobooksDir, 'scifi');
    mkdirSync(subDir, { recursive: true });

    // Non-admin cannot create, edit, reorder, delete, scan, or browse filesystem
    const createDenied = await ctx.app.request('/api/libraries', {
      method: 'POST',
      headers: { ...userHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'SciFi', icon: 'rocket', folders: [{ fullPath: subDir }] }),
    });
    expect(createDenied.status).toBe(403);

    const fsDenied = await ctx.app.request('/api/admin/filesystem', { headers: userHeaders });
    expect(fsDenied.status).toBe(403);

    // Admin can browse filesystem
    const fsRes = await ctx.app.request('/api/admin/filesystem', { headers: adminHeaders });
    expect(fsRes.status).toBe(200);
    const fsBody = (await fsRes.json()) as {
      currentPath: string;
      directories: Array<{ name: string; fullPath: string }>;
    };
    expect(fsBody.currentPath).toBe(ctx.audiobooksDir);
    expect(fsBody.directories.map((d) => d.name)).toEqual(['scifi']);
  });

  it('supports CRUD, reordering, per-library scanning, path isolation, streaming, sidecars, and scoped browse views', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };
    const jsonHeaders = { ...authHeaders, 'Content-Type': 'application/json' };

    const litrpgDir = join(ctx.audiobooksDir, 'litrpg');
    const scifiDir = join(ctx.audiobooksDir, 'scifi');
    const scifiExtraDir = join(ctx.rootDir, 'extra-scifi');
    mkdirSync(litrpgDir, { recursive: true });
    mkdirSync(scifiDir, { recursive: true });
    mkdirSync(scifiExtraDir, { recursive: true });

    // Populate litrpg with Author/Series/Book + a shared author book with identical relative path to scifi
    await createMp3Fixture(
      join(litrpgDir, 'Shared Author', 'Book One', '01.mp3'),
      {
        durationSec: 1.5,
        frequency: 440,
        album: 'Dungeon Crawler',
        artist: 'Shared Author',
        title: 'Dungeon Crawler',
      }
    );
    await createMp3Fixture(
      join(litrpgDir, 'Matt Dinniman', 'Carl Series', '01 - Carl', '01.mp3'),
      {
        durationSec: 1.2,
        frequency: 480,
        title: 'Carl',
        artist: 'Matt Dinniman',
      }
    );

    // Populate scifi with SAME relative path ("Shared Author/Book One/01.mp3") to verify no global path collision!
    await createMp3Fixture(
      join(scifiDir, 'Shared Author', 'Book One', '01.mp3'),
      {
        durationSec: 1.8,
        frequency: 520,
        album: 'Starlight Station',
        artist: 'Shared Author',
        title: 'Starlight Station',
      }
    );
    await createMp3Fixture(
      join(scifiExtraDir, 'Frank Herbert', 'Dune', '01.mp3'),
      {
        durationSec: 2.0,
        frequency: 560,
        album: 'Dune',
        artist: 'Frank Herbert',
        title: 'Dune',
      }
    );

    // Remove the default root library so we have clean litrpg + scifi libraries
    const initLibs = (await (await ctx.app.request('/api/libraries', { headers: authHeaders })).json()) as {
      items: Array<{ id: string }>;
    };
    const delDefaultRes = await ctx.app.request(`/api/libraries/${initLibs.items[0]!.id}`, {
      method: 'DELETE',
      headers: authHeaders,
    });
    expect(delDefaultRes.status).toBe(200);

    // Reject creating a library with a non-existent folder
    const badCreate = await ctx.app.request('/api/libraries', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        name: 'Broken',
        icon: 'zap',
        folders: [{ fullPath: join(ctx.audiobooksDir, 'does-not-exist') }],
      }),
    });
    expect(badCreate.status).toBe(400);

    // Create litrpg library
    const createLitrpgRes = await ctx.app.request('/api/libraries', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        name: 'litrpg',
        icon: 'headphones',
        folders: [{ fullPath: litrpgDir }],
      }),
    });
    expect(createLitrpgRes.status).toBe(201);
    const litrpgLib = (await createLitrpgRes.json()) as {
      id: string;
      name: string;
      icon: string;
      folders: Array<{ id: string; fullPath: string }>;
    };

    // Create scifi library with 2 folders (including one outside AUDIOBOOKS_DIR!)
    const createScifiRes = await ctx.app.request('/api/libraries', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        name: 'scifi',
        icon: 'rocket',
        folders: [{ fullPath: scifiDir }, { fullPath: scifiExtraDir }],
      }),
    });
    expect(createScifiRes.status).toBe(201);
    const scifiLib = (await createScifiRes.json()) as {
      id: string;
      name: string;
      icon: string;
      folders: Array<{ id: string; fullPath: string }>;
    };
    expect(scifiLib.folders.length).toBe(2);

    // Reorder libraries: scifi first, litrpg second
    const reorderRes = await ctx.app.request('/api/libraries/reorder', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ libraryIds: [scifiLib.id, litrpgLib.id] }),
    });
    expect(reorderRes.status).toBe(200);
    const reordered = (await reorderRes.json()) as { items: Array<{ id: string; displayOrder: number }> };
    expect(reordered.items.map((l) => l.id)).toEqual([scifiLib.id, litrpgLib.id]);

    // Scan litrpg only
    const scanLitrpgRes = await ctx.app.request(`/api/libraries/${litrpgLib.id}/scan`, {
      method: 'POST',
      headers: authHeaders,
    });
    expect(scanLitrpgRes.status).toBe(200);
    const scanLitrpgRun = (await scanLitrpgRes.json()) as {
      status: string;
      libraryId: string;
      booksAdded: number;
    };
    expect(scanLitrpgRun.status).toBe('completed');
    expect(scanLitrpgRun.libraryId).toBe(litrpgLib.id);
    expect(scanLitrpgRun.booksAdded).toBe(2);

    // Scan scifi only
    const scanScifiRes = await ctx.app.request(`/api/libraries/${scifiLib.id}/scan`, {
      method: 'POST',
      headers: authHeaders,
    });
    expect(scanScifiRes.status).toBe(200);
    const scanScifiRun = (await scanScifiRes.json()) as {
      status: string;
      libraryId: string;
      booksAdded: number;
    };
    expect(scanScifiRun.status).toBe('completed');
    expect(scanScifiRun.libraryId).toBe(scifiLib.id);
    expect(scanScifiRun.booksAdded).toBe(2);

    // Verify books scoped by libraryId
    const litrpgBooks = (
      await (await ctx.app.request(`/api/books?libraryId=${litrpgLib.id}`, { headers: authHeaders })).json()
    ) as { total: number; items: Array<{ id: string; title: string; author: string; series: string | null; libraryId: string }> };
    expect(litrpgBooks.total).toBe(2);
    expect(litrpgBooks.items.every((b) => b.libraryId === litrpgLib.id)).toBe(true);
    const carlBook = litrpgBooks.items.find((b) => b.title === 'Carl');
    expect(carlBook?.author).toBe('Matt Dinniman');
    expect(carlBook?.series).toBe('Carl Series');

    const scifiBooks = (
      await (await ctx.app.request(`/api/books?libraryId=${scifiLib.id}`, { headers: authHeaders })).json()
    ) as { total: number; items: Array<{ id: string; title: string; author: string; libraryId: string }> };
    expect(scifiBooks.total).toBe(2);
    expect(scifiBooks.items.map((b) => b.title).sort()).toEqual(['Dune', 'Starlight Station']);

    // Verify Series & Authors browse endpoints respect libraryId
    const litrpgSeries = (
      await (await ctx.app.request(`/api/series?libraryId=${litrpgLib.id}`, { headers: authHeaders })).json()
    ) as { items: Array<{ name: string }> };
    expect(litrpgSeries.items.map((s) => s.name)).toEqual(['Carl Series']);

    const scifiSeries = (
      await (await ctx.app.request(`/api/series?libraryId=${scifiLib.id}`, { headers: authHeaders })).json()
    ) as { items: Array<{ name: string }> };
    expect(scifiSeries.items).toEqual([]);

    // Shared Author should show 1 book in litrpg and 1 book in scifi
    const litrpgAuthors = (
      await (await ctx.app.request(`/api/authors?libraryId=${litrpgLib.id}`, { headers: authHeaders })).json()
    ) as { items: Array<{ id: string; name: string; bookCount: number }> };
    const sharedAuthorInLitrpg = litrpgAuthors.items.find((a) => a.name === 'Shared Author');
    expect(sharedAuthorInLitrpg?.bookCount).toBe(1);

    const sharedAuthorDetailScifi = (
      await (
        await ctx.app.request(
          `/api/authors/${sharedAuthorInLitrpg!.id}?libraryId=${scifiLib.id}`,
          { headers: authHeaders }
        )
      ).json()
    ) as { bookCount: number; books: Array<{ title: string }> };
    expect(sharedAuthorDetailScifi.bookCount).toBe(1);
    expect(sharedAuthorDetailScifi.books[0]!.title).toBe('Starlight Station');

    // Verify streaming, book detail fullPath, and sidecar write work for the book in extra-scifi folder!
    const duneBook = scifiBooks.items.find((b) => b.title === 'Dune')!;
    const duneDetailRes = await ctx.app.request(`/api/books/${duneBook.id}`, { headers: authHeaders });
    expect(duneDetailRes.status).toBe(200);
    const duneDetail = (await duneDetailRes.json()) as {
      tracks: Array<{ id: string; fullPath: string; streamUrl: string }>;
    };
    expect(duneDetail.tracks[0]!.fullPath).toBe(join(scifiExtraDir, 'Frank Herbert/Dune/01.mp3'));

    const duneFilesRes = await ctx.app.request(`/api/books/${duneBook.id}/files`, {
      headers: authHeaders,
    });
    expect(duneFilesRes.status).toBe(200);
    const duneFiles = (await duneFilesRes.json()) as {
      libraryFiles: Array<{ fullPath: string }>;
    };
    expect(duneFiles.libraryFiles[0]!.fullPath).toBe(join(scifiExtraDir, 'Frank Herbert/Dune/01.mp3'));

    const streamRes = await ctx.app.request(duneDetail.tracks[0]!.streamUrl, {
      headers: { ...authHeaders, Range: 'bytes=0-127' },
    });
    expect(streamRes.status).toBe(206);

    const patchBookRes = await ctx.app.request(`/api/books/${duneBook.id}`, {
      method: 'PATCH',
      headers: jsonHeaders,
      body: JSON.stringify({ publisher: 'Chilton Books', writeSidecar: true }),
    });
    expect(patchBookRes.status).toBe(200);
    expect(existsSync(join(scifiExtraDir, 'Frank Herbert', 'Dune', 'metadata.json'))).toBe(true);

    // Move Dune from scifiExtraDir -> scifiDir (same library, different folder) -> fingerprint preserves book ID!
    mkdirSync(join(scifiDir, 'Frank Herbert'), { recursive: true });
    renameSync(
      join(scifiExtraDir, 'Frank Herbert', 'Dune'),
      join(scifiDir, 'Frank Herbert', 'Dune')
    );

    const moveScanRes = await ctx.app.request(`/api/libraries/${scifiLib.id}/scan?force=true`, {
      method: 'POST',
      headers: authHeaders,
    });
    expect(moveScanRes.status).toBe(200);
    const moveRun = (await moveScanRes.json()) as { tracksMoved: number; booksAdded: number };
    expect(moveRun.tracksMoved).toBe(1);
    expect(moveRun.booksAdded).toBe(0);

    const movedDuneDetail = (
      await (await ctx.app.request(`/api/books/${duneBook.id}`, { headers: authHeaders })).json()
    ) as { id: string; tracks: Array<{ fullPath: string }> };
    expect(movedDuneDetail.id).toBe(duneBook.id);
    expect(movedDuneDetail.tracks[0]!.fullPath).toBe(join(scifiDir, 'Frank Herbert/Dune/01.mp3'));

    // Edit scifi library to remove scifiExtraDir while keeping scifiDir -> Dune stays intact!
    const scifiMainFolder = scifiLib.folders.find((f) => f.fullPath === scifiDir)!;
    const editScifiRes = await ctx.app.request(`/api/libraries/${scifiLib.id}`, {
      method: 'PATCH',
      headers: jsonHeaders,
      body: JSON.stringify({
        name: 'Sci-Fi',
        icon: 'sparkles',
        folders: [{ id: scifiMainFolder.id, fullPath: scifiMainFolder.fullPath }],
      }),
    });
    expect(editScifiRes.status).toBe(200);
    const editedScifi = (await editScifiRes.json()) as {
      name: string;
      icon: string;
      bookCount: number;
      folders: Array<{ id: string }>;
    };
    expect(editedScifi.name).toBe('Sci-Fi');
    expect(editedScifi.icon).toBe('sparkles');
    expect(editedScifi.folders.length).toBe(1);
    expect(editedScifi.bookCount).toBe(2);

    // Missing & Prune scoped to libraryId: delete one litrpg book from disk and scan litrpg
    rmSync(join(litrpgDir, 'Matt Dinniman'), { recursive: true, force: true });
    await ctx.app.request(`/api/libraries/${litrpgLib.id}/scan`, {
      method: 'POST',
      headers: authHeaders,
    });

    const litrpgMissing = (
      await (
        await ctx.app.request(`/api/admin/library/missing?libraryId=${litrpgLib.id}`, {
          headers: authHeaders,
        })
      ).json()
    ) as { total: number };
    expect(litrpgMissing.total).toBe(1);

    const scifiMissing = (
      await (
        await ctx.app.request(`/api/admin/library/missing?libraryId=${scifiLib.id}`, {
          headers: authHeaders,
        })
      ).json()
    ) as { total: number };
    expect(scifiMissing.total).toBe(0);

    // Delete litrpg library -> removes its DB entries without deleting files on disk or touching Sci-Fi
    const delLitrpgRes = await ctx.app.request(`/api/libraries/${litrpgLib.id}`, {
      method: 'DELETE',
      headers: authHeaders,
    });
    expect(delLitrpgRes.status).toBe(200);
    expect(existsSync(join(litrpgDir, 'Shared Author', 'Book One', '01.mp3'))).toBe(true);

    const remainingBooks = (
      await (await ctx.app.request('/api/books', { headers: authHeaders })).json()
    ) as { total: number };
    expect(remainingBooks.total).toBe(2);
  });

  it('respects per-library metadataPrecedence (audio_first vs sidecar_first) across scans and incremental re-scans', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };
    const jsonHeaders = { ...authHeaders, 'Content-Type': 'application/json' };

    const litrpgDir = join(ctx.rootDir, 'lib-litrpg');
    const bookDir = join(litrpgDir, 'Broken Universe', 'Broken Universe 01 Homecoming');
    mkdirSync(bookDir, { recursive: true });

    await createM4bWithChaptersAndCover(
      join(bookDir, 'Homecoming (Broken Universe #1) - D.K. Landtroop.m4b'),
      ctx.rootDir,
      {
        title: 'Homecoming',
        artist: 'D.K. Landtroop',
        chapters: [{ title: 'Chapter 1', startMs: 0, endMs: 1200 }],
        includeCover: false,
      }
    );

    // Simulate ABS-generated metadata.json where parent Series folder was parsed as author
    writeFileSync(
      join(bookDir, 'metadata.json'),
      JSON.stringify({
        title: 'Broken Universe 01 Homecoming',
        subtitle: 'Broken Universe, Book 1',
        authors: ['Broken Universe'],
        narrators: ['Rylee Kuberra', 'Boise Blue'],
        series: ['Broken Universe #1'],
        asin: 'B0FPMQCC7J',
        description: 'From sidecar description',
      }),
      'utf8'
    );

    // 1. Create library with default precedence (sidecar_first)
    const createRes = await ctx.app.request('/api/libraries', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        name: 'litrpg',
        icon: 'sword',
        folders: [{ fullPath: litrpgDir }],
      }),
    });
    expect(createRes.status).toBe(201);
    const lib = (await createRes.json()) as { id: string; metadataPrecedence: string };
    expect(lib.metadataPrecedence).toBe('sidecar_first');

    await ctx.app.request(`/api/libraries/${lib.id}/scan`, {
      method: 'POST',
      headers: authHeaders,
    });

    const firstBooks = (
      await (await ctx.app.request(`/api/books?libraryId=${lib.id}`, { headers: authHeaders })).json()
    ) as {
      items: Array<{
        id: string;
        title: string;
        author: string | null;
        asin: string | null;
        description: string | null;
        series: string | null;
        seriesIndex: string | null;
      }>;
    };
    expect(firstBooks.items.length).toBe(1);
    expect(firstBooks.items[0]!.title).toBe('Broken Universe 01 Homecoming');
    expect(firstBooks.items[0]!.author).toBe('Broken Universe');

    // 2. Switch library to audio_first and re-scan existing books via batch rescan
    const patchRes = await ctx.app.request(`/api/libraries/${lib.id}`, {
      method: 'PATCH',
      headers: jsonHeaders,
      body: JSON.stringify({ metadataPrecedence: 'audio_first' }),
    });
    expect(patchRes.status).toBe(200);
    const updatedLib = (await patchRes.json()) as { metadataPrecedence: string };
    expect(updatedLib.metadataPrecedence).toBe('audio_first');

    const batchRescanRes = await ctx.app.request('/api/books/batch/rescan', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ bookIds: firstBooks.items.map((b) => b.id), rescanMetadata: true }),
    });
    expect(batchRescanRes.status).toBe(202);
    const batchRescanJob = (await batchRescanRes.json()) as { jobId: string };
    const finishedBatchRescan = await ctx.deps.batchJobs.waitForJob(batchRescanJob.jobId);
    expect(finishedBatchRescan?.status).toBe('completed');

    const audioFirstBooks = (
      await (await ctx.app.request(`/api/books?libraryId=${lib.id}`, { headers: authHeaders })).json()
    ) as {
      items: Array<{
        id: string;
        title: string;
        author: string | null;
        narrator: string | null;
        asin: string | null;
        description: string | null;
        series: string | null;
        seriesIndex: string | null;
      }>;
    };
    expect(audioFirstBooks.items[0]!.title).toBe('Homecoming');
    expect(audioFirstBooks.items[0]!.author).toBe('D.K. Landtroop');
    // Sidecar still fills in fields absent from the audio file
    expect(audioFirstBooks.items[0]!.narrator).toBe('Rylee Kuberra, Boise Blue');
    expect(audioFirstBooks.items[0]!.series).toBe('Broken Universe');
    expect(audioFirstBooks.items[0]!.seriesIndex).toBe('1');
    expect(audioFirstBooks.items[0]!.asin).toBe('B0FPMQCC7J');
    expect(audioFirstBooks.items[0]!.description).toBe('From sidecar description');

    // 3. Subsequent incremental scan (files unchanged -> tracks skipped) must NOT revert to stale sidecar
    await ctx.app.request(`/api/libraries/${lib.id}/scan`, {
      method: 'POST',
      headers: authHeaders,
    });

    const afterIncremental = (
      await (await ctx.app.request(`/api/books?libraryId=${lib.id}`, { headers: authHeaders })).json()
    ) as {
      items: Array<{ title: string; author: string | null }>;
    };
    expect(afterIncremental.items[0]!.title).toBe('Homecoming');
    expect(afterIncremental.items[0]!.author).toBe('D.K. Landtroop');
  });

  it('stores, normalizes, validates, and admin-scopes library folder clientPath defaults', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const regular = await registerUser(ctx.app, 'reader');

    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };
    const userHeaders = {
      Authorization: `Bearer ${regular.body.accessToken}`,
    };

    const dirA = join(ctx.audiobooksDir, 'win-drive');
    const dirB = join(ctx.audiobooksDir, 'unc-share');
    mkdirSync(dirA, { recursive: true });
    mkdirSync(dirB, { recursive: true });

    // Reject incomplete UNC path or invalid quotes/control chars
    const badUncRes = await ctx.app.request('/api/libraries', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        name: 'Bad UNC',
        icon: 'folder',
        folders: [{ fullPath: dirA, clientPath: '\\\\NAS' }],
      }),
    });
    expect(badUncRes.status).toBe(400);

    const badQuoteRes = await ctx.app.request('/api/libraries', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        name: 'Bad Quote',
        icon: 'folder',
        folders: [{ fullPath: dirA, clientPath: 'Z:\\Audio"books' }],
      }),
    });
    expect(badQuoteRes.status).toBe(400);

    // Create library with normalized Windows drive & UNC client paths
    const createRes = await ctx.app.request('/api/libraries', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        name: 'Client Mapped',
        icon: 'headphones',
        folders: [
          { fullPath: dirA, clientPath: '  z:/Audiobooks/SciFi///  ' },
          { fullPath: dirB, clientPath: '//NAS/Media/Audiobooks\\' },
        ],
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      id: string;
      folders: Array<{ id: string; fullPath: string; clientPath: string | null }>;
    };
    const folderA = created.folders.find((f) => f.fullPath === dirA)!;
    const folderB = created.folders.find((f) => f.fullPath === dirB)!;
    expect(folderA.clientPath).toBe('Z:\\Audiobooks\\SciFi');
    expect(folderB.clientPath).toBe('\\\\NAS\\Media\\Audiobooks');

    // Admin sees clientPath in GET /api/libraries and GET /api/libraries/:id
    const adminDetail = (await (
      await ctx.app.request(`/api/libraries/${created.id}`, { headers: adminHeaders })
    ).json()) as {
      folders: Array<{ id: string; fullPath: string; clientPath: string | null }>;
    };
    expect(adminDetail.folders.find((f) => f.id === folderA.id)?.clientPath).toBe(
      'Z:\\Audiobooks\\SciFi'
    );
    expect(adminDetail.folders.find((f) => f.id === folderB.id)?.clientPath).toBe(
      '\\\\NAS\\Media\\Audiobooks'
    );

    // Regular user gets clientPath redacted to null
    const userDetail = (await (
      await ctx.app.request(`/api/libraries/${created.id}`, { headers: userHeaders })
    ).json()) as {
      folders: Array<{ id: string; clientPath: string | null }>;
    };
    expect(userDetail.folders.every((f) => f.clientPath === null)).toBe(true);

    const userList = (await (
      await ctx.app.request('/api/libraries', { headers: userHeaders })
    ).json()) as {
      items: Array<{ id: string; folders: Array<{ clientPath: string | null }> }>;
    };
    const listedForUser = userList.items.find((l) => l.id === created.id)!;
    expect(listedForUser.folders.every((f) => f.clientPath === null)).toBe(true);

    // PATCH omitting clientPath preserves existing value; empty string / null clears it; drive root preserved
    const patchRes = await ctx.app.request(`/api/libraries/${created.id}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({
        folders: [
          { id: folderA.id, fullPath: dirA, clientPath: 'y:' },
          { id: folderB.id, fullPath: dirB },
        ],
      }),
    });
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as {
      folders: Array<{ id: string; clientPath: string | null }>;
    };
    expect(patched.folders.find((f) => f.id === folderA.id)?.clientPath).toBe('Y:\\');
    expect(patched.folders.find((f) => f.id === folderB.id)?.clientPath).toBe(
      '\\\\NAS\\Media\\Audiobooks'
    );

    const clearRes = await ctx.app.request(`/api/libraries/${created.id}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({
        folders: [
          { id: folderA.id, fullPath: dirA, clientPath: '   ' },
          { id: folderB.id, fullPath: dirB, clientPath: null },
        ],
      }),
    });
    expect(clearRes.status).toBe(200);
    const cleared = (await clearRes.json()) as {
      folders: Array<{ clientPath: string | null }>;
    };
    expect(cleared.folders.every((f) => f.clientPath === null)).toBe(true);
  });

  it('respects per-library usePathFallback across scans, metadata re-scans, and single-book rescans', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };
    const jsonHeaders = { ...authHeaders, 'Content-Type': 'application/json' };

    const libDir = join(ctx.rootDir, 'lib-path-fallback');
    const book1Dir = join(
      libDir,
      'Author Name',
      'Broken Universe',
      '01 - Homecoming {Ray Porter} (2024) [B012345678] (Abridged)'
    );
    const book2FolderName = 'Untagged Folder (2023) [B087654321]';
    const book2Dir = join(libDir, 'Another Author', book2FolderName);

    // Book 1 has only a series-placeholder title tag ("Broken Universe 01")
    await createMp3Fixture(join(book1Dir, '01.mp3'), {
      durationSec: 1.2,
      frequency: 440,
      title: 'Broken Universe 01',
    });
    // Book 2 has no embedded tags at all
    await createMp3Fixture(join(book2Dir, '01.mp3'), {
      durationSec: 1.2,
      frequency: 520,
    });

    // 1. New libraries default to usePathFallback = true
    const createRes = await ctx.app.request('/api/libraries', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        name: 'Fallback Test',
        icon: 'book',
        folders: [{ fullPath: libDir }],
      }),
    });
    expect(createRes.status).toBe(201);
    const lib = (await createRes.json()) as { id: string; usePathFallback: boolean };
    expect(lib.usePathFallback).toBe(true);

    const scan1Res = await ctx.app.request(`/api/libraries/${lib.id}/scan`, {
      method: 'POST',
      headers: authHeaders,
    });
    expect(scan1Res.status).toBe(200);

    type BookRow = {
      id: string;
      title: string;
      author: string | null;
      narrator: string | null;
      series: string | null;
      seriesIndex: string | null;
      publishedYear: number | null;
      asin: string | null;
      abridged: boolean;
    };

    const fetchBooks = async (): Promise<BookRow[]> => {
      const res = await ctx.app.request(`/api/books?libraryId=${lib.id}`, { headers: authHeaders });
      expect(res.status).toBe(200);
      return ((await res.json()) as { items: BookRow[] }).items;
    };

    const initialBooks = await fetchBooks();
    expect(initialBooks.length).toBe(2);
    const book1Initial = initialBooks.find((b) => b.asin === 'B012345678')!;
    const book2Initial = initialBooks.find((b) => b.asin === 'B087654321')!;
    expect(book1Initial.title).toBe('Homecoming');
    expect(book1Initial.author).toBe('Author Name');
    expect(book1Initial.narrator).toBe('Ray Porter');
    expect(book1Initial.series).toBe('Broken Universe');
    expect(book1Initial.seriesIndex).toBe('1');
    expect(book1Initial.publishedYear).toBe(2024);
    expect(book1Initial.abridged).toBe(true);
    expect(book2Initial.title).toBe('Untagged Folder');
    expect(book2Initial.author).toBe('Another Author');
    expect(book2Initial.publishedYear).toBe(2023);

    // 2. Disable usePathFallback and re-scan metadata (sidecar_first)
    const patchOffRes = await ctx.app.request(`/api/libraries/${lib.id}`, {
      method: 'PATCH',
      headers: jsonHeaders,
      body: JSON.stringify({ usePathFallback: false }),
    });
    expect(patchOffRes.status).toBe(200);
    const updatedLib = (await patchOffRes.json()) as { usePathFallback: boolean };
    expect(updatedLib.usePathFallback).toBe(false);

    const rescanOffRes = await ctx.app.request('/api/books/batch/rescan', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ bookIds: initialBooks.map((b) => b.id), rescanMetadata: true }),
    });
    expect(rescanOffRes.status).toBe(202);
    const rescanOffJob = (await rescanOffRes.json()) as { jobId: string };
    const finishedOffRescan = await ctx.deps.batchJobs.waitForJob(rescanOffJob.jobId);
    expect(finishedOffRescan?.status).toBe('completed');

    const noFallbackBooks = await fetchBooks();
    const book1NoFallback = noFallbackBooks.find((b) => b.id === book1Initial.id)!;
    const book2NoFallback = noFallbackBooks.find((b) => b.id === book2Initial.id)!;

    // Embedded title preserved verbatim (not overridden by isSeriesPlaceholderTitle) and no path fields inferred
    expect(book1NoFallback.title).toBe('Broken Universe 01');
    expect(book1NoFallback.author).toBeNull();
    expect(book1NoFallback.narrator).toBeNull();
    expect(book1NoFallback.series).toBeNull();
    expect(book1NoFallback.seriesIndex).toBeNull();
    expect(book1NoFallback.publishedYear).toBeNull();
    expect(book1NoFallback.asin).toBeNull();
    expect(book1NoFallback.abridged).toBe(false);

    // Untagged book uses unparsed raw folder name as last-resort title only
    expect(book2NoFallback.title).toBe(book2FolderName);
    expect(book2NoFallback.author).toBeNull();
    expect(book2NoFallback.publishedYear).toBeNull();
    expect(book2NoFallback.asin).toBeNull();

    // Orphaned path-inferred authors, narrators, and series are cleaned up
    const authorsRes = (await (
      await ctx.app.request(`/api/authors?libraryId=${lib.id}`, { headers: authHeaders })
    ).json()) as { items: unknown[] };
    const narratorsRes = (await (
      await ctx.app.request(`/api/narrators?libraryId=${lib.id}`, { headers: authHeaders })
    ).json()) as { items: unknown[] };
    const seriesRes = (await (
      await ctx.app.request(`/api/series?libraryId=${lib.id}`, { headers: authHeaders })
    ).json()) as { items: unknown[] };
    expect(authorsRes.items.length).toBe(0);
    expect(narratorsRes.items.length).toBe(0);
    expect(seriesRes.items.length).toBe(0);

    // 3. Switch to audio_first (still usePathFallback: false) with a partial sidecar on Book 1
    writeFileSync(
      join(book1Dir, 'metadata.json'),
      JSON.stringify({
        title: 'Sidecar Title',
        authors: ['Sidecar Author'],
      }),
      'utf8'
    );
    const patchAudioFirstRes = await ctx.app.request(`/api/libraries/${lib.id}`, {
      method: 'PATCH',
      headers: jsonHeaders,
      body: JSON.stringify({ metadataPrecedence: 'audio_first' }),
    });
    expect(patchAudioFirstRes.status).toBe(200);

    const rescanAudioFirstRes = await ctx.app.request('/api/books/batch/rescan', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ bookIds: initialBooks.map((b) => b.id), rescanMetadata: true }),
    });
    expect(rescanAudioFirstRes.status).toBe(202);
    const rescanAudioFirstJob = (await rescanAudioFirstRes.json()) as { jobId: string };
    const finishedAudioFirstRescan = await ctx.deps.batchJobs.waitForJob(
      rescanAudioFirstJob.jobId
    );
    expect(finishedAudioFirstRescan?.status).toBe('completed');

    const audioFirstBooks = await fetchBooks();
    const book1AudioFirst = audioFirstBooks.find((b) => b.id === book1Initial.id)!;
    const book2AudioFirst = audioFirstBooks.find((b) => b.id === book2Initial.id)!;

    expect(book1AudioFirst.title).toBe('Broken Universe 01');
    expect(book1AudioFirst.author).toBe('Sidecar Author');
    expect(book1AudioFirst.narrator).toBeNull();
    expect(book1AudioFirst.series).toBeNull();
    expect(book1AudioFirst.seriesIndex).toBeNull();
    expect(book1AudioFirst.publishedYear).toBeNull();
    expect(book1AudioFirst.asin).toBeNull();
    expect(book1AudioFirst.abridged).toBe(false);

    expect(book2AudioFirst.title).toBe(book2FolderName);
    expect(book2AudioFirst.author).toBeNull();
    expect(book2AudioFirst.publishedYear).toBeNull();
    expect(book2AudioFirst.asin).toBeNull();

    // 4. Single-book rescan (via /api/books/batch/rescan -> scanner.rescanBook) also respects usePathFallback: false
    const singleRescanRes = await ctx.app.request('/api/books/batch/rescan', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ bookIds: [book1Initial.id], rescanMetadata: true }),
    });
    expect(singleRescanRes.status).toBe(202);
    const rescanJob = (await singleRescanRes.json()) as { jobId: string };
    const finishedRescan = await ctx.deps.batchJobs.waitForJob(rescanJob.jobId);
    expect(finishedRescan?.status).toBe('completed');
    expect(finishedRescan?.succeededCount).toBe(1);

    const afterSingleRescan = (await (
      await ctx.app.request(`/api/books/${book1Initial.id}`, { headers: authHeaders })
    ).json()) as BookRow;
    expect(afterSingleRescan.title).toBe('Broken Universe 01');
    expect(afterSingleRescan.author).toBe('Sidecar Author');
    expect(afterSingleRescan.narrator).toBeNull();
    expect(afterSingleRescan.series).toBeNull();
    expect(afterSingleRescan.asin).toBeNull();
  });

  it('defaults showSubtitleUnderTitle to false and supports create/update persistence', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };
    const jsonHeaders = { ...authHeaders, 'Content-Type': 'application/json' };

    // Auto-created default library has showSubtitleUnderTitle = false
    const listInitRes = await ctx.app.request('/api/libraries', { headers: authHeaders });
    expect(listInitRes.status).toBe(200);
    const listInitBody = (await listInitRes.json()) as {
      items: Array<{ id: string; showSubtitleUnderTitle: boolean }>;
    };
    expect(listInitBody.items[0]!.showSubtitleUnderTitle).toBe(false);

    const dirA = join(ctx.audiobooksDir, 'sub-default');
    const dirB = join(ctx.audiobooksDir, 'sub-enabled');
    mkdirSync(dirA, { recursive: true });
    mkdirSync(dirB, { recursive: true });

    // POST without showSubtitleUnderTitle defaults to false
    const createDefaultRes = await ctx.app.request('/api/libraries', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        name: 'Default Subtitle Off',
        icon: 'book',
        folders: [{ fullPath: dirA }],
      }),
    });
    expect(createDefaultRes.status).toBe(201);
    const libDefault = (await createDefaultRes.json()) as {
      id: string;
      showSubtitleUnderTitle: boolean;
    };
    expect(libDefault.showSubtitleUnderTitle).toBe(false);

    // POST with showSubtitleUnderTitle: true persists true
    const createEnabledRes = await ctx.app.request('/api/libraries', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        name: 'Subtitle On',
        icon: 'sparkles',
        showSubtitleUnderTitle: true,
        folders: [{ fullPath: dirB }],
      }),
    });
    expect(createEnabledRes.status).toBe(201);
    const libEnabled = (await createEnabledRes.json()) as {
      id: string;
      showSubtitleUnderTitle: boolean;
    };
    expect(libEnabled.showSubtitleUnderTitle).toBe(true);

    // Verify GET /api/libraries/:id and GET /api/libraries return persisted value
    const getEnabledRes = await ctx.app.request(`/api/libraries/${libEnabled.id}`, {
      headers: authHeaders,
    });
    expect(getEnabledRes.status).toBe(200);
    expect(
      ((await getEnabledRes.json()) as { showSubtitleUnderTitle: boolean }).showSubtitleUnderTitle
    ).toBe(true);

    const listAllRes = await ctx.app.request('/api/libraries', { headers: authHeaders });
    const listAllBody = (await listAllRes.json()) as {
      items: Array<{ id: string; showSubtitleUnderTitle: boolean }>;
    };
    expect(listAllBody.items.find((l) => l.id === libEnabled.id)?.showSubtitleUnderTitle).toBe(
      true
    );

    // PATCH omitting showSubtitleUnderTitle preserves existing value
    const patchRenameRes = await ctx.app.request(`/api/libraries/${libEnabled.id}`, {
      method: 'PATCH',
      headers: jsonHeaders,
      body: JSON.stringify({ name: 'Subtitle Still On' }),
    });
    expect(patchRenameRes.status).toBe(200);
    expect(
      ((await patchRenameRes.json()) as { showSubtitleUnderTitle: boolean }).showSubtitleUnderTitle
    ).toBe(true);

    // PATCH toggling showSubtitleUnderTitle to false and back to true
    const patchOffRes = await ctx.app.request(`/api/libraries/${libEnabled.id}`, {
      method: 'PATCH',
      headers: jsonHeaders,
      body: JSON.stringify({ showSubtitleUnderTitle: false }),
    });
    expect(patchOffRes.status).toBe(200);
    expect(
      ((await patchOffRes.json()) as { showSubtitleUnderTitle: boolean }).showSubtitleUnderTitle
    ).toBe(false);

    const patchOnRes = await ctx.app.request(`/api/libraries/${libEnabled.id}`, {
      method: 'PATCH',
      headers: jsonHeaders,
      body: JSON.stringify({ showSubtitleUnderTitle: true }),
    });
    expect(patchOnRes.status).toBe(200);
    expect(
      ((await patchOnRes.json()) as { showSubtitleUnderTitle: boolean }).showSubtitleUnderTitle
    ).toBe(true);
  });
});
