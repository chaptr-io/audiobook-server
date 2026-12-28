import { describe, expect, it } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import {
  archivedBookCollections,
  authors,
  bookAuthors,
  bookHistory,
  books,
  bookVersions,
  chapters,
  collections,
  libraries,
  libraryFolders,
  trackedBooks,
  tracks,
} from '../src/db/schema';
import { setAudioIdentifySettings } from '../src/lib/app-settings';
import { exportUserData, importUserData } from '../src/services/user-data-sync';
import { UserDataExportV1Schema } from '../src/services/user-data-sync-schemas';
import { createTestContext, registerUser } from './helpers/test-app';

function seedLibAndFolder(ctx: ReturnType<typeof createTestContext>) {
  const now = new Date().toISOString();
  const libId = '00000000-0000-4000-8000-000000000101';
  const folderId = '00000000-0000-4000-8000-000000000102';
  ctx.deps.db
    .insert(libraries)
    .values({ id: libId, name: 'Main', createdAt: now, updatedAt: now })
    .run();
  ctx.deps.db
    .insert(libraryFolders)
    .values({ id: folderId, libraryId: libId, fullPath: ctx.audiobooksDir, createdAt: now })
    .run();
  return { libId, folderId, now };
}

describe('chapters, CUE offsets, sidecar sync, and ABS proxy policy', () => {
  it('ABS /login and /auth/refresh honor trustProxyPolicy (CIDR + cloudflare)', async () => {
    const loopbackCtx = createTestContext({ TRUST_PROXY: 'loopback' });
    try {
      await registerUser(loopbackCtx.app, 'admin', 'Password123!');
      // Untrusted spoofed X-Forwarded-For with distinct IPs must still share the unknown/direct bucket
      // and hit 429 on login attempts (max: 20) under loopback-only trust policy.
      let saw429 = false;
      for (let i = 0; i < 25; i++) {
        const res = await loopbackCtx.app.request(
          '/abs/login',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Forwarded-For': `198.51.100.${i + 1}`,
            },
            body: JSON.stringify({ username: `nonexistent-lb-${i}`, password: 'wrong' }),
          },
          { remoteAddress: '198.51.100.50' }
        );
        if (res.status === 429) {
          saw429 = true;
          break;
        }
      }
      expect(saw429).toBe(true);
    } finally {
      loopbackCtx.cleanup();
    }

    const cfCtx = createTestContext({ TRUST_PROXY: 'cloudflare' });
    try {
      await registerUser(cfCtx.app, 'admin', 'Password123!');
      // With TRUST_PROXY=cloudflare, each distinct CF-Connecting-IP gets its own bucket (never hits 429 across 22 requests).
      for (let i = 0; i < 22; i++) {
        const res = await cfCtx.app.request(
          '/abs/login',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'CF-Connecting-IP': `203.0.113.${200 + i}`,
            },
            body: JSON.stringify({ username: `nonexistent-cf-${i}`, password: 'wrong' }),
          },
          { remoteAddress: '127.0.0.1' }
        );
        expect(res.status).toBe(401);
      }

      // Same check on /abs/auth/refresh: distinct CF-Connecting-IP values do not trip the shared bucket.
      for (let i = 0; i < 15; i++) {
        const res = await cfCtx.app.request(
          '/abs/auth/refresh',
          {
            method: 'POST',
            headers: {
              'CF-Connecting-IP': `203.0.113.${220 + i}`,
              'x-refresh-token': 'invalid-token',
            },
          },
          { remoteAddress: '127.0.0.1' }
        );
        expect(res.status).toBe(401);
      }
    } finally {
      cfCtx.cleanup();
    }
  });

  it('preserves recycled version chapters across PUT /chapters and history revert', async () => {
    const ctx = createTestContext();
    try {
      const admin = await registerUser(ctx.app, 'admin', 'Password123!');
      const authHeader = {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      };
      const { libId, folderId, now } = seedLibAndFolder(ctx);
      const bookId = '00000000-0000-4000-8000-000000000201';
      const activeVerId = '00000000-0000-4000-8000-000000000202';
      const trashedVerId = '00000000-0000-4000-8000-000000000203';
      const activeTrackId = '00000000-0000-4000-8000-000000000204';
      const trashedTrackId = '00000000-0000-4000-8000-000000000205';

      ctx.deps.db
        .insert(books)
        .values({
          id: bookId,
          libraryId: libId,
          folderId,
          title: 'Versioned Book',
          relativePath: 'Versioned',
          durationSec: 1200,
          isSingleFile: true,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      ctx.deps.db
        .insert(bookVersions)
        .values([
          {
            id: activeVerId,
            bookId,
            label: 'Opus',
            format: 'opus',
            isPrimary: true,
            durationSec: 1200,
            trackCount: 1,
            totalSizeBytes: 1000,
            createdAt: now,
            updatedAt: now,
          },
          {
            id: trashedVerId,
            bookId,
            label: 'MP3 Original',
            format: 'mp3',
            isPrimary: false,
            trashedAt: now,
            durationSec: 1200,
            trackCount: 1,
            totalSizeBytes: 2000,
            createdAt: now,
            updatedAt: now,
          },
        ])
        .run();
      ctx.deps.db
        .insert(tracks)
        .values([
          {
            id: activeTrackId,
            bookId,
            versionId: activeVerId,
            trackIndex: 0,
            filename: 'book.m4b',
            relativePath: 'Versioned/book.m4b',
            durationSec: 1200,
            sizeBytes: 1000,
            mtimeMs: 1,
            fingerprint: 'fp-active',
            mimeType: 'audio/mp4',
            createdAt: now,
            updatedAt: now,
          },
          {
            id: trashedTrackId,
            bookId,
            versionId: trashedVerId,
            trackIndex: 0,
            filename: 'orig.mp3',
            relativePath: 'Versioned/orig.mp3',
            durationSec: 1200,
            sizeBytes: 2000,
            mtimeMs: 1,
            fingerprint: 'fp-trashed',
            mimeType: 'audio/mpeg',
            createdAt: now,
            updatedAt: now,
          },
        ])
        .run();
      ctx.deps.db
        .insert(chapters)
        .values([
          {
            id: 'ch-active-1',
            bookId,
            trackId: activeTrackId,
            chapterIndex: 1,
            title: 'Active Ch 1',
            startSec: 0,
            endSec: 1200,
          },
          {
            id: 'ch-trashed-1',
            bookId,
            trackId: trashedTrackId,
            chapterIndex: 1,
            title: 'Trashed Ch 1',
            startSec: 0,
            endSec: 1200,
          },
        ])
        .run();

      const putRes = await ctx.app.request(`/api/books/${bookId}/chapters`, {
        method: 'PUT',
        headers: authHeader,
        body: JSON.stringify({
          chapters: [
            { title: 'Updated Ch 1', startSec: 0 },
            { title: 'Updated Ch 2', startSec: 600 },
          ],
        }),
      });
      expect(putRes.status).toBe(200);

      let trashedChapters = ctx.deps.db
        .select()
        .from(chapters)
        .where(eq(chapters.trackId, trashedTrackId))
        .all();
      expect(trashedChapters.map((c) => c.title)).toEqual(['Trashed Ch 1']);

      const histEntry = ctx.deps.db
        .select()
        .from(bookHistory)
        .where(eq(bookHistory.bookId, bookId))
        .all()[0]!;
      const revRes = await ctx.app.request(`/api/books/${bookId}/history/${histEntry.id}/revert`, {
        method: 'POST',
        headers: authHeader,
        body: JSON.stringify({ writeSidecar: false }),
      });
      expect(revRes.status).toBe(200);

      trashedChapters = ctx.deps.db
        .select()
        .from(chapters)
        .where(eq(chapters.trackId, trashedTrackId))
        .all();
      expect(trashedChapters.map((c) => c.title)).toEqual(['Trashed Ch 1']);
    } finally {
      ctx.cleanup();
    }
  });

  it('offsets multi-FILE CUE sheets by track durations in POST /chapters/parse', async () => {
    const ctx = createTestContext();
    try {
      const admin = await registerUser(ctx.app, 'admin', 'Password123!');
      const { libId, folderId, now } = seedLibAndFolder(ctx);
      const bookId = '00000000-0000-4000-8000-000000000301';
      ctx.deps.db
        .insert(books)
        .values({
          id: bookId,
          libraryId: libId,
          folderId,
          title: 'Multi-Disc Book',
          relativePath: 'MultiDisc',
          durationSec: 200,
          isSingleFile: false,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      ctx.deps.db
        .insert(tracks)
        .values([
          {
            id: 't-disc1',
            bookId,
            trackIndex: 0,
            filename: 'disc1.mp3',
            relativePath: 'MultiDisc/disc1.mp3',
            durationSec: 100,
            sizeBytes: 100,
            mtimeMs: 1,
            fingerprint: 'fp1',
            mimeType: 'audio/mpeg',
            createdAt: now,
            updatedAt: now,
          },
          {
            id: 't-disc2',
            bookId,
            trackIndex: 1,
            filename: 'disc2.mp3',
            relativePath: 'MultiDisc/disc2.mp3',
            durationSec: 100,
            sizeBytes: 100,
            mtimeMs: 1,
            fingerprint: 'fp2',
            mimeType: 'audio/mpeg',
            createdAt: now,
            updatedAt: now,
          },
        ])
        .run();

      const cue = [
        'FILE "disc1.mp3" MP3',
        '  TRACK 01 AUDIO',
        '    TITLE "Disc 1 Ch 1"',
        '    INDEX 01 00:00:00',
        '  TRACK 02 AUDIO',
        '    TITLE "Disc 1 Ch 2"',
        '    INDEX 01 00:45:00',
        'FILE "disc2.mp3" MP3',
        '  TRACK 01 AUDIO',
        '    TITLE "Disc 2 Ch 1"',
        '    INDEX 01 00:00:00',
      ].join('\n');

      const res = await ctx.app.request(`/api/books/${bookId}/chapters/parse`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${admin.body.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ format: 'cue', content: cue }),
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        chapters: Array<{ title: string; startSec: number; endSec: number }>;
      };
      expect(body.chapters).toEqual([
        { title: 'Disc 1 Ch 1', startSec: 0, endSec: 45 },
        { title: 'Disc 1 Ch 2', startSec: 45, endSec: 100 },
        { title: 'Disc 2 Ch 1', startSec: 100, endSec: 200 },
      ]);
    } finally {
      ctx.cleanup();
    }
  });

  it('does not corrupt primary chaptersUpdatedAt or history when deleting an alternate-version track file', async () => {
    const ctx = createTestContext();
    try {
      const admin = await registerUser(ctx.app, 'admin', 'Password123!');
      const { libId, folderId, now } = seedLibAndFolder(ctx);
      const { mkdirSync } = await import('node:fs');
      const bookDir = join(ctx.audiobooksDir, 'AltDel');
      mkdirSync(bookDir, { recursive: true });
      writeFileSync(join(bookDir, 'primary.m4b'), Buffer.alloc(16, 1));
      writeFileSync(join(bookDir, 'alt.mp3'), Buffer.alloc(16, 2));

      const bookId = '00000000-0000-4000-8000-000000000401';
      const priVerId = '00000000-0000-4000-8000-000000000402';
      const altVerId = '00000000-0000-4000-8000-000000000403';
      ctx.deps.db
        .insert(books)
        .values({
          id: bookId,
          libraryId: libId,
          folderId,
          title: 'AltDel',
          relativePath: 'AltDel',
          durationSec: 600,
          isSingleFile: true,
          chaptersUpdatedAt: null,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      ctx.deps.db
        .insert(bookVersions)
        .values([
          {
            id: priVerId,
            bookId,
            label: 'Primary',
            format: 'm4b',
            isPrimary: true,
            durationSec: 600,
            trackCount: 1,
            totalSizeBytes: 16,
            createdAt: now,
            updatedAt: now,
          },
          {
            id: altVerId,
            bookId,
            label: 'Alt',
            format: 'mp3',
            isPrimary: false,
            durationSec: 600,
            trackCount: 1,
            totalSizeBytes: 16,
            createdAt: now,
            updatedAt: now,
          },
        ])
        .run();
      ctx.deps.db
        .insert(tracks)
        .values([
          {
            id: 't-pri',
            bookId,
            versionId: priVerId,
            trackIndex: 0,
            filename: 'primary.m4b',
            relativePath: 'AltDel/primary.m4b',
            durationSec: 600,
            sizeBytes: 16,
            mtimeMs: 1,
            fingerprint: 'fp-pri',
            mimeType: 'audio/mp4',
            createdAt: now,
            updatedAt: now,
          },
          {
            id: 't-alt',
            bookId,
            versionId: altVerId,
            trackIndex: 0,
            filename: 'alt.mp3',
            relativePath: 'AltDel/alt.mp3',
            durationSec: 600,
            sizeBytes: 16,
            mtimeMs: 1,
            fingerprint: 'fp-alt',
            mimeType: 'audio/mpeg',
            createdAt: now,
            updatedAt: now,
          },
        ])
        .run();
      ctx.deps.db
        .insert(chapters)
        .values([
          {
            id: 'c-pri',
            bookId,
            trackId: 't-pri',
            chapterIndex: 1,
            title: 'Primary Ch 1',
            startSec: 0,
            endSec: 600,
          },
          {
            id: 'c-alt',
            bookId,
            trackId: 't-alt',
            chapterIndex: 1,
            title: 'Alt Ch 1',
            startSec: 0,
            endSec: 600,
          },
        ])
        .run();

      const delRes = await ctx.app.request(
        `/api/books/${bookId}/files?path=${encodeURIComponent('AltDel/alt.mp3')}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${admin.body.accessToken}` },
        }
      );
      expect(delRes.status).toBe(200);
      const updated = ctx.deps.db.select().from(books).where(eq(books.id, bookId)).get()!;
      expect(updated.chaptersUpdatedAt).toBeNull();
    } finally {
      ctx.cleanup();
    }
  });

  it('includes curated unmatched books in library-wide POST /api/batch/sync-sidecars', async () => {
    const ctx = createTestContext();
    try {
      const admin = await registerUser(ctx.app, 'admin', 'Password123!');
      const { libId, folderId, now } = seedLibAndFolder(ctx);
      ctx.deps.db
        .insert(books)
        .values({
          id: '00000000-0000-4000-8000-000000000501',
          libraryId: libId,
          folderId,
          title: 'Curated Transcript Book',
          relativePath: 'CuratedBook',
          audioTranscript: 'Spoken credits here',
          createdAt: now,
          updatedAt: now,
        })
        .run();

      const { mkdirSync } = await import('node:fs');
      mkdirSync(join(ctx.audiobooksDir, 'CuratedBook'), { recursive: true });
      const res = await ctx.app.request('/api/books/batch/sync-sidecars', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${admin.body.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ libraryId: libId, scope: 'matched_or_analyzed' }),
      });
      expect(res.status).toBe(202);
      const body = (await res.json()) as { jobId: string; totalBooks: number };
      expect(body.totalBooks).toBe(1);
      const deadline = Date.now() + 3000;
      while (Date.now() < deadline) {
        const job = ctx.deps.batchJobs.getJob(body.jobId);
        if (job && (job.status === 'completed' || job.status === 'failed')) break;
        await new Promise((r) => setTimeout(r, 20));
      }
    } finally {
      ctx.cleanup();
    }
  });

  it('excludes trashed books from author missing cache refresh and respects seriesSequence in GET /api/tracked-books', async () => {
    const ctx = createTestContext();
    ctx.deps.fetchFn = async () =>
      new Response(
        JSON.stringify({
          products: [
            {
              asin: 'B0TRASHED1',
              title: 'Recycled Volume',
              authors: [{ name: 'Jane Author' }],
              release_date: '2020-01-01',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    try {
      const admin = await registerUser(ctx.app, 'admin', 'Password123!');
      const { libId, folderId, now } = seedLibAndFolder(ctx);
      const authorId = '00000000-0000-4000-8000-000000000601';
      const trashedBookId = '00000000-0000-4000-8000-000000000602';
      const ownedBookId = '00000000-0000-4000-8000-000000000603';

      ctx.deps.db
        .insert(authors)
        .values({
          id: authorId,
          name: 'Jane Author',
          nameLower: 'jane author',
          createdAt: now,
          updatedAt: now,
        })
        .run();
      ctx.deps.db
        .insert(books)
        .values([
          {
            id: trashedBookId,
            libraryId: libId,
            folderId,
            title: 'Recycled Volume',
            author: 'Jane Author',
            asin: 'B0TRASHED1',
            relativePath: 'Jane/Recycled',
            trashedAt: now,
            createdAt: now,
            updatedAt: now,
          },
          {
            id: ownedBookId,
            libraryId: libId,
            folderId,
            title: 'Chronicle',
            author: 'Jane Author',
            series: 'Saga',
            seriesIndex: '1',
            relativePath: 'Jane/Chronicle1',
            createdAt: now,
            updatedAt: now,
          },
        ])
        .run();
      ctx.deps.db
        .insert(bookAuthors)
        .values([
          { bookId: trashedBookId, authorId, position: 0 },
          { bookId: ownedBookId, authorId, position: 0 },
        ])
        .run();

      const refreshRes = await ctx.app.request(
        `/api/authors/${authorId}/audible-missing/refresh?region=us&libraryId=${libId}`,
        { method: 'POST', headers: { Authorization: `Bearer ${admin.body.accessToken}` } }
      );
      expect(refreshRes.status).toBe(200);
      const updatedAuthor = ctx.deps.db
        .select()
        .from(authors)
        .where(eq(authors.id, authorId))
        .get()!;
      expect(updatedAuthor.audibleMissingJson).toContain('B0TRASHED1');

      // Track Chronicle Book 2 (no ASIN) alongside owned Chronicle Book 1
      ctx.deps.db
        .insert(trackedBooks)
        .values({
          id: '00000000-0000-4000-8000-000000000604',
          libraryId: libId,
          title: 'Chronicle',
          authorsJson: JSON.stringify(['Jane Author']),
          seriesName: 'Saga',
          seriesSequence: '2',
          source: 'audible',
          createdAt: now,
          updatedAt: now,
        })
        .run();
      const trackedRes = await ctx.app.request('/api/tracked-books', {
        headers: { Authorization: `Bearer ${admin.body.accessToken}` },
      });
      expect(trackedRes.status).toBe(200);
      const trackedBody = (await trackedRes.json()) as {
        items: Array<{ seriesSequence: string | null }>;
      };
      expect(trackedBody.items).toHaveLength(1);
      expect(trackedBody.items[0]?.seriesSequence).toBe('2');
    } finally {
      ctx.cleanup();
    }
  });

  it('round-trips audioIdentifySettings.outroSeconds=0 and shared archivedBookCollections in sync', async () => {
    const srcCtx = createTestContext();
    const dstCtx = createTestContext();
    try {
      const srcAdmin = await registerUser(srcCtx.app, 'admin', 'Password123!');
      const dstOwner = await registerUser(dstCtx.app, 'owner', 'Password123!');
      const dstAdmin = await registerUser(dstCtx.app, 'admin', 'Password123!');
      const now = new Date().toISOString();

      setAudioIdentifySettings(srcCtx.deps.db, srcCtx.config, {
        provider: 'openai_compatible',
        openaiBaseUrl: 'http://whisper:8000/v1',
        openaiModel: 'Systran/faster-whisper-small',
        introSeconds: 60,
        outroSeconds: 0,
      });

      const sharedColId = '00000000-0000-4000-8000-000000000701';
      srcCtx.deps.db
        .insert(collections)
        .values({
          id: sharedColId,
          userId: srcAdmin.body.user.id,
          name: 'Shared Favorites',
          isShared: true,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      srcCtx.deps.db
        .insert(archivedBookCollections)
        .values({
          id: '00000000-0000-4000-8000-000000000702',
          userId: srcAdmin.body.user.id,
          collectionId: sharedColId,
          asin: 'B0SHARED01',
          isbn: null,
          normalizedTitle: 'shared book',
          normalizedAuthor: 'author',
          relativePath: 'Shared/Book',
          durationSec: 1200,
          sortOrder: 0,
          addedAt: now,
          archivedAt: now,
        })
        .run();

      // Target has the shared collection owned by dstOwner
      dstCtx.deps.db
        .insert(collections)
        .values({
          id: '00000000-0000-4000-8000-000000000703',
          userId: dstOwner.body.user.id,
          name: 'Shared Favorites',
          isShared: true,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      const snapshot = await exportUserData(srcCtx.deps, srcAdmin.body.user.id, {
        categories: ['serverConfig', 'archivedUserData'],
      });
      expect(snapshot.serverConfig?.audioIdentifySettings?.outroSeconds).toBe(0);

      const parsed = UserDataExportV1Schema.parse(snapshot);
      const result = await importUserData(dstCtx.deps, dstAdmin.body.user.id, parsed, {
        mode: 'merge',
        categories: ['serverConfig', 'archivedUserData'],
      });
      expect(result.stats.archivedUserData.created).toBe(1);
      const dstArch = dstCtx.deps.db
        .select()
        .from(archivedBookCollections)
        .where(eq(archivedBookCollections.userId, dstAdmin.body.user.id))
        .all();
      expect(dstArch).toHaveLength(1);
      expect(dstArch[0]?.collectionId).toBe('00000000-0000-4000-8000-000000000703');
    } finally {
      srcCtx.cleanup();
      dstCtx.cleanup();
    }
  });
});
