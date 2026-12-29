import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { books, tracks } from '../src/db/schema';
import { setScanUsePathFallback } from '../src/lib/app-settings';
import { convertBookAudio } from '../src/services/audio-converter';
import {
  areDistinctYearPrefixedBooks,
  areSequentialBookPartFiles,
  groupFilesIntoBooks,
  type WalkDirentLike,
  walkAudioFiles,
} from '../src/services/scanner';
import {
  createCoverImage,
  createM4aFixture,
  createM4bWithChaptersAndCover,
  createMp3Fixture,
} from './helpers/fixtures';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

describe('Library Scanner, Stable IDs & Safe Re-scans', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('enforces admin-only scan access', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const user = await registerUser(ctx.app, 'regular');

    const forbidden = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: { Authorization: `Bearer ${user.body.accessToken}` },
    });
    expect(forbidden.status).toBe(403);

    const allowed = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(allowed.status).toBe(200);
  });

  it('scans standalone .m4b (chapters + embedded cover), nested multi-file .mp3 (natural sort + folder cover), and .m4a', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };

    // 1. Standalone root .m4b with 2 embedded chapters + embedded cover
    await createM4bWithChaptersAndCover(join(ctx.audiobooksDir, 'Dune.m4b'), ctx.rootDir, {
      title: 'Dune',
      artist: 'Frank Herbert',
      chapters: [
        { title: 'Opening', startMs: 0, endMs: 1000 },
        { title: 'Arrakis', startMs: 1000, endMs: 2500 },
      ],
      includeCover: true,
    });

    // 2. Nested multi-file .mp3 book with natural filename sort (1, 2, 10) + external cover.jpg
    const mp3Dir = join(ctx.audiobooksDir, 'Brandon Sanderson', 'Mistborn');
    await createMp3Fixture(join(mp3Dir, '10.mp3'), {
      durationSec: 1.0,
      frequency: 440,
      album: 'Mistborn',
      artist: 'Brandon Sanderson',
      title: 'Part 10',
    });
    await createMp3Fixture(join(mp3Dir, '2.mp3'), {
      durationSec: 1.0,
      frequency: 480,
      album: 'Mistborn',
      artist: 'Brandon Sanderson',
      title: 'Part 2',
    });
    await createMp3Fixture(join(mp3Dir, '1.mp3'), {
      durationSec: 1.0,
      frequency: 520,
      album: 'Mistborn',
      artist: 'Brandon Sanderson',
      title: 'Part 1',
    });
    await createCoverImage(join(mp3Dir, 'cover.jpg'), 'green');

    // 3. Standalone .m4a file
    await createM4aFixture(join(ctx.audiobooksDir, 'ShortStory.m4a'), {
      durationSec: 1.2,
      title: 'Short Story',
      artist: 'Jane Doe',
    });

    // Run initial scan
    const scan1Res = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: authHeaders,
    });
    expect(scan1Res.status).toBe(200);
    const scan1 = (await scan1Res.json()) as {
      status: string;
      booksAdded: number;
      tracksScanned: number;
      tracksSkipped: number;
    };
    expect(scan1.status).toBe('completed');
    expect(scan1.booksAdded).toBe(3);
    expect(scan1.tracksScanned).toBe(5);
    expect(scan1.tracksSkipped).toBe(0);

    // Verify book listing
    const listRes = await ctx.app.request('/api/books', { headers: authHeaders });
    expect(listRes.status).toBe(200);
    const list = (await listRes.json()) as {
      total: number;
      items: Array<{
        id: string;
        title: string;
        author: string | null;
        hasCover: boolean;
        coverUrl: string | null;
      }>;
    };
    expect(list.total).toBe(3);

    const duneSummary = list.items.find((b) => b.title === 'Dune')!;
    const mistbornSummary = list.items.find((b) => b.title === 'Mistborn')!;
    const m4aSummary = list.items.find((b) => b.title === 'Short Story')!;
    expect(duneSummary.hasCover).toBe(true);
    expect(mistbornSummary.hasCover).toBe(true);

    // Verify Dune detail has embedded chapters & audio/mp4 mime type
    const duneRes = await ctx.app.request(`/api/books/${duneSummary.id}`, { headers: authHeaders });
    const dune = (await duneRes.json()) as {
      tracks: Array<{ id: string; mimeType: string }>;
      chapters: Array<{ title: string; startSec: number; endSec: number }>;
    };
    expect(dune.tracks).toHaveLength(1);
    expect(dune.tracks[0]!.mimeType).toBe('audio/mp4');
    expect(dune.chapters.map((c) => c.title)).toEqual(['Opening', 'Arrakis']);

    // Verify Dune cover endpoint works + ETag 304
    const coverRes = await ctx.app.request(duneSummary.coverUrl!, { headers: authHeaders });
    expect(coverRes.status).toBe(200);
    expect(coverRes.headers.get('content-type')).toBe('image/jpeg');
    const coverEtag = coverRes.headers.get('etag')!;
    const cover304 = await ctx.app.request(duneSummary.coverUrl!, {
      headers: { ...authHeaders, 'If-None-Match': coverEtag },
    });
    expect(cover304.status).toBe(304);

    // Verify Mistborn tracks are naturally sorted (1.mp3, 2.mp3, 10.mp3)
    const mistbornRes = await ctx.app.request(`/api/books/${mistbornSummary.id}`, {
      headers: authHeaders,
    });
    const mistborn = (await mistbornRes.json()) as {
      tracks: Array<{ id: string; filename: string; trackIndex: number; mimeType: string }>;
    };
    expect(mistborn.tracks.map((t) => t.filename)).toEqual(['1.mp3', '2.mp3', '10.mp3']);
    expect(mistborn.tracks.map((t) => t.trackIndex)).toEqual([0, 1, 2]);
    expect(mistborn.tracks[0]!.mimeType).toBe('audio/mpeg');

    // Verify .m4a mime type is audio/mp4
    const m4aRes = await ctx.app.request(`/api/books/${m4aSummary.id}`, { headers: authHeaders });
    const m4a = (await m4aRes.json()) as { tracks: Array<{ mimeType: string }> };
    expect(m4a.tracks[0]!.mimeType).toBe('audio/mp4');

    // Incremental re-scan skips all 5 unchanged files
    const scan2Res = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: authHeaders,
    });
    const scan2 = (await scan2Res.json()) as {
      tracksScanned: number;
      tracksSkipped: number;
      booksAdded: number;
    };
    expect(scan2.booksAdded).toBe(0);
    expect(scan2.tracksScanned).toBe(0);
    expect(scan2.tracksSkipped).toBe(5);
  });

  it('preserves book ID, track IDs, and user progress when a book folder is renamed/moved', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };

    const oldDir = join(ctx.audiobooksDir, 'Author A', 'Old Folder Name');
    await createMp3Fixture(join(oldDir, '01.mp3'), {
      durationSec: 1.5,
      frequency: 410,
      album: 'The Hobbit',
      artist: 'J.R.R. Tolkien',
    });
    await createMp3Fixture(join(oldDir, '02.mp3'), {
      durationSec: 1.5,
      frequency: 620,
      album: 'The Hobbit',
      artist: 'J.R.R. Tolkien',
    });

    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: authHeaders });
    const list1 = (await (
      await ctx.app.request('/api/books', { headers: authHeaders })
    ).json()) as {
      items: Array<{ id: string }>;
    };
    const originalBookId = list1.items[0]!.id;
    const detail1 = (await (
      await ctx.app.request(`/api/books/${originalBookId}`, { headers: authHeaders })
    ).json()) as { tracks: Array<{ id: string }> };
    const originalTrack2Id = detail1.tracks[1]!.id;

    // Save progress on track 2
    const saveProg = await ctx.app.request(`/api/books/${originalBookId}/progress`, {
      method: 'PUT',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ trackId: originalTrack2Id, positionSec: 0.75 }),
    });
    expect(saveProg.status).toBe(200);

    // Rename the folder on disk and re-scan
    const newDir = join(ctx.audiobooksDir, 'Author A', 'New Folder Name');
    renameSync(oldDir, newDir);

    const rescanRes = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: authHeaders,
    });
    const rescan = (await rescanRes.json()) as {
      status: string;
      booksAdded: number;
      booksMissing: number;
      tracksMoved: number;
    };
    expect(rescan.status).toBe('completed');
    expect(rescan.booksAdded).toBe(0);
    expect(rescan.booksMissing).toBe(0);
    expect(rescan.tracksMoved).toBe(2);

    // Book ID, track IDs, and user progress are 100% preserved!
    const detail2Res = await ctx.app.request(`/api/books/${originalBookId}`, {
      headers: authHeaders,
    });
    expect(detail2Res.status).toBe(200);
    const detail2 = (await detail2Res.json()) as {
      id: string;
      tracks: Array<{ id: string }>;
      progress: { trackId: string; positionSec: number } | null;
    };
    expect(detail2.id).toBe(originalBookId);
    expect(detail2.tracks[1]!.id).toBe(originalTrack2Id);
    expect(detail2.progress?.trackId).toBe(originalTrack2Id);
    expect(detail2.progress?.positionSec).toBe(0.75);
  });

  it('aborts on empty library mount guardrail and supports soft-delete + explicit admin prune', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };

    const book1Path = join(ctx.audiobooksDir, 'KeepMe.mp3');
    const book2Path = join(ctx.audiobooksDir, 'RemoveMe.mp3');
    await createMp3Fixture(book1Path, { durationSec: 1.0, frequency: 440, title: 'Keep Me' });
    await createMp3Fixture(book2Path, { durationSec: 1.0, frequency: 550, title: 'Remove Me' });

    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: authHeaders });

    // Remove ONE book -> soft-deleted (missing_at set), NOT purged
    rmSync(book2Path);
    const partialScanRes = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: authHeaders,
    });
    const partialScan = (await partialScanRes.json()) as { status: string; booksMissing: number };
    expect(partialScan.status).toBe('completed');
    expect(partialScan.booksMissing).toBe(1);

    // Normal listing hides missing book; admin includeMissing=true shows it
    const activeList = (await (
      await ctx.app.request('/api/books', { headers: authHeaders })
    ).json()) as { total: number };
    expect(activeList.total).toBe(1);

    const allList = (await (
      await ctx.app.request('/api/books?includeMissing=true', { headers: authHeaders })
    ).json()) as { total: number };
    expect(allList.total).toBe(2);

    // Now remove the last book too -> empty-mount guardrail aborts (422) and protects KeepMe!
    rmSync(book1Path);
    const emptyScanRes = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: authHeaders,
    });
    expect(emptyScanRes.status).toBe(422);

    const stillActive = (await (
      await ctx.app.request('/api/books', { headers: authHeaders })
    ).json()) as { total: number };
    expect(stillActive.total).toBe(1);

    // Explicit admin prune removes the already soft-deleted RemoveMe book
    const pruneRes = await ctx.app.request('/api/admin/library/missing', {
      method: 'DELETE',
      headers: authHeaders,
    });
    expect(pruneRes.status).toBe(200);
    const pruned = (await pruneRes.json()) as { booksPruned: number; tracksPruned: number };
    expect(pruned.booksPruned).toBe(1);
    expect(pruned.tracksPruned).toBe(1);
  });

  it('lists missing books and allows purging individual soft-deleted books (admin only)', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const regular = await registerUser(ctx.app, 'regular');
    const adminHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };
    const userHeaders = { Authorization: `Bearer ${regular.body.accessToken}` };

    const keepPath = join(ctx.audiobooksDir, 'ActiveBook.mp3');
    const missing1Path = join(ctx.audiobooksDir, 'MissingOne.mp3');
    const missing2Path = join(ctx.audiobooksDir, 'MissingTwo.mp3');
    await createMp3Fixture(keepPath, { durationSec: 1.0, frequency: 440, title: 'Active Book' });
    await createMp3Fixture(missing1Path, {
      durationSec: 1.0,
      frequency: 520,
      title: 'Missing One',
    });
    await createMp3Fixture(missing2Path, {
      durationSec: 1.0,
      frequency: 600,
      title: 'Missing Two',
    });

    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: adminHeaders });

    // Remove two books and re-scan
    rmSync(missing1Path);
    rmSync(missing2Path);
    const scanRes = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: adminHeaders,
    });
    expect(scanRes.status).toBe(200);

    // Non-admin cannot access missing library endpoints
    const forbiddenList = await ctx.app.request('/api/admin/library/missing', {
      headers: userHeaders,
    });
    expect(forbiddenList.status).toBe(403);

    // Admin lists missing books with relativePath and missingTrackCount
    const listRes = await ctx.app.request('/api/admin/library/missing', {
      headers: adminHeaders,
    });
    expect(listRes.status).toBe(200);
    const missingList = (await listRes.json()) as {
      total: number;
      orphanedTracksCount: number;
      items: Array<{
        id: string;
        title: string;
        relativePath: string;
        missingAt: string | null;
        missingTrackCount: number;
      }>;
    };
    expect(missingList.total).toBe(2);
    expect(missingList.orphanedTracksCount).toBe(0);
    const missingOne = missingList.items.find((b) => b.title === 'Missing One')!;
    const missingTwo = missingList.items.find((b) => b.title === 'Missing Two')!;
    expect(missingOne.relativePath).toBe('MissingOne.mp3');
    expect(missingOne.missingAt).not.toBeNull();
    expect(missingOne.missingTrackCount).toBe(1);

    // Cannot purge an active book via single missing prune endpoint
    const activeBooksRes = await ctx.app.request('/api/books', { headers: adminHeaders });
    const activeBooks = (await activeBooksRes.json()) as { items: Array<{ id: string }> };
    const activeId = activeBooks.items[0]!.id;
    const activePurgeRes = await ctx.app.request(`/api/admin/library/missing/${activeId}`, {
      method: 'DELETE',
      headers: adminHeaders,
    });
    expect(activePurgeRes.status).toBe(404);

    // Purge only Missing One
    const purgeOneRes = await ctx.app.request(`/api/admin/library/missing/${missingOne.id}`, {
      method: 'DELETE',
      headers: adminHeaders,
    });
    expect(purgeOneRes.status).toBe(200);
    const purgeOne = (await purgeOneRes.json()) as { booksPruned: number; tracksPruned: number };
    expect(purgeOne.booksPruned).toBe(1);
    expect(purgeOne.tracksPruned).toBe(1);

    // Missing Two remains until purged
    const afterListRes = await ctx.app.request('/api/admin/library/missing', {
      headers: adminHeaders,
    });
    const afterList = (await afterListRes.json()) as {
      total: number;
      items: Array<{ id: string }>;
    };
    expect(afterList.total).toBe(1);
    expect(afterList.items[0]!.id).toBe(missingTwo.id);
  });

  it('auto-prunes replaced tracks when multi-file book is externally merged into a single file', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const adminHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };

    const bookDir = join(ctx.audiobooksDir, 'MergedBook');
    const part1 = join(bookDir, '01.mp3');
    const part2 = join(bookDir, '02.mp3');
    await createMp3Fixture(part1, { durationSec: 2.0, frequency: 440, album: 'Merged Book' });
    await createMp3Fixture(part2, { durationSec: 2.0, frequency: 520, album: 'Merged Book' });

    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: adminHeaders });

    // Simulate external merge: replace the two 2s files with one 4s file
    rmSync(part1);
    rmSync(part2);
    await createMp3Fixture(join(bookDir, 'MergedBook.mp3'), {
      durationSec: 4.0,
      frequency: 480,
      album: 'Merged Book',
    });

    const rescanRes = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: adminHeaders,
    });
    expect(rescanRes.status).toBe(200);

    const missingRes = await ctx.app.request('/api/admin/library/missing', {
      headers: adminHeaders,
    });
    expect(missingRes.status).toBe(200);
    const missing = (await missingRes.json()) as {
      total: number;
      orphanedTracksCount: number;
      booksWithMissingTracks: Array<{ bookId: string }>;
    };
    expect(missing.total).toBe(0);
    expect(missing.orphanedTracksCount).toBe(0);
    expect(missing.booksWithMissingTracks).toEqual([]);
  });

  it('soft-deletes genuinely missing tracks and reports affected active books in booksWithMissingTracks', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const adminHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };

    const bookDir = join(ctx.audiobooksDir, 'PartialBook');
    const part1 = join(bookDir, '01.mp3');
    const part2 = join(bookDir, '02.mp3');
    await createMp3Fixture(part1, { durationSec: 2.0, frequency: 440, album: 'Partial Book' });
    await createMp3Fixture(part2, { durationSec: 2.0, frequency: 520, album: 'Partial Book' });

    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: adminHeaders });

    // Remove one track without replacing it
    rmSync(part2);
    const rescanRes = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: adminHeaders,
    });
    expect(rescanRes.status).toBe(200);

    const missingRes = await ctx.app.request('/api/admin/library/missing', {
      headers: adminHeaders,
    });
    expect(missingRes.status).toBe(200);
    const missing = (await missingRes.json()) as {
      total: number;
      orphanedTracksCount: number;
      booksWithMissingTracks: Array<{
        bookId: string;
        title: string;
        missingTracks: Array<{ filename: string; relativePath: string }>;
      }>;
    };
    expect(missing.total).toBe(0);
    expect(missing.orphanedTracksCount).toBe(1);
    expect(missing.booksWithMissingTracks).toHaveLength(1);
    expect(missing.booksWithMissingTracks[0]!.title).toBe('Partial Book');
    expect(missing.booksWithMissingTracks[0]!.missingTracks).toHaveLength(1);
    expect(missing.booksWithMissingTracks[0]!.missingTracks[0]!.filename).toBe('02.mp3');
  });

  it('detects sequential multi-part book filenames without false-matching separate books', () => {
    // True positives: sequential parts of a single audiobook
    expect(
      areSequentialBookPartFiles([
        'Escape Adventures on Terra, Book 2 (Unabridged) - 01.m4b',
        'Escape Adventures on Terra, Book 2 (Unabridged) - 02.m4b',
        'Escape Adventures on Terra, Book 2 (Unabridged) - 63.m4b',
      ])
    ).toBe(true);
    expect(areSequentialBookPartFiles(['Dune - Part 1.m4b', 'Dune - Part 2.m4b'])).toBe(true);
    expect(areSequentialBookPartFiles(['Dune (Part 1 of 3).m4b', 'Dune (Part 2 of 3).m4b'])).toBe(
      true
    );
    expect(areSequentialBookPartFiles(['Dune (1 of 2).m4b', 'Dune (2 of 2).m4b'])).toBe(true);
    expect(areSequentialBookPartFiles(['01.m4b', '02.m4b', '03.m4b'])).toBe(true);
    expect(
      areSequentialBookPartFiles(['01 - Prologue.m4b', '02 - Chapter 1.m4b', '03 - Epilogue.m4b'])
    ).toBe(true);
    expect(areSequentialBookPartFiles(['01 - Dune.m4b', '02 - Dune.m4b'])).toBe(true);
    expect(areSequentialBookPartFiles(['Dune (01).m4b', 'Dune (02).m4b'])).toBe(true);
    expect(areSequentialBookPartFiles(['Dune 01.m4b', 'Dune 02.m4b', 'Dune 10.m4b'])).toBe(true);
    expect(
      areSequentialBookPartFiles(['MISTBORN0301.m4b', 'MISTBORN0302.m4b', 'MISTBORN0303.m4b'])
    ).toBe(true);
    expect(
      areSequentialBookPartFiles(['MISTBORN1001.m4b', 'MISTBORN1002.m4b', 'MISTBORN1003.m4b'])
    ).toBe(true);
    expect(areSequentialBookPartFiles(['Dune01.m4b', 'Dune02.m4b', 'Dune10.m4b'])).toBe(true);

    // True negatives: separate books sharing a folder
    expect(areSequentialBookPartFiles(['Book1.m4b', 'Book2.m4b'])).toBe(false);
    expect(areSequentialBookPartFiles(['Book01.m4b', 'Book02.m4b'])).toBe(false);
    expect(areSequentialBookPartFiles(['Book 1.m4b', 'Book 2.m4b'])).toBe(false);
    expect(areSequentialBookPartFiles(['Mistborn Book 01.m4b', 'Mistborn Book 02.m4b'])).toBe(
      false
    );
    expect(areSequentialBookPartFiles(['Mistborn #01.m4b', 'Mistborn #02.m4b'])).toBe(false);
    expect(areSequentialBookPartFiles(['Harry Potter 1.m4b', 'Harry Potter 2.m4b'])).toBe(false);
    expect(areSequentialBookPartFiles(['HarryPotter1.m4b', 'HarryPotter2.m4b'])).toBe(false);
    expect(areSequentialBookPartFiles(['Anthology2021.m4b', 'Anthology2022.m4b'])).toBe(false);
    expect(
      areSequentialBookPartFiles(['01 - The Final Empire.m4b', '02 - The Well of Ascension.m4b'])
    ).toBe(false);
    expect(areSequentialBookPartFiles(['Dune.m4b', 'Dune Messiah.m4b'])).toBe(false);
  });

  it('splits year-prefixed multi-book .mp3 folders (e.g. Short Stories) into separate books while preserving single-book folders', () => {
    const shortStoryFiles = [
      '2001 - Alien Animal Encounters.mp3',
      '2001 - Alien Animal Encounters (V) 96k 00.12.55 {8.9mb}.mp3',
      '2008 - Utere Nihil Non Extra Quiritationem Suis (Juliani) 64k 01.44.29 {48.1mb}.mp3',
      '2009 - Judge Sn Goes Golfing.mp3',
      '2009 - The Tale of the Wicked.mp3',
      '2012 - Muse of Fire.mp3',
    ];
    expect(areDistinctYearPrefixedBooks(shortStoryFiles)).toBe(true);

    // Same year only, part labels, or non-year files should NOT match
    expect(areDistinctYearPrefixedBooks(['2001 - Part 1.mp3', '2001 - Part 2.mp3'])).toBe(false);
    expect(areDistinctYearPrefixedBooks(['2001 - Chapter 1.mp3', '2002 - Chapter 2.mp3'])).toBe(
      false
    );
    expect(areDistinctYearPrefixedBooks(['2001 - Story A.mp3', '2001 - Story B.mp3'])).toBe(false);
    expect(areDistinctYearPrefixedBooks(['01 - Opening.mp3', '02 - Chapter 1.mp3'])).toBe(false);

    const makeDiscovered = (dirRelPath: string, filename: string) => ({
      folderId: 'inbox',
      folderFullPath: '/inbox',
      absPath: `/inbox/${dirRelPath}/${filename}`,
      relPath: `${dirRelPath}/${filename}`,
      dirRelPath,
      filename,
      ext: '.mp3',
      sizeBytes: 1024,
      mtimeMs: 1000,
    });

    const dir = 'John Scalzi Collection/John Scalzi - Short Stories';
    const discovered = shortStoryFiles.map((f) => makeDiscovered(dir, f));

    // Without cover.jpg / metadata.json / .cue -> split into 6 standalone books
    const splitGroups = groupFilesIntoBooks(discovered, 'inbox', '/inbox', new Map());
    expect(splitGroups).toHaveLength(6);
    expect(splitGroups.every((g) => g.isSingleFile && g.files.length === 1)).toBe(true);
    expect(splitGroups.map((g) => g.bookRelPath)).toEqual(
      shortStoryFiles.map((f) => `${dir}/${f}`)
    );

    // With folder cover.jpg -> stays grouped as 1 folder book
    const withCoverGroups = groupFilesIntoBooks(
      discovered,
      'inbox',
      '/inbox',
      new Map([[dir, [`/inbox/${dir}/cover.jpg`]]])
    );
    expect(withCoverGroups).toHaveLength(1);
    expect(withCoverGroups[0]!.files).toHaveLength(6);

    // With folder metadata.json -> stays grouped as 1 folder book
    const withMetaGroups = groupFilesIntoBooks(
      discovered,
      'inbox',
      '/inbox',
      new Map(),
      new Set([dir])
    );
    expect(withMetaGroups).toHaveLength(1);
    expect(withMetaGroups[0]!.files).toHaveLength(6);
  });

  it('groups multi-part .m4b folders into one book (with metadata.json or sequential names) while keeping distinct .m4b books separate', async () => {
    ctx = createTestContext();
    setScanUsePathFallback(ctx.deps.db, true);
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };

    // 1. Multi-part sequential .m4b book with folder metadata.json + cover.jpg
    const seqDir = join(
      ctx.audiobooksDir,
      'R.A. Mejia',
      'Adventures on Terra',
      '2 Escape Adventures on Terra'
    );
    await createM4aFixture(
      join(seqDir, 'Escape Adventures on Terra, Book 2 (Unabridged) - 01.m4b'),
      {
        durationSec: 1.0,
        frequency: 440,
        title: 'Escape: Adventures on Terra, Book 2',
        artist: 'R.A. Mejia',
      }
    );
    await createM4aFixture(
      join(seqDir, 'Escape Adventures on Terra, Book 2 (Unabridged) - 02.m4b'),
      {
        durationSec: 1.0,
        frequency: 480,
        title: 'Escape: Adventures on Terra, Book 2',
        artist: 'R.A. Mejia',
      }
    );
    await createM4aFixture(
      join(seqDir, 'Escape Adventures on Terra, Book 2 (Unabridged) - 10.m4b'),
      {
        durationSec: 1.0,
        frequency: 520,
        title: 'Escape: Adventures on Terra, Book 2',
        artist: 'R.A. Mejia',
      }
    );
    await createCoverImage(join(seqDir, 'cover.jpg'), 'purple');
    writeFileSync(
      join(seqDir, 'metadata.json'),
      JSON.stringify({
        title: 'Escape',
        authors: ['R.A. Mejia'],
        series: [{ name: 'Adventures on Terra', sequence: '2' }],
        description: 'Sidecar description loaded from folder metadata.json',
      })
    );

    // 2. Multi-part sequential .m4b book WITHOUT metadata.json or cover.jpg (filename heuristic only)
    const heuristicDir = join(ctx.audiobooksDir, 'Author B', 'Some Series', '01 - Split Book');
    await createM4aFixture(join(heuristicDir, 'Split Book - 01.m4b'), {
      durationSec: 1.0,
      frequency: 420,
      title: 'Split Book',
      artist: 'Author B',
    });
    await createM4aFixture(join(heuristicDir, 'Split Book - 02.m4b'), {
      durationSec: 1.0,
      frequency: 460,
      title: 'Split Book',
      artist: 'Author B',
    });

    // 3. Distinct standalone .m4b books sharing an author folder (no metadata.json / cover.jpg)
    const authorDir = join(ctx.audiobooksDir, 'Frank Herbert');
    await createM4aFixture(join(authorDir, 'Dune.m4b'), {
      durationSec: 1.0,
      frequency: 500,
      title: 'Dune',
      artist: 'Frank Herbert',
    });
    await createM4aFixture(join(authorDir, 'Dune Messiah.m4b'), {
      durationSec: 1.0,
      frequency: 540,
      title: 'Dune Messiah',
      artist: 'Frank Herbert',
    });

    const scanRes = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: authHeaders,
    });
    expect(scanRes.status).toBe(200);
    const scan = (await scanRes.json()) as {
      status: string;
      booksAdded: number;
      tracksScanned: number;
    };
    expect(scan.status).toBe('completed');
    // 1 (Escape) + 1 (Split Book) + 2 (Dune, Dune Messiah) = 4 books total
    expect(scan.booksAdded).toBe(4);
    expect(scan.tracksScanned).toBe(7);

    const listRes = await ctx.app.request('/api/books', { headers: authHeaders });
    const list = (await listRes.json()) as {
      total: number;
      items: Array<{
        id: string;
        title: string;
        series: string | null;
        seriesIndex: string | null;
      }>;
    };
    expect(list.total).toBe(4);

    // Escape should be a single folder-based book reading metadata.json with 3 naturally sorted tracks
    const escapeBook = list.items.find((b) => b.title === 'Escape')!;
    expect(escapeBook).toBeDefined();
    expect(escapeBook.series).toBe('Adventures on Terra');
    expect(escapeBook.seriesIndex).toBe('2');

    const escapeDetail = (await (
      await ctx.app.request(`/api/books/${escapeBook.id}`, { headers: authHeaders })
    ).json()) as {
      description: string | null;
      isSingleFile: boolean;
      tracks: Array<{ filename: string }>;
    };
    expect(escapeDetail.isSingleFile).toBe(false);
    expect(escapeDetail.description).toBe('Sidecar description loaded from folder metadata.json');
    expect(escapeDetail.tracks.map((t) => t.filename)).toEqual([
      'Escape Adventures on Terra, Book 2 (Unabridged) - 01.m4b',
      'Escape Adventures on Terra, Book 2 (Unabridged) - 02.m4b',
      'Escape Adventures on Terra, Book 2 (Unabridged) - 10.m4b',
    ]);

    // Check metadata sources endpoint sees the folder metadata.json
    const metaSources = (await (
      await ctx.app.request(`/api/books/${escapeBook.id}/metadata-sources`, {
        headers: authHeaders,
      })
    ).json()) as { sidecar: { exists: boolean; relativePath: string | null } };
    expect(metaSources.sidecar.exists).toBe(true);
    expect(metaSources.sidecar.relativePath).toContain(
      '2 Escape Adventures on Terra/metadata.json'
    );

    // Split Book should be 1 book with 2 tracks and inferred series "Some Series"
    const splitBook = list.items.find((b) => b.title === 'Split Book')!;
    expect(splitBook).toBeDefined();
    expect(splitBook.series).toBe('Some Series');
    const splitDetail = (await (
      await ctx.app.request(`/api/books/${splitBook.id}`, { headers: authHeaders })
    ).json()) as { tracks: Array<{ filename: string }> };
    expect(splitDetail.tracks).toHaveLength(2);

    // Dune and Dune Messiah remain 2 separate standalone books
    expect(list.items.find((b) => b.title === 'Dune')).toBeDefined();
    expect(list.items.find((b) => b.title === 'Dune Messiah')).toBeDefined();
  });

  it('cleanly merges previously split standalone .m4b books into a folder book on re-scan without losing chapters or leaving ghost missing books', async () => {
    ctx = createTestContext();
    setScanUsePathFallback(ctx.deps.db, true);
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };

    // Start with 2 .m4b files with non-sequential names and no metadata.json -> initially scanned as 2 standalone books
    const bookDir = join(ctx.audiobooksDir, 'Author X', 'Real Series', 'Merged Book Folder');
    await createM4bWithChaptersAndCover(join(bookDir, 'Alpha.m4b'), ctx.rootDir, {
      title: 'Merged Book',
      artist: 'Author X',
      chapters: [{ title: 'Alpha Chapter', startMs: 0, endMs: 1500 }],
      includeCover: false,
    });
    await createM4bWithChaptersAndCover(join(bookDir, 'Beta.m4b'), ctx.rootDir, {
      title: 'Merged Book',
      artist: 'Author X',
      chapters: [{ title: 'Beta Chapter', startMs: 0, endMs: 1500 }],
      includeCover: false,
    });

    const scan1 = (await (
      await ctx.app.request('/api/admin/scan', { method: 'POST', headers: authHeaders })
    ).json()) as { booksAdded: number };
    expect(scan1.booksAdded).toBe(2);

    const list1 = (await (
      await ctx.app.request('/api/books', { headers: authHeaders })
    ).json()) as { total: number; items: Array<{ id: string; series: string | null }> };
    expect(list1.total).toBe(2);
    // Before merge, fallback series was the book folder name itself
    expect(list1.items[0]!.series).toBe('Merged Book Folder');

    // Now add folder-level metadata.json so the scanner treats the folder as one multi-file book
    writeFileSync(
      join(bookDir, 'metadata.json'),
      JSON.stringify({
        title: 'Merged Book',
        authors: ['Author X'],
        series: [{ name: 'Real Series', sequence: '1' }],
      })
    );

    const scan2 = (await (
      await ctx.app.request('/api/admin/scan', { method: 'POST', headers: authHeaders })
    ).json()) as { status: string; booksMissing: number; booksUpdated: number };
    expect(scan2.status).toBe('completed');
    expect(scan2.booksMissing).toBe(0);
    expect(scan2.booksUpdated).toBe(1);

    // Only 1 active book exists, 0 missing ghost books
    const list2 = (await (
      await ctx.app.request('/api/books?includeMissing=true', { headers: authHeaders })
    ).json()) as {
      total: number;
      items: Array<{ id: string; title: string; series: string | null }>;
    };
    expect(list2.total).toBe(1);
    expect(list2.items[0]!.series).toBe('Real Series');

    // Both tracks and both tracks' embedded chapters are preserved on the merged book
    const detail = (await (
      await ctx.app.request(`/api/books/${list2.items[0]!.id}`, { headers: authHeaders })
    ).json()) as {
      isSingleFile: boolean;
      tracks: Array<{ filename: string }>;
      chapters: Array<{ title: string }>;
    };
    expect(detail.isSingleFile).toBe(false);
    expect(detail.tracks.map((t) => t.filename)).toEqual(['Alpha.m4b', 'Beta.m4b']);
    expect(detail.chapters.map((c) => c.title)).toEqual(['Alpha Chapter', 'Beta Chapter']);

    // Bogus "Merged Book Folder" series was cleaned up
    const seriesList = (await (
      await ctx.app.request('/api/series', { headers: authHeaders })
    ).json()) as { items: Array<{ name: string }> };
    expect(seriesList.items.map((s) => s.name)).toEqual(['Real Series']);
  });

  it('persists added, updated (with reasons), and missing books per scan run and serves GET /api/admin/scan/:runId/items', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const regular = await registerUser(ctx.app, 'regular');
    const authHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };

    const bookADir = join(ctx.audiobooksDir, 'Author A', 'Alpha Book');
    const bookBDir = join(ctx.audiobooksDir, 'Author B', 'Beta Book');
    const bookCDir = join(ctx.audiobooksDir, 'Author C', 'Gamma Book');

    await createMp3Fixture(join(bookADir, '01.mp3'), {
      durationSec: 1.0,
      frequency: 440,
      album: 'Alpha Book',
      artist: 'Author A',
      title: 'Alpha Book',
    });
    await createMp3Fixture(join(bookBDir, '01.mp3'), {
      durationSec: 1.0,
      frequency: 520,
      album: 'Beta Book',
      artist: 'Author B',
      title: 'Beta Book',
    });
    await createMp3Fixture(join(bookCDir, '01.mp3'), {
      durationSec: 1.0,
      frequency: 600,
      album: 'Gamma Book',
      artist: 'Author C',
      title: 'Gamma Book',
    });

    // 1. Initial scan records all 3 added books
    const scan1 = (await (
      await ctx.app.request('/api/admin/scan', { method: 'POST', headers: authHeaders })
    ).json()) as { id: string; booksAdded: number; booksUpdated: number; booksMissing: number };
    expect(scan1.booksAdded).toBe(3);

    // Non-admin is forbidden; unknown run ID returns 404
    const forbidden = await ctx.app.request(`/api/admin/scan/${scan1.id}/items`, {
      headers: { Authorization: `Bearer ${regular.body.accessToken}` },
    });
    expect(forbidden.status).toBe(403);

    const notFound = await ctx.app.request(
      '/api/admin/scan/00000000-0000-4000-8000-000000000000/items',
      { headers: authHeaders }
    );
    expect(notFound.status).toBe(404);

    const items1Res = await ctx.app.request(`/api/admin/scan/${scan1.id}/items`, {
      headers: authHeaders,
    });
    expect(items1Res.status).toBe(200);
    const items1 = (await items1Res.json()) as {
      runId: string;
      total: number;
      items: Array<{
        bookId: string | null;
        title: string;
        author: string | null;
        action: string;
        reasons: string[];
      }>;
    };
    expect(items1.runId).toBe(scan1.id);
    expect(items1.total).toBe(3);
    expect(items1.items.map((i) => i.title)).toEqual(['Alpha Book', 'Beta Book', 'Gamma Book']);
    expect(items1.items.every((i) => i.action === 'added' && i.bookId !== null)).toBe(true);

    // 2. Modify Book A (sidecar metadata + external cover), rename Book B folder, remove Book C
    writeFileSync(
      join(bookADir, 'metadata.json'),
      JSON.stringify({
        title: 'Alpha Book Revised',
        series: [{ name: 'Alpha Saga', sequence: '1' }],
      })
    );
    await createCoverImage(join(bookADir, 'cover.jpg'), 'blue');
    renameSync(bookBDir, join(ctx.audiobooksDir, 'Author B', 'Beta Book Renamed'));
    rmSync(bookCDir, { recursive: true, force: true });

    const scan2 = (await (
      await ctx.app.request('/api/admin/scan', { method: 'POST', headers: authHeaders })
    ).json()) as { id: string; booksAdded: number; booksUpdated: number; booksMissing: number };
    expect(scan2.booksAdded).toBe(0);
    expect(scan2.booksUpdated).toBe(2);
    expect(scan2.booksMissing).toBe(1);

    const items2 = (await (
      await ctx.app.request(`/api/admin/scan/${scan2.id}/items`, { headers: authHeaders })
    ).json()) as {
      total: number;
      items: Array<{
        bookId: string | null;
        title: string;
        action: string;
        reasons: string[];
      }>;
    };
    expect(items2.total).toBe(3);
    // Updated items come first, then missing
    expect(items2.items.map((i) => ({ title: i.title, action: i.action }))).toEqual([
      { title: 'Alpha Book Revised', action: 'updated' },
      { title: 'Beta Book', action: 'updated' },
      { title: 'Gamma Book', action: 'missing' },
    ]);

    const alphaItem = items2.items[0]!;
    expect(alphaItem.reasons).toContain('Metadata (title, series)');
    expect(alphaItem.reasons).toContain('Cover refreshed');

    const betaItem = items2.items[1]!;
    expect(betaItem.reasons).toContain('Folder renamed/moved');

    // Action query filter works
    const updatedOnly = (await (
      await ctx.app.request(`/api/admin/scan/${scan2.id}/items?action=updated`, {
        headers: authHeaders,
      })
    ).json()) as { total: number; items: Array<{ action: string }> };
    expect(updatedOnly.total).toBe(2);
    expect(updatedOnly.items.every((i) => i.action === 'updated')).toBe(true);

    const missingOnly = (await (
      await ctx.app.request(`/api/admin/scan/${scan2.id}/items?action=missing`, {
        headers: authHeaders,
      })
    ).json()) as { total: number; items: Array<{ title: string; action: string }> };
    expect(missingOnly.total).toBe(1);
    expect(missingOnly.items[0]!.title).toBe('Gamma Book');

    // 3. Restore Book C on disk -> recorded as updated with "Restored" reason
    await createMp3Fixture(join(bookCDir, '01.mp3'), {
      durationSec: 1.0,
      frequency: 600,
      album: 'Gamma Book',
      artist: 'Author C',
      title: 'Gamma Book',
    });
    const scan3 = (await (
      await ctx.app.request('/api/admin/scan', { method: 'POST', headers: authHeaders })
    ).json()) as { id: string; booksUpdated: number };
    expect(scan3.booksUpdated).toBe(1);

    const items3 = (await (
      await ctx.app.request(`/api/admin/scan/${scan3.id}/items`, { headers: authHeaders })
    ).json()) as { items: Array<{ title: string; action: string; reasons: string[] }> };
    expect(items3.items).toHaveLength(1);
    expect(items3.items[0]!.title).toBe('Gamma Book');
    expect(items3.items[0]!.action).toBe('updated');
    expect(items3.items[0]!.reasons).toContain('Restored');

    // 4. Retention pruning removes items from older runs while keeping latest runs
    ctx.deps.scanner.pruneOldScanRunItems(scan3.id, 1);
    const prunedRun1 = (await (
      await ctx.app.request(`/api/admin/scan/${scan1.id}/items`, { headers: authHeaders })
    ).json()) as { total: number };
    const keptRun3 = (await (
      await ctx.app.request(`/api/admin/scan/${scan3.id}/items`, { headers: authHeaders })
    ).json()) as { total: number };
    expect(prunedRun1.total).toBe(0);
    expect(keptRun3.total).toBe(1);
  });

  it('enforces admin access and status codes on scan cancel endpoints', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const regular = await registerUser(ctx.app, 'regular');
    const adminHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };
    const userHeaders = { Authorization: `Bearer ${regular.body.accessToken}` };

    const completedRun = (await (
      await ctx.app.request('/api/admin/scan', { method: 'POST', headers: adminHeaders })
    ).json()) as { id: string; libraryId: string; status: string };
    expect(completedRun.status).toBe('completed');

    // Non-admin rejected on both cancel endpoints
    const forbiddenAdminCancel = await ctx.app.request(
      `/api/admin/scan/${completedRun.id}/cancel`,
      { method: 'POST', headers: userHeaders }
    );
    expect(forbiddenAdminCancel.status).toBe(403);

    const forbiddenLibCancel = await ctx.app.request(
      `/api/libraries/${completedRun.libraryId}/scan/cancel`,
      { method: 'POST', headers: userHeaders }
    );
    expect(forbiddenLibCancel.status).toBe(403);

    // Unknown runId -> 404
    const missingRun = await ctx.app.request(
      '/api/admin/scan/00000000-0000-0000-0000-000000000000/cancel',
      { method: 'POST', headers: adminHeaders }
    );
    expect(missingRun.status).toBe(404);

    // Already-completed run -> 409 with run details
    const notRunning = await ctx.app.request(`/api/admin/scan/${completedRun.id}/cancel`, {
      method: 'POST',
      headers: adminHeaders,
    });
    expect(notRunning.status).toBe(409);
    const notRunningBody = (await notRunning.json()) as { run: { id: string; status: string } };
    expect(notRunningBody.run.id).toBe(completedRun.id);
    expect(notRunningBody.run.status).toBe('completed');

    // Unknown library -> 404; idle library -> 409
    const missingLib = await ctx.app.request(
      '/api/libraries/00000000-0000-0000-0000-000000000000/scan/cancel',
      { method: 'POST', headers: adminHeaders }
    );
    expect(missingLib.status).toBe(404);

    const idleLib = await ctx.app.request(`/api/libraries/${completedRun.libraryId}/scan/cancel`, {
      method: 'POST',
      headers: adminHeaders,
    });
    expect(idleLib.status).toBe(409);
  });

  it('cancels an in-progress scan cleanly without marking unseen books as missing and releases lock', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };

    // Initial library with 3 existing books
    for (let i = 1; i <= 3; i++) {
      await createMp3Fixture(
        join(ctx.audiobooksDir, `Author ${i}`, `Existing Book ${i}`, '01.mp3'),
        {
          durationSec: 1.0,
          frequency: 400 + i * 20,
          album: `Existing Book ${i}`,
          artist: `Author ${i}`,
          title: `Existing Book ${i}`,
        }
      );
    }

    const initialScan = (await (
      await ctx.app.request('/api/admin/scan', { method: 'POST', headers: authHeaders })
    ).json()) as { status: string; booksAdded: number };
    expect(initialScan.status).toBe('completed');
    expect(initialScan.booksAdded).toBe(3);

    // Touch mtime on existing books and add 5 new books so all 8 books must be probed
    const bumpedMtime = new Date(Date.now() + 5_000);
    for (let i = 1; i <= 3; i++) {
      utimesSync(
        join(ctx.audiobooksDir, `Author ${i}`, `Existing Book ${i}`, '01.mp3'),
        bumpedMtime,
        bumpedMtime
      );
    }
    for (let i = 4; i <= 8; i++) {
      await createMp3Fixture(join(ctx.audiobooksDir, `Author ${i}`, `New Book ${i}`, '01.mp3'), {
        durationSec: 1.0,
        frequency: 400 + i * 20,
        album: `New Book ${i}`,
        artist: `Author ${i}`,
        title: `New Book ${i}`,
      });
    }

    const observedPhases: string[] = [];
    const observedRunStatuses: string[] = [];
    let cancelPromise: Promise<Response> | null = null;
    let cancelTriggeredAtProcessed = -1;

    const unsubscribe = ctx.deps.events.subscribe((ev) => {
      if (ev.type === 'scan_progress') {
        observedPhases.push(ev.progress.phase);
        if (ev.progress.phase === 'scanning' && ev.progress.processedBooks >= 1 && !cancelPromise) {
          cancelTriggeredAtProcessed = ev.progress.processedBooks;
          cancelPromise = Promise.resolve(
            ctx.app.request(`/api/admin/scan/${ev.progress.runId}/cancel`, {
              method: 'POST',
              headers: authHeaders,
            })
          );
        }
      } else if (ev.type === 'scan_status') {
        observedRunStatuses.push(ev.run.status);
      }
    });

    try {
      const startRes = await ctx.app.request('/api/admin/scan?async=true', {
        method: 'POST',
        headers: authHeaders,
      });
      expect(startRes.status).toBe(202);
      const startedRun = (await startRes.json()) as { id: string; status: string };
      expect(startedRun.status).toBe('running');

      // Wait briefly until the first book triggers cancellation
      const deadline = Date.now() + 10_000;
      while (!cancelPromise && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 10));
      }
      expect(cancelPromise).not.toBeNull();
      expect(cancelTriggeredAtProcessed).toBeGreaterThanOrEqual(1);
      expect(cancelTriggeredAtProcessed).toBeLessThan(8);

      const cancelRes = await cancelPromise!;
      expect(cancelRes.status).toBe(200);
      const cancelledRun = (await cancelRes.json()) as {
        id: string;
        status: string;
        finishedAt: string | null;
        booksAdded: number;
        booksUpdated: number;
        booksMissing: number;
        error: string | null;
      };

      expect(cancelledRun.id).toBe(startedRun.id);
      expect(cancelledRun.status).toBe('cancelled');
      expect(cancelledRun.finishedAt).not.toBeNull();
      expect(cancelledRun.booksMissing).toBe(0);
      expect(cancelledRun.error).toBeNull();
      expect(cancelledRun.booksAdded + cancelledRun.booksUpdated).toBeGreaterThanOrEqual(1);
      expect(cancelledRun.booksAdded + cancelledRun.booksUpdated).toBeLessThan(8);

      expect(observedPhases).toContain('cancelling');
      expect(observedPhases).toContain('cancelled');
      expect(observedRunStatuses).toContain('cancelled');

      // Critical safety check: remaining unseen existing books must NOT be marked missing
      const missingRes = (await (
        await ctx.app.request('/api/admin/library/missing', { headers: authHeaders })
      ).json()) as { total: number };
      expect(missingRes.total).toBe(0);

      // Lock is released immediately
      const statusRes = (await (
        await ctx.app.request('/api/admin/scan', { headers: authHeaders })
      ).json()) as { isRunning: boolean; latestRun: { id: string; status: string } | null };
      expect(statusRes.isRunning).toBe(false);
      expect(statusRes.latestRun?.id).toBe(startedRun.id);
      expect(statusRes.latestRun?.status).toBe('cancelled');

      // Follow-up scan succeeds and indexes all remaining books
      const followUpRes = await ctx.app.request('/api/admin/scan', {
        method: 'POST',
        headers: authHeaders,
      });
      expect(followUpRes.status).toBe(200);
      const followUp = (await followUpRes.json()) as { status: string };
      expect(followUp.status).toBe('completed');

      const booksRes = (await (
        await ctx.app.request('/api/books', { headers: authHeaders })
      ).json()) as { total: number };
      expect(booksRes.total).toBe(8);
    } finally {
      unsubscribe();
    }
  });

  it('cancels an active library scan via POST /api/libraries/:id/scan/cancel', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };

    for (let i = 1; i <= 4; i++) {
      await createMp3Fixture(join(ctx.audiobooksDir, `LibAuthor ${i}`, `LibBook ${i}`, '01.mp3'), {
        durationSec: 1.0,
        frequency: 420 + i * 25,
        album: `LibBook ${i}`,
        artist: `LibAuthor ${i}`,
        title: `LibBook ${i}`,
      });
    }

    const libsRes = (await (
      await ctx.app.request('/api/libraries', { headers: authHeaders })
    ).json()) as { items: Array<{ id: string }> };
    const libId = libsRes.items[0]!.id;

    // Trigger async scan and immediately cancel via library endpoint
    const startRes = await ctx.app.request(`/api/libraries/${libId}/scan?async=true`, {
      method: 'POST',
      headers: authHeaders,
    });
    expect(startRes.status).toBe(202);

    const cancelRes = await ctx.app.request(`/api/libraries/${libId}/scan/cancel`, {
      method: 'POST',
      headers: authHeaders,
    });
    expect(cancelRes.status).toBe(200);
    const cancelledRun = (await cancelRes.json()) as { status: string; booksMissing: number };
    expect(cancelledRun.status).toBe('cancelled');
    expect(cancelledRun.booksMissing).toBe(0);
    expect(ctx.deps.scanner.isRunning(libId)).toBe(false);
  });

  it('infers rich title, author, narrator, series, year, and ASIN from filenames & folders without creating fake bucket/series authors', async () => {
    ctx = createTestContext();
    setScanUsePathFallback(ctx.deps.db, true);
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };

    // 1. Series-placeholder embedded title ("Broken Universe 01") + placeholder artist ("Unknown")
    //    inside _litrpg bucket + Series/Series 01 Title/Title (Series #1) - Author.m4b
    const brokenDir = join(
      ctx.audiobooksDir,
      '_litrpg',
      'Broken Universe',
      'Broken Universe 01 Homecoming'
    );
    await createM4bWithChaptersAndCover(
      join(brokenDir, 'Homecoming (Broken Universe #1) - D.K. Landtroop.m4b'),
      ctx.rootDir,
      {
        title: 'Broken Universe 01',
        artist: 'Unknown',
        chapters: [{ title: 'Chapter 1', startMs: 0, endMs: 1200 }],
        includeCover: false,
      }
    );

    // 2. Untagged file inside Audiobookshelf-style folder with year, {Narrator}, [ASIN], and (Abridged)
    const absDir = join(
      ctx.audiobooksDir,
      'Andy Weir',
      '2021 - Project Hail Mary {Ray Porter} [B08G9PRS1K] (Abridged)'
    );
    await createMp3Fixture(join(absDir, '01.mp3'), {
      durationSec: 1.0,
      frequency: 440,
      title: 'Track 01',
    });

    // 3. Multi-part sequential .m4b book with shared filename stem and no tags
    const multiDir = join(ctx.audiobooksDir, 'Will Wight', 'Cradle', '01 - Unsouled');
    await createM4aFixture(join(multiDir, 'Unsouled (Cradle #1) - Will Wight - Part 1.m4b'), {
      durationSec: 1.0,
      frequency: 460,
    });
    await createM4aFixture(join(multiDir, 'Unsouled (Cradle #1) - Will Wight - Part 2.m4b'), {
      durationSec: 1.0,
      frequency: 500,
    });

    // 4. Book with an existing metadata.json sidecar stays untouched under default sidecar_first
    const sidecarDir = join(ctx.audiobooksDir, '_litrpg', 'Custom Series', '01 - Raw Folder');
    await createMp3Fixture(join(sidecarDir, 'Raw Folder (Custom Series #1) - Path Author.mp3'), {
      durationSec: 1.0,
      frequency: 520,
      title: 'Custom Series 01',
    });
    writeFileSync(
      join(sidecarDir, 'metadata.json'),
      JSON.stringify({
        title: 'Curated Sidecar Title',
        authors: ['Curated Author'],
        series: ['Curated Series #9'],
      }),
      'utf8'
    );

    const scanRes = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: authHeaders,
    });
    expect(scanRes.status).toBe(200);
    const scan = (await scanRes.json()) as { status: string; booksAdded: number };
    expect(scan.status).toBe('completed');
    expect(scan.booksAdded).toBe(4);

    const booksList = (await (
      await ctx.app.request('/api/books', { headers: authHeaders })
    ).json()) as {
      items: Array<{
        title: string;
        author: string | null;
        narrator: string | null;
        series: string | null;
        seriesIndex: string | null;
        publishedYear: number | null;
        asin: string | null;
        abridged: boolean;
      }>;
    };

    // 1. "Broken Universe 01" placeholder title promoted to "Homecoming" + filename author/series
    const homecoming = booksList.items.find((b) => b.title === 'Homecoming');
    expect(homecoming).toBeDefined();
    expect(homecoming?.author).toBe('D.K. Landtroop');
    expect(homecoming?.series).toBe('Broken Universe');
    expect(homecoming?.seriesIndex).toBe('1');

    // 2. Junk "Track 01" replaced by parsed folder metadata (title, author, narrator, year, ASIN, abridged)
    const hailMary = booksList.items.find((b) => b.title === 'Project Hail Mary');
    expect(hailMary).toBeDefined();
    expect(hailMary?.author).toBe('Andy Weir');
    expect(hailMary?.narrator).toBe('Ray Porter');
    expect(hailMary?.publishedYear).toBe(2021);
    expect(hailMary?.asin).toBe('B08G9PRS1K');
    expect(hailMary?.abridged).toBe(true);

    // 3. Multi-part sequential .m4b book parsed cleanly
    const unsouled = booksList.items.find((b) => b.title === 'Unsouled');
    expect(unsouled).toBeDefined();
    expect(unsouled?.author).toBe('Will Wight');
    expect(unsouled?.series).toBe('Cradle');
    expect(unsouled?.seriesIndex).toBe('1');

    // 4. Sidecar metadata.json still takes precedence in sidecar_first mode
    const curated = booksList.items.find((b) => b.title === 'Curated Sidecar Title');
    expect(curated).toBeDefined();
    expect(curated?.author).toBe('Curated Author');
    expect(curated?.series).toBe('Curated Series');
    expect(curated?.seriesIndex).toBe('9');

    // Confirm NO bogus "_litrpg", "Unknown", or "Broken Universe" authors were created
    const authorsList = (await (
      await ctx.app.request('/api/authors', { headers: authHeaders })
    ).json()) as { items: Array<{ name: string }> };
    const authorNames = authorsList.items.map((a) => a.name);
    expect(authorNames).not.toContain('_litrpg');
    expect(authorNames).not.toContain('Unknown');
    expect(authorNames).not.toContain('Broken Universe');
    expect(authorNames).toContain('D.K. Landtroop');
    expect(authorNames).toContain('Andy Weir');
    expect(authorNames).toContain('Will Wight');
  });

  it('scans a mixed library concurrently with SCAN_CONCURRENCY=4, standalone sidecars, and oversized cover downscaling', async () => {
    ctx = createTestContext({ SCAN_CONCURRENCY: '4' });
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };

    // 1. Multiple standalone .m4b books with embedded covers + chapters + a standalone .metadata.json sidecar
    for (let i = 1; i <= 4; i++) {
      const m4bPath = join(ctx.audiobooksDir, `Solo M4B ${i}.m4b`);
      await createM4bWithChaptersAndCover(m4bPath, ctx.rootDir, {
        title: `Solo M4B ${i}`,
        artist: i % 2 === 0 ? 'shared author' : 'Shared Author',
        chapters: [{ title: `Intro ${i}`, startMs: 0, endMs: 1200 }],
        includeCover: true,
      });
    }
    writeFileSync(
      join(ctx.audiobooksDir, 'Solo M4B 2.metadata.json'),
      JSON.stringify({
        title: 'Solo M4B 2 (Sidecar)',
        authors: ['Shared Author'],
        series: ['Concurrent Saga #2'],
      }),
      'utf8'
    );

    // 2. Multi-file .mp3 book with an oversized 2600x2600 external cover (exercises local temp resize path)
    const mp3Dir = join(ctx.audiobooksDir, 'Shared Author', 'Oversized Cover Book');
    for (let t = 1; t <= 3; t++) {
      await createMp3Fixture(join(mp3Dir, `0${t}.mp3`), {
        durationSec: 1.0,
        frequency: 400 + t * 30,
        album: 'Oversized Cover Book',
        artist: 'Shared Author',
        title: `Track ${t}`,
        track: `${t}/3`,
      });
    }
    const bigCoverProc = Bun.spawn(
      [
        'ffmpeg',
        '-y',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=navy:s=2600x2600:d=0.1',
        '-frames:v',
        '1',
        join(mp3Dir, 'cover.jpg'),
      ],
      { stdout: 'pipe', stderr: 'pipe' }
    );
    expect(await bigCoverProc.exited).toBe(0);

    const scanRes = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: authHeaders,
    });
    expect(scanRes.status).toBe(200);
    const scan = (await scanRes.json()) as {
      status: string;
      booksAdded: number;
      tracksScanned: number;
    };
    expect(scan.status).toBe('completed');
    expect(scan.booksAdded).toBe(5);
    expect(scan.tracksScanned).toBe(7);

    // Verify all 5 books exist, covers cached, and canonical author deduplication held under concurrency
    const booksList = (await (
      await ctx.app.request('/api/books', { headers: authHeaders })
    ).json()) as {
      total: number;
      items: Array<{
        id: string;
        title: string;
        hasCover: boolean;
        coverUrl: string | null;
        series: string | null;
      }>;
    };
    expect(booksList.total).toBe(5);
    expect(booksList.items.every((b) => b.hasCover)).toBe(true);

    const sidecarBook = booksList.items.find((b) => b.title === 'Solo M4B 2 (Sidecar)');
    expect(sidecarBook).toBeDefined();
    expect(sidecarBook?.series).toBe('Concurrent Saga');

    const authorsList = (await (
      await ctx.app.request('/api/authors', { headers: authHeaders })
    ).json()) as { items: Array<{ name: string }> };
    expect(authorsList.items).toHaveLength(1);

    // Verify oversized cover was downscaled to <= 2400x2400
    const oversizedBook = booksList.items.find((b) => b.title === 'Oversized Cover Book')!;
    const coverRes = await ctx.app.request(oversizedBook.coverUrl!, { headers: authHeaders });
    expect(coverRes.status).toBe(200);
    const { inspectImageBytes } = await import('../src/lib/image-info');
    const coverMeta = inspectImageBytes(new Uint8Array(await coverRes.arrayBuffer()));
    expect(coverMeta.width).toBe(2400);
    expect(coverMeta.height).toBe(2400);

    // Follow-up incremental scan skips all 7 tracks cleanly
    const rescan = (await (
      await ctx.app.request('/api/admin/scan', { method: 'POST', headers: authHeaders })
    ).json()) as { tracksScanned: number; tracksSkipped: number; booksUpdated: number };
    expect(rescan.tracksScanned).toBe(0);
    expect(rescan.tracksSkipped).toBe(7);
    expect(rescan.booksUpdated).toBe(0);
  });

  it('skips vanished or inaccessible child directories and files during walkAudioFiles without failing the scan', async () => {
    const dirEntry = (name: string): WalkDirentLike => ({
      name,
      isDirectory: () => true,
      isFile: () => false,
    });
    const fileEntry = (name: string): WalkDirentLike => ({
      name,
      isDirectory: () => false,
      isFile: () => true,
    });
    const fsError = (code: string, message: string) => Object.assign(new Error(message), { code });

    const rootDir = '/audiobooks/_litrpg';
    const result = await walkAudioFiles(rootDir, 'folder-1', rootDir, undefined, 4, {
      readdir: async (dir) => {
        if (dir === rootDir) {
          return [
            dirEntry('The Portal Wars Saga'),
            dirEntry('Stale NFS Folder'),
            dirEntry('Restricted Folder'),
            dirEntry('Valid Series'),
          ];
        }
        if (dir === join(rootDir, 'The Portal Wars Saga')) {
          throw fsError('ENOENT', `ENOENT: no such file or directory, scandir '${dir}'`);
        }
        if (dir === join(rootDir, 'Stale NFS Folder')) {
          throw fsError('ESTALE', `ESTALE: stale file handle, scandir '${dir}'`);
        }
        if (dir === join(rootDir, 'Restricted Folder')) {
          throw fsError('EACCES', `EACCES: permission denied, scandir '${dir}'`);
        }
        if (dir === join(rootDir, 'Valid Series')) {
          return [fileEntry('Vanished.m4b'), fileEntry('Book 01.m4b')];
        }
        return [];
      },
      stat: async (filePath) => {
        if (filePath.endsWith('Vanished.m4b')) {
          throw fsError('ENOENT', `ENOENT: no such file or directory, stat '${filePath}'`);
        }
        return { size: 12345, mtimeMs: 1700000000000 };
      },
    });

    expect(result.audioFiles).toHaveLength(1);
    expect(result.audioFiles[0]!.relPath).toBe('Valid Series/Book 01.m4b');
  });

  it('rethrows root directory ENOENT and non-skippable I/O errors during walkAudioFiles', async () => {
    const dirEntry = (name: string): WalkDirentLike => ({
      name,
      isDirectory: () => true,
      isFile: () => false,
    });
    const fsError = (code: string, message: string) => Object.assign(new Error(message), { code });

    const rootDir = '/audiobooks/_litrpg';

    // Root startDir ENOENT must fail
    await expect(
      walkAudioFiles(rootDir, 'folder-1', rootDir, undefined, 4, {
        readdir: async () => {
          throw fsError('ENOENT', `ENOENT: no such file or directory, scandir '${rootDir}'`);
        },
        stat: async () => ({ size: 1, mtimeMs: 1 }),
      })
    ).rejects.toThrow('ENOENT');

    // Non-skippable mount/network error (EIO) on a child directory must fail
    await expect(
      walkAudioFiles(rootDir, 'folder-1', rootDir, undefined, 4, {
        readdir: async (dir) => {
          if (dir === rootDir) return [dirEntry('Broken Mount Dir')];
          throw fsError('EIO', `EIO: i/o error, scandir '${dir}'`);
        },
        stat: async () => ({ size: 1, mtimeMs: 1 }),
      })
    ).rejects.toThrow('EIO');
  });

  it('imports chapters from .cue files when embedded chapters are absent, prefers embedded chapters when present, and picks up added/edited .cue files on incremental scans', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };

    // 1. Standalone file without embedded chapters + matching .cue
    await createMp3Fixture(join(ctx.audiobooksDir, 'CueSolo.mp3'), {
      title: 'Cue Solo Book',
      artist: 'Author One',
      durationSec: 6,
    });
    writeFileSync(
      join(ctx.audiobooksDir, 'CueSolo.cue'),
      [
        'TITLE "Ignored Cue Book Title"',
        'FILE "CueSolo.mp3" MP3',
        '  TRACK 01 AUDIO',
        '    TITLE "Solo Ch 1"',
        '    INDEX 01 00:00:00',
        '  TRACK 02 AUDIO',
        '    TITLE "Solo Ch 2"',
        '    INDEX 01 00:03:00',
      ].join('\n')
    );

    // 2. Folder book with multi-file .cue
    const multiDir = join(ctx.audiobooksDir, 'Author Two', 'Multi Cue Book');
    mkdirSync(multiDir, { recursive: true });
    await createMp3Fixture(join(multiDir, '01.mp3'), {
      title: 'Part 1',
      album: 'Multi Cue Book',
      artist: 'Author Two',
      track: '1',
      durationSec: 4,
    });
    await createMp3Fixture(join(multiDir, '02.mp3'), {
      title: 'Part 2',
      album: 'Multi Cue Book',
      artist: 'Author Two',
      track: '2',
      durationSec: 4,
    });
    writeFileSync(
      join(multiDir, 'Multi Cue Book.cue'),
      [
        'FILE "01.mp3" MP3',
        '  TRACK 01 AUDIO',
        '    TITLE "Multi Ch 1"',
        '    INDEX 01 00:00:00',
        '  TRACK 02 AUDIO',
        '    TITLE "Multi Ch 2"',
        '    INDEX 01 00:02:00',
        'FILE "02.mp3" MP3',
        '  TRACK 03 AUDIO',
        '    TITLE "Multi Ch 3"',
        '    INDEX 01 00:00:00',
      ].join('\n')
    );

    // 3. Book WITH embedded chapters + .cue (embedded chapters must win)
    const embeddedDir = join(ctx.audiobooksDir, 'Author Three', 'Embedded Wins');
    mkdirSync(embeddedDir, { recursive: true });
    await createM4bWithChaptersAndCover(join(embeddedDir, 'book.m4b'), ctx.rootDir, {
      title: 'Embedded Wins',
      artist: 'Author Three',
      includeCover: false,
      chapters: [
        { title: 'Embedded 1', startMs: 0, endMs: 2000 },
        { title: 'Embedded 2', startMs: 2000, endMs: 4000 },
      ],
    });
    writeFileSync(
      join(embeddedDir, 'book.cue'),
      [
        'FILE "book.m4b" MP3',
        '  TRACK 01 AUDIO',
        '    TITLE "Cue Should Lose"',
        '    INDEX 01 00:00:00',
      ].join('\n')
    );

    // 4. Book initially without .cue
    await createMp3Fixture(join(ctx.audiobooksDir, 'LaterCue.mp3'), {
      title: 'Later Cue Book',
      artist: 'Author Four',
      durationSec: 6,
    });

    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: authHeaders });

    const listJson = (await (
      await ctx.app.request('/api/books', { headers: authHeaders })
    ).json()) as { items: Array<{ id: string; title: string }> };

    const soloBook = listJson.items.find((b) => b.title === 'Cue Solo Book')!;
    const multiBook = listJson.items.find((b) => b.title === 'Multi Cue Book')!;
    const embeddedBook = listJson.items.find((b) => b.title === 'Embedded Wins')!;
    const laterBook = listJson.items.find((b) => b.title === 'Later Cue Book')!;

    const soloDetail = (await (
      await ctx.app.request(`/api/books/${soloBook.id}`, { headers: authHeaders })
    ).json()) as { chapters: Array<{ title: string; startSec: number }> };
    expect(soloDetail.chapters.map((c) => [c.title, c.startSec])).toEqual([
      ['Solo Ch 1', 0],
      ['Solo Ch 2', 3],
    ]);

    const multiDetail = (await (
      await ctx.app.request(`/api/books/${multiBook.id}`, { headers: authHeaders })
    ).json()) as { chapters: Array<{ title: string; startSec: number }> };
    expect(multiDetail.chapters.map((c) => [c.title, c.startSec])).toEqual([
      ['Multi Ch 1', 0],
      ['Multi Ch 2', 2],
      ['Multi Ch 3', 0],
    ]);

    const embeddedDetail = (await (
      await ctx.app.request(`/api/books/${embeddedBook.id}`, { headers: authHeaders })
    ).json()) as { chapters: Array<{ title: string }> };
    expect(embeddedDetail.chapters.map((c) => c.title)).toEqual(['Embedded 1', 'Embedded 2']);

    const laterBefore = (await (
      await ctx.app.request(`/api/books/${laterBook.id}`, { headers: authHeaders })
    ).json()) as { chapters: Array<{ title: string }> };
    expect(laterBefore.chapters).toEqual([]);

    // Add LaterCue.cue and edit CueSolo.cue without touching audio files
    writeFileSync(
      join(ctx.audiobooksDir, 'LaterCue.cue'),
      [
        'FILE "LaterCue.mp3" MP3',
        '  TRACK 01 AUDIO',
        '    TITLE "Added Later 1"',
        '    INDEX 01 00:00:00',
      ].join('\n')
    );
    writeFileSync(
      join(ctx.audiobooksDir, 'CueSolo.cue'),
      [
        'FILE "CueSolo.mp3" MP3',
        '  TRACK 01 AUDIO',
        '    TITLE "Edited Solo 1"',
        '    INDEX 01 00:00:00',
        '  TRACK 02 AUDIO',
        '    TITLE "Edited Solo 2"',
        '    INDEX 01 00:02:00',
      ].join('\n')
    );

    // Single-book rescan picks up LaterCue.cue
    const singleScanRes = await ctx.deps.scanner.rescanBook(laterBook.id);
    expect(singleScanRes.ok).toBe(true);
    expect(singleScanRes.status).toBe('updated');

    const laterAfter = (await (
      await ctx.app.request(`/api/books/${laterBook.id}`, { headers: authHeaders })
    ).json()) as { chapters: Array<{ title: string }> };
    expect(laterAfter.chapters.map((c) => c.title)).toEqual(['Added Later 1']);

    // Incremental library scan picks up edited CueSolo.cue
    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: authHeaders });
    const soloAfter = (await (
      await ctx.app.request(`/api/books/${soloBook.id}`, { headers: authHeaders })
    ).json()) as { chapters: Array<{ title: string; startSec: number }> };
    expect(soloAfter.chapters.map((c) => [c.title, c.startSec])).toEqual([
      ['Edited Solo 1', 0],
      ['Edited Solo 2', 2],
    ]);
  });

  it('preserves book.id, track.id, and progress when moving a book across libraries (regardless of scan order)', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };
    const jsonHeaders = { ...authHeaders, 'Content-Type': 'application/json' };

    const libADir = join(ctx.rootDir, 'lib-a');
    const libBDir = join(ctx.rootDir, 'lib-b');
    mkdirSync(libADir, { recursive: true });
    mkdirSync(libBDir, { recursive: true });

    // Create Library A and Library B
    const createLibA = await ctx.app.request('/api/libraries', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ name: 'Library A', icon: 'book', folders: [{ fullPath: libADir }] }),
    });
    expect(createLibA.status).toBe(201);
    const libA = (await createLibA.json()) as { id: string };

    const createLibB = await ctx.app.request('/api/libraries', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ name: 'Library B', icon: 'rocket', folders: [{ fullPath: libBDir }] }),
    });
    expect(createLibB.status).toBe(201);
    const libB = (await createLibB.json()) as { id: string };

    // Book 1 (moved, Library A scanned first) & Book 2 (moved, Library B scanned first)
    await createMp3Fixture(join(libADir, 'Author One', 'Book One', '01.mp3'), {
      title: 'Book One',
      artist: 'Author One',
      durationSec: 2.0,
      frequency: 440,
    });
    await createMp3Fixture(join(libADir, 'Author Two', 'Book Two', '01.mp3'), {
      title: 'Book Two',
      artist: 'Author Two',
      durationSec: 2.0,
      frequency: 520,
    });
    // Book 3 (copied, NOT moved — file stays in Library A)
    await createMp3Fixture(join(libADir, 'Author Three', 'Book Three', '01.mp3'), {
      title: 'Book Three',
      artist: 'Author Three',
      durationSec: 2.0,
      frequency: 600,
    });
    // Keep a dummy file in libADir so empty-mount guardrail never triggers when Book 1/2 move out
    await createMp3Fixture(join(libADir, 'Anchor.mp3'), {
      title: 'Anchor',
      artist: 'Anchor Author',
      durationSec: 1.0,
      frequency: 330,
    });

    await ctx.app.request(`/api/libraries/${libA.id}/scan`, {
      method: 'POST',
      headers: authHeaders,
    });

    const listA = (await (
      await ctx.app.request(`/api/books?libraryId=${libA.id}`, { headers: authHeaders })
    ).json()) as { items: Array<{ id: string; title: string }> };
    const bookOne = listA.items.find((b) => b.title === 'Book One')!;
    const bookTwo = listA.items.find((b) => b.title === 'Book Two')!;
    const bookThree = listA.items.find((b) => b.title === 'Book Three')!;

    const detailOneBefore = (await (
      await ctx.app.request(`/api/books/${bookOne.id}`, { headers: authHeaders })
    ).json()) as { tracks: Array<{ id: string }> };
    const detailTwoBefore = (await (
      await ctx.app.request(`/api/books/${bookTwo.id}`, { headers: authHeaders })
    ).json()) as { tracks: Array<{ id: string }> };

    // Save progress on Book One and Book Two
    await ctx.app.request(`/api/books/${bookOne.id}/progress`, {
      method: 'PUT',
      headers: jsonHeaders,
      body: JSON.stringify({ trackId: detailOneBefore.tracks[0]!.id, positionSec: 1.2 }),
    });
    await ctx.app.request(`/api/books/${bookTwo.id}/progress`, {
      method: 'PUT',
      headers: jsonHeaders,
      body: JSON.stringify({ trackId: detailTwoBefore.tracks[0]!.id, positionSec: 0.9 }),
    });

    // 1) Move Book One to Library B, scan Library A first, then scan Library B
    mkdirSync(join(libBDir, 'Author One'), { recursive: true });
    renameSync(join(libADir, 'Author One', 'Book One'), join(libBDir, 'Author One', 'Book One'));
    await ctx.app.request(`/api/libraries/${libA.id}/scan`, {
      method: 'POST',
      headers: authHeaders,
    });
    await ctx.app.request(`/api/libraries/${libB.id}/scan`, {
      method: 'POST',
      headers: authHeaders,
    });

    const detailOneAfter = (await (
      await ctx.app.request(`/api/books/${bookOne.id}`, { headers: authHeaders })
    ).json()) as {
      libraryId: string;
      missingAt: string | null;
      tracks: Array<{ id: string }>;
      progress: { positionSec: number; trackId: string | null } | null;
    };
    expect(detailOneAfter.libraryId).toBe(libB.id);
    expect(detailOneAfter.missingAt).toBeNull();
    expect(detailOneAfter.tracks[0]!.id).toBe(detailOneBefore.tracks[0]!.id);
    expect(detailOneAfter.progress?.positionSec).toBeCloseTo(1.2, 2);

    // 2) Move Book Two to Library B and Copy Book Three to Library B, scan Library B FIRST (before Library A)
    mkdirSync(join(libBDir, 'Author Two'), { recursive: true });
    renameSync(join(libADir, 'Author Two', 'Book Two'), join(libBDir, 'Author Two', 'Book Two'));

    await createMp3Fixture(join(libBDir, 'Author Three', 'Book Three', '01.mp3'), {
      title: 'Book Three',
      artist: 'Author Three',
      durationSec: 2.0,
      frequency: 600,
    });
    // Overwrite copy with identical bytes so fingerprint matches 100%
    const srcBytes = await Bun.file(
      join(libADir, 'Author Three', 'Book Three', '01.mp3')
    ).arrayBuffer();
    await Bun.write(join(libBDir, 'Author Three', 'Book Three', '01.mp3'), srcBytes);

    await ctx.app.request(`/api/libraries/${libB.id}/scan`, {
      method: 'POST',
      headers: authHeaders,
    });

    const detailTwoAfter = (await (
      await ctx.app.request(`/api/books/${bookTwo.id}`, { headers: authHeaders })
    ).json()) as {
      libraryId: string;
      missingAt: string | null;
      tracks: Array<{ id: string }>;
      progress: { positionSec: number } | null;
    };
    expect(detailTwoAfter.libraryId).toBe(libB.id);
    expect(detailTwoAfter.missingAt).toBeNull();
    expect(detailTwoAfter.tracks[0]!.id).toBe(detailTwoBefore.tracks[0]!.id);
    expect(detailTwoAfter.progress?.positionSec).toBeCloseTo(0.9, 2);

    // Book Three in Library A must remain untouched (duplicate copy gets a separate ID in Library B)
    const listB = (await (
      await ctx.app.request(`/api/books?libraryId=${libB.id}`, { headers: authHeaders })
    ).json()) as { items: Array<{ id: string; title: string }> };
    const copiedThree = listB.items.find((b) => b.title === 'Book Three')!;
    expect(copiedThree.id).not.toBe(bookThree.id);

    const detailThreeOriginal = (await (
      await ctx.app.request(`/api/books/${bookThree.id}`, { headers: authHeaders })
    ).json()) as { libraryId: string; missingAt: string | null };
    expect(detailThreeOriginal.libraryId).toBe(libA.id);
    expect(detailThreeOriginal.missingAt).toBeNull();
  });

  it('does not claim a cross-library track when the source library folder root is unmounted/missing', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };
    const jsonHeaders = { ...authHeaders, 'Content-Type': 'application/json' };

    const libADir = join(ctx.rootDir, 'unmounted-lib-a');
    const libBDir = join(ctx.rootDir, 'mounted-lib-b');
    mkdirSync(libADir, { recursive: true });
    mkdirSync(libBDir, { recursive: true });

    const libA = (await (
      await ctx.app.request('/api/libraries', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ name: 'Lib A', icon: 'book', folders: [{ fullPath: libADir }] }),
      })
    ).json()) as { id: string };

    const libB = (await (
      await ctx.app.request('/api/libraries', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ name: 'Lib B', icon: 'rocket', folders: [{ fullPath: libBDir }] }),
      })
    ).json()) as { id: string };

    const fileA = join(libADir, 'Unmounted.mp3');
    await createMp3Fixture(fileA, { title: 'Unmounted Book', artist: 'Someone', durationSec: 1.5 });
    await ctx.app.request(`/api/libraries/${libA.id}/scan`, {
      method: 'POST',
      headers: authHeaders,
    });

    const listA = (await (
      await ctx.app.request(`/api/books?libraryId=${libA.id}`, { headers: authHeaders })
    ).json()) as { items: Array<{ id: string }> };
    const origBookId = listA.items[0]!.id;

    // Copy exact bytes to Library B, then remove Lib A folder root to simulate unmounted drive
    const bytes = await Bun.file(fileA).arrayBuffer();
    await Bun.write(join(libBDir, 'Unmounted.mp3'), bytes);
    rmSync(libADir, { recursive: true, force: true });

    await ctx.app.request(`/api/libraries/${libB.id}/scan`, {
      method: 'POST',
      headers: authHeaders,
    });

    const listB = (await (
      await ctx.app.request(`/api/books?libraryId=${libB.id}`, { headers: authHeaders })
    ).json()) as { items: Array<{ id: string }> };
    expect(listB.items.length).toBe(1);
    expect(listB.items[0]!.id).not.toBe(origBookId);
  });

  it('emits accurate initial scan percent (0%), sets scanningStartedAt, and keeps scan_progress caught up with scan_books flushes', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };

    // Create 8 books (> SCAN_BOOKS_BATCH_SIZE = 6) so multiple scan_books flushes occur
    for (let i = 1; i <= 8; i++) {
      await createMp3Fixture(join(ctx.audiobooksDir, `Book ${i}.mp3`), {
        durationSec: 0.5,
        title: `Book ${i}`,
        artist: 'Author Test',
      });
    }

    const progressEvents: Array<{
      phase: string;
      processedBooks: number;
      totalBooks: number;
      booksAdded: number;
      percent: number;
      scanningStartedAt?: string | null;
      totalTracks?: number;
      concurrency?: number;
      discoveredDirs?: number;
      activeBooksCount: number;
      recentBooksCount: number;
    }> = [];
    let totalFlushedBooks = 0;
    const timeline: Array<{ type: 'progress' | 'books'; count: number }> = [];

    const unsubscribe = ctx.deps.events.subscribe((ev) => {
      if (ev.type === 'scan_progress') {
        progressEvents.push({
          phase: ev.progress.phase,
          processedBooks: ev.progress.processedBooks,
          totalBooks: ev.progress.totalBooks,
          booksAdded: ev.progress.booksAdded,
          percent: ev.progress.percent,
          scanningStartedAt: ev.progress.scanningStartedAt,
          totalTracks: ev.progress.totalTracks,
          concurrency: ev.progress.concurrency,
          discoveredDirs: ev.progress.discoveredDirs,
          activeBooksCount: ev.progress.activeBooks?.length ?? 0,
          recentBooksCount: ev.progress.recentBooks?.length ?? 0,
        });
        timeline.push({ type: 'progress', count: ev.progress.booksAdded });
      } else if (ev.type === 'scan_books') {
        totalFlushedBooks += ev.payload.booksAddedDelta;
        timeline.push({ type: 'books', count: totalFlushedBooks });
      }
    });

    try {
      const scanRes = await ctx.app.request('/api/admin/scan', {
        method: 'POST',
        headers: authHeaders,
      });
      expect(scanRes.status).toBe(200);
    } finally {
      unsubscribe();
    }

    const firstScanning = progressEvents.find((e) => e.phase === 'scanning');
    expect(firstScanning).toBeDefined();
    expect(firstScanning!.processedBooks).toBe(0);
    expect(firstScanning!.totalBooks).toBe(8);
    expect(firstScanning!.totalTracks).toBe(8);
    expect(firstScanning!.concurrency).toBeGreaterThanOrEqual(1);
    expect(firstScanning!.discoveredDirs).toBeGreaterThanOrEqual(1);
    expect(firstScanning!.percent).toBe(0);
    expect(typeof firstScanning!.scanningStartedAt).toBe('string');

    // Every scan_books flush must be immediately followed by a scan_progress event
    // with booksAdded >= the flushed total so the toast never lags behind the library UI.
    for (let i = 0; i < timeline.length; i++) {
      const entry = timeline[i]!;
      if (entry.type === 'books') {
        const nextProgress = timeline.slice(i + 1).find((e) => e.type === 'progress');
        expect(nextProgress).toBeDefined();
        expect(nextProgress!.count).toBeGreaterThanOrEqual(entry.count);
      }
    }

    const lastEvent = progressEvents[progressEvents.length - 1];
    expect(lastEvent?.phase).toBe('completed');
    expect(lastEvent?.booksAdded).toBe(8);
    expect(lastEvent?.percent).toBe(100);
    expect(lastEvent?.activeBooksCount).toBe(0);
    expect(lastEvent?.recentBooksCount).toBe(8);
  });

  it('does not report Cover refreshed when audio is modified and cover.jpg is unchanged or re-touched with identical bytes', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };

    const bookDir = join(ctx.audiobooksDir, 'Author Cover', 'Stable Cover Book');
    const audioPath = join(bookDir, '01.mp3');
    const coverPath = join(bookDir, 'cover.jpg');
    await createMp3Fixture(audioPath, {
      durationSec: 1.0,
      title: 'Part 1',
      album: 'Stable Cover Book',
      artist: 'Author Cover',
    });
    await createCoverImage(coverPath, 'green');

    const scan1 = (await (
      await ctx.app.request('/api/admin/scan', { method: 'POST', headers: authHeaders })
    ).json()) as { booksAdded: number; booksUpdated: number };
    expect(scan1.booksAdded).toBe(1);
    expect(scan1.booksUpdated).toBe(0);

    const bookBefore = ctx.deps.db.select().from(books).get()!;
    expect(bookBefore.coverHash).toBeTruthy();

    // 1. Touch audio file mtime with unchanged cover.jpg -> Audio file modified only
    const bumpedAudio = new Date(Date.now() + 2000);
    utimesSync(audioPath, bumpedAudio, bumpedAudio);

    const scan2 = (await (
      await ctx.app.request('/api/admin/scan', { method: 'POST', headers: authHeaders })
    ).json()) as { id: string; booksUpdated: number };
    expect(scan2.booksUpdated).toBe(1);

    const items2 = (await (
      await ctx.app.request(`/api/admin/scan/${scan2.id}/items`, { headers: authHeaders })
    ).json()) as { items: Array<{ reasons: string[] }> };
    expect(items2.items).toHaveLength(1);
    expect(items2.items[0]!.reasons).toContain('Audio file modified');
    expect(items2.items[0]!.reasons).not.toContain('Cover refreshed');
    expect(
      ctx.deps.db.select().from(books).where(eq(books.id, bookBefore.id)).get()?.coverHash
    ).toBe(bookBefore.coverHash);

    // 2. Touch cover.jpg mtime with identical image bytes -> no update, and follow-up scan stays clean
    const bumpedCover = new Date(Date.now() + 6000);
    utimesSync(coverPath, bumpedCover, bumpedCover);

    const scan3 = (await (
      await ctx.app.request('/api/admin/scan', { method: 'POST', headers: authHeaders })
    ).json()) as { booksUpdated: number };
    expect(scan3.booksUpdated).toBe(0);

    const scan4 = (await (
      await ctx.app.request('/api/admin/scan', { method: 'POST', headers: authHeaders })
    ).json()) as { booksUpdated: number };
    expect(scan4.booksUpdated).toBe(0);
  });

  it('reports Cover refreshed on audio modification without cover.jpg only when embedded cover art actually changes', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };

    const m4bPath = join(ctx.audiobooksDir, 'EmbeddedCover.m4b');
    const sidecarPath = join(ctx.audiobooksDir, 'EmbeddedCover.jpg');
    await createM4bWithChaptersAndCover(m4bPath, ctx.rootDir, {
      title: 'Embedded Cover Book',
      artist: 'Author Embedded',
      chapters: [{ title: 'Chapter 1', startMs: 0, endMs: 2000 }],
      includeCover: true,
    });

    const scan1 = (await (
      await ctx.app.request('/api/admin/scan', { method: 'POST', headers: authHeaders })
    ).json()) as { booksAdded: number };
    expect(scan1.booksAdded).toBe(1);

    const bookBefore = ctx.deps.db.select().from(books).get()!;
    expect(bookBefore.coverHash).toBeTruthy();

    // Remove auto-written sidecar cover and touch .m4b (same embedded cover bytes)
    rmSync(sidecarPath, { force: true });
    const touchedMtime = new Date(Date.now() + 2000);
    utimesSync(m4bPath, touchedMtime, touchedMtime);

    const scan2 = (await (
      await ctx.app.request('/api/admin/scan', { method: 'POST', headers: authHeaders })
    ).json()) as { id: string; booksUpdated: number };
    expect(scan2.booksUpdated).toBe(1);

    const items2 = (await (
      await ctx.app.request(`/api/admin/scan/${scan2.id}/items`, { headers: authHeaders })
    ).json()) as { items: Array<{ reasons: string[] }> };
    expect(items2.items[0]!.reasons).toContain('Audio file modified');
    expect(items2.items[0]!.reasons).not.toContain('Cover refreshed');
    expect(
      ctx.deps.db.select().from(books).where(eq(books.id, bookBefore.id)).get()?.coverHash
    ).toBe(bookBefore.coverHash);

    // Remove sidecar cover again and replace .m4b with a different embedded cover color
    rmSync(sidecarPath, { force: true });
    const blueCoverPath = join(ctx.rootDir, 'blue-embedded-cover.jpg');
    await createCoverImage(blueCoverPath, 'blue');
    const remuxProc = Bun.spawn(
      [
        'ffmpeg',
        '-y',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=330:duration=2',
        '-i',
        blueCoverPath,
        '-map',
        '0:a',
        '-map',
        '1:v',
        '-metadata',
        'title=Embedded Cover Book',
        '-metadata',
        'album=Embedded Cover Book',
        '-metadata',
        'artist=Author Embedded',
        '-c:a',
        'aac',
        '-b:a',
        '64k',
        '-c:v',
        'mjpeg',
        '-disposition:v:0',
        'attached_pic',
        '-f',
        'ipod',
        m4bPath,
      ],
      { stdout: 'pipe', stderr: 'pipe' }
    );
    const [stderr, exitCode] = await Promise.all([
      new Response(remuxProc.stderr).text(),
      remuxProc.exited,
    ]);
    if (exitCode !== 0) {
      throw new Error(`ffmpeg remux failed (exit ${exitCode}): ${stderr}`);
    }
    const replacedMtime = new Date(Date.now() + 5000);
    utimesSync(m4bPath, replacedMtime, replacedMtime);

    const scan3 = (await (
      await ctx.app.request('/api/admin/scan', { method: 'POST', headers: authHeaders })
    ).json()) as { id: string; booksUpdated: number };
    expect(scan3.booksUpdated).toBe(1);

    const items3 = (await (
      await ctx.app.request(`/api/admin/scan/${scan3.id}/items`, { headers: authHeaders })
    ).json()) as { items: Array<{ reasons: string[] }> };
    expect(items3.items[0]!.reasons).toContain('Audio file modified');
    expect(items3.items[0]!.reasons).toContain('Cover refreshed');
    const bookAfter = ctx.deps.db.select().from(books).where(eq(books.id, bookBefore.id)).get()!;
    expect(bookAfter.coverHash).toBeTruthy();
    expect(bookAfter.coverHash).not.toBe(bookBefore.coverHash);
  });

  it('rescanBook reports coverRefreshed only when cover content actually changes', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };

    const bookDir = join(ctx.audiobooksDir, 'Author Rescan', 'Cover Check Book');
    const coverPath = join(bookDir, 'cover.jpg');
    await createMp3Fixture(join(bookDir, '01.mp3'), {
      durationSec: 1.0,
      title: 'Part 1',
      album: 'Cover Check Book',
      artist: 'Author Rescan',
    });
    await createCoverImage(coverPath, 'green');

    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: authHeaders });
    const bookBefore = ctx.deps.db.select().from(books).get()!;

    const unchangedRes = await ctx.deps.scanner.rescanBook(bookBefore.id, { rescanMetadata: true });
    expect(unchangedRes.ok).toBe(true);
    expect(unchangedRes.coverRefreshed).toBe(false);

    await createCoverImage(coverPath, 'purple');
    const bumpedCover = new Date(Date.now() + 5000);
    utimesSync(coverPath, bumpedCover, bumpedCover);

    const changedRes = await ctx.deps.scanner.rescanBook(bookBefore.id, { rescanMetadata: true });
    expect(changedRes.ok).toBe(true);
    expect(changedRes.coverRefreshed).toBe(true);

    const bookAfter = ctx.deps.db.select().from(books).where(eq(books.id, bookBefore.id)).get()!;
    expect(bookAfter.coverHash).toBeTruthy();
    expect(bookAfter.coverHash).not.toBe(bookBefore.coverHash);
  });

  it('reports zero updates on immediate scan after convertBookAudio', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };

    const bookDir = join(ctx.audiobooksDir, 'Author Convert', 'Convert Clean Book');
    await createMp3Fixture(join(bookDir, '01.mp3'), {
      durationSec: 1.0,
      title: 'Chapter 1',
      album: 'Convert Clean Book',
      artist: 'Author Convert',
    });
    await createCoverImage(join(bookDir, 'cover.jpg'), 'green');

    const scan1 = (await (
      await ctx.app.request('/api/admin/scan', { method: 'POST', headers: authHeaders })
    ).json()) as { booksAdded: number };
    expect(scan1.booksAdded).toBe(1);

    const book = ctx.deps.db.select().from(books).get()!;
    const convertRes = await convertBookAudio(ctx.deps.db, book.id, {
      format: 'opus',
      bitrate: '32k',
      mono: true,
      originalHandling: 'recycle',
      coversDir: ctx.config.coversDir,
    });

    const outputAbsPath = join(ctx.audiobooksDir, convertRes.outputRelativePath);
    const expectedMtimeMs = Math.trunc(statSync(outputAbsPath).mtimeMs);
    const convertedTrack = ctx.deps.db
      .select()
      .from(tracks)
      .where(eq(tracks.versionId, convertRes.versionId))
      .get()!;
    expect(convertedTrack.mtimeMs).toBe(expectedMtimeMs);

    const scan2 = (await (
      await ctx.app.request('/api/admin/scan', { method: 'POST', headers: authHeaders })
    ).json()) as { booksAdded: number; booksUpdated: number };
    expect(scan2.booksAdded).toBe(0);
    expect(scan2.booksUpdated).toBe(0);
  });

  it('does not hijack non-primary .versions/ tracks during move recovery when an identical file is added', async () => {
    const { copyFileSync } = await import('node:fs');
    const { bookVersions } = await import('../src/db/schema');
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };

    const bookADir = join(ctx.audiobooksDir, 'Author Version', 'Original Book');
    const origTrackPath = join(bookADir, '01.mp3');
    await createMp3Fixture(origTrackPath, {
      durationSec: 1.2,
      frequency: 440,
      album: 'Original Book',
      artist: 'Author Version',
    });

    const scan1 = (await (
      await ctx.app.request('/api/admin/scan', { method: 'POST', headers: authHeaders })
    ).json()) as { booksAdded: number };
    expect(scan1.booksAdded).toBe(1);

    const bookA = ctx.deps.db.select().from(books).get()!;
    const primaryTrackA = ctx.deps.db
      .select()
      .from(tracks)
      .where(eq(tracks.bookId, bookA.id))
      .get()!;
    const now = new Date().toISOString();
    const altVersionId = crypto.randomUUID();

    // Seed an alternate non-primary version track in .versions/ with a known fingerprint
    const altDir = join(bookADir, '.versions', altVersionId);
    mkdirSync(altDir, { recursive: true });
    const altFile = join(altDir, 'alt.mp3');
    await createMp3Fixture(altFile, {
      durationSec: 1.2,
      frequency: 520,
      album: 'Original Book',
      artist: 'Author Version',
    });
    const { computeFileFingerprint } = await import('../src/lib/crypto');
    const altFp = await computeFileFingerprint(altFile);

    ctx.deps.db
      .insert(bookVersions)
      .values({
        id: altVersionId,
        bookId: bookA.id,
        label: 'Archived Original',
        format: 'mp3',
        isPrimary: false,
        storageSubdir: `Author Version/Original Book/.versions/${altVersionId}`,
        durationSec: 1.2,
        totalSizeBytes: statSync(altFile).size,
        trackCount: 1,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const altTrackId = crypto.randomUUID();
    ctx.deps.db
      .insert(tracks)
      .values({
        id: altTrackId,
        bookId: bookA.id,
        folderId: primaryTrackA.folderId,
        versionId: altVersionId,
        trackIndex: 0,
        filename: 'alt.mp3',
        relativePath: `Author Version/Original Book/.versions/${altVersionId}/alt.mp3`,
        mimeType: 'audio/mpeg',
        durationSec: 1.2,
        sizeBytes: statSync(altFile).size,
        mtimeMs: Math.trunc(statSync(altFile).mtimeMs),
        fingerprint: altFp,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    // Place a byte-identical copy in a separate book folder and scan
    const bookBDir = join(ctx.audiobooksDir, 'Author Copy', 'Copied Book');
    mkdirSync(bookBDir, { recursive: true });
    copyFileSync(altFile, join(bookBDir, '01.mp3'));

    const scan2 = (await (
      await ctx.app.request('/api/admin/scan', { method: 'POST', headers: authHeaders })
    ).json()) as { booksAdded: number };
    expect(scan2.booksAdded).toBe(1);

    // The alternate version track must remain intact on Book A with its original path & versionId
    const altTrackAfter = ctx.deps.db.select().from(tracks).where(eq(tracks.id, altTrackId)).get();
    expect(altTrackAfter?.bookId).toBe(bookA.id);
    expect(altTrackAfter?.versionId).toBe(altVersionId);
    expect(altTrackAfter?.relativePath).toBe(
      `Author Version/Original Book/.versions/${altVersionId}/alt.mp3`
    );

    // Book B must get its own primary track (NOT inheriting altVersionId)
    const bookB = ctx.deps.db
      .select()
      .from(books)
      .all()
      .find((b) => b.id !== bookA.id)!;
    expect(bookB).toBeDefined();
    const tracksB = ctx.deps.db.select().from(tracks).where(eq(tracks.bookId, bookB.id)).all();
    expect(tracksB).toHaveLength(1);
    expect(tracksB[0]?.id).not.toBe(altTrackId);
    expect(tracksB[0]?.versionId).not.toBe(altVersionId);
  });

  it('rescanBook ignores tracks owned by nested child books when relativePath is a parent series folder', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };

    const seriesDir = join(ctx.audiobooksDir, 'Author Parent', 'My Series');
    const childDir = join(seriesDir, 'Book 2');
    await createMp3Fixture(join(seriesDir, 'Book 1.mp3'), {
      durationSec: 1.5,
      frequency: 440,
      title: 'Book 1',
      artist: 'Author Parent',
    });
    await createMp3Fixture(join(childDir, 'Book 2.mp3'), {
      durationSec: 1.5,
      frequency: 520,
      title: 'Book 2',
      artist: 'Author Parent',
    });

    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: authHeaders });

    const allBooks = ctx.deps.db.select().from(books).all();
    const childBook = allBooks.find((b) => b.title === 'Book 2')!;
    const parentBook = allBooks.find((b) => b.id !== childBook.id)!;
    expect(parentBook).toBeDefined();
    expect(childBook).toBeDefined();

    // Simulate legacy book whose relativePath points at the parent series directory
    ctx.deps.db
      .update(books)
      .set({ relativePath: 'Author Parent/My Series' })
      .where(eq(books.id, parentBook.id))
      .run();

    const childTracksBefore = ctx.deps.db
      .select()
      .from(tracks)
      .where(eq(tracks.bookId, childBook.id))
      .all();
    expect(childTracksBefore).toHaveLength(1);

    const res = await ctx.deps.scanner.rescanBook(parentBook.id, { rescanMetadata: false });
    expect(res.ok).toBe(true);

    const parentTracksAfter = ctx.deps.db
      .select()
      .from(tracks)
      .where(eq(tracks.bookId, parentBook.id))
      .all();
    const childTracksAfter = ctx.deps.db
      .select()
      .from(tracks)
      .where(eq(tracks.bookId, childBook.id))
      .all();
    expect(parentTracksAfter).toHaveLength(1);
    expect(parentTracksAfter[0]?.filename).toBe('Book 1.mp3');
    expect(childTracksAfter).toHaveLength(1);
    expect(childTracksAfter[0]?.id).toBe(childTracksBefore[0]?.id);
  });
});
