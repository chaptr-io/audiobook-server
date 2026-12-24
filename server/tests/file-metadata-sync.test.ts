import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { bookHistory, books, bookVersions, tracks } from '../src/db/schema';
import { existsSync } from 'node:fs';
import { resolveArchivedBookCoverPath } from '../src/lib/cover-history';
import { importFileMetadataForBook } from '../src/services/file-metadata-import';
import {
  type CachedFileCoverInfo,
  compareDatabaseToFileMetadata,
  isPublishedDateEquivalentForFile,
  type MetadataSnapshot,
} from '../src/lib/file-metadata-sync';
import {
  createCoverImage,
  createM4bWithChaptersAndCover,
  createMp3Fixture,
} from './helpers/fixtures';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

function makeSnapshot(overrides: Partial<MetadataSnapshot> = {}): MetadataSnapshot {
  return {
    title: 'Sample Book',
    subtitle: null,
    authors: ['Jane Doe'],
    narrators: ['John Smith'],
    series: ['Sample Saga #1'],
    publisher: 'Audio Press',
    publishedYear: 2024,
    publishedDate: '2024-05-10',
    genres: ['Fantasy', 'LitRPG'],
    tags: ['magic', 'quest'],
    language: 'en',
    asin: 'B0TEST1234',
    isbn: '9781234567890',
    explicit: false,
    abridged: false,
    description: 'An exciting audiobook.',
    hasCover: true,
    ...overrides,
  };
}

describe('compareDatabaseToFileMetadata unit tests', () => {
  const sameCover: CachedFileCoverInfo = {
    exists: true,
    width: 1000,
    height: 1000,
    sha256: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    hashToken: '0123456789abcdef',
  };

  it('reports synced when all fields and cover hash match (including unordered genres/tags and CRLF)', () => {
    const db = makeSnapshot({
      genres: ['LitRPG', 'Fantasy'],
      tags: ['Quest', 'Magic'],
      description: 'Line 1\r\nLine 2  ',
    });
    const file = makeSnapshot({
      genres: ['fantasy', 'litrpg'],
      tags: ['magic', 'quest'],
      description: 'Line 1\nLine 2',
    });

    const res = compareDatabaseToFileMetadata({
      db,
      dbCover: { exists: true, hashToken: '0123456789abcdef' },
      file,
      fileCover: sameCover,
    });
    expect(res.synced).toBe(true);
    expect(res.diffCount).toBe(0);
    expect(res.diffFields).toEqual([]);
  });

  it('treats tone-padded YYYY-01-01 and YYYY-MM-01 dates as equivalent to year-only / month-only DB dates', () => {
    expect(isPublishedDateEquivalentForFile(null, 2023, '2023-01-01')).toBe(true);
    expect(isPublishedDateEquivalentForFile('2023-06', 2023, '2023-06-01')).toBe(true);
    expect(isPublishedDateEquivalentForFile(null, 2023, '2023-05-01')).toBe(false);
    expect(isPublishedDateEquivalentForFile('2023-06-15', 2023, '2023-06-01')).toBe(false);

    const yearOnlyDb = makeSnapshot({ publishedYear: 2023, publishedDate: null });
    const paddedFile = makeSnapshot({ publishedYear: 2023, publishedDate: '2023-01-01' });
    const res = compareDatabaseToFileMetadata({
      db: yearOnlyDb,
      dbCover: { exists: true, hashToken: '0123456789abcdef' },
      file: paddedFile,
      fileCover: sameCover,
    });
    expect(res.synced).toBe(true);
    expect(res.diffCount).toBe(0);
  });

  it('detects text, list, boolean, and cover art mismatches accurately', () => {
    const db = makeSnapshot({
      title: 'Updated Title',
      explicit: true,
      genres: ['Sci-Fi'],
    });
    const file = makeSnapshot({
      title: 'Old Title',
      explicit: null,
      genres: ['Fantasy'],
    });

    const res = compareDatabaseToFileMetadata({
      db,
      dbCover: { exists: true, hashToken: 'aaaaaaaaaaaaaaaa' },
      file,
      fileCover: sameCover,
    });
    expect(res.synced).toBe(false);
    expect(res.diffCount).toBe(4);
    expect(res.diffFields).toEqual(['title', 'genres', 'explicit', 'cover']);
  });

  it('detects missing embedded cover when DB has cover', () => {
    const db = makeSnapshot({ hasCover: true });
    const file = makeSnapshot({ hasCover: false });

    const res = compareDatabaseToFileMetadata({
      db,
      dbCover: { exists: true, hashToken: '0123456789abcdef' },
      file,
      fileCover: null,
    });
    expect(res.synced).toBe(false);
    expect(res.diffFields).toEqual(['cover']);
  });
});

