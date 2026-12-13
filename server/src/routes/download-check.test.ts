import { afterEach, describe, expect, it } from 'bun:test';
import { createTestContext, registerUser, type TestContext } from '../../tests/helpers/test-app';
import { books, bookVersions, libraries, libraryFolders, progress, tracks } from '../db/schema';

describe('POST /api/books/download-check — multi-version track filtering', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  function seedMultiVersionBook(testCtx: TestContext) {
    const lib = testCtx.deps.db.select().from(libraries).limit(1).get()!;
    const folder = testCtx.deps.db.select().from(libraryFolders).limit(1).get()!;
    const now = new Date().toISOString();
    const bookId = '00000000-0000-4000-8000-000000000111';
    const originalVersionId = '00000000-0000-4000-8000-000000000211';
    const opusVersionId = '00000000-0000-4000-8000-000000000212';
    const mp3Track1Id = '00000000-0000-4000-8000-000000000311';
    const mp3Track2Id = '00000000-0000-4000-8000-000000000312';
    const opusTrackId = '00000000-0000-4000-8000-000000000313';

    testCtx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: lib.id,
        folderId: folder.id,
        title: "Raven's Peace",
        relativePath: "Raven's Peace",
        durationSec: 34477,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    testCtx.deps.db
      .insert(bookVersions)
      .values([
        {
          id: originalVersionId,
          bookId,
          label: 'Original MP3',
          format: 'mp3',
          isPrimary: false,
          createdFrom: 'scan',
          durationSec: 34477,
          totalSizeBytes: 500_000_000,
          trackCount: 2,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: now,
        },
        {
          id: opusVersionId,
          bookId,
          label: 'OPUS · 48k · Mono',
          format: 'm4b',
          isPrimary: true,
          createdFrom: 'convert',
          durationSec: 34477,
          totalSizeBytes: 244_000_000,
          trackCount: 1,
          createdAt: '2026-01-02T00:00:00.000Z',
          updatedAt: now,
        },
      ])
      .run();

    testCtx.deps.db
      .insert(tracks)
      .values([
        {
          id: mp3Track1Id,
          bookId,
          versionId: originalVersionId,
          folderId: folder.id,
          relativePath: "Raven's Peace/01.mp3",
          filename: '01.mp3',
          title: 'Part 1',
          trackIndex: 0,
          durationSec: 17000,
          sizeBytes: 250_000_000,
          mtimeMs: Date.now(),
          fingerprint: 'fp-mp3-1',
          mimeType: 'audio/mpeg',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: mp3Track2Id,
          bookId,
          versionId: originalVersionId,
          folderId: folder.id,
          relativePath: "Raven's Peace/02.mp3",
          filename: '02.mp3',
          title: 'Part 2',
          trackIndex: 1,
          durationSec: 17477,
          sizeBytes: 250_000_000,
          mtimeMs: Date.now(),
          fingerprint: 'fp-mp3-2',
          mimeType: 'audio/mpeg',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: opusTrackId,
          bookId,
          versionId: opusVersionId,
          folderId: folder.id,
          relativePath: "Raven's Peace/Ravens Peace.m4b",
          filename: 'Ravens Peace.m4b',
          title: "Raven's Peace",
          trackIndex: 0,
          durationSec: 34477,
          sizeBytes: 244_000_000,
          mtimeMs: Date.now(),
          fingerprint: 'fp-opus-1',
          mimeType: 'audio/mp4',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    return { bookId, originalVersionId, opusVersionId, mp3Track1Id, mp3Track2Id, opusTrackId };
  }

  it('returns only the primary version tracks when a book has multiple versions', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const { bookId, opusTrackId } = seedMultiVersionBook(ctx);

    const res = await ctx.app.request('/api/books/download-check', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ bookIds: [bookId] }),
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      items: Record<string, { status: string; tracks: Array<{ id: string; fingerprint: string }> }>;
    };
    expect(body.items[bookId]?.status).toBe('ok');
    expect(body.items[bookId]?.tracks).toHaveLength(1);
    expect(body.items[bookId]?.tracks[0]?.id).toBe(opusTrackId);
    expect(body.items[bookId]?.tracks[0]?.fingerprint).toBe('fp-opus-1');
  });

  it('respects user preferredVersionId when set to an active non-primary version', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const { bookId, originalVersionId, mp3Track1Id, mp3Track2Id } = seedMultiVersionBook(ctx);
    const now = new Date().toISOString();

    ctx.deps.db
      .insert(progress)
      .values({
        userId: admin.body.user.id,
        bookId,
        trackId: mp3Track1Id,
        positionSec: 60,
        preferredVersionId: originalVersionId,
        clientUpdatedAt: now,
        serverUpdatedAt: now,
      })
      .run();

    const res = await ctx.app.request('/api/books/download-check', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ bookIds: [bookId] }),
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      items: Record<string, { status: string; tracks: Array<{ id: string }> }>;
    };
    expect(body.items[bookId]?.status).toBe('ok');
    expect(body.items[bookId]?.tracks.map((t) => t.id)).toEqual([mp3Track1Id, mp3Track2Id]);
  });
});
