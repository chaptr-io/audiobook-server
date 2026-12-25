import { describe, expect, it } from 'bun:test';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { books } from '../src/db/schema';
import {
  AuthorDetailSchema,
  AuthTokensResponseSchema,
  BookDetailSchema,
  BookmarkSchema,
  BookSummarySchema,
  BookVersionSchema,
  DownloadCheckResponseSchema,
  LibrarySummarySchema,
  PlaybackPositionHistoryEntrySchema,
  PlayerPreferencesSchema,
  ProgressSchema,
  SeriesDetailSchema,
} from '../src/routes/schemas';
import { createMp3Fixture } from './helpers/fixtures';
import { createTestContext, registerUser } from './helpers/test-app';

const GOLDEN_PATH = resolve(import.meta.dir, 'fixtures/contract-golden.json');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

/**
 * Normalizes volatile UUIDs, paths, hashes, and timestamps into deterministic,
 * schema-valid values so golden contract snapshots remain stable across runs while
 * preserving exact server-emitted keys, nesting, nullability, and types.
 */
function normalizeForGolden(
  value: unknown,
  uuidMap: Map<string, string>,
  rootDir: string
): unknown {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value.map((item) => normalizeForGolden(item, uuidMap, rootDir));
  }
  if (typeof value === 'string') {
    if (UUID_RE.test(value)) {
      let stable = uuidMap.get(value);
      if (!stable) {
        const idx = String(uuidMap.size + 1).padStart(12, '0');
        stable = `00000000-0000-4000-8000-${idx}`;
        uuidMap.set(value, stable);
      }
      return stable;
    }
    if (ISO_RE.test(value)) {
      return '2026-01-01T00:00:00.000Z';
    }
    let out = value;
    if (rootDir && out.includes(rootDir)) {
      out = out.split(rootDir).join('/tmp/audiobook-contract');
    }
    // Replace embedded UUIDs in URLs like /api/tracks/<uuid>/stream
    out = out.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, (m) => {
      let stable = uuidMap.get(m);
      if (!stable) {
        const idx = String(uuidMap.size + 1).padStart(12, '0');
        stable = `00000000-0000-4000-8000-${idx}`;
        uuidMap.set(m, stable);
      }
      return stable;
    });
    return out;
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [rawKey, v] of Object.entries(value as Record<string, unknown>)) {
      const k = UUID_RE.test(rawKey)
        ? (normalizeForGolden(rawKey, uuidMap, rootDir) as string)
        : rawKey;
      if (k === 'accessToken' && typeof v === 'string') {
        out[k] = 'eyJhbGciOiJIUzI1NiJ9.contract-access-token.sig';
      } else if (k === 'refreshToken' && typeof v === 'string') {
        out[k] = 'contract-refresh-token-value';
      } else if (k === 'fingerprint' && typeof v === 'string') {
        out[k] = '0'.repeat(64);
      } else if ((k === 'sizeBytes' || k === 'totalSizeBytes') && typeof v === 'number') {
        out[k] = 12345;
      } else if (k === 'durationSec' && typeof v === 'number') {
        out[k] = Math.round(v);
      } else if (k === 'bitrate' && typeof v === 'number') {
        out[k] = 64000;
      } else {
        out[k] = normalizeForGolden(v, uuidMap, rootDir);
      }
    }
    return out;
  }
  return value;
}