describe('Embedded File Metadata Sync Filtering & Batch Check API', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('tracks sync status across scan, DB edits, cover uploads, embed, metadata-sources, and batch check', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const listener = await registerUser(ctx.app, 'listener');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };
    const listenerHeaders = {
      Authorization: `Bearer ${listener.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const m4bPath = join(ctx.audiobooksDir, 'SyncFilterBook.m4b');
    await createM4bWithChaptersAndCover(m4bPath, ctx.rootDir, {
      title: 'Initial M4B Title',
      artist: 'Initial Author',
      chapters: [{ title: 'Chapter 1', startMs: 0, endMs: 1500 }],
      includeCover: true,
    });

    const mp3Dir = join(ctx.audiobooksDir, 'Author MP3', 'MultiTrackBook');
    mkdirSync(mp3Dir, { recursive: true });
    await createMp3Fixture(join(mp3Dir, '01.mp3'), {
      durationSec: 1.5,
      frequency: 440,
      title: 'Track 1',
      album: 'MultiTrackBook',
      artist: 'Author MP3',
    });
    await createMp3Fixture(join(mp3Dir, '02.mp3'), {
      durationSec: 1.5,
      frequency: 480,
      title: 'Track 2',
      album: 'MultiTrackBook',
      artist: 'Author MP3',
    });

    // 1. Initial scan caches embedded file metadata snapshots automatically
    const scanRes = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: adminHeaders,
    });
    expect(scanRes.status).toBe(200);

    const initialList = (await (
      await ctx.app.request('/api/books', { headers: adminHeaders })
    ).json()) as {
      items: Array<{
        id: string;
        libraryId: string;
        title: string;
        fileMetadataSynced: boolean | null;
        fileMetadataDiffCount: number | null;
      }>;
    };

    const m4bBook = initialList.items.find((b) => b.title === 'Initial M4B Title')!;
    const mp3Book = initialList.items.find((b) => b.id !== m4bBook.id)!;
    expect(m4bBook.fileMetadataSynced).toBe(true);
    expect(m4bBook.fileMetadataDiffCount).toBe(0);
    expect(mp3Book.fileMetadataSynced).toBe(true);
    expect(mp3Book.fileMetadataDiffCount).toBe(0);

    // 2. Editing DB metadata + uploading a different cover immediately marks m4bBook out of sync (zero disk re-probe)
    const patchRes = await ctx.app.request(`/api/books/${m4bBook.id}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({
        title: 'Updated M4B Title',
        publishedYear: 2023,
        genres: ['LitRPG'],
        writeSidecar: false,
      }),
    });
    expect(patchRes.status).toBe(200);
    const patchedBody = (await patchRes.json()) as {
      book: { fileMetadataSynced: boolean | null; fileMetadataDiffCount: number | null };
    };
    expect(patchedBody.book.fileMetadataSynced).toBe(false);
    expect(patchedBody.book.fileMetadataDiffCount).toBe(3);

    const newCoverPath = join(ctx.rootDir, 'new-cover.jpg');
    await createCoverImage(newCoverPath, 'teal');
    const newCoverBytes = new Uint8Array(await Bun.file(newCoverPath).arrayBuffer());
    const coverRes = await ctx.app.request(`/api/books/${m4bBook.id}/cover?writeSidecar=false`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'image/jpeg',
      },
      body: newCoverBytes,
    });
    expect(coverRes.status).toBe(200);

    // 3. GET /api/books?fileMetadataSync=out_of_sync vs synced filters accurately
    const outOfSyncRes = (await (
      await ctx.app.request('/api/books?fileMetadataSync=out_of_sync', { headers: adminHeaders })
    ).json()) as { items: Array<{ id: string; fileMetadataDiffCount: number | null }> };
    expect(outOfSyncRes.items.map((b) => b.id)).toEqual([m4bBook.id]);
    expect(outOfSyncRes.items[0]!.fileMetadataDiffCount).toBe(4); // title, publishedYear, genres, cover

    const syncedRes = (await (
      await ctx.app.request('/api/books?fileMetadataSync=synced', { headers: adminHeaders })
    ).json()) as { items: Array<{ id: string }> };
    expect(syncedRes.items.map((b) => b.id)).toEqual([mp3Book.id]);

    // 4. Embedding m4bBook updates its cached file snapshot automatically (and year-only 2023 matches tone's 2023-01-01!)
    const embedStart = await ctx.app.request(`/api/books/${m4bBook.id}/embed`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ embedCover: true }),
    });
    expect(embedStart.status).toBe(202);
    const embedDone = await ctx.deps.embedder.waitForJob(m4bBook.id);
    expect(embedDone?.status).toBe('completed');

    const afterEmbedOutOfSync = (await (
      await ctx.app.request('/api/books?fileMetadataSync=out_of_sync', { headers: adminHeaders })
    ).json()) as { items: Array<{ id: string }> };
    expect(afterEmbedOutOfSync.items).toEqual([]);

    const m4bAfterEmbed = (await (
      await ctx.app.request(`/api/books/${m4bBook.id}`, { headers: adminHeaders })
    ).json()) as { fileMetadataSynced: boolean | null; fileMetadataDiffCount: number | null };
    expect(m4bAfterEmbed.fileMetadataSynced).toBe(true);
    expect(m4bAfterEmbed.fileMetadataDiffCount).toBe(0);

    // 5. Simulate pre-migration existing books (fileMetadataJson = null, coverHash = null)
    ctx.deps.db
      .update(books)
      .set({ fileMetadataJson: null, coverHash: null })
      .where(eq(books.id, m4bBook.id))
      .run();

    const uncheckedList = (await (
      await ctx.app.request('/api/books?fileMetadataSync=unchecked', { headers: adminHeaders })
    ).json()) as { items: Array<{ id: string; fileMetadataSynced: boolean | null }> };
    expect(uncheckedList.items.map((b) => b.id)).toEqual([m4bBook.id]);
    expect(uncheckedList.items[0]!.fileMetadataSynced).toBeNull();

    // Non-admin cannot run batch check
    const forbiddenCheck = await ctx.app.request('/api/books/batch/check-file-metadata', {
      method: 'POST',
      headers: listenerHeaders,
      body: JSON.stringify({ libraryId: m4bBook.libraryId, onlyUnchecked: true }),
    });
    expect(forbiddenCheck.status).toBe(403);

    const beforeCheckCompactRes = await ctx.app.request('/api/books?compact=true', {
      headers: adminHeaders,
    });
    expect(beforeCheckCompactRes.status).toBe(200);
    const beforeCheckEtag = beforeCheckCompactRes.headers.get('etag');
    expect(beforeCheckEtag).toBeTruthy();

    // 6. Batch check with onlyUnchecked=true checks m4bBook (and backfills coverHash) while skipping already-checked mp3Book
    const batchCheckRes = await ctx.app.request('/api/books/batch/check-file-metadata', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ libraryId: m4bBook.libraryId, onlyUnchecked: true }),
    });
    expect(batchCheckRes.status).toBe(202);
    const batchCheckJob = (await batchCheckRes.json()) as { jobId: string; kind: string };
    expect(batchCheckJob.kind).toBe('check_file_metadata');

    const completedCheck = await ctx.deps.batchJobs.waitForJob(batchCheckJob.jobId);
    expect(completedCheck?.status).toBe('completed');
    expect(completedCheck?.succeededCount).toBe(1);
    expect(completedCheck?.skippedCount).toBe(1);

    const m4bRowAfterCheck = ctx.deps.db
      .select()
      .from(books)
      .where(eq(books.id, m4bBook.id))
      .get()!;
    expect(m4bRowAfterCheck.coverHash).toBeTruthy();
    expect(m4bRowAfterCheck.fileMetadataJson).toBeTruthy();

    // Regression: GET /api/books ETag must change after check_file_metadata so clients don't get stale 304
    const afterCheckCompactRes = await ctx.app.request('/api/books?compact=true', {
      headers: { ...adminHeaders, 'If-None-Match': beforeCheckEtag! },
    });
    expect(afterCheckCompactRes.status).toBe(200);
    expect(afterCheckCompactRes.headers.get('etag')).not.toBe(beforeCheckEtag);
    const afterCheckCompact = (await afterCheckCompactRes.json()) as {
      items: Array<{ id: string; fileMetadataSynced: boolean | null }>;
    };
    expect(afterCheckCompact.items.every((b) => b.fileMetadataSynced === true)).toBe(true);

    const afterCheckList = (await (
      await ctx.app.request('/api/books?fileMetadataSync=synced', { headers: adminHeaders })
    ).json()) as { items: Array<{ id: string }> };
    expect(afterCheckList.items.map((b) => b.id).sort()).toEqual([m4bBook.id, mp3Book.id].sort());

    // Regression: GET /api/books?omitDescription=true must still report accurate fileMetadataSynced
    const compactList = (await (
      await ctx.app.request('/api/books?omitDescription=true', { headers: adminHeaders })
    ).json()) as {
      items: Array<{
        id: string;
        description: string | null;
        fileMetadataSynced: boolean | null;
        fileMetadataDiffCount: number | null;
      }>;
    };
    const compactById = new Map(compactList.items.map((b) => [b.id, b]));
    expect(compactById.get(m4bBook.id)?.description).toBeNull();
    expect(compactById.get(m4bBook.id)?.fileMetadataSynced).toBe(true);
    expect(compactById.get(m4bBook.id)?.fileMetadataDiffCount).toBe(0);
    expect(compactById.get(mp3Book.id)?.description).toBeNull();
    expect(compactById.get(mp3Book.id)?.fileMetadataSynced).toBe(true);
    expect(compactById.get(mp3Book.id)?.fileMetadataDiffCount).toBe(0);

    // 7. Opening GET /api/books/:id/metadata-sources is strictly read-only and does not mutate cache or churn ETag
    ctx.deps.db.update(books).set({ fileMetadataJson: null }).where(eq(books.id, mp3Book.id)).run();

    const beforeInspectorRes = await ctx.app.request('/api/books?compact=true', {
      headers: adminHeaders,
    });
    expect(beforeInspectorRes.status).toBe(200);
    const beforeInspectorEtag = beforeInspectorRes.headers.get('etag');
    expect(beforeInspectorEtag).toBeTruthy();

    const sourcesRes = await ctx.app.request(`/api/books/${mp3Book.id}/metadata-sources`, {
      headers: adminHeaders,
    });
    expect(sourcesRes.status).toBe(200);

    const afterInspectorRes = await ctx.app.request('/api/books?compact=true', {
      headers: { ...adminHeaders, 'If-None-Match': beforeInspectorEtag! },
    });
    expect(afterInspectorRes.status).toBe(304);

    const mp3DetailAfterInspector = (await (
      await ctx.app.request(`/api/books/${mp3Book.id}`, { headers: adminHeaders })
    ).json()) as { fileMetadataSynced: boolean | null; fileMetadataDiffCount: number | null };
    expect(mp3DetailAfterInspector.fileMetadataSynced).toBeNull();
    expect(mp3DetailAfterInspector.fileMetadataDiffCount).toBeNull();

    // 7b. Explicit POST /api/books/:id/metadata-sources/refresh persists cache and updates ETag
    const refreshSourcesRes = await ctx.app.request(
      `/api/books/${mp3Book.id}/metadata-sources/refresh`,
      {
        method: 'POST',
        headers: adminHeaders,
      }
    );
    expect(refreshSourcesRes.status).toBe(200);

    const afterRefreshRes = await ctx.app.request('/api/books?compact=true', {
      headers: { ...adminHeaders, 'If-None-Match': beforeInspectorEtag! },
    });
    expect(afterRefreshRes.status).toBe(200);
    const afterRefreshEtag = afterRefreshRes.headers.get('etag');
    expect(afterRefreshEtag).not.toBe(beforeInspectorEtag);

    const mp3DetailAfterRefresh = (await (
      await ctx.app.request(`/api/books/${mp3Book.id}`, { headers: adminHeaders })
    ).json()) as { fileMetadataSynced: boolean | null; fileMetadataDiffCount: number | null };
    expect(mp3DetailAfterRefresh.fileMetadataSynced).toBe(true);
    expect(mp3DetailAfterRefresh.fileMetadataDiffCount).toBe(0);
  });

  it('filters out non-primary/trashed versions, archives covers for history revert, and stamps sync timestamps in importFileMetadataForBook', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const bookDir = join(ctx.audiobooksDir, 'Versioned Book');
    mkdirSync(bookDir, { recursive: true });
    const primaryPath = join(bookDir, 'primary.m4b');
    const altPath = join(bookDir, 'alt.m4b');

    await createM4bWithChaptersAndCover(primaryPath, bookDir, {
      title: 'Primary Title',
      artist: 'Primary Author',
      chapters: [{ title: 'Ch 1', startMs: 0, endMs: 1000 }],
      includeCover: true,
    });
    await createM4bWithChaptersAndCover(altPath, bookDir, {
      title: 'Old Alternate Title',
      artist: 'Old Author',
      chapters: [{ title: 'Ch 1', startMs: 0, endMs: 1000 }],
      includeCover: false,
    });

    const now = new Date().toISOString();
    const bookId = '00000000-0000-4000-8000-00000000f001';
    const altVerId = '00000000-0000-4000-8000-00000000f010';
    const priVerId = '00000000-0000-4000-8000-00000000f020';

    // Seed old cover so we can verify history archiving
    const oldCoverPath = join(ctx.deps.config.coversDir, `${bookId}.jpg`);
    await createCoverImage(oldCoverPath);

    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        title: 'DB Title',
        author: 'DB Author',
        relativePath: 'Versioned Book',
        isSingleFile: false,
        coverPath: `${bookId}.jpg`,
        coverMime: 'image/jpeg',
        coverHash: '1111111111111111',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    ctx.deps.db
      .insert(bookVersions)
      .values([
        {
          id: altVerId,
          bookId,
          label: 'Alt',
          isPrimary: false,
          format: 'm4b',
          trashedAt: now,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: priVerId,
          bookId,
          label: 'Primary',
          isPrimary: true,
          format: 'm4b',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    ctx.deps.db
      .insert(tracks)
      .values([
        {
          id: '00000000-0000-4000-8000-00000000f101',
          bookId,
          versionId: altVerId,
          trackIndex: 0,
          filename: 'alt.m4b',
          relativePath: 'Versioned Book/alt.m4b',
          durationSec: 1,
          sizeBytes: 100,
          mtimeMs: 0,
          fingerprint: 'fp-alt',
          mimeType: 'audio/mp4',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: '00000000-0000-4000-8000-00000000f102',
          bookId,
          versionId: priVerId,
          trackIndex: 0,
          filename: 'primary.m4b',
          relativePath: 'Versioned Book/primary.m4b',
          durationSec: 1,
          sizeBytes: 100,
          mtimeMs: 0,
          fingerprint: 'fp-pri',
          mimeType: 'audio/mp4',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    const bookRow = ctx.deps.db.select().from(books).where(eq(books.id, bookId)).get()!;
    const res = await importFileMetadataForBook({
      db: ctx.deps.db,
      sqlite: ctx.deps.sqlite,
      config: ctx.deps.config,
      book: bookRow,
      options: {
        importCover: true,
        actor: { userId: admin.body.user.id, username: admin.body.user.username },
      },
    });
    expect(res.ok).toBe(true);
    expect(res.coverUpdated).toBe(true);

    const updated = ctx.deps.db.select().from(books).where(eq(books.id, bookId)).get()!;
    expect(updated.title).toBe('Primary Title');
    expect(updated.metadataUpdatedAt).toBeTruthy();
    expect(updated.coverUpdatedAt).toBeTruthy();
    const historyRow = ctx.deps.db
      .select()
      .from(bookHistory)
      .where(eq(bookHistory.bookId, bookId))
      .get();
    expect(historyRow?.actorUserId).toBe(admin.body.user.id);
    // Old cover archived for history revert
    const archivedPath = resolveArchivedBookCoverPath(
      ctx.deps.config.coversDir,
      bookId,
      '1111111111111111'
    );
    expect(archivedPath).not.toBeNull();
    expect(existsSync(archivedPath!)).toBe(true);
  });
});
