import { afterEach, describe, expect, it } from 'bun:test';
import { createTestContext, registerUser, type TestContext } from '../../tests/helpers/test-app';
import { books, libraries, libraryFolders, tracks } from '../db/schema';

describe('playback-history routes — play/pause recording & deduplication', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  function seedBookAndTrack(testCtx: TestContext) {
    const lib = testCtx.deps.db.select().from(libraries).limit(1).get()!;
    const folder = testCtx.deps.db.select().from(libraryFolders).limit(1).get()!;
    const now = new Date().toISOString();
    const bookId = '00000000-0000-4000-8000-000000000101';
    const trackId = '00000000-0000-4000-8000-000000000201';

    testCtx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: lib.id,
        folderId: folder.id,
        title: 'Test Book',
        relativePath: 'Test Book',
        durationSec: 3600,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    testCtx.deps.db
      .insert(tracks)
      .values({
        id: trackId,
        bookId,
        folderId: folder.id,
        relativePath: 'Test Book/part1.mp3',
        filename: 'part1.mp3',
        title: 'Part 1',
        trackIndex: 0,
        durationSec: 3600,
        sizeBytes: 1024,
        mtimeMs: Date.now(),
        fingerprint: 'fp-1',
        mimeType: 'audio/mpeg',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    return { bookId, trackId };
  }

  it('does not deduplicate play/pause state flips within the 3s/10s window', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const headers = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };
    const { bookId, trackId } = seedBookAndTrack(ctx);

    const playRes = await ctx.app.request(`/api/books/${bookId}/playback-history`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        trackId,
        positionSec: 120,
        chapterTitle: 'Chapter 1',
        reason: 'resume',
        createdAt: '2026-01-01T10:00:00.000Z',
      }),
    });
    expect(playRes.status).toBe(200);
    const playBody = (await playRes.json()) as {
      deduplicated: boolean;
      entry: { reason: string };
    };
    expect(playBody.deduplicated).toBe(false);
    expect(playBody.entry.reason).toBe('resume');

    const pauseRes = await ctx.app.request(`/api/books/${bookId}/playback-history`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        trackId,
        positionSec: 121.5,
        chapterTitle: 'Chapter 1',
        reason: 'pause',
        createdAt: '2026-01-01T10:00:02.000Z',
      }),
    });
    expect(pauseRes.status).toBe(200);
    const pauseBody = (await pauseRes.json()) as {
      deduplicated: boolean;
      entry: { reason: string };
    };
    expect(pauseBody.deduplicated).toBe(false);
    expect(pauseBody.entry.reason).toBe('pause');

    const resumeAgainRes = await ctx.app.request(`/api/books/${bookId}/playback-history`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        trackId,
        positionSec: 121.5,
        chapterTitle: 'Chapter 1',
        reason: 'resume',
        createdAt: '2026-01-01T10:00:04.000Z',
      }),
    });
    expect(resumeAgainRes.status).toBe(200);
    const resumeAgainBody = (await resumeAgainRes.json()) as { deduplicated: boolean };
    expect(resumeAgainBody.deduplicated).toBe(false);

    // Consecutive duplicate of the same reason within 3s/10s still deduplicates
    const duplicateResumeRes = await ctx.app.request(`/api/books/${bookId}/playback-history`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        trackId,
        positionSec: 122,
        chapterTitle: 'Chapter 1',
        reason: 'resume',
        createdAt: '2026-01-01T10:00:05.000Z',
      }),
    });
    expect(duplicateResumeRes.status).toBe(200);
    const duplicateResumeBody = (await duplicateResumeRes.json()) as { deduplicated: boolean };
    expect(duplicateResumeBody.deduplicated).toBe(true);

    const listRes = await ctx.app.request(`/api/books/${bookId}/playback-history`, {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as { items: Array<{ reason: string }> };
    expect(listBody.items.map((i) => i.reason)).toEqual(['resume', 'pause', 'resume']);
  });
});