describe('Cross-Stack Server API Response Contracts & Golden Fixtures', () => {
  it('validates real serialized HTTP responses against OpenAPI Zod schemas and matches contract-golden.json', async () => {
    const ctx = createTestContext();
    try {
      const admin = await registerUser(ctx.app, 'contractadmin', 'password1234', 'Contract Device');
      expect(admin.res.status).toBe(201);
      AuthTokensResponseSchema.parse(admin.body);
      const authHeaders = {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      };

      // Seed a 2-book series with real MP3 fixtures
      const book1Dir = join(
        ctx.audiobooksDir,
        'Brandon Contract',
        'Storm Series',
        'The First Book'
      );
      const book2Dir = join(
        ctx.audiobooksDir,
        'Brandon Contract',
        'Storm Series',
        'The Second Book'
      );
      await createMp3Fixture(join(book1Dir, '01-part1.mp3'), {
        durationSec: 2,
        title: 'Part 1',
        album: 'The First Book',
        artist: 'Brandon Contract',
        track: '1/2',
      });
      await createMp3Fixture(join(book1Dir, '02-part2.mp3'), {
        durationSec: 2,
        title: 'Part 2',
        album: 'The First Book',
        artist: 'Brandon Contract',
        track: '2/2',
      });
      await createMp3Fixture(join(book2Dir, '01-opening.mp3'), {
        durationSec: 2,
        title: 'The Second Book',
        album: 'The Second Book',
        artist: 'Brandon Contract',
        track: '1/1',
      });

      await ctx.deps.scanner.scan();

      // Fetch books page
      const booksPageRes = await ctx.app.request('/api/books?limit=20&offset=0', {
        headers: { Authorization: `Bearer ${admin.body.accessToken}` },
      });
      expect(booksPageRes.status).toBe(200);
      const booksPageRaw = (await booksPageRes.json()) as {
        items: Array<{ id: string; title: string }>;
        total: number;
      };
      expect(booksPageRaw.items.length).toBe(2);
      const book1Id = booksPageRaw.items.find((b) => b.title === 'The First Book')!.id;
      const book2Id = booksPageRaw.items.find((b) => b.title === 'The Second Book')!.id;

      // Link series metadata via real PATCH /api/books/:id so SeriesDetail & NextInSeries are populated
      for (const [bookId, seq] of [
        [book1Id, '1'],
        [book2Id, '2'],
      ] as const) {
        const patchRes = await ctx.app.request(`/api/books/${bookId}`, {
          method: 'PATCH',
          headers: authHeaders,
          body: JSON.stringify({
            series: 'Storm Series',
            seriesIndex: seq,
            narrator: 'Kate Narrator',
          }),
        });
        expect(patchRes.status).toBe(200);
      }

      // Populate loudness on book1 to verify BookLoudnessSchema & Android BookLoudnessDto parity
      ctx.deps.db
        .update(books)
        .set({
          loudnessI: -18.4,
          loudnessTp: -1.2,
          loudnessLra: 5.5,
          loudnessAnalyzedAt: '2026-01-01T00:00:00.000Z',
        })
        .where(eq(books.id, book1Id))
        .run();

      // Add a user rating & review on book1
      const ratingRes = await ctx.app.request(`/api/books/${book1Id}/user-rating`, {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({ rating: 4.5, review: 'Great narration' }),
      });
      expect(ratingRes.status).toBe(200);

      // Fetch book1 detail to get track IDs
      const initialDetailRes = await ctx.app.request(`/api/books/${book1Id}`, {
        headers: { Authorization: `Bearer ${admin.body.accessToken}` },
      });
      expect(initialDetailRes.status).toBe(200);
      const initialDetail = (await initialDetailRes.json()) as {
        tracks: Array<{ id: string }>;
        seriesList: Array<{ id: string }>;
        authors: Array<{ id: string }>;
      };
      const firstTrackId = initialDetail.tracks[0]!.id;

      // Upsert progress with ALL 6 per-book audio override fields
      const upsertProgressRes = await ctx.app.request(`/api/books/${book1Id}/progress`, {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({
          trackId: firstTrackId,
          positionSec: 1.25,
          overallPositionSec: 1.25,
          isFinished: false,
          playbackRate: 1.5,
          volumeBoostDb: 6,
          autoNormalizeEnabled: true,
          drcEnabled: false,
          eqPreset: 'vocal_clarity',
          eqBands: [0, 1.5, 2.5, 1.5, 0],
          updatedAt: new Date().toISOString(),
        }),
      });
      expect(upsertProgressRes.status).toBe(200);
      const upsertProgressBody = (await upsertProgressRes.json()) as {
        applied: boolean;
        progress: Record<string, unknown>;
      };
      expect(upsertProgressBody.applied).toBe(true);
      ProgressSchema.parse(upsertProgressBody.progress);

      // Verify GET /api/progress AND GET /api/books/:id emit identical 6 audio overrides
      const getProgressRes = await ctx.app.request('/api/progress', {
        headers: { Authorization: `Bearer ${admin.body.accessToken}` },
      });
      expect(getProgressRes.status).toBe(200);
      const getProgressBody = (await getProgressRes.json()) as {
        items: Array<Record<string, unknown>>;
      };
      expect(getProgressBody.items.length).toBeGreaterThanOrEqual(1);
      for (const p of getProgressBody.items) ProgressSchema.parse(p);

      // Create bookmark
      const createBmRes = await ctx.app.request(`/api/books/${book1Id}/bookmarks`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          trackId: firstTrackId,
          positionSec: 1.1,
          timeSec: 1.1,
          title: 'Key Quote',
        }),
      });
      expect(createBmRes.status).toBe(201);
      const createBmBody = (await createBmRes.json()) as { bookmark: Record<string, unknown> };
      BookmarkSchema.parse(createBmBody.bookmark);

      const listBmRes = await ctx.app.request(`/api/books/${book1Id}/bookmarks`, {
        headers: { Authorization: `Bearer ${admin.body.accessToken}` },
      });
      expect(listBmRes.status).toBe(200);
      const listBmBody = (await listBmRes.json()) as { items: unknown[] };
      for (const item of listBmBody.items) BookmarkSchema.parse(item);

      // Record playback position history
      const createHistRes = await ctx.app.request(`/api/books/${book1Id}/playback-history`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          trackId: firstTrackId,
          positionSec: 1.25,
          chapterTitle: 'Part 1',
          reason: 'pause_keyboard',
        }),
      });
      expect(createHistRes.status).toBe(200);
      const createHistBody = (await createHistRes.json()) as { entry: Record<string, unknown> };
      PlaybackPositionHistoryEntrySchema.parse(createHistBody.entry);

      const listHistRes = await ctx.app.request(`/api/books/${book1Id}/playback-history`, {
        headers: { Authorization: `Bearer ${admin.body.accessToken}` },
      });
      expect(listHistRes.status).toBe(200);
      const listHistBody = (await listHistRes.json()) as { items: unknown[] };
      for (const item of listHistBody.items) PlaybackPositionHistoryEntrySchema.parse(item);

      // Record playback activity event with pause_keyboard (BUG-1 regression)
      const actRes = await ctx.app.request('/api/activity/playback-event', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          event: 'play_paused',
          bookId: book1Id,
          bookTitle: 'The First Book',
          trackId: firstTrackId,
          positionSec: 1.25,
          overallPositionSec: 1.25,
          chapterTitle: 'Part 1',
          pauseReason: 'pause_keyboard',
          device: 'web',
          occurredAt: new Date().toISOString(),
        }),
      });
      expect(actRes.status).toBe(201);
      const actBody = (await actRes.json()) as { recorded: boolean };
      expect(actBody.recorded).toBe(true);

      // Update & fetch preferences
      const patchPrefsRes = await ctx.app.request('/api/preferences', {
        method: 'PATCH',
        headers: authHeaders,
        body: JSON.stringify({
          defaultPlaybackRate: 1.25,
          defaultVolumeBoostDb: 3,
          autoNormalizeEnabled: true,
          drcEnabled: false,
          eqPreset: 'vocal_clarity',
          eqBands: [0, 1.5, 2, 1.5, 0],
        }),
      });
      expect(patchPrefsRes.status).toBe(200);
      const prefsBody = await patchPrefsRes.json();
      PlayerPreferencesSchema.parse(prefsBody);

      // Re-fetch BooksPage & BookDetail (now containing progress+overrides, rating, loudness, bookmarks, versions)
      const booksPagePopulatedRes = await ctx.app.request('/api/books?limit=20&offset=0', {
        headers: { Authorization: `Bearer ${admin.body.accessToken}` },
      });
      expect(booksPagePopulatedRes.status).toBe(200);
      const booksPageBody = (await booksPagePopulatedRes.json()) as {
        items: Array<Record<string, unknown>>;
        total: number;
      };
      for (const item of booksPageBody.items) {
        BookSummarySchema.parse(item);
      }
      const book1Summary = booksPageBody.items.find((b) => b.id === book1Id)!;
      expect((book1Summary.progress as Record<string, unknown>)?.eqPreset).toBe('vocal_clarity');
      expect((book1Summary.progress as Record<string, unknown>)?.playbackRate).toBe(1.5);

      const bookDetailRes = await ctx.app.request(`/api/books/${book1Id}`, {
        headers: { Authorization: `Bearer ${admin.body.accessToken}` },
      });
      expect(bookDetailRes.status).toBe(200);
      const bookDetailBody = (await bookDetailRes.json()) as Record<string, unknown>;
      BookDetailSchema.parse(bookDetailBody);
      expect((bookDetailBody.progress as Record<string, unknown>)?.eqPreset).toBe('vocal_clarity');
      expect((bookDetailBody.progress as Record<string, unknown>)?.volumeBoostDb).toBe(6);

      // Versions route
      const versionsRes = await ctx.app.request(`/api/books/${book1Id}/versions`, {
        headers: { Authorization: `Bearer ${admin.body.accessToken}` },
      });
      expect(versionsRes.status).toBe(200);
      const versionsBody = (await versionsRes.json()) as { versions: unknown[] };
      expect(versionsBody.versions.length).toBeGreaterThanOrEqual(1);
      for (const v of versionsBody.versions) BookVersionSchema.parse(v);

      // Libraries, Series, Authors, NextInSeries, DownloadCheck
      const libsRes = await ctx.app.request('/api/libraries', {
        headers: { Authorization: `Bearer ${admin.body.accessToken}` },
      });
      expect(libsRes.status).toBe(200);
      const libsBody = (await libsRes.json()) as { items: unknown[] };
      for (const lib of libsBody.items) LibrarySummarySchema.parse(lib);

      const seriesId = (bookDetailBody.seriesList as Array<{ id: string }>)[0]!.id;
      const authorId = (bookDetailBody.authors as Array<{ id: string }>)[0]!.id;

      const seriesListRes = await ctx.app.request('/api/series', {
        headers: { Authorization: `Bearer ${admin.body.accessToken}` },
      });
      expect(seriesListRes.status).toBe(200);
      const seriesListBody = await seriesListRes.json();

      const seriesDetailRes = await ctx.app.request(`/api/series/${seriesId}`, {
        headers: { Authorization: `Bearer ${admin.body.accessToken}` },
      });
      expect(seriesDetailRes.status).toBe(200);
      const seriesDetailBody = await seriesDetailRes.json();
      SeriesDetailSchema.parse(seriesDetailBody);

      const authorsListRes = await ctx.app.request('/api/authors', {
        headers: { Authorization: `Bearer ${admin.body.accessToken}` },
      });
      expect(authorsListRes.status).toBe(200);
      const authorsListBody = await authorsListRes.json();

      const authorDetailRes = await ctx.app.request(`/api/authors/${authorId}`, {
        headers: { Authorization: `Bearer ${admin.body.accessToken}` },
      });
      expect(authorDetailRes.status).toBe(200);
      const authorDetailBody = await authorDetailRes.json();
      AuthorDetailSchema.parse(authorDetailBody);

      const nextInSeriesRes = await ctx.app.request(`/api/books/${book1Id}/next-in-series`, {
        headers: { Authorization: `Bearer ${admin.body.accessToken}` },
      });
      expect(nextInSeriesRes.status).toBe(200);
      const nextInSeriesBody = await nextInSeriesRes.json();

      const downloadCheckRes = await ctx.app.request('/api/books/download-check', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ bookIds: [book1Id] }),
      });
      expect(downloadCheckRes.status).toBe(200);
      const downloadCheckBody = await downloadCheckRes.json();
      DownloadCheckResponseSchema.parse(downloadCheckBody);

      const uuidMap = new Map<string, string>();
      const golden = normalizeForGolden(
        {
          authTokensResponse: admin.body,
          booksPageResponse: booksPageBody,
          bookDetail: bookDetailBody,
          bookVersionsResponse: versionsBody,
          upsertProgressResponse: upsertProgressBody,
          progressListResponse: getProgressBody,
          bookmarkResponse: createBmBody,
          bookmarksListResponse: listBmBody,
          createPlaybackHistoryResponse: createHistBody,
          playbackHistoryListResponse: listHistBody,
          playbackActivityEventResponse: actBody,
          playerPreferences: prefsBody,
          librariesResponse: libsBody,
          seriesListResponse: seriesListBody,
          seriesDetail: seriesDetailBody,
          authorsListResponse: authorsListBody,
          authorDetail: authorDetailBody,
          nextInSeriesResponse: nextInSeriesBody,
          downloadCheckResponse: downloadCheckBody,
        },
        uuidMap,
        ctx.rootDir
      );

      if (process.env.UPDATE_CONTRACT_GOLDEN === '1' || !existsSync(GOLDEN_PATH)) {
        writeFileSync(GOLDEN_PATH, `${JSON.stringify(golden, null, 2)}\n`, 'utf8');
      }

      const persisted = JSON.parse(readFileSync(GOLDEN_PATH, 'utf8'));
      expect(golden).toEqual(persisted);
    } finally {
      ctx.cleanup();
    }
  });
});
