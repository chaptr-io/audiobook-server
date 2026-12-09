import { afterEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { bookmarks, books, chapters, listeningSessions, progress, tracks } from '../src/db/schema';
import {
  ensureAncestorDirCasing,
  executeSingleBookMove,
  movePathSafe,
} from '../src/services/organizer';
import { createM4bWithChaptersAndCover, createMp3Fixture } from './helpers/fixtures';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

describe('File System Organizer', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('enforces admin-only access and persists/validates per-library organization schemas', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const regular = await registerUser(ctx.app, 'listener');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };
    const userHeaders = {
      Authorization: `Bearer ${regular.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const libsRes = await ctx.app.request('/api/libraries', { headers: adminHeaders });
    const libsBody = (await libsRes.json()) as {
      items: Array<{
        id: string;
        organization: {
          seriesFolderTemplate: string;
          singleFileTemplate: string;
          multiFileTemplate: string;
          bookNumberPadding: string;
        };
      }>;
    };
    const libId = libsBody.items[0]!.id;
    expect(libsBody.items[0]!.organization.seriesFolderTemplate).toBe(
      '{author}/{series}/[{series} {book_number}][ - {distinct_title}]'
    );
    expect(libsBody.items[0]!.organization.singleFileTemplate).toBe('{parent_folder}');
    expect(libsBody.items[0]!.organization.multiFileTemplate).toBe(
      '{parent_folder} - Part {track_number}'
    );
    expect(libsBody.items[0]!.organization.bookNumberPadding).toBe('auto');

    // Non-admin denied preview & execute
    const previewDenied = await ctx.app.request('/api/organize/preview', {
      method: 'POST',
      headers: userHeaders,
      body: JSON.stringify({ scope: 'library', libraryId: libId }),
    });
    expect(previewDenied.status).toBe(403);

    const execDenied = await ctx.app.request('/api/organize/execute', {
      method: 'POST',
      headers: userHeaders,
      body: JSON.stringify({ scope: 'library', libraryId: libId }),
    });
    expect(execDenied.status).toBe(403);

    // Reject invalid template on PATCH /api/libraries/:id
    const badPatch = await ctx.app.request(`/api/libraries/${libId}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({
        organization: { seriesFolderTemplate: '{author}/{nonexistent_token}' },
      }),
    });
    expect(badPatch.status).toBe(400);

    // Reject multi-file template missing {track_number}
    const badMulti = await ctx.app.request(`/api/libraries/${libId}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({
        organization: { multiFileTemplate: '{folder_name}' },
      }),
    });
    expect(badMulti.status).toBe(400);

    // Persist valid custom per-library schema
    const goodPatch = await ctx.app.request(`/api/libraries/${libId}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({
        organization: {
          seriesFolderTemplate: '{author}/{series}/{series}[ {book_number}]',
          bookNumberPadding: '3',
        },
      }),
    });
    expect(goodPatch.status).toBe(200);
    const updatedLib = (await goodPatch.json()) as {
      organization: {
        seriesFolderTemplate: string;
        bookNumberPadding: string;
        singleFileTemplate: string;
      };
    };
    expect(updatedLib.organization.seriesFolderTemplate).toBe(
      '{author}/{series}/{series}[ {book_number}]'
    );
    expect(updatedLib.organization.bookNumberPadding).toBe('3');
    expect(updatedLib.organization.singleFileTemplate).toBe('{parent_folder}');
  });

  it('organizes an entire library with auto-padding, multi-author series grouping, multi-file flattening, standalone promotion, empty-dir cleanup, and zero-diff rescan', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };
    const jsonHeaders = { ...authHeaders, 'Content-Type': 'application/json' };

    // 1. Scattered series books with mixed authors (2 by Brandon Sanderson, 1 by Guest Author -> grouped under Brandon Sanderson)
    const messyBook1 = join(ctx.audiobooksDir, 'incoming', 'mistborn_raw_1', 'raw_01.m4b');
    await createM4bWithChaptersAndCover(messyBook1, ctx.rootDir, {
      title: 'The Final Empire',
      artist: 'Brandon Sanderson',
      chapters: [
        { title: 'Prologue', startMs: 0, endMs: 1000 },
        { title: 'Chapter 1', startMs: 1000, endMs: 2000 },
      ],
      includeCover: true,
    });
    writeFileSync(
      join(ctx.audiobooksDir, 'incoming', 'mistborn_raw_1', 'metadata.json'),
      JSON.stringify({
        title: 'The Final Empire',
        author: 'Brandon Sanderson',
        series: 'Mistborn',
        seriesIndex: '1',
      })
    );

    // Decimal novella (Book 1.5) in multi-file CD1/CD2 layout
    await createMp3Fixture(join(ctx.audiobooksDir, 'unsorted', 'eleventh_metal', 'CD1', 'a.mp3'), {
      title: 'Part A',
      album: 'The Eleventh Metal',
      artist: 'Brandon Sanderson',
      track: '1/2',
    });
    await createMp3Fixture(join(ctx.audiobooksDir, 'unsorted', 'eleventh_metal', 'CD2', 'b.mp3'), {
      title: 'Part B',
      album: 'The Eleventh Metal',
      artist: 'Brandon Sanderson',
      track: '2/2',
    });
    writeFileSync(
      join(ctx.audiobooksDir, 'unsorted', 'eleventh_metal', 'metadata.json'),
      JSON.stringify({
        title: 'The Eleventh Metal',
        author: 'Brandon Sanderson',
        series: 'Mistborn',
        seriesIndex: '1.5',
      })
    );

    // Book 2 by a different primary author in the same series (should group under Brandon Sanderson)
    const messyBook2 = join(ctx.audiobooksDir, 'other_author_drop', 'book2', 'audio.m4b');
    await createM4bWithChaptersAndCover(messyBook2, ctx.rootDir, {
      title: 'The Well of Ascension',
      artist: 'Co Author',
      chapters: [{ title: 'Chapter 1', startMs: 0, endMs: 2000 }],
      includeCover: false,
    });
    writeFileSync(
      join(ctx.audiobooksDir, 'other_author_drop', 'book2', 'metadata.json'),
      JSON.stringify({
        title: 'The Well of Ascension',
        author: 'Co Author, Brandon Sanderson',
        series: 'Mistborn',
        seriesIndex: '2',
      })
    );

    // 2. Standalone loose single-file .m4b in library root with sidecars
    const looseM4b = join(ctx.audiobooksDir, 'HailMary_raw.m4b');
    await createM4bWithChaptersAndCover(looseM4b, ctx.rootDir, {
      title: 'Project Hail Mary',
      artist: 'Andy Weir',
      chapters: [{ title: 'Chapter 1', startMs: 0, endMs: 2000 }],
      includeCover: false,
    });
    writeFileSync(
      join(ctx.audiobooksDir, 'HailMary_raw.metadata.json'),
      JSON.stringify({ title: 'Project Hail Mary', author: 'Andy Weir' })
    );
    writeFileSync(
      join(ctx.audiobooksDir, 'HailMary_raw.jpg'),
      Buffer.from([0xff, 0xd8, 0xff, 0xd9])
    );

    // Initial scan
    const libsRes = await ctx.app.request('/api/libraries', { headers: authHeaders });
    const libId = ((await libsRes.json()) as { items: Array<{ id: string }> }).items[0]!.id;

    const scan1 = await ctx.app.request(`/api/libraries/${libId}/scan`, {
      method: 'POST',
      headers: authHeaders,
    });
    expect(scan1.status).toBe(200);

    // Save listening progress & bookmark on Book 1 to verify preservation
    const booksRes = await ctx.app.request(`/api/books?libraryId=${libId}`, {
      headers: authHeaders,
    });
    const booksList = ((await booksRes.json()) as { items: Array<{ id: string; title: string }> })
      .items;
    expect(booksList.length).toBe(4);

    const book1 = booksList.find((b) => b.title === 'The Final Empire')!;
    const detailBefore = (await (
      await ctx.app.request(`/api/books/${book1.id}`, { headers: authHeaders })
    ).json()) as { tracks: Array<{ id: string }>; chapters: Array<{ id: string }> };
    const book1TrackId = detailBefore.tracks[0]!.id;

    await ctx.app.request(`/api/books/${book1.id}/progress`, {
      method: 'PUT',
      headers: jsonHeaders,
      body: JSON.stringify({
        trackId: book1TrackId,
        positionSec: 1.25,
        isFinished: false,
        clientUpdatedAt: new Date().toISOString(),
      }),
    });
    await ctx.app.request(`/api/books/${book1.id}/bookmarks`, {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        trackId: book1TrackId,
        positionSec: 0.75,
        timeSec: 0.75,
        title: 'Great intro',
      }),
    });

    // Dry-run preview
    const previewRes = await ctx.app.request('/api/organize/preview', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ scope: 'library', libraryId: libId }),
    });
    expect(previewRes.status).toBe(200);
    const preview = (await previewRes.json()) as {
      totalBooks: number;
      willMoveCount: number;
      conflictCount: number;
      unchangedCount: number;
      items: Array<{
        title: string;
        status: string;
        targetRelativePath: string;
        tracks: Array<{ targetFilename: string }>;
      }>;
    };
    expect(preview.totalBooks).toBe(4);
    expect(preview.willMoveCount).toBe(4);
    expect(preview.conflictCount).toBe(0);

    const pBook1 = preview.items.find((i) => i.title === 'The Final Empire')!;
    expect(pBook1.targetRelativePath).toBe(
      'Brandon Sanderson/Mistborn/Mistborn 01 - The Final Empire'
    );
    expect(pBook1.tracks[0]!.targetFilename).toBe('Mistborn 01 - The Final Empire.m4b');

    const pNovella = preview.items.find((i) => i.title === 'The Eleventh Metal')!;
    expect(pNovella.targetRelativePath).toBe(
      'Brandon Sanderson/Mistborn/Mistborn 01.5 - The Eleventh Metal'
    );
    expect(pNovella.tracks.map((t) => t.targetFilename)).toEqual([
      'Mistborn 01.5 - The Eleventh Metal - Part 01.mp3',
      'Mistborn 01.5 - The Eleventh Metal - Part 02.mp3',
    ]);

    const pBook2 = preview.items.find((i) => i.title === 'The Well of Ascension')!;
    expect(pBook2.targetRelativePath).toBe(
      'Brandon Sanderson/Mistborn/Mistborn 02 - The Well of Ascension'
    );

    const pStandalone = preview.items.find((i) => i.title === 'Project Hail Mary')!;
    expect(pStandalone.targetRelativePath).toBe('Andy Weir/Project Hail Mary');
    expect(pStandalone.tracks[0]!.targetFilename).toBe('Project Hail Mary.m4b');

    // Execute organization
    const execRes = await ctx.app.request('/api/organize/execute', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ scope: 'library', libraryId: libId }),
    });
    expect(execRes.status).toBe(202);
    const job = (await execRes.json()) as { jobId: string; kind: string };
    expect(job.kind).toBe('organize');

    const finalJob = await ctx.deps.batchJobs.waitForJob(job.jobId);
    expect(finalJob?.status).toBe('completed');
    expect(finalJob?.succeededCount).toBe(4);
    expect(finalJob?.failedCount).toBe(0);

    // Verify files on disk
    expect(
      existsSync(
        join(
          ctx.audiobooksDir,
          'Brandon Sanderson',
          'Mistborn',
          'Mistborn 01 - The Final Empire',
          'Mistborn 01 - The Final Empire.m4b'
        )
      )
    ).toBe(true);
    expect(
      existsSync(
        join(
          ctx.audiobooksDir,
          'Brandon Sanderson',
          'Mistborn',
          'Mistborn 01 - The Final Empire',
          'metadata.json'
        )
      )
    ).toBe(true);

    // Multi-file flattened and CD1/CD2 empty folders cleaned up
    const novellaDir = join(
      ctx.audiobooksDir,
      'Brandon Sanderson',
      'Mistborn',
      'Mistborn 01.5 - The Eleventh Metal'
    );
    expect(existsSync(join(novellaDir, 'Mistborn 01.5 - The Eleventh Metal - Part 01.mp3'))).toBe(
      true
    );
    expect(existsSync(join(novellaDir, 'Mistborn 01.5 - The Eleventh Metal - Part 02.mp3'))).toBe(
      true
    );
    expect(existsSync(join(novellaDir, 'CD1'))).toBe(false);
    expect(existsSync(join(novellaDir, 'CD2'))).toBe(false);

    // Standalone promoted & sidecars normalized
    const standaloneDir = join(ctx.audiobooksDir, 'Andy Weir', 'Project Hail Mary');
    expect(existsSync(join(standaloneDir, 'Project Hail Mary.m4b'))).toBe(true);
    expect(existsSync(join(standaloneDir, 'metadata.json'))).toBe(true);
    expect(existsSync(join(standaloneDir, 'cover.jpg'))).toBe(true);
    expect(existsSync(looseM4b)).toBe(false);

    // Old empty parent folders cleaned up, library root still exists
    expect(existsSync(join(ctx.audiobooksDir, 'incoming'))).toBe(false);
    expect(existsSync(join(ctx.audiobooksDir, 'unsorted'))).toBe(false);
    expect(existsSync(join(ctx.audiobooksDir, 'other_author_drop'))).toBe(false);
    expect(existsSync(ctx.audiobooksDir)).toBe(true);

    // Verify streaming, progress, bookmarks, and chapters immediately work without re-scan
    const streamRes = await ctx.app.request(`/api/tracks/${book1TrackId}/stream`, {
      headers: { ...authHeaders, Range: 'bytes=0-127' },
    });
    expect(streamRes.status).toBe(206);

    const detailAfter = (await (
      await ctx.app.request(`/api/books/${book1.id}`, { headers: authHeaders })
    ).json()) as {
      relativePath: string;
      pathKind: string;
      progress: { positionSec: number; trackId: string } | null;
      bookmarks: Array<{ title: string }>;
      chapters: Array<{ id: string }>;
    };
    expect(detailAfter.relativePath).toBe(
      'Brandon Sanderson/Mistborn/Mistborn 01 - The Final Empire'
    );
    expect(detailAfter.pathKind).toBe('folder');
    expect(detailAfter.progress?.positionSec).toBe(1.25);
    expect(detailAfter.progress?.trackId).toBe(book1TrackId);
    expect(detailAfter.bookmarks.map((b) => b.title)).toEqual(['Great intro']);
    expect(detailAfter.chapters.length).toBe(detailBefore.chapters.length);

    // Verify series commonFolder now resolves to Brandon Sanderson/Mistborn
    const seriesListRes = await ctx.app.request(`/api/series?libraryId=${libId}`, {
      headers: authHeaders,
    });
    const mistbornId = (
      (await seriesListRes.json()) as { items: Array<{ id: string; name: string }> }
    ).items.find((s) => s.name === 'Mistborn')!.id;

    const seriesDetail = (await (
      await ctx.app.request(`/api/series/${mistbornId}?libraryId=${libId}`, {
        headers: authHeaders,
      })
    ).json()) as { commonFolder: { relativePath: string } | null };
    expect(seriesDetail.commonFolder?.relativePath).toBe('Brandon Sanderson/Mistborn');

    // Second preview should report 0 changes / 4 already organized
    const preview2 = (await (
      await ctx.app.request('/api/organize/preview', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ scope: 'library', libraryId: libId }),
      })
    ).json()) as { willMoveCount: number; unchangedCount: number };
    expect(preview2.willMoveCount).toBe(0);
    expect(preview2.unchangedCount).toBe(4);

    // Subsequent incremental scan reports 0 added, 0 updated, 0 missing!
    const scan2Res = await ctx.app.request(`/api/libraries/${libId}/scan`, {
      method: 'POST',
      headers: authHeaders,
    });
    expect(scan2Res.status).toBe(200);
    const scan2 = (await scan2Res.json()) as {
      booksAdded: number;
      booksUpdated: number;
      booksMissing: number;
      tracksScanned: number;
    };
    expect(scan2.booksAdded).toBe(0);
    expect(scan2.booksUpdated).toBe(0);
    expect(scan2.booksMissing).toBe(0);
    expect(scan2.tracksScanned).toBe(0);
  });

  it('supports single-book and series scopes, 3-digit auto-padding for 100+ series, and path swap cycles', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };
    const jsonHeaders = { ...authHeaders, 'Content-Type': 'application/json' };

    // Create a series where max book number is 105 -> auto-padding must use 3 digits (001, 105)!
    // Deliberately put Book 1 at Book 105's destination and Book 105 at Book 1's destination to test cycle swapping!
    const dirA = join(ctx.audiobooksDir, 'Author X', 'Mega Saga', 'Mega Saga 105 - Finale');
    const dirB = join(ctx.audiobooksDir, 'Author X', 'Mega Saga', 'Mega Saga 001 - Beginning');

    await createMp3Fixture(join(dirA, 'wrong1.mp3'), {
      title: 'Beginning',
      album: 'Beginning',
      artist: 'Author X',
    });
    writeFileSync(
      join(dirA, 'metadata.json'),
      JSON.stringify({
        title: 'Beginning',
        author: 'Author X',
        series: 'Mega Saga',
        seriesIndex: '1',
      })
    );

    await createMp3Fixture(join(dirB, 'wrong2.mp3'), {
      title: 'Finale',
      album: 'Finale',
      artist: 'Author X',
    });
    writeFileSync(
      join(dirB, 'metadata.json'),
      JSON.stringify({
        title: 'Finale',
        author: 'Author X',
        series: 'Mega Saga',
        seriesIndex: '105',
      })
    );

    const libsRes = await ctx.app.request('/api/libraries', { headers: authHeaders });
    const libId = ((await libsRes.json()) as { items: Array<{ id: string }> }).items[0]!.id;
    await ctx.app.request(`/api/libraries/${libId}/scan`, { method: 'POST', headers: authHeaders });

    // Even when previewing just ONE book in the series, auto-padding uses 3 digits (001)!
    const allBooks = (
      (await (
        await ctx.app.request(`/api/books?libraryId=${libId}`, { headers: authHeaders })
      ).json()) as {
        items: Array<{ id: string; title: string }>;
      }
    ).items;
    const book1 = allBooks.find((b) => b.title === 'Beginning')!;

    const singlePreview = (await (
      await ctx.app.request('/api/organize/preview', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ scope: 'book', bookId: book1.id }),
      })
    ).json()) as { items: Array<{ targetRelativePath: string; status: string }> };
    // Organizing only Book 1 detects that Book 105 currently occupies Mega Saga 001 - Beginning!
    expect(singlePreview.items[0]!.targetRelativePath).toBe(
      'Author X/Mega Saga/Mega Saga 001 - Beginning'
    );
    expect(singlePreview.items[0]!.status).toBe('conflict');

    // Organizing the whole series resolves the 2-way swap cycle cleanly!
    const seriesList = (
      (await (
        await ctx.app.request(`/api/series?libraryId=${libId}`, { headers: authHeaders })
      ).json()) as {
        items: Array<{ id: string; name: string }>;
      }
    ).items;
    const sagaId = seriesList.find((s) => s.name === 'Mega Saga')!.id;

    const seriesPreview = (await (
      await ctx.app.request('/api/organize/preview', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ scope: 'series', seriesId: sagaId, libraryId: libId }),
      })
    ).json()) as { willMoveCount: number; conflictCount: number };
    expect(seriesPreview.willMoveCount).toBe(2);
    expect(seriesPreview.conflictCount).toBe(0);

    const execRes = await ctx.app.request('/api/organize/execute', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ scope: 'series', seriesId: sagaId, libraryId: libId }),
    });
    expect(execRes.status).toBe(202);
    const job = (await execRes.json()) as { jobId: string };
    const finalJob = await ctx.deps.batchJobs.waitForJob(job.jobId);
    expect(finalJob?.status).toBe('completed');
    expect(finalJob?.succeededCount).toBe(2);

    // Verify swapped metadata & files landed in the right folders!
    const meta1 = JSON.parse(readFileSync(join(dirB, 'metadata.json'), 'utf8')) as {
      title: string;
    };
    const meta105 = JSON.parse(readFileSync(join(dirA, 'metadata.json'), 'utf8')) as {
      title: string;
    };
    expect(meta1.title).toBe('Beginning');
    expect(meta105.title).toBe('Finale');
    expect(existsSync(join(dirB, 'Mega Saga 001 - Beginning.mp3'))).toBe(true);
    expect(existsSync(join(dirA, 'Mega Saga 105 - Finale.mp3'))).toBe(true);
  });

  it('detects collisions (duplicate targets, non-empty unmanaged dir, missing tombstones) and handles case-only renames & nested books safely', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };
    const jsonHeaders = { ...authHeaders, 'Content-Type': 'application/json' };

    // 1. Two duplicate books resolving to the same target -> both flagged conflict
    await createMp3Fixture(join(ctx.audiobooksDir, 'dup1', 'a.mp3'), {
      title: 'Duplicate Tale',
      album: 'Duplicate Tale',
      artist: 'Same Author',
    });
    await createMp3Fixture(join(ctx.audiobooksDir, 'dup2', 'b.mp3'), {
      title: 'Duplicate Tale',
      album: 'Duplicate Tale',
      artist: 'Same Author',
    });

    // 2. Book targeting a non-empty unmanaged directory on disk -> conflict
    await createMp3Fixture(join(ctx.audiobooksDir, 'blocked_src', 'c.mp3'), {
      title: 'Blocked Book',
      album: 'Blocked Book',
      artist: 'Guard Author',
    });
    const unmanagedDir = join(ctx.audiobooksDir, 'Guard Author', 'Blocked Book');
    mkdirSync(unmanagedDir, { recursive: true });
    writeFileSync(join(unmanagedDir, 'unrelated.txt'), 'do not overwrite me');

    // 3. Case-only rename book
    await createMp3Fixture(join(ctx.audiobooksDir, 'case author', 'case book', 'case book.mp3'), {
      title: 'Case Book',
      album: 'Case Book',
      artist: 'Case Author',
    });

    // 4. Nested book inside another book's folder (Book Outer at "MixedRoot", Book Inner at "MixedRoot/InnerBook")
    await createMp3Fixture(join(ctx.audiobooksDir, 'MixedRoot', 'outer.mp3'), {
      title: 'Outer Book',
      album: 'Outer Book',
      artist: 'Nested Author',
    });
    await createMp3Fixture(join(ctx.audiobooksDir, 'MixedRoot', 'InnerBook', 'inner.mp3'), {
      title: 'Inner Book',
      album: 'Inner Book',
      artist: 'Nested Author',
    });

    const libsRes = await ctx.app.request('/api/libraries', { headers: authHeaders });
    const libId = ((await libsRes.json()) as { items: Array<{ id: string }> }).items[0]!.id;
    await ctx.app.request(`/api/libraries/${libId}/scan`, { method: 'POST', headers: authHeaders });

    // Create a soft-deleted missing tombstone occupying "Tomb Author/Tomb Book"
    await createMp3Fixture(join(ctx.audiobooksDir, 'Tomb Author', 'Tomb Book', 't.mp3'), {
      title: 'Tomb Book',
      album: 'Tomb Book',
      artist: 'Tomb Author',
    });
    await ctx.app.request(`/api/libraries/${libId}/scan`, { method: 'POST', headers: authHeaders });
    rmSync(join(ctx.audiobooksDir, 'Tomb Author'), { recursive: true, force: true });
    await ctx.app.request(`/api/libraries/${libId}/scan`, { method: 'POST', headers: authHeaders });

    // Now add a new distinct copy (different audio fingerprint) in another folder targeting that same tombstoned path
    await createMp3Fixture(join(ctx.audiobooksDir, 'tomb_new', 't2.mp3'), {
      title: 'Tomb Book',
      album: 'Tomb Book',
      artist: 'Tomb Author',
      durationSec: 2.5,
      frequency: 660,
    });
    await ctx.app.request(`/api/libraries/${libId}/scan`, { method: 'POST', headers: authHeaders });

    const preview = (await (
      await ctx.app.request('/api/organize/preview', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ scope: 'library', libraryId: libId }),
      })
    ).json()) as {
      conflictCount: number;
      willMoveCount: number;
      items: Array<{ title: string; status: string; reason: string | null; warnings: string[] }>;
    };

    const dupItems = preview.items.filter((i) => i.title === 'Duplicate Tale');
    expect(dupItems.length).toBe(2);
    expect(dupItems.every((i) => i.status === 'conflict')).toBe(true);

    const blockedItem = preview.items.find((i) => i.title === 'Blocked Book')!;
    expect(blockedItem.status).toBe('conflict');
    expect(blockedItem.reason).toContain('not empty');

    const tombItem = preview.items.find((i) => i.title === 'Tomb Book')!;
    expect(tombItem.status).toBe('conflict');
    expect(tombItem.reason).toContain('missing book');

    const caseItem = preview.items.find((i) => i.title === 'Case Book')!;
    expect(caseItem.status).toBe('move');

    const outerItem = preview.items.find((i) => i.title === 'Outer Book')!;
    expect(outerItem.status).toBe('move');
    expect(outerItem.warnings.some((w) => w.includes('nested'))).toBe(true);

    // Execute: movable items succeed without touching conflicted/unmanaged files
    const execRes = await ctx.app.request('/api/organize/execute', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ scope: 'library', libraryId: libId }),
    });
    const job = (await execRes.json()) as { jobId: string };
    const finalJob = await ctx.deps.batchJobs.waitForJob(job.jobId);
    expect(finalJob?.status).toBe('completed');
    expect(finalJob?.failedCount).toBe(0);

    // Unmanaged file untouched
    expect(readFileSync(join(unmanagedDir, 'unrelated.txt'), 'utf8')).toBe('do not overwrite me');

    // Case-only rename succeeded
    expect(existsSync(join(ctx.audiobooksDir, 'Case Author', 'Case Book', 'Case Book.mp3'))).toBe(
      true
    );

    // Both nested books cleanly moved to their own folders
    expect(
      existsSync(join(ctx.audiobooksDir, 'Nested Author', 'Outer Book', 'Outer Book.mp3'))
    ).toBe(true);
    expect(
      existsSync(join(ctx.audiobooksDir, 'Nested Author', 'Inner Book', 'Inner Book.mp3'))
    ).toBe(true);

    // Verify DB rows match disk for Case Book
    const caseBookRow = ctx.deps.db.select().from(books).where(eq(books.title, 'Case Book')).get()!;
    expect(caseBookRow.relativePath).toBe('Case Author/Case Book');
    const caseTrackRow = ctx.deps.db
      .select()
      .from(tracks)
      .where(eq(tracks.bookId, caseBookRow.id))
      .get()!;
    expect(caseTrackRow.relativePath).toBe('Case Author/Case Book/Case Book.mp3');
  });

  it('blocks starting a library scan while organize holds a library lock and blocks organize while scanning', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };
    const jsonHeaders = { ...authHeaders, 'Content-Type': 'application/json' };

    await createMp3Fixture(join(ctx.audiobooksDir, 'raw', 'book.mp3'), {
      title: 'Lock Test',
      album: 'Lock Test',
      artist: 'Lock Author',
    });

    const libsRes = await ctx.app.request('/api/libraries', { headers: authHeaders });
    const libId = ((await libsRes.json()) as { items: Array<{ id: string }> }).items[0]!.id;
    await ctx.app.request(`/api/libraries/${libId}/scan`, { method: 'POST', headers: authHeaders });

    // Start organize (locks libId synchronously until microtask/job finishes)
    const execRes = await ctx.app.request('/api/organize/execute', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ scope: 'library', libraryId: libId }),
    });
    expect(execRes.status).toBe(202);
    const job = (await execRes.json()) as { jobId: string };

    // Immediately requesting a scan while lock is held returns 409
    expect(ctx.deps.batchJobs.isOrganizingLibrary(libId)).toBe(true);
    const blockedScan = await ctx.app.request(`/api/libraries/${libId}/scan`, {
      method: 'POST',
      headers: authHeaders,
    });
    expect(blockedScan.status).toBe(409);

    const finalJob = await ctx.deps.batchJobs.waitForJob(job.jobId);
    expect(finalJob?.status).toBe('completed');
    expect(ctx.deps.batchJobs.isOrganizingLibrary(libId)).toBe(false);

    // After completion, scan succeeds normally
    const okScan = await ctx.app.request(`/api/libraries/${libId}/scan`, {
      method: 'POST',
      headers: authHeaders,
    });
    expect(okScan.status).toBe(200);
  });

  it('resolves batch conflicts with manual folder overrides, pins paths for future runs, and supports unpinning and manual re-moves', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const regular = await registerUser(ctx.app, 'listener');
    const authHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };
    const jsonHeaders = { ...authHeaders, 'Content-Type': 'application/json' };
    const userJsonHeaders = {
      Authorization: `Bearer ${regular.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    // Two distinct editions of Shadow Slave #1 -> schema collides both at Guiltythree/Shadow Slave/Shadow Slave 01
    await createMp3Fixture(
      join(ctx.audiobooksDir, 'Shadow Slave (pocketfm)', 'Shadow Slave Volume 01', 'pfm.mp3'),
      {
        title: 'Shadow Slave Volume 01',
        album: 'Shadow Slave Volume 01',
        artist: 'Guiltythree',
        durationSec: 2,
        frequency: 440,
      }
    );
    writeFileSync(
      join(ctx.audiobooksDir, 'Shadow Slave (pocketfm)', 'Shadow Slave Volume 01', 'metadata.json'),
      JSON.stringify({
        title: 'Shadow Slave Volume 01',
        author: 'Guiltythree',
        series: 'Shadow Slave',
        seriesIndex: '1',
      })
    );

    await createMp3Fixture(
      join(ctx.audiobooksDir, 'Shadow Slave (audible)', 'Shadow Slave Book 01', 'aud.mp3'),
      {
        title: 'Shadow Slave, Book One',
        album: 'Shadow Slave, Book One',
        artist: 'Guiltythree',
        durationSec: 2.5,
        frequency: 660,
      }
    );
    writeFileSync(
      join(ctx.audiobooksDir, 'Shadow Slave (audible)', 'Shadow Slave Book 01', 'metadata.json'),
      JSON.stringify({
        title: 'Shadow Slave, Book One',
        author: 'Guiltythree',
        series: 'Shadow Slave',
        seriesIndex: '1',
      })
    );

    const libsRes = await ctx.app.request('/api/libraries', { headers: authHeaders });
    const libId = ((await libsRes.json()) as { items: Array<{ id: string }> }).items[0]!.id;
    await ctx.app.request(`/api/libraries/${libId}/scan`, { method: 'POST', headers: authHeaders });

    const allBooks = (
      (await (
        await ctx.app.request(`/api/books?libraryId=${libId}`, { headers: authHeaders })
      ).json()) as {
        items: Array<{ id: string; title: string; organizePathPinned: boolean }>;
      }
    ).items;
    const pfmBook = allBooks.find((b) => b.title === 'Shadow Slave Volume 01')!;
    const audBook = allBooks.find((b) => b.title === 'Shadow Slave, Book One')!;
    expect(pfmBook.organizePathPinned).toBe(false);
    expect(audBook.organizePathPinned).toBe(false);

    // Initial preview: both conflict on the schema target
    const initialPreview = (await (
      await ctx.app.request('/api/organize/preview', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ scope: 'library', libraryId: libId }),
      })
    ).json()) as { conflictCount: number; willMoveCount: number; pinnedCount: number };
    expect(initialPreview.conflictCount).toBe(2);
    expect(initialPreview.willMoveCount).toBe(0);
    expect(initialPreview.pinnedCount).toBe(0);

    // Override both manually with pinPath: true -> conflict clears and {folder_name} updates track filenames
    const bookOverrides = {
      [pfmBook.id]: {
        targetRelativePath: 'Guiltythree/Shadow Slave/Shadow Slave 01 (PocketFM)',
        pinPath: true,
      },
      [audBook.id]: {
        targetRelativePath: 'Guiltythree/Shadow Slave/Shadow Slave 01 (Audible)',
        pinPath: true,
      },
    };

    const resolvedPreview = (await (
      await ctx.app.request('/api/organize/preview', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ scope: 'library', libraryId: libId, bookOverrides }),
      })
    ).json()) as {
      conflictCount: number;
      willMoveCount: number;
      items: Array<{
        bookId: string;
        status: string;
        targetRelativePath: string;
        schemaTargetRelativePath: string;
        hasManualOverride: boolean;
        pinPathAfterMove: boolean;
        tracks: Array<{ targetFilename: string }>;
      }>;
    };
    expect(resolvedPreview.conflictCount).toBe(0);
    expect(resolvedPreview.willMoveCount).toBe(2);

    const pfmPlan = resolvedPreview.items.find((i) => i.bookId === pfmBook.id)!;
    expect(pfmPlan.status).toBe('move');
    expect(pfmPlan.hasManualOverride).toBe(true);
    expect(pfmPlan.pinPathAfterMove).toBe(true);
    expect(pfmPlan.schemaTargetRelativePath).toBe('Guiltythree/Shadow Slave/Shadow Slave 01');
    expect(pfmPlan.tracks[0]!.targetFilename).toBe('Shadow Slave 01 (PocketFM).mp3');

    // Execute with manual overrides
    const execRes = await ctx.app.request('/api/organize/execute', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ scope: 'library', libraryId: libId, bookOverrides }),
    });
    expect(execRes.status).toBe(202);
    const job = (await execRes.json()) as { jobId: string };
    const finalJob = await ctx.deps.batchJobs.waitForJob(job.jobId);
    expect(finalJob?.status).toBe('completed');
    expect(finalJob?.succeededCount).toBe(2);

    expect(
      existsSync(
        join(
          ctx.audiobooksDir,
          'Guiltythree',
          'Shadow Slave',
          'Shadow Slave 01 (PocketFM)',
          'Shadow Slave 01 (PocketFM).mp3'
        )
      )
    ).toBe(true);
    expect(
      existsSync(
        join(
          ctx.audiobooksDir,
          'Guiltythree',
          'Shadow Slave',
          'Shadow Slave 01 (Audible)',
          'Shadow Slave 01 (Audible).mp3'
        )
      )
    ).toBe(true);

    // Future organize preview skips both pinned books cleanly (0 moves, 0 conflicts, 2 pinned)
    const afterPreview = (await (
      await ctx.app.request('/api/organize/preview', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ scope: 'library', libraryId: libId }),
      })
    ).json()) as {
      willMoveCount: number;
      conflictCount: number;
      pinnedCount: number;
      items: Array<{ bookId: string; status: string; isPathPinned: boolean }>;
    };
    expect(afterPreview.willMoveCount).toBe(0);
    expect(afterPreview.conflictCount).toBe(0);
    expect(afterPreview.pinnedCount).toBe(2);
    expect(afterPreview.items.every((i) => i.status === 'pinned' && i.isPathPinned)).toBe(true);

    // Incremental scan reports zero changes and preserves organizePathPinned
    const scan2 = (await (
      await ctx.app.request(`/api/libraries/${libId}/scan`, {
        method: 'POST',
        headers: authHeaders,
      })
    ).json()) as { booksAdded: number; booksUpdated: number; booksMissing: number };
    expect(scan2.booksAdded).toBe(0);
    expect(scan2.booksUpdated).toBe(0);
    expect(scan2.booksMissing).toBe(0);

    const detailAfter = (await (
      await ctx.app.request(`/api/books/${pfmBook.id}`, { headers: authHeaders })
    ).json()) as { organizePathPinned: boolean; relativePath: string };
    expect(detailAfter.organizePathPinned).toBe(true);
    expect(detailAfter.relativePath).toBe('Guiltythree/Shadow Slave/Shadow Slave 01 (PocketFM)');

    // Pin endpoint enforces admin auth & 404
    const deniedPin = await ctx.app.request(`/api/organize/books/${pfmBook.id}/pin`, {
      method: 'PATCH',
      headers: userJsonHeaders,
      body: JSON.stringify({ pinned: false }),
    });
    expect(deniedPin.status).toBe(403);

    const missingPin = await ctx.app.request(
      '/api/organize/books/00000000-0000-4000-8000-000000000000/pin',
      {
        method: 'PATCH',
        headers: jsonHeaders,
        body: JSON.stringify({ pinned: false }),
      }
    );
    expect(missingPin.status).toBe(404);

    // Unpin one book -> it immediately returns to normal schema evaluation (moves to Shadow Slave 01)
    const unpinRes = await ctx.app.request(`/api/organize/books/${audBook.id}/pin`, {
      method: 'PATCH',
      headers: jsonHeaders,
      body: JSON.stringify({ pinned: false }),
    });
    expect(unpinRes.status).toBe(200);
    const unpinBody = (await unpinRes.json()) as { organizePathPinned: boolean };
    expect(unpinBody.organizePathPinned).toBe(false);

    const afterUnpinPreview = (await (
      await ctx.app.request('/api/organize/preview', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ scope: 'library', libraryId: libId }),
      })
    ).json()) as { willMoveCount: number; pinnedCount: number; conflictCount: number };
    expect(afterUnpinPreview.pinnedCount).toBe(1);
    expect(afterUnpinPreview.willMoveCount).toBe(1);
    expect(afterUnpinPreview.conflictCount).toBe(0);

    // Manual override on an already-pinned book still moves it and can unpin via pinPath: false
    const movePinnedRes = await ctx.app.request('/api/organize/execute', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        scope: 'book',
        bookId: pfmBook.id,
        bookOverrides: {
          [pfmBook.id]: {
            targetRelativePath: 'CustomShelf/Shadow Slave PocketFM',
            pinPath: false,
          },
        },
      }),
    });
    expect(movePinnedRes.status).toBe(202);
    const movePinnedJob = await ctx.deps.batchJobs.waitForJob(
      ((await movePinnedRes.json()) as { jobId: string }).jobId
    );
    expect(movePinnedJob?.succeededCount).toBe(1);

    const pfmAfterMove = ctx.deps.db.select().from(books).where(eq(books.id, pfmBook.id)).get()!;
    expect(pfmAfterMove.relativePath).toBe('CustomShelf/Shadow Slave PocketFM');
    expect(pfmAfterMove.organizePathPinned).toBe(false);
  });

  it('supports manual individual audio filename overrides, validates unsafe inputs, and guards against disk collisions', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };
    const jsonHeaders = { ...authHeaders, 'Content-Type': 'application/json' };

    const bookDir = join(ctx.audiobooksDir, 'Author M', 'Multi Book');
    await createMp3Fixture(join(bookDir, 'track_a.mp3'), {
      title: 'Part A',
      album: 'Multi Book',
      artist: 'Author M',
      track: '1/2',
    });
    await createMp3Fixture(join(bookDir, 'track_b.mp3'), {
      title: 'Part B',
      album: 'Multi Book',
      artist: 'Author M',
      track: '2/2',
    });

    const libsRes = await ctx.app.request('/api/libraries', { headers: authHeaders });
    const libId = ((await libsRes.json()) as { items: Array<{ id: string }> }).items[0]!.id;
    await ctx.app.request(`/api/libraries/${libId}/scan`, { method: 'POST', headers: authHeaders });

    const allBooks = (
      (await (
        await ctx.app.request(`/api/books?libraryId=${libId}`, { headers: authHeaders })
      ).json()) as {
        items: Array<{ id: string }>;
      }
    ).items;
    const bookId = allBooks[0]!.id;
    const detail = (await (
      await ctx.app.request(`/api/books/${bookId}`, { headers: authHeaders })
    ).json()) as { tracks: Array<{ id: string; filename: string }> };
    const track1 = detail.tracks.find((t) => t.filename === 'track_a.mp3')!;
    const track2 = detail.tracks.find((t) => t.filename === 'track_b.mp3')!;

    // 1. Invalid manual path (traversal) -> item-level conflict
    const badPathPreview = (await (
      await ctx.app.request('/api/organize/preview', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({
          scope: 'book',
          bookId,
          bookOverrides: { [bookId]: { targetRelativePath: '../escape/Book' } },
        }),
      })
    ).json()) as { conflictCount: number; items: Array<{ status: string; reason: string | null }> };
    expect(badPathPreview.conflictCount).toBe(1);
    expect(badPathPreview.items[0]!.status).toBe('conflict');
    expect(badPathPreview.items[0]!.reason).toContain('..');

    // 2. Wrong audio extension override -> item-level conflict
    const badExtPreview = (await (
      await ctx.app.request('/api/organize/preview', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({
          scope: 'book',
          bookId,
          bookOverrides: {
            [bookId]: {
              targetRelativePath: 'Author M/Multi Book',
              trackFilenames: { [track1.id]: 'Custom.m4b' },
            },
          },
        }),
      })
    ).json()) as { conflictCount: number; items: Array<{ status: string; reason: string | null }> };
    expect(badExtPreview.conflictCount).toBe(1);
    expect(badExtPreview.items[0]!.reason).toContain('.mp3');

    // 3. Duplicate track filenames -> item-level conflict
    const dupTrackPreview = (await (
      await ctx.app.request('/api/organize/preview', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({
          scope: 'book',
          bookId,
          bookOverrides: {
            [bookId]: {
              targetRelativePath: 'Author M/Multi Book',
              trackFilenames: {
                [track1.id]: 'Same Name.mp3',
                [track2.id]: 'same name.mp3',
              },
            },
          },
        }),
      })
    ).json()) as { conflictCount: number; items: Array<{ status: string; reason: string | null }> };
    expect(dupTrackPreview.conflictCount).toBe(1);
    expect(dupTrackPreview.items[0]!.reason).toContain('same filename');

    // 4. Collision with an unrelated file already sitting on disk -> conflict
    writeFileSync(join(bookDir, 'existing_untracked.mp3'), 'not a track');
    const diskCollisionPreview = (await (
      await ctx.app.request('/api/organize/preview', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({
          scope: 'book',
          bookId,
          options: { renameAudioFiles: false },
          bookOverrides: {
            [bookId]: {
              targetRelativePath: 'Author M/Multi Book',
              trackFilenames: { [track1.id]: 'existing_untracked.mp3' },
            },
          },
        }),
      })
    ).json()) as { conflictCount: number; items: Array<{ status: string; reason: string | null }> };
    expect(diskCollisionPreview.conflictCount).toBe(1);
    expect(diskCollisionPreview.items[0]!.reason).toContain('already exists on disk');
    rmSync(join(bookDir, 'existing_untracked.mp3'));

    // 5. Valid manual track filename override even when renameAudioFiles is false (in-place rename + pin)
    const manualTrackExec = await ctx.app.request('/api/organize/execute', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        scope: 'book',
        bookId,
        options: { renameAudioFiles: false },
        bookOverrides: {
          [bookId]: {
            targetRelativePath: 'Author M/Multi Book',
            trackFilenames: {
              [track1.id]: 'Prologue Custom.mp3',
            },
            pinPath: true,
          },
        },
      }),
    });
    expect(manualTrackExec.status).toBe(202);
    const manualJob = await ctx.deps.batchJobs.waitForJob(
      ((await manualTrackExec.json()) as { jobId: string }).jobId
    );
    expect(manualJob?.status).toBe('completed');
    expect(manualJob?.succeededCount).toBe(1);

    // Track 1 renamed manually; Track 2 kept original name because renameAudioFiles was false
    expect(existsSync(join(bookDir, 'Prologue Custom.mp3'))).toBe(true);
    expect(existsSync(join(bookDir, 'track_a.mp3'))).toBe(false);
    expect(existsSync(join(bookDir, 'track_b.mp3'))).toBe(true);

    const updatedTrack1 = ctx.deps.db.select().from(tracks).where(eq(tracks.id, track1.id)).get()!;
    expect(updatedTrack1.filename).toBe('Prologue Custom.mp3');
    expect(updatedTrack1.relativePath).toBe('Author M/Multi Book/Prologue Custom.mp3');

    const updatedBook = ctx.deps.db.select().from(books).where(eq(books.id, bookId)).get()!;
    expect(updatedBook.organizePathPinned).toBe(true);
  });

  it('reports accurate isOrganized status and supports GET /api/books?organized=true|false filtering (treating pinned books as organized)', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };
    const jsonHeaders = { ...authHeaders, 'Content-Type': 'application/json' };

    // Book 1: already matches default standalone schema "{author}/{title}" and "{folder_name}"
    const organizedPath = join(ctx.audiobooksDir, 'Author One', 'Clean Book', 'Clean Book.mp3');
    await createMp3Fixture(organizedPath, { title: 'Clean Book', artist: 'Author One' });

    // Book 2: folder matches, but track filename does NOT match "{folder_name}"
    const wrongTrackPath = join(ctx.audiobooksDir, 'Author Two', 'Track Mismatch', 'raw_audio.mp3');
    await createMp3Fixture(wrongTrackPath, { title: 'Track Mismatch', artist: 'Author Two' });

    // Book 3: messy folder path, will be pinned
    const pinnedPath = join(ctx.audiobooksDir, 'misc_inbox', 'custom_place', 'audio.mp3');
    await createMp3Fixture(pinnedPath, { title: 'Pinned Book', artist: 'Author Three' });

    const libsRes = await ctx.app.request('/api/libraries', { headers: authHeaders });
    const libId = ((await libsRes.json()) as { items: Array<{ id: string }> }).items[0]!.id;
    const scanRes = await ctx.app.request(`/api/libraries/${libId}/scan`, {
      method: 'POST',
      headers: authHeaders,
    });
    expect(scanRes.status).toBe(200);

    const listAll = (await (
      await ctx.app.request('/api/books', { headers: authHeaders })
    ).json()) as {
      items: Array<{ id: string; title: string; libraryId: string; isOrganized: boolean | null }>;
    };
    expect(listAll.items).toHaveLength(3);

    const byTitle = new Map(listAll.items.map((b) => [b.title, b]));
    const cleanBook = byTitle.get('Clean Book')!;
    const trackMismatchBook = byTitle.get('Track Mismatch')!;
    const pinnedBook = byTitle.get('Pinned Book')!;

    expect(cleanBook.isOrganized).toBe(true);
    expect(trackMismatchBook.isOrganized).toBe(false);
    expect(pinnedBook.isOrganized).toBe(false);

    // Pin Book 3 -> should now be considered organized
    const pinRes = await ctx.app.request(`/api/organize/books/${pinnedBook.id}/pin`, {
      method: 'PATCH',
      headers: jsonHeaders,
      body: JSON.stringify({ pinned: true }),
    });
    expect(pinRes.status).toBe(200);

    // Verify GET /api/books?organized=true returns Clean Book + Pinned Book
    const orgTrueRes = (await (
      await ctx.app.request('/api/books?organized=true', { headers: authHeaders })
    ).json()) as { total: number; items: Array<{ title: string; isOrganized: boolean | null }> };
    expect(orgTrueRes.total).toBe(2);
    expect(orgTrueRes.items.map((b) => b.title).sort()).toEqual(['Clean Book', 'Pinned Book']);
    expect(orgTrueRes.items.every((b) => b.isOrganized === true)).toBe(true);

    // Verify GET /api/books?organized=false returns only Track Mismatch
    const orgFalseRes = (await (
      await ctx.app.request('/api/books?organized=false', { headers: authHeaders })
    ).json()) as { total: number; items: Array<{ title: string; isOrganized: boolean | null }> };
    expect(orgFalseRes.total).toBe(1);
    expect(orgFalseRes.items[0]!.title).toBe('Track Mismatch');
    expect(orgFalseRes.items[0]!.isOrganized).toBe(false);

    // Disable renameAudioFiles -> Track Mismatch now conforms since its folder matches
    const disableRename = await ctx.app.request(`/api/libraries/${libId}`, {
      method: 'PATCH',
      headers: jsonHeaders,
      body: JSON.stringify({ organization: { renameAudioFiles: false } }),
    });
    expect(disableRename.status).toBe(200);

    const afterDisableRename = (await (
      await ctx.app.request('/api/books?organized=false', { headers: authHeaders })
    ).json()) as { total: number; items: Array<{ title: string }> };
    expect(afterDisableRename.total).toBe(0);

    // Change standaloneFolderTemplate -> Clean Book & Track Mismatch become unorganized, Pinned stays organized
    const changeTemplate = await ctx.app.request(`/api/libraries/${libId}`, {
      method: 'PATCH',
      headers: jsonHeaders,
      body: JSON.stringify({
        organization: { standaloneFolderTemplate: '{author}/Standalone/{title}' },
      }),
    });
    expect(changeTemplate.status).toBe(200);

    const afterTemplateChange = (await (
      await ctx.app.request('/api/books?organized=true', { headers: authHeaders })
    ).json()) as { total: number; items: Array<{ title: string }> };
    expect(afterTemplateChange.total).toBe(1);
    expect(afterTemplateChange.items[0]!.title).toBe('Pinned Book');
  });

  it('persists per-library distinct_title filters and applies them in preview & organization status', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    // Create two series books with custom taglines already located in clean folders
    const dir1 = join(ctx.audiobooksDir, 'Author A', 'Card World', 'Card World 01');
    await createMp3Fixture(join(dir1, 'Card World 01.mp3'), {
      title: 'Card World 1: A Deckbuilding Fantasy',
      album: 'Card World 1: A Deckbuilding Fantasy',
      artist: 'Author A',
    });
    writeFileSync(
      join(dir1, 'metadata.json'),
      JSON.stringify({
        title: 'Card World 1: A Deckbuilding Fantasy',
        author: 'Author A',
        series: 'Card World',
        seriesIndex: '1',
      })
    );

    const dir2 = join(ctx.audiobooksDir, 'Author A', 'Card World', 'Card World 02');
    await createMp3Fixture(join(dir2, 'Card World 02.mp3'), {
      title: 'Card World 2: Dramatized Adaptation',
      album: 'Card World 2: Dramatized Adaptation',
      artist: 'Author A',
    });
    writeFileSync(
      join(dir2, 'metadata.json'),
      JSON.stringify({
        title: 'Card World 2: Dramatized Adaptation',
        author: 'Author A',
        series: 'Card World',
        seriesIndex: '2',
      })
    );

    const libsRes = await ctx.app.request('/api/libraries', { headers: adminHeaders });
    const libId = ((await libsRes.json()) as { items: Array<{ id: string }> }).items[0]!.id;
    await ctx.app.request(`/api/libraries/${libId}/scan`, {
      method: 'POST',
      headers: adminHeaders,
    });

    // Before custom filters, both books want to append their taglines -> willMoveCount === 2
    const previewBefore = (await (
      await ctx.app.request('/api/organize/preview', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ scope: 'library', libraryId: libId }),
      })
    ).json()) as { willMoveCount: number; unchangedCount: number };
    expect(previewBefore.willMoveCount).toBe(2);

    // Reject invalid multi-word keyword on PATCH /api/libraries/:id
    const badPatch = await ctx.app.request(`/api/libraries/${libId}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({
        organization: {
          distinctTitleFilters: {
            ignoredPhrases: [],
            extraGenreKeywords: ['two words'],
          },
        },
      }),
    });
    expect(badPatch.status).toBe(400);

    // Save per-library extraGenreKeywords + wildcard ignoredPhrases -> both books become unchanged!
    const patchLib = await ctx.app.request(`/api/libraries/${libId}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({
        organization: {
          distinctTitleFilters: {
            ignoredPhrases: ['Dramatized *'],
            extraGenreKeywords: ['Deckbuilding'],
          },
        },
      }),
    });
    expect(patchLib.status).toBe(200);
    const updatedLib = (await patchLib.json()) as {
      organization: {
        distinctTitleFilters?: { ignoredPhrases: string[]; extraGenreKeywords: string[] };
      };
    };
    expect(updatedLib.organization.distinctTitleFilters).toEqual({
      ignoredPhrases: ['Dramatized *'],
      extraGenreKeywords: ['deckbuilding'],
    });

    // Preview now reports both books already organized (0 moves, 2 unchanged)
    const previewAfter = (await (
      await ctx.app.request('/api/organize/preview', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ scope: 'library', libraryId: libId }),
      })
    ).json()) as { willMoveCount: number; unchangedCount: number };
    expect(previewAfter.willMoveCount).toBe(0);
    expect(previewAfter.unchangedCount).toBe(2);

    // GET /api/books?organized=true also reflects the per-library filters
    const organizedBooks = (await (
      await ctx.app.request('/api/books?organized=true', { headers: adminHeaders })
    ).json()) as { total: number };
    expect(organizedBooks.total).toBe(2);
  });

  it('returns accurate isOrganized on book/batch mutations and broadcasts library_updated on library filter updates', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const jsonHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const dir = join(ctx.audiobooksDir, 'Author A', 'Clean Book');
    await createMp3Fixture(join(dir, 'Clean Book.mp3'), {
      title: 'Clean Book',
      album: 'Clean Book',
      artist: 'Author A',
    });

    const libsRes = await ctx.app.request('/api/libraries', { headers: jsonHeaders });
    const libId = ((await libsRes.json()) as { items: Array<{ id: string }> }).items[0]!.id;
    await ctx.app.request(`/api/libraries/${libId}/scan`, {
      method: 'POST',
      headers: jsonHeaders,
    });

    const listRes = (await (
      await ctx.app.request('/api/books', { headers: jsonHeaders })
    ).json()) as { items: Array<{ id: string; isOrganized: boolean | null }> };
    const bookId = listRes.items[0]!.id;
    expect(listRes.items[0]!.isOrganized).toBe(true);

    // PATCH /api/books/:id changing title away from folder path should return isOrganized: false
    const patchDirty = await ctx.app.request(`/api/books/${bookId}`, {
      method: 'PATCH',
      headers: jsonHeaders,
      body: JSON.stringify({ title: 'Renamed Book', writeSidecar: false }),
    });
    expect(patchDirty.status).toBe(200);
    const patchDirtyBody = (await patchDirty.json()) as {
      book: { isOrganized: boolean | null };
    };
    expect(patchDirtyBody.book.isOrganized).toBe(false);

    // PATCH /api/books/batch/metadata restoring author/title should return isOrganized: true
    const patchClean = await ctx.app.request(`/api/books/${bookId}`, {
      method: 'PATCH',
      headers: jsonHeaders,
      body: JSON.stringify({ title: 'Clean Book', writeSidecar: false }),
    });
    expect(patchClean.status).toBe(200);
    const patchCleanBody = (await patchClean.json()) as {
      book: { isOrganized: boolean | null };
    };
    expect(patchCleanBody.book.isOrganized).toBe(true);

    const batchDirty = await ctx.app.request('/api/books/batch/metadata', {
      method: 'PATCH',
      headers: jsonHeaders,
      body: JSON.stringify({
        bookIds: [bookId],
        fields: { authors: { mode: 'replace', values: ['Different Author'] } },
        writeSidecar: false,
      }),
    });
    expect(batchDirty.status).toBe(200);
    const batchDirtyBody = (await batchDirty.json()) as {
      items: Array<{ id: string; isOrganized: boolean | null }>;
    };
    expect(batchDirtyBody.items[0]!.isOrganized).toBe(false);

    // PATCH /api/libraries/:id updating per-library distinctTitleFilters should broadcast library_updated ('libraries_changed')
    const emittedReasons: string[] = [];
    const unsubscribe = ctx.deps.events.subscribe((ev) => {
      if (ev.type === 'library_updated') {
        emittedReasons.push(ev.reason);
      }
    });
    try {
      const patchFilters = await ctx.app.request(`/api/libraries/${libId}`, {
        method: 'PATCH',
        headers: jsonHeaders,
        body: JSON.stringify({
          organization: {
            distinctTitleFilters: {
              ignoredPhrases: ['Bonus Edition'],
              extraGenreKeywords: [],
            },
          },
        }),
      });
      expect(patchFilters.status).toBe(200);
      expect(emittedReasons).toContain('libraries_changed');
    } finally {
      unsubscribe();
    }
  });

  it('moves and renames standalone .cue sidecars and updates FILE references when organizing and renaming tracks', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const jsonHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    // 1. Standalone book with <stem>.cue
    await createMp3Fixture(join(ctx.audiobooksDir, 'LooseCue.mp3'), {
      title: 'Loose Cue Book',
      artist: 'Author One',
      durationSec: 4,
    });
    writeFileSync(
      join(ctx.audiobooksDir, 'LooseCue.cue'),
      'FILE "LooseCue.mp3" MP3\n  TRACK 01 AUDIO\n    TITLE "Ch 1"\n    INDEX 01 00:00:00\n'
    );

    // 2. Folder book with .cue referencing old track filenames
    const folderBookDir = join(ctx.audiobooksDir, 'UnsortedFolder');
    mkdirSync(folderBookDir, { recursive: true });
    await createMp3Fixture(join(folderBookDir, 'raw_part_1.mp3'), {
      title: 'Part 1',
      album: 'Folder Cue Book',
      artist: 'Author Two',
      track: '1',
      durationSec: 4,
    });
    await createMp3Fixture(join(folderBookDir, 'raw_part_2.mp3'), {
      title: 'Part 2',
      album: 'Folder Cue Book',
      artist: 'Author Two',
      track: '2',
      durationSec: 4,
    });
    writeFileSync(
      join(folderBookDir, 'BookSheet.cue'),
      [
        'FILE "raw_part_1.mp3" MP3',
        '  TRACK 01 AUDIO',
        '    TITLE "Ch 1"',
        '    INDEX 01 00:00:00',
        'FILE "raw_part_2.mp3" MP3',
        '  TRACK 02 AUDIO',
        '    TITLE "Ch 2"',
        '    INDEX 01 00:00:00',
      ].join('\n')
    );

    await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });

    const libsRes = await ctx.app.request('/api/libraries', { headers: jsonHeaders });
    const libsBody = (await libsRes.json()) as { items: Array<{ id: string }> };
    const libId = libsBody.items[0]!.id;

    // Preview + apply organize with track renaming enabled
    const previewRes = await ctx.app.request('/api/organize/preview', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        scope: 'library',
        libraryId: libId,
        options: { renameAudioFiles: true },
      }),
    });
    expect(previewRes.status).toBe(200);
    const previewBody = (await previewRes.json()) as {
      items: Array<{
        bookId: string;
        title: string;
        status: string;
        targetRelativePath: string;
        tracks: Array<{ targetFilename: string }>;
      }>;
    };

    const looseItem = previewBody.items.find((i) => i.title === 'Loose Cue Book')!;
    const folderItem = previewBody.items.find((i) => i.title === 'Folder Cue Book')!;
    expect(looseItem.status).toBe('move');
    expect(folderItem.status).toBe('move');

    const applyRes = await ctx.app.request('/api/organize/execute', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        scope: 'library',
        libraryId: libId,
        options: { renameAudioFiles: true },
      }),
    });
    expect(applyRes.status).toBe(202);
    const job = (await applyRes.json()) as { jobId: string };
    const finalJob = await ctx.deps.batchJobs.waitForJob(job.jobId);
    expect(finalJob?.status).toBe('completed');
    expect(finalJob?.failedCount).toBe(0);

    // Verify standalone .cue was moved into target folder, renamed to match new track stem, and FILE updated
    const looseDstDir = join(ctx.audiobooksDir, looseItem.targetRelativePath);
    const looseTargetAudio = looseItem.tracks[0]!.targetFilename;
    const looseExpectedCue = join(looseDstDir, `${looseTargetAudio.replace(/\.mp3$/i, '')}.cue`);
    expect(existsSync(join(ctx.audiobooksDir, 'LooseCue.cue'))).toBe(false);
    expect(existsSync(looseExpectedCue)).toBe(true);
    expect(readFileSync(looseExpectedCue, 'utf8')).toContain(`FILE "${looseTargetAudio}" MP3`);

    // Verify folder .cue was moved with the folder and its FILE references were updated
    const folderDstDir = join(ctx.audiobooksDir, folderItem.targetRelativePath);
    const movedSheet = join(folderDstDir, 'BookSheet.cue');
    expect(existsSync(movedSheet)).toBe(true);
    const sheetText = readFileSync(movedSheet, 'utf8');
    for (const t of folderItem.tracks) {
      expect(sheetText).toContain(`FILE "${t.targetFilename}" MP3`);
    }
    expect(sheetText).not.toContain('raw_part_1.mp3');
    expect(sheetText).not.toContain('raw_part_2.mp3');
  });

  it('moves folder-based and standalone single-file books to another library using destination schema while preserving progress, bookmarks, chapters, and listening sessions', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };
    const jsonHeaders = { ...authHeaders, 'Content-Type': 'application/json' };

    const libsRes = await ctx.app.request('/api/libraries', { headers: jsonHeaders });
    const libsBody = (await libsRes.json()) as {
      items: Array<{ id: string; folders: Array<{ id: string; fullPath: string }> }>;
    };
    const sourceLibId = libsBody.items[0]!.id;

    // Create destination library with custom schema
    const destRoot = join(ctx.rootDir, 'dest-library');
    mkdirSync(destRoot, { recursive: true });
    const createLibRes = await ctx.app.request('/api/libraries', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        name: 'Sci-Fi Archive',
        folders: [{ fullPath: destRoot }],
        organization: {
          standaloneFolderTemplate: '{author}/[{year} - ]{title}',
          renameAudioFiles: true,
          singleFileTemplate: '{title} - {author}',
          cleanEmptyFolders: true,
        },
      }),
    });
    expect(createLibRes.status).toBe(201);
    const destLib = (await createLibRes.json()) as {
      id: string;
      folders: Array<{ id: string; fullPath: string }>;
    };
    const destFolderId = destLib.folders[0]!.id;

    // 1. Folder-based book in source library
    const folderBookDir = join(ctx.audiobooksDir, 'Old Author', 'Dune');
    await createM4bWithChaptersAndCover(join(folderBookDir, 'raw_dune.m4b'), ctx.rootDir, {
      title: 'Dune',
      artist: 'Frank Herbert',
      chapters: [
        { title: 'Book 1', startMs: 0, endMs: 1000 },
        { title: 'Book 2', startMs: 1000, endMs: 2000 },
      ],
      includeCover: true,
    });
    writeFileSync(
      join(folderBookDir, 'metadata.json'),
      JSON.stringify({ title: 'Dune', authors: ['Frank Herbert'], publishedYear: 1965 })
    );

    // 2. Standalone single-file book in source library with sidecars
    await createMp3Fixture(join(ctx.audiobooksDir, 'LooseSciFi.mp3'), {
      title: 'Project Hail Mary',
      artist: 'Andy Weir',
      durationSec: 4,
    });
    writeFileSync(
      join(ctx.audiobooksDir, 'LooseSciFi.metadata.json'),
      JSON.stringify({ title: 'Project Hail Mary', authors: ['Andy Weir'], publishedYear: 2021 })
    );
    writeFileSync(join(ctx.audiobooksDir, 'LooseSciFi.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));

    await ctx.app.request(`/api/libraries/${sourceLibId}/scan`, {
      method: 'POST',
      headers: authHeaders,
    });

    const sourceBooksRes = await ctx.app.request(`/api/books?libraryId=${sourceLibId}`, {
      headers: jsonHeaders,
    });
    const sourceBooksBody = (await sourceBooksRes.json()) as {
      items: Array<{ id: string; title: string; relativePath: string }>;
    };
    const duneBook = sourceBooksBody.items.find((b) => b.title === 'Dune')!;
    const phmBook = sourceBooksBody.items.find((b) => b.title === 'Project Hail Mary')!;
    expect(duneBook).toBeTruthy();
    expect(phmBook).toBeTruthy();

    // Record progress, bookmark, and listening session for Dune
    const duneTracks = ctx.deps.db
      .select()
      .from(tracks)
      .where(eq(tracks.bookId, duneBook.id))
      .all();
    expect(duneTracks.length).toBe(1);
    const progRes = await ctx.app.request(`/api/books/${duneBook.id}/progress`, {
      method: 'PUT',
      headers: jsonHeaders,
      body: JSON.stringify({
        trackId: duneTracks[0]!.id,
        positionSec: 1.5,
        isFinished: false,
        updatedAt: new Date().toISOString(),
      }),
    });
    expect(progRes.status).toBe(200);

    const bmRes = await ctx.app.request(`/api/books/${duneBook.id}/bookmarks`, {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        trackId: duneTracks[0]!.id,
        positionSec: 1.5,
        title: 'Sandworm',
      }),
    });
    expect(bmRes.status).toBe(201);

    const sessRes = await ctx.app.request(`/api/stats/sessions/${crypto.randomUUID()}`, {
      method: 'PUT',
      headers: jsonHeaders,
      body: JSON.stringify({
        bookId: duneBook.id,
        startedAt: '2026-11-27T01:00:00.000Z',
        endedAt: '2026-11-27T01:10:00.000Z',
        timeListeningSec: 600,
        startPositionSec: 0,
        endPositionSec: 1.5,
        playbackRate: 1,
      }),
    });
    expect(sessRes.status).toBe(200);

    // Preview moving both books to destLib
    const previewRes = await ctx.app.request('/api/organize/preview', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        scope: 'books',
        bookIds: [duneBook.id, phmBook.id],
        targetLibraryId: destLib.id,
      }),
    });
    expect(previewRes.status).toBe(200);
    const preview = (await previewRes.json()) as {
      willMoveCount: number;
      items: Array<{
        bookId: string;
        libraryId: string;
        targetLibraryId: string;
        targetFolderId: string | null;
        libraryChanged: boolean;
        status: string;
        targetRelativePath: string;
        tracks: Array<{ targetFilename: string; changed: boolean }>;
      }>;
    };
    expect(preview.willMoveCount).toBe(2);

    const dunePlan = preview.items.find((i) => i.bookId === duneBook.id)!;
    expect(dunePlan.status).toBe('move');
    expect(dunePlan.libraryId).toBe(sourceLibId);
    expect(dunePlan.targetLibraryId).toBe(destLib.id);
    expect(dunePlan.targetFolderId).toBe(destFolderId);
    expect(dunePlan.libraryChanged).toBe(true);
    expect(dunePlan.targetRelativePath).toBe('Frank Herbert/1965 - Dune');
    expect(dunePlan.tracks[0]!.targetFilename).toBe('Dune - Frank Herbert.m4b');
    expect(dunePlan.tracks[0]!.changed).toBe(true);

    const phmPlan = preview.items.find((i) => i.bookId === phmBook.id)!;
    expect(phmPlan.status).toBe('move');
    expect(phmPlan.libraryChanged).toBe(true);
    expect(phmPlan.targetRelativePath).toBe('Andy Weir/2021 - Project Hail Mary');
    expect(phmPlan.tracks[0]!.targetFilename).toBe('Project Hail Mary - Andy Weir.mp3');

    // Execute cross-library move
    const execRes = await ctx.app.request('/api/organize/execute', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        scope: 'books',
        bookIds: [duneBook.id, phmBook.id],
        targetLibraryId: destLib.id,
      }),
    });
    expect(execRes.status).toBe(202);
    const execJob = (await execRes.json()) as { jobId: string; kind: string };
    expect(execJob.kind).toBe('move_library');

    const finalJob = await ctx.deps.batchJobs.waitForJob(execJob.jobId);
    expect(finalJob?.status).toBe('completed');
    expect(finalJob?.succeededCount).toBe(2);
    expect(finalJob?.failedCount).toBe(0);

    // Filesystem assertions
    expect(existsSync(join(destRoot, 'Frank Herbert/1965 - Dune/Dune - Frank Herbert.m4b'))).toBe(
      true
    );
    expect(existsSync(join(destRoot, 'Frank Herbert/1965 - Dune/metadata.json'))).toBe(true);
    expect(existsSync(join(ctx.audiobooksDir, 'Old Author'))).toBe(false);

    expect(
      existsSync(
        join(destRoot, 'Andy Weir/2021 - Project Hail Mary/Project Hail Mary - Andy Weir.mp3')
      )
    ).toBe(true);
    expect(existsSync(join(destRoot, 'Andy Weir/2021 - Project Hail Mary/metadata.json'))).toBe(
      true
    );
    expect(existsSync(join(destRoot, 'Andy Weir/2021 - Project Hail Mary/cover.jpg'))).toBe(true);
    expect(existsSync(join(ctx.audiobooksDir, 'LooseSciFi.mp3'))).toBe(false);
    expect(existsSync(join(ctx.audiobooksDir, 'LooseSciFi.metadata.json'))).toBe(false);

    // DB assertions
    const dbDune = ctx.deps.db.select().from(books).where(eq(books.id, duneBook.id)).get()!;
    expect(dbDune.libraryId).toBe(destLib.id);
    expect(dbDune.folderId).toBe(destFolderId);
    expect(dbDune.relativePath).toBe('Frank Herbert/1965 - Dune');

    const dbDuneTracks = ctx.deps.db
      .select()
      .from(tracks)
      .where(eq(tracks.bookId, duneBook.id))
      .all();
    expect(dbDuneTracks[0]!.folderId).toBe(destFolderId);
    expect(dbDuneTracks[0]!.relativePath).toBe(
      'Frank Herbert/1965 - Dune/Dune - Frank Herbert.m4b'
    );

    const dbProg = ctx.deps.db
      .select()
      .from(progress)
      .where(eq(progress.bookId, duneBook.id))
      .all();
    expect(dbProg.length).toBe(1);
    expect(dbProg[0]!.positionSec).toBe(1.5);

    const dbBookmarks = ctx.deps.db
      .select()
      .from(bookmarks)
      .where(eq(bookmarks.bookId, duneBook.id))
      .all();
    expect(dbBookmarks.length).toBe(1);
    expect(dbBookmarks[0]!.title).toBe('Sandworm');

    const dbChapters = ctx.deps.db
      .select()
      .from(chapters)
      .where(eq(chapters.bookId, duneBook.id))
      .all();
    expect(dbChapters.length).toBe(2);

    const dbSessions = ctx.deps.db
      .select()
      .from(listeningSessions)
      .where(eq(listeningSessions.bookId, duneBook.id))
      .all();
    expect(dbSessions.length).toBe(1);
    expect(dbSessions[0]!.libraryId).toBe(destLib.id);

    // Rescanning destination library is zero-diff
    const rescanDest = await ctx.app.request(`/api/libraries/${destLib.id}/scan`, {
      method: 'POST',
      headers: authHeaders,
    });
    expect(rescanDest.status).toBe(200);
    const rescanBody = (await rescanDest.json()) as {
      booksAdded: number;
      booksUpdated: number;
      booksMissing: number;
    };
    expect(rescanBody.booksAdded).toBe(0);
    expect(rescanBody.booksUpdated).toBe(0);
    expect(rescanBody.booksMissing).toBe(0);
  });

  it('moves an entire series across libraries with combined destination series padding & multi-author grouping, and unpins pinned books', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };
    const jsonHeaders = { ...authHeaders, 'Content-Type': 'application/json' };

    const libsRes = await ctx.app.request('/api/libraries', { headers: jsonHeaders });
    const sourceLibId = ((await libsRes.json()) as { items: Array<{ id: string }> }).items[0]!.id;

    const destRoot = join(ctx.rootDir, 'series-dest');
    mkdirSync(destRoot, { recursive: true });
    const createDest = await ctx.app.request('/api/libraries', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        name: 'Fantasy Series',
        folders: [{ fullPath: destRoot }],
        organization: {
          seriesFolderTemplate: '{author}/{series}/{series} {book_number} - {distinct_title}',
          bookNumberPadding: 'auto',
          groupMultiAuthorSeries: true,
          renameAudioFiles: false,
          cleanEmptyFolders: true,
        },
      }),
    });
    expect(createDest.status).toBe(201);
    const destLibId = ((await createDest.json()) as { id: string }).id;

    // Existing Book 10 in destination library for "Shared Saga" forces 2-digit auto-padding (01, 02, 10)
    const destExistingDir = join(
      destRoot,
      'Canonical Author',
      'Shared Saga',
      'Shared Saga 10 - Finale'
    );
    await createMp3Fixture(join(destExistingDir, 'finale.mp3'), {
      title: 'Finale',
      artist: 'Canonical Author',
      durationSec: 4,
    });
    writeFileSync(
      join(destExistingDir, 'metadata.json'),
      JSON.stringify({
        title: 'Finale',
        authors: ['Canonical Author'],
        series: [{ name: 'Shared Saga', sequence: '10' }],
      })
    );

    // Book 1 & Book 2 in source library (Book 1 by Canonical Author, Book 2 by Guest Author and pinned)
    const srcBook1Dir = join(ctx.audiobooksDir, 'Incoming', 'Saga1');
    await createMp3Fixture(join(srcBook1Dir, 'part1.mp3'), {
      title: 'Awakening',
      artist: 'Canonical Author',
      durationSec: 4,
    });
    writeFileSync(
      join(srcBook1Dir, 'metadata.json'),
      JSON.stringify({
        title: 'Awakening',
        authors: ['Canonical Author'],
        series: [{ name: 'Shared Saga', sequence: '1' }],
      })
    );

    const srcBook2Dir = join(ctx.audiobooksDir, 'Incoming', 'Saga2');
    await createMp3Fixture(join(srcBook2Dir, 'part2.mp3'), {
      title: 'Reckoning',
      artist: 'Guest Author',
      durationSec: 4,
    });
    writeFileSync(
      join(srcBook2Dir, 'metadata.json'),
      JSON.stringify({
        title: 'Reckoning',
        authors: ['Guest Author'],
        series: [{ name: 'Shared Saga', sequence: '2' }],
      })
    );

    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: authHeaders });

    const seriesListRes = await ctx.app.request(`/api/series?libraryId=${sourceLibId}`, {
      headers: jsonHeaders,
    });
    expect(seriesListRes.status).toBe(200);
    const seriesList = (await seriesListRes.json()) as {
      items: Array<{ id: string; name: string }>;
    };
    const sharedSeries = seriesList.items.find((s) => s.name === 'Shared Saga')!;
    expect(sharedSeries).toBeTruthy();

    const srcBooksRes = await ctx.app.request(`/api/books?libraryId=${sourceLibId}`, {
      headers: jsonHeaders,
    });
    const srcBooks = ((await srcBooksRes.json()) as { items: Array<{ id: string; title: string }> })
      .items;
    const book2 = srcBooks.find((b) => b.title === 'Reckoning')!;

    // Pin Book 2 in source library — moving across libraries must NOT skip it as pinned
    const pinRes = await ctx.app.request(`/api/organize/books/${book2.id}/pin`, {
      method: 'PATCH',
      headers: jsonHeaders,
      body: JSON.stringify({ pinned: true }),
    });
    expect(pinRes.status).toBe(200);

    const previewRes = await ctx.app.request('/api/organize/preview', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        scope: 'series',
        seriesId: sharedSeries.id,
        libraryId: sourceLibId,
        targetLibraryId: destLibId,
      }),
    });
    expect(previewRes.status).toBe(200);
    const preview = (await previewRes.json()) as {
      willMoveCount: number;
      pinnedCount: number;
      items: Array<{
        bookId: string;
        title: string;
        status: string;
        targetRelativePath: string;
        pinPathAfterMove: boolean;
      }>;
    };
    expect(preview.willMoveCount).toBe(2);
    expect(preview.pinnedCount).toBe(0);

    const item1 = preview.items.find((i) => i.title === 'Awakening')!;
    const item2 = preview.items.find((i) => i.title === 'Reckoning')!;
    expect(item1.targetRelativePath).toBe(
      'Canonical Author/Shared Saga/Shared Saga 01 - Awakening'
    );
    expect(item2.targetRelativePath).toBe(
      'Canonical Author/Shared Saga/Shared Saga 02 - Reckoning'
    );
    expect(item2.pinPathAfterMove).toBe(false);

    const execRes = await ctx.app.request('/api/organize/execute', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        scope: 'series',
        seriesId: sharedSeries.id,
        libraryId: sourceLibId,
        targetLibraryId: destLibId,
      }),
    });
    expect(execRes.status).toBe(202);
    const job = (await execRes.json()) as { jobId: string; kind: string };
    expect(job.kind).toBe('move_library');

    const finalJob = await ctx.deps.batchJobs.waitForJob(job.jobId);
    expect(finalJob?.status).toBe('completed');
    expect(finalJob?.succeededCount).toBe(2);

    expect(
      existsSync(
        join(destRoot, 'Canonical Author/Shared Saga/Shared Saga 01 - Awakening/part1.mp3')
      )
    ).toBe(true);
    expect(
      existsSync(
        join(destRoot, 'Canonical Author/Shared Saga/Shared Saga 02 - Reckoning/part2.mp3')
      )
    ).toBe(true);
    expect(existsSync(join(ctx.audiobooksDir, 'Incoming'))).toBe(false);

    const dbBook2 = ctx.deps.db.select().from(books).where(eq(books.id, book2.id)).get()!;
    expect(dbBook2.libraryId).toBe(destLibId);
    expect(dbBook2.organizePathPinned).toBe(false);
  });

  it('detects destination conflicts and locks both source and destination libraries during cross-library moves', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };
    const jsonHeaders = { ...authHeaders, 'Content-Type': 'application/json' };

    const libsRes = await ctx.app.request('/api/libraries', { headers: jsonHeaders });
    const sourceLibId = ((await libsRes.json()) as { items: Array<{ id: string }> }).items[0]!.id;

    const destRoot = join(ctx.rootDir, 'conflict-dest');
    mkdirSync(destRoot, { recursive: true });
    const createDest = await ctx.app.request('/api/libraries', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        name: 'Conflict Dest',
        folders: [{ fullPath: destRoot }],
      }),
    });
    expect(createDest.status).toBe(201);
    const destLibId = ((await createDest.json()) as { id: string }).id;

    const srcBookDir = join(ctx.audiobooksDir, 'Duplicate Author', 'Duplicate Title');
    await createMp3Fixture(join(srcBookDir, 'src.mp3'), {
      title: 'Duplicate Title',
      artist: 'Duplicate Author',
      durationSec: 4,
    });

    // Existing non-empty book folder at exact target path in destination library
    const dstCollisionDir = join(destRoot, 'Duplicate Author', 'Duplicate Title');
    await createMp3Fixture(join(dstCollisionDir, 'existing.mp3'), {
      title: 'Duplicate Title',
      artist: 'Duplicate Author',
      durationSec: 4,
    });

    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: authHeaders });

    const srcBooksRes = await ctx.app.request(`/api/books?libraryId=${sourceLibId}`, {
      headers: jsonHeaders,
    });
    const srcBook = ((await srcBooksRes.json()) as { items: Array<{ id: string }> }).items[0]!;

    const previewRes = await ctx.app.request('/api/organize/preview', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        scope: 'book',
        bookId: srcBook.id,
        targetLibraryId: destLibId,
      }),
    });
    expect(previewRes.status).toBe(200);
    const preview = (await previewRes.json()) as {
      conflictCount: number;
      items: Array<{ status: string; reason: string | null }>;
    };
    expect(preview.conflictCount).toBe(1);
    expect(preview.items[0]!.status).toBe('conflict');
    expect(preview.items[0]!.reason).toContain('Duplicate Title');

    // Also verify dual-library locking when moving a non-conflicting book
    const cleanSrcDir = join(ctx.audiobooksDir, 'Clean Author', 'Clean Title');
    await createMp3Fixture(join(cleanSrcDir, 'clean.mp3'), {
      title: 'Clean Title',
      artist: 'Clean Author',
      durationSec: 4,
    });
    await ctx.app.request(`/api/libraries/${sourceLibId}/scan`, {
      method: 'POST',
      headers: authHeaders,
    });

    const refreshedBooksRes = await ctx.app.request(`/api/books?libraryId=${sourceLibId}`, {
      headers: jsonHeaders,
    });
    const cleanBook = (
      (await refreshedBooksRes.json()) as { items: Array<{ id: string; title: string }> }
    ).items.find((b) => b.title === 'Clean Title')!;

    const execRes = await ctx.app.request('/api/organize/execute', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        scope: 'book',
        bookId: cleanBook.id,
        targetLibraryId: destLibId,
      }),
    });
    expect(execRes.status).toBe(202);
    const job = (await execRes.json()) as { jobId: string };

    // While running (or before settling), both source and destination libraries are locked
    const secondExec = await ctx.app.request('/api/organize/execute', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        scope: 'book',
        bookId: cleanBook.id,
        targetLibraryId: destLibId,
      }),
    });
    expect(secondExec.status).toBe(409);

    const finalJob = await ctx.deps.batchJobs.waitForJob(job.jobId);
    expect(finalJob?.status).toBe('completed');
    expect(ctx.deps.batchJobs.isOrganizingLibrary(sourceLibId)).toBe(false);
    expect(ctx.deps.batchJobs.isOrganizingLibrary(destLibId)).toBe(false);
  });

  it('movePathSafe retries transient SMB/CIFS lock errors and succeeds when cleared', async () => {
    ctx = createTestContext();
    const srcFile = join(ctx.audiobooksDir, 'transient-src.mp3');
    const dstFile = join(ctx.audiobooksDir, 'transient-dst.mp3');
    writeFileSync(srcFile, 'audio');

    let attempts = 0;
    await movePathSafe(srcFile, dstFile, {
      retryDelaysMs: [1, 1, 1],
      renameFn: (src, dst) => {
        attempts++;
        if (attempts === 1) {
          const err = new Error('EACCES: permission denied') as NodeJS.ErrnoException;
          err.code = 'EACCES';
          throw err;
        }
        if (attempts === 2) {
          const err = new Error('EBUSY: resource busy') as NodeJS.ErrnoException;
          err.code = 'EBUSY';
          throw err;
        }
        writeFileSync(dst, 'audio');
        rmSync(src, { force: true });
      },
    });

    expect(attempts).toBe(3);
    expect(existsSync(srcFile)).toBe(false);
    expect(existsSync(dstFile)).toBe(true);
  });

  it('movePathSafe throws an actionable error preserving errno code after exhausting retries', async () => {
    ctx = createTestContext();
    const srcFile = join(ctx.audiobooksDir, 'locked-src.mp3');
    const dstFile = join(ctx.audiobooksDir, 'locked-dst.mp3');
    writeFileSync(srcFile, 'audio');

    let attempts = 0;
    let caught: NodeJS.ErrnoException | null = null;
    try {
      await movePathSafe(srcFile, dstFile, {
        retryDelaysMs: [1, 1],
        renameFn: () => {
          attempts++;
          const err = new Error('EACCES: permission denied') as NodeJS.ErrnoException;
          err.code = 'EACCES';
          throw err;
        },
      });
    } catch (err) {
      caught = err as NodeJS.ErrnoException;
    }

    expect(attempts).toBe(3);
    expect(caught).not.toBeNull();
    expect(caught?.code).toBe('EACCES');
    expect(caught?.message).toContain('SMB/network share');
    expect(caught?.message).toContain('after 3 attempts');
  });

  it('movePathSafe fails immediately without retrying non-transient errors', async () => {
    ctx = createTestContext();
    let attempts = 0;
    let caught: NodeJS.ErrnoException | null = null;
    try {
      await movePathSafe(
        join(ctx.audiobooksDir, 'missing.mp3'),
        join(ctx.audiobooksDir, 'dst.mp3'),
        {
          retryDelaysMs: [1, 1, 1],
          renameFn: () => {
            attempts++;
            const err = new Error('ENOENT: no such file') as NodeJS.ErrnoException;
            err.code = 'ENOENT';
            throw err;
          },
        }
      );
    } catch (err) {
      caught = err as NodeJS.ErrnoException;
    }

    expect(attempts).toBe(1);
    expect(caught?.code).toBe('ENOENT');
  });

  it('movePathSafe aborts promptly when AbortSignal fires during retry backoff', async () => {
    ctx = createTestContext();
    const controller = new AbortController();
    let attempts = 0;
    const startedAt = Date.now();
    setTimeout(() => controller.abort(), 15);

    let caught: Error | null = null;
    try {
      await movePathSafe(join(ctx.audiobooksDir, 'src.mp3'), join(ctx.audiobooksDir, 'dst.mp3'), {
        signal: controller.signal,
        retryDelaysMs: [5000],
        renameFn: () => {
          attempts++;
          const err = new Error('EACCES: permission denied') as NodeJS.ErrnoException;
          err.code = 'EACCES';
          throw err;
        },
      });
    } catch (err) {
      caught = err as Error;
    }

    expect(attempts).toBe(1);
    expect(caught?.name).toBe('AbortError');
    expect(Date.now() - startedAt).toBeLessThan(1000);
  });

  it('executeSingleBookMove cleans up newly created empty destination parent directories on failure', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };
    const jsonHeaders = { ...authHeaders, 'Content-Type': 'application/json' };

    const srcDir = join(ctx.audiobooksDir, 'incoming', '2014 - Cauldron Of Ghosts');
    await createMp3Fixture(join(srcDir, 'Cauldron Of Ghosts 01.mp3'), {
      title: 'Cauldron of Ghosts',
      artist: 'David Weber',
      album: 'Crown of Slaves #3',
      durationSec: 4,
    });

    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: authHeaders });
    const booksRes = await ctx.app.request('/api/books', { headers: jsonHeaders });
    const book = ((await booksRes.json()) as { items: Array<{ id: string; libraryId: string }> })
      .items[0]!;

    const previewRes = await ctx.app.request('/api/organize/preview', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ scope: 'book', bookId: book.id }),
    });
    expect(previewRes.status).toBe(200);
    const preview = (await previewRes.json()) as {
      items: Array<Parameters<typeof executeSingleBookMove>[0]['item']>;
    };
    const item = preview.items[0]!;
    expect(item.status).toBe('move');

    const targetParentDir = join(ctx.audiobooksDir, item.targetRelativePath, '..');
    expect(existsSync(targetParentDir)).toBe(false);

    let moveError: NodeJS.ErrnoException | null = null;
    try {
      await executeSingleBookMove({
        db: ctx.deps.db,
        sqlite: ctx.deps.sqlite,
        embedder: ctx.deps.embedder,
        item,
        cleanEmptyFolders: true,
        srcHasNestedOtherBooks: false,
        moveOptions: {
          retryDelaysMs: [],
          renameFn: () => {
            const err = new Error('EACCES: permission denied') as NodeJS.ErrnoException;
            err.code = 'EACCES';
            throw err;
          },
        },
      });
    } catch (err) {
      moveError = err as NodeJS.ErrnoException;
    }

    expect(moveError?.code).toBe('EACCES');
    expect(existsSync(srcDir)).toBe(true);
    expect(existsSync(join(ctx.audiobooksDir, item.targetRelativePath))).toBe(false);
    expect(existsSync(targetParentDir)).toBe(false);
  });

  it('movePathSafe falls back to async chunked copy with progress on EXDEV and cleans up on abort', async () => {
    ctx = createTestContext();
    const srcDir = join(ctx.audiobooksDir, 'exdev-src');
    const dstDir = join(ctx.audiobooksDir, 'exdev-dst');
    mkdirSync(srcDir, { recursive: true });
    writeFileSync(join(srcDir, 'track1.bin'), Buffer.alloc(64 * 1024, 0x61));
    writeFileSync(join(srcDir, 'track2.bin'), Buffer.alloc(64 * 1024, 0x62));

    const progressEvents: Array<{ transferredBytes: number; totalBytes: number }> = [];
    const exdevRename = () => {
      const err = new Error('EXDEV: cross-device link not permitted') as NodeJS.ErrnoException;
      err.code = 'EXDEV';
      throw err;
    };

    await movePathSafe(srcDir, dstDir, {
      renameFn: exdevRename,
      flushIntervalBytes: 16 * 1024,
      onTransferProgress: (p) =>
        progressEvents.push({ transferredBytes: p.transferredBytes, totalBytes: p.totalBytes }),
    });

    expect(existsSync(srcDir)).toBe(false);
    expect(existsSync(join(dstDir, 'track1.bin'))).toBe(true);
    expect(existsSync(join(dstDir, 'track2.bin'))).toBe(true);
    expect(progressEvents.length).toBeGreaterThanOrEqual(2);
    expect(progressEvents[progressEvents.length - 1]).toEqual({
      transferredBytes: 128 * 1024,
      totalBytes: 128 * 1024,
    });

    // Now test aborting mid-EXDEV-copy leaves source intact and destination cleaned up
    const abortDstDir = join(ctx.audiobooksDir, 'exdev-abort-dst');
    const controller = new AbortController();
    await expect(
      movePathSafe(dstDir, abortDstDir, {
        renameFn: exdevRename,
        flushIntervalBytes: 16 * 1024,
        signal: controller.signal,
        onTransferProgress: (p) => {
          if (p.transferredBytes > 0) controller.abort();
        },
      })
    ).rejects.toMatchObject({ name: 'AbortError' });

    expect(existsSync(dstDir)).toBe(true);
    expect(existsSync(abortDstDir)).toBe(false);
  });

  it('ensureAncestorDirCasing renames case-only ancestor dirs on case-insensitive FS and syncs sibling DB paths', async () => {
    ctx = createTestContext();

    // Create two books under lowercase "Xkarnation/Reborn as a Demonic Tree/..."
    const book1Dir = join(
      ctx.audiobooksDir,
      'Xkarnation',
      'Reborn as a Demonic Tree',
      'Reborn as a Demonic Tree 01'
    );
    const book2Dir = join(
      ctx.audiobooksDir,
      'Xkarnation',
      'Reborn as a Demonic Tree',
      'Reborn as a Demonic Tree 02'
    );
    mkdirSync(book1Dir, { recursive: true });
    mkdirSync(book2Dir, { recursive: true });
    await createMp3Fixture(join(book1Dir, 'book1.mp3'), {
      title: 'Reborn as a Demonic Tree',
      artist: 'XKarnation',
    });
    await createMp3Fixture(join(book2Dir, 'book2.mp3'), {
      title: 'Reborn as a Demonic Tree 2',
      artist: 'XKarnation',
    });

    await ctx.deps.scanner.scan();

    const allBooks = ctx.deps.db.select().from(books).all();
    expect(allBooks).toHaveLength(2);
    const folderId = allBooks[0]!.folderId;

    // On a case-sensitive Linux FS without assumeCaseInsensitive, it should be a no-op
    const noopResult = await ensureAncestorDirCasing({
      db: ctx.deps.db,
      sqlite: ctx.deps.sqlite,
      folderRoot: ctx.audiobooksDir,
      targetFolderId: folderId,
      targetRelPath: 'XKarnation/Reborn as a Demonic Tree/Reborn as a Demonic Tree 01',
    });
    expect(noopResult).toEqual([]);
    expect(readdirSync(ctx.audiobooksDir)).toContain('Xkarnation');

    // Simulating a case-insensitive FS (e.g. SMB/NTFS): ancestor dir is renamed & sibling DB paths updated
    const renamed = await ensureAncestorDirCasing({
      db: ctx.deps.db,
      sqlite: ctx.deps.sqlite,
      folderRoot: ctx.audiobooksDir,
      targetFolderId: folderId,
      targetRelPath: 'XKarnation/Reborn as a Demonic Tree/Reborn as a Demonic Tree 01',
      assumeCaseInsensitive: true,
    });
    expect(renamed).toEqual([{ oldPrefix: 'Xkarnation', newPrefix: 'XKarnation' }]);
    expect(readdirSync(ctx.audiobooksDir)).toContain('XKarnation');
    expect(readdirSync(ctx.audiobooksDir)).not.toContain('Xkarnation');

    const updatedBooks = ctx.deps.db.select().from(books).all();
    expect(updatedBooks.map((b) => b.relativePath).sort()).toEqual([
      'XKarnation/Reborn as a Demonic Tree/Reborn as a Demonic Tree 01',
      'XKarnation/Reborn as a Demonic Tree/Reborn as a Demonic Tree 02',
    ]);

    const updatedTracks = ctx.deps.db.select().from(tracks).all();
    expect(updatedTracks.map((t) => t.relativePath).sort()).toEqual([
      'XKarnation/Reborn as a Demonic Tree/Reborn as a Demonic Tree 01/book1.mp3',
      'XKarnation/Reborn as a Demonic Tree/Reborn as a Demonic Tree 02/book2.mp3',
    ]);

    // A subsequent library scan should find 0 updated books (no "Folder renamed/moved")
    const scanOutcome = await ctx.deps.scanner.scan();
    expect(scanOutcome.run.booksUpdated).toBe(0);
    expect(scanOutcome.run.booksAdded).toBe(0);
  });

  it('sorts preview items by primary book number in unnumbered meta-series and book-selection scopes', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };
    const jsonHeaders = { ...authHeaders, 'Content-Type': 'application/json' };

    const entries = [
      {
        folder: 'cc3',
        title: 'House of Flame and Shadow',
        seriesIndex: '3',
      },
      {
        folder: 'cc1',
        title: 'House of Earth and Blood',
        seriesIndex: '1',
      },
      {
        folder: 'cc2',
        title: 'House of Sky and Breath',
        seriesIndex: '2',
      },
    ];

    for (const entry of entries) {
      const dir = join(ctx.audiobooksDir, 'incoming', entry.folder);
      await createMp3Fixture(join(dir, 'audio.mp3'), {
        title: entry.title,
        album: entry.title,
        artist: 'Sarah J. Maas',
      });
      writeFileSync(
        join(dir, 'metadata.json'),
        JSON.stringify({
          title: entry.title,
          author: 'Sarah J. Maas',
          series: [`Crescent City #${entry.seriesIndex}`, 'Maasverse'],
        })
      );
    }

    const libsRes = await ctx.app.request('/api/libraries', { headers: authHeaders });
    const libId = ((await libsRes.json()) as { items: Array<{ id: string }> }).items[0]!.id;
    await ctx.app.request(`/api/libraries/${libId}/scan`, { method: 'POST', headers: authHeaders });

    const seriesList = (
      (await (
        await ctx.app.request(`/api/series?libraryId=${libId}`, { headers: authHeaders })
      ).json()) as { items: Array<{ id: string; name: string }> }
    ).items;
    const maasverseId = seriesList.find((s) => s.name === 'Maasverse')!.id;

    // Series scope for unnumbered meta-series should fall back to primary series + book number
    const seriesPreview = (await (
      await ctx.app.request('/api/organize/preview', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ scope: 'series', seriesId: maasverseId, libraryId: libId }),
      })
    ).json()) as { items: Array<{ bookId: string; title: string; seriesIndex: string | null }> };

    expect(seriesPreview.items.map((i) => i.seriesIndex)).toEqual(['1', '2', '3']);
    expect(seriesPreview.items.map((i) => i.title)).toEqual([
      'House of Earth and Blood',
      'House of Sky and Breath',
      'House of Flame and Shadow',
    ]);

    // Selection scope with out-of-order bookIds should also sort by book number
    const reversedIds = [
      seriesPreview.items[2]!.bookId,
      seriesPreview.items[0]!.bookId,
      seriesPreview.items[1]!.bookId,
    ];
    const booksPreview = (await (
      await ctx.app.request('/api/organize/preview', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ scope: 'books', bookIds: reversedIds }),
      })
    ).json()) as { items: Array<{ title: string; seriesIndex: string | null }> };

    expect(booksPreview.items.map((i) => i.seriesIndex)).toEqual(['1', '2', '3']);
  });
});
