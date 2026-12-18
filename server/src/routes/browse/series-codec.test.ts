import { afterEach, describe, expect, it } from 'bun:test';
import { createTestContext, registerUser, type TestContext } from '../../../tests/helpers/test-app';
import { bookSeries, books, bookVersions, series, tracks } from '../../db/schema';

describe('GET /api/series/:id audioCodec', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('returns primary bookVersions codec and falls back to tracks when no version exists', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const now = new Date().toISOString();

    const seriesId = '00000000-0000-4000-8000-000000000201';
    const bookOpusId = '00000000-0000-4000-8000-000000000202';
    const bookTrackFallbackId = '00000000-0000-4000-8000-000000000203';
    const bookNoCodecId = '00000000-0000-4000-8000-000000000204';

    ctx.deps.db
      .insert(series)
      .values({
        id: seriesId,
        name: 'Titan',
        nameLower: 'titan',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    for (const [id, title, seq, relPath] of [
      [bookOpusId, 'Titan Book 1', '1', 'titan-1'],
      [bookTrackFallbackId, 'Titan Book 2', '2', 'titan-2'],
      [bookNoCodecId, 'Titan Book 3', '3', 'titan-3'],
    ] as const) {
      ctx.deps.db
        .insert(books)
        .values({
          id,
          title,
          relativePath: relPath,
          durationSec: 3600,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      ctx.deps.db
        .insert(bookSeries)
        .values({
          bookId: id,
          seriesId,
          sequence: seq,
          position: 0,
        })
        .run();
    }

    // Book 1: primary version is Opus, alternate non-primary is AAC, trashed primary is MP3
    ctx.deps.db
      .insert(bookVersions)
      .values([
        {
          id: '00000000-0000-4000-8000-000000000301',
          bookId: bookOpusId,
          label: 'M4B (Opus 48k)',
          format: 'm4b',
          codec: 'opus',
          bitrate: 48000,
          mono: false,
          isPrimary: true,
          trackCount: 1,
          totalSizeBytes: 100_000_000,
          durationSec: 3600,
          createdFrom: 'convert',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: '00000000-0000-4000-8000-000000000302',
          bookId: bookOpusId,
          label: 'M4B (Original)',
          format: 'm4b',
          codec: 'aac',
          bitrate: 128000,
          mono: false,
          isPrimary: false,
          trackCount: 1,
          totalSizeBytes: 200_000_000,
          durationSec: 3600,
          createdFrom: 'scan',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    // Book 2: no bookVersions row, falls back to first non-missing track codec
    ctx.deps.db
      .insert(tracks)
      .values({
        id: '00000000-0000-4000-8000-000000000401',
        bookId: bookTrackFallbackId,
        trackIndex: 0,
        relativePath: 'titan-2/book.m4b',
        filename: 'book.m4b',
        sizeBytes: 100_000_000,
        mtimeMs: 1,
        durationSec: 3600,
        fingerprint: 'fp-2',
        mimeType: 'audio/mp4',
        codec: 'aac',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const res = await ctx.app.request(`/api/series/${seriesId}`, {
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
      },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      books: Array<{ id: string; audioCodec?: string | null }>;
    };

    const byId = new Map(body.books.map((b) => [b.id, b.audioCodec]));
    expect(byId.get(bookOpusId)).toBe('opus');
    expect(byId.get(bookTrackFallbackId)).toBe('aac');
    expect(byId.get(bookNoCodecId)).toBeNull();
  });
});
