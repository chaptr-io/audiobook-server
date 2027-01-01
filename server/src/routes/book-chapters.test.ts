import { afterEach, describe, expect, it } from 'bun:test';
import { eq } from 'drizzle-orm';
import { createTestContext, registerUser, type TestContext } from '../../tests/helpers/test-app';
import { books, bookVersions, chapters, libraries, libraryFolders, tracks } from '../db/schema';

describe('Book chapters routes (multi-version)', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('saves chapters onto the primary version tracks and alternate active version tracks', async () => {
    ctx = createTestContext();
    const {
      body: { accessToken: token },
    } = await registerUser(ctx.app, 'admin', 'password123');
    const lib = ctx.deps.db.select().from(libraries).limit(1).get()!;
    const folder = ctx.deps.db.select().from(libraryFolders).limit(1).get()!;
    const now = new Date().toISOString();

    const bookId = '00000000-0000-4000-8000-000000000501';
    const mp3VersionId = '00000000-0000-4000-8000-000000000502';
    const m4bVersionId = '00000000-0000-4000-8000-000000000503';
    const mp3TrackId = '00000000-0000-4000-8000-000000000504';
    const m4bTrackId = '00000000-0000-4000-8000-000000000505';

    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: lib.id,
        folderId: folder.id,
        title: 'Multi-Version Book',
        relativePath: 'Multi-Version Book',
        durationSec: 3600,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    ctx.deps.db
      .insert(bookVersions)
      .values([
        {
          id: mp3VersionId,
          bookId,
          label: 'MP3 Backup',
          format: 'mp3',
          isPrimary: false,
          durationSec: 3600,
          totalSizeBytes: 1000,
          trackCount: 1,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: m4bVersionId,
          bookId,
          label: 'M4B Primary',
          format: 'm4b',
          isPrimary: true,
          durationSec: 3600,
          totalSizeBytes: 1000,
          trackCount: 1,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    // Insert non-primary MP3 track first (matches converted-book row order in SQLite)
    ctx.deps.db
      .insert(tracks)
      .values([
        {
          id: mp3TrackId,
          bookId,
          versionId: mp3VersionId,
          folderId: folder.id,
          trackIndex: 0,
          filename: 'book.mp3',
          relativePath: 'Multi-Version Book/.versions/mp3/book.mp3',
          mimeType: 'audio/mpeg',
          fingerprint: 'fp-mp3',
          durationSec: 3600,
          sizeBytes: 1000,
          mtimeMs: Date.now(),
          createdAt: now,
          updatedAt: now,
        },
        {
          id: m4bTrackId,
          bookId,
          versionId: m4bVersionId,
          folderId: folder.id,
          trackIndex: 0,
          filename: 'book.m4b',
          relativePath: 'Multi-Version Book/book.m4b',
          mimeType: 'audio/mp4',
          fingerprint: 'fp-m4b',
          durationSec: 3600,
          sizeBytes: 1000,
          mtimeMs: Date.now(),
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    const emittedEvents: Array<{ type: string; reason?: string; bookId?: string }> = [];
    const unsubscribe = ctx.deps.events.subscribe((event) => {
      if (event.type === 'library_updated') {
        emittedEvents.push(event as { type: string; reason?: string; bookId?: string });
      }
    });
    const putRes = await ctx.app.request(`/api/books/${bookId}/chapters`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        chapters: [
          { title: 'Opening Credits', startSec: 0 },
          { title: 'Chapter 1', startSec: 600 },
          { title: 'Chapter 2', startSec: 1800 },
        ],
      }),
    });
    unsubscribe();
    expect(putRes.status).toBe(200);
    expect(emittedEvents).toContainEqual(
      expect.objectContaining({ reason: 'book_updated', bookId })
    );
    const putBody = (await putRes.json()) as {
      chapters: Array<{ trackId: string; title: string; startSec: number; endSec: number }>;
    };
    expect(putBody.chapters).toHaveLength(3);
    expect(putBody.chapters.every((c) => c.trackId === m4bTrackId)).toBe(true);

    // GET /api/books/:id must return the saved chapters for the primary version
    const detailRes = await ctx.app.request(`/api/books/${bookId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(detailRes.status).toBe(200);
    const detailBody = (await detailRes.json()) as {
      chapters: Array<{ trackId: string; title: string; startSec: number; endSec: number }>;
    };
    expect(detailBody.chapters).toHaveLength(3);
    expect(detailBody.chapters.map((c) => c.title)).toEqual([
      'Opening Credits',
      'Chapter 1',
      'Chapter 2',
    ]);
    expect(detailBody.chapters.every((c) => c.trackId === m4bTrackId)).toBe(true);

    // Alternate version track should also have mapped chapters
    const allChapters = ctx.deps.db
      .select()
      .from(chapters)
      .where(eq(chapters.bookId, bookId))
      .all();
    expect(allChapters.filter((c) => c.trackId === m4bTrackId)).toHaveLength(3);
    expect(allChapters.filter((c) => c.trackId === mp3TrackId)).toHaveLength(3);
  });
});
