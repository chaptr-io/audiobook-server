import { afterEach, describe, expect, it } from 'bun:test';
import { createTestContext, registerUser, type TestContext } from '../../tests/helpers/test-app';
import {
  books,
  bookVersions,
  libraries,
  libraryFolders,
  tracks,
  userHardcoverSettings,
} from '../db/schema';
import { encryptSecret } from '../lib/crypto';

describe('Book summary & detail pop-in prevention fields', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('includes hasDescription on compact book summaries and hardcover status on book detail', async () => {
    ctx = createTestContext();
    const {
      body: { accessToken: token, user },
    } = await registerUser(ctx.app, 'admin', 'password123');
    const lib = ctx.deps.db.select().from(libraries).limit(1).get()!;
    const folder = ctx.deps.db.select().from(libraryFolders).limit(1).get()!;
    const now = new Date().toISOString();

    const withDescId = '00000000-0000-4000-8000-000000000401';
    const withoutDescId = '00000000-0000-4000-8000-000000000402';

    ctx.deps.db
      .insert(books)
      .values([
        {
          id: withDescId,
          libraryId: lib.id,
          folderId: folder.id,
          title: 'Book With Description',
          relativePath: 'Book With Description',
          description: 'A long audiobook synopsis.',
          durationSec: 3600,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: withoutDescId,
          libraryId: lib.id,
          folderId: folder.id,
          title: 'Book Without Description',
          relativePath: 'Book Without Description',
          description: '   ',
          durationSec: 1800,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    const listRes = await ctx.app.request('/api/books?compact=true', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      items: Array<{
        id: string;
        description: string | null;
        hasDescription?: boolean;
        hardcover?: { enabled: boolean; minProgressPercent?: number; mapping: unknown };
      }>;
    };
    const itemWith = listBody.items.find((b) => b.id === withDescId);
    const itemWithout = listBody.items.find((b) => b.id === withoutDescId);
    expect(itemWith?.description).toBeNull();
    expect(itemWith?.hasDescription).toBe(true);
    expect(itemWith?.hardcover).toEqual({
      enabled: false,
      minProgressPercent: 5,
      mapping: null,
    });
    expect(itemWithout?.description).toBeNull();
    expect(itemWithout?.hasDescription).toBe(false);
    expect(itemWithout?.hardcover).toEqual({
      enabled: false,
      minProgressPercent: 5,
      mapping: null,
    });

    const detailRes = await ctx.app.request(`/api/books/${withDescId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(detailRes.status).toBe(200);
    const detailBody = (await detailRes.json()) as {
      id: string;
      description: string | null;
      hasDescription?: boolean;
      hardcover?: {
        enabled: boolean;
        syncReviews?: boolean;
        minProgressPercent?: number;
        mapping: unknown;
      };
    };
    expect(detailBody.description).toBe('A long audiobook synopsis.');
    expect(detailBody.hasDescription).toBe(true);
    expect(detailBody.hardcover).toEqual({
      enabled: false,
      syncReviews: false,
      minProgressPercent: 5,
      mapping: null,
    });

    // Updating the user's Hardcover minProgressPercent should surface on book detail and Hardcover status
    ctx.deps.db
      .insert(userHardcoverSettings)
      .values({
        userId: user.id,
        encryptedToken: encryptSecret('hc_test_token', ctx.config.JWT_SECRET, 'hardcover-token'),
        enabled: true,
        autoSync: true,
        minProgressPercent: 12,
        minMatchConfidence: 0.85,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const updatedDetailRes = await ctx.app.request(`/api/books/${withDescId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(updatedDetailRes.status).toBe(200);
    const updatedDetailBody = (await updatedDetailRes.json()) as {
      hardcover?: {
        enabled: boolean;
        syncReviews?: boolean;
        minProgressPercent?: number;
        mapping: unknown;
      };
    };
    expect(updatedDetailBody.hardcover).toEqual({
      enabled: true,
      syncReviews: false,
      minProgressPercent: 12,
      mapping: null,
    });

    const hcStatusRes = await ctx.app.request(`/api/hardcover/books/${withDescId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(hcStatusRes.status).toBe(200);
    expect(await hcStatusRes.json()).toEqual({
      enabled: true,
      minProgressPercent: 12,
      mapping: null,
    });
  });

  it('returns primary audioCodec on GET /api/books with track fallback and ignores non-primary/trashed versions', async () => {
    ctx = createTestContext();
    const {
      body: { accessToken: token },
    } = await registerUser(ctx.app, 'admin', 'password123');
    const lib = ctx.deps.db.select().from(libraries).limit(1).get()!;
    const folder = ctx.deps.db.select().from(libraryFolders).limit(1).get()!;
    const now = new Date().toISOString();

    const bookPrimaryId = '00000000-0000-4000-8000-000000000501';
    const bookFallbackId = '00000000-0000-4000-8000-000000000502';
    const bookUnknownId = '00000000-0000-4000-8000-000000000503';

    ctx.deps.db
      .insert(books)
      .values([
        {
          id: bookPrimaryId,
          libraryId: lib.id,
          folderId: folder.id,
          title: 'Primary Opus Book',
          relativePath: 'primary-opus',
          durationSec: 3600,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: bookFallbackId,
          libraryId: lib.id,
          folderId: folder.id,
          title: 'Track Fallback Book',
          relativePath: 'track-fallback',
          durationSec: 3600,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: bookUnknownId,
          libraryId: lib.id,
          folderId: folder.id,
          title: 'Unknown Codec Book',
          relativePath: 'unknown-codec',
          durationSec: 3600,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    ctx.deps.db
      .insert(bookVersions)
      .values([
        {
          id: '00000000-0000-4000-8000-000000000511',
          bookId: bookPrimaryId,
          label: 'M4B (Opus)',
          format: 'm4b',
          codec: 'opus',
          isPrimary: true,
          trackCount: 1,
          totalSizeBytes: 100_000,
          durationSec: 3600,
          createdFrom: 'convert',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: '00000000-0000-4000-8000-000000000512',
          bookId: bookPrimaryId,
          label: 'Original AAC',
          format: 'm4b',
          codec: 'aac',
          isPrimary: false,
          trackCount: 1,
          totalSizeBytes: 200_000,
          durationSec: 3600,
          createdFrom: 'scan',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: '00000000-0000-4000-8000-000000000513',
          bookId: bookUnknownId,
          label: 'Trashed Primary MP3',
          format: 'mp3',
          codec: 'mp3',
          isPrimary: true,
          trashedAt: now,
          trackCount: 1,
          totalSizeBytes: 150_000,
          durationSec: 3600,
          createdFrom: 'scan',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    ctx.deps.db
      .insert(tracks)
      .values({
        id: '00000000-0000-4000-8000-000000000521',
        bookId: bookFallbackId,
        folderId: folder.id,
        trackIndex: 0,
        relativePath: 'track-fallback/01.mp3',
        filename: '01.mp3',
        sizeBytes: 100_000,
        mtimeMs: 1,
        durationSec: 3600,
        fingerprint: 'fp-fallback',
        mimeType: 'audio/mpeg',
        codec: 'mp3',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const res = await ctx.app.request('/api/books?compact=true', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      items: Array<{ id: string; audioCodec?: string | null }>;
    };
    const byId = new Map(body.items.map((item) => [item.id, item.audioCodec]));
    expect(byId.get(bookPrimaryId)).toBe('opus');
    expect(byId.get(bookFallbackId)).toBe('mp3');
    expect(byId.get(bookUnknownId)).toBeNull();
  });
});
