import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import {
  bookHistory,
  books,
  libraries,
  libraryFolders,
  scanRunItems,
  scanRuns,
} from '../src/db/schema';
import { generateId } from '../src/lib/crypto';
import { createMp3Fixture } from './helpers/fixtures';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

describe('Book Change History', () => {
  let ctx: TestContext;
  let bookId: string;

  beforeEach(() => {
    ctx = createTestContext();
    const nowIso = new Date().toISOString();
    const lib = ctx.deps.db.select().from(libraries).get()!;
    const folder = ctx.deps.db.select().from(libraryFolders).get()!;
    bookId = generateId();

    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: lib.id,
        folderId: folder.id,
        title: 'Original Title',
        author: 'Original Author',
        publisher: 'Original Press',
        publishedYear: 2020,
        relativePath: 'original-book',
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();
  });

  afterEach(() => {
    ctx?.cleanup();
  });

  it('defaults to enabled and pauses recording when disabled', async () => {
    const admin = await registerUser(ctx.app, 'admin');

    const settingsRes = await ctx.app.request('/api/admin/settings', {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(settingsRes.status).toBe(200);
    const settings = (await settingsRes.json()) as {
      bookHistoryEnabled: boolean;
      bookHistoryStats: { totalEntries: number; booksWithHistory: number };
    };
    expect(settings.bookHistoryEnabled).toBe(true);
    expect(settings.bookHistoryStats.totalEntries).toBe(0);

    // Disable book history
    const disableRes = await ctx.app.request('/api/admin/settings', {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ bookHistoryEnabled: false }),
    });
    expect(disableRes.status).toBe(200);

    // Edit while disabled
    const editRes = await ctx.app.request(`/api/books/${bookId}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ title: 'Edited While Disabled', writeSidecar: false }),
    });
    expect(editRes.status).toBe(200);

    const historyRes = await ctx.app.request(`/api/books/${bookId}/history`, {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(historyRes.status).toBe(200);
    const historyBody = (await historyRes.json()) as {
      enabled: boolean;
      entries: unknown[];
      total: number;
    };
    expect(historyBody.enabled).toBe(false);
    expect(historyBody.total).toBe(0);
    expect(historyBody.entries).toHaveLength(0);
  });

  it('records diffs when enabled, supports single-field and full-entry revert, and enforces admin-only access', async () => {
    const admin = await registerUser(ctx.app, 'admin');
    const user = await registerUser(ctx.app, 'reader');

    // Non-admin cannot access book history
    const forbiddenRes = await ctx.app.request(`/api/books/${bookId}/history`, {
      headers: { Authorization: `Bearer ${user.body.accessToken}` },
    });
    expect(forbiddenRes.status).toBe(403);

    // Enable book history
    const enableRes = await ctx.app.request('/api/admin/settings', {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ bookHistoryEnabled: true }),
    });
    expect(enableRes.status).toBe(200);

    // Edit multiple fields
    const editRes = await ctx.app.request(`/api/books/${bookId}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        title: 'Updated Title',
        publisher: 'New Press',
        publishedYear: 2025,
        writeSidecar: false,
      }),
    });
    expect(editRes.status).toBe(200);

    const historyRes = await ctx.app.request(`/api/books/${bookId}/history`, {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(historyRes.status).toBe(200);
    const historyBody = (await historyRes.json()) as {
      enabled: boolean;
      total: number;
      entries: Array<{
        id: string;
        action: string;
        actorUsername: string | null;
        changes: Array<{ field: string; before: unknown; after: unknown; revertible: boolean }>;
      }>;
    };
    expect(historyBody.enabled).toBe(true);
    expect(historyBody.total).toBe(1);
    const firstEntry = historyBody.entries[0]!;
    expect(firstEntry.action).toBe('edit');
    expect(firstEntry.actorUsername).toBe('admin');
    expect(firstEntry.changes.map((c) => c.field)).toEqual(['title', 'publisher', 'publishedYear']);

    // Revert a single field (publisher)
    const revertOneRes = await ctx.app.request(
      `/api/books/${bookId}/history/${firstEntry.id}/revert`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${admin.body.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ fields: ['publisher'], writeSidecar: false }),
      }
    );
    expect(revertOneRes.status).toBe(200);
    const revertOneBody = (await revertOneRes.json()) as {
      book: { title: string; publisher: string | null; publishedYear: number | null };
      revertedFields: string[];
    };
    expect(revertOneBody.revertedFields).toEqual(['publisher']);
    expect(revertOneBody.book.publisher).toBe('Original Press');
    expect(revertOneBody.book.title).toBe('Updated Title');

    // Revert all fields from the original edit entry
    const revertAllRes = await ctx.app.request(
      `/api/books/${bookId}/history/${firstEntry.id}/revert`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${admin.body.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ writeSidecar: false }),
      }
    );
    expect(revertAllRes.status).toBe(200);
    const revertAllBody = (await revertAllRes.json()) as {
      book: { title: string; publisher: string | null; publishedYear: number | null };
    };
    expect(revertAllBody.book.title).toBe('Original Title');
    expect(revertAllBody.book.publishedYear).toBe(2020);

    // 3 entries total: edit + single-field revert + full revert
    const afterHistoryRes = await ctx.app.request(`/api/books/${bookId}/history`, {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    const afterHistory = (await afterHistoryRes.json()) as { total: number };
    expect(afterHistory.total).toBe(3);

    // Clear per-book history
    const clearBookRes = await ctx.app.request(`/api/books/${bookId}/history`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(clearBookRes.status).toBe(200);
    const cleared = (await clearBookRes.json()) as { deletedCount: number };
    expect(cleared.deletedCount).toBe(3);
  });

  it('cascades deletion when a book is deleted and supports global clear in Admin', async () => {
    const admin = await registerUser(ctx.app, 'admin');
    await ctx.app.request('/api/admin/settings', {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ bookHistoryEnabled: true }),
    });

    await ctx.app.request(`/api/books/${bookId}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ title: 'Changed Title', writeSidecar: false }),
    });

    const clearAllRes = await ctx.app.request('/api/admin/book-history', {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(clearAllRes.status).toBe(200);
    expect(((await clearAllRes.json()) as { deletedCount: number }).deletedCount).toBe(1);

    // Record another change, then delete book directly and verify cascade
    await ctx.app.request(`/api/books/${bookId}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ title: 'Changed Again', writeSidecar: false }),
    });
    expect(
      ctx.deps.db.select().from(bookHistory).where(eq(bookHistory.bookId, bookId)).all()
    ).toHaveLength(1);

    ctx.deps.db.delete(books).where(eq(books.id, bookId)).run();
    expect(
      ctx.deps.db.select().from(bookHistory).where(eq(bookHistory.bookId, bookId)).all()
    ).toHaveLength(0);
  });

  it('lists scan history, enriches scan items with book_history diffs, and clears past scans without deleting book_history', async () => {
    const admin = await registerUser(ctx.app, 'admin');
    const user = await registerUser(ctx.app, 'reader');

    // Non-admin cannot view scan history
    const forbidden = await ctx.app.request('/api/admin/scan/history', {
      headers: { Authorization: `Bearer ${user.body.accessToken}` },
    });
    expect(forbidden.status).toBe(403);

    // Enable book history
    await ctx.app.request('/api/admin/settings', {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ bookHistoryEnabled: true }),
    });

    // Add a real audio fixture so the empty-mount guardrail allows the scan to complete
    await createMp3Fixture(join(ctx.audiobooksDir, 'Scanned Book', '01.mp3'), {
      durationSec: 1.0,
      frequency: 440,
    });

    // Trigger a scan (adds Scanned Book and marks our synthetic book without files as missing)
    const scanRes = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(scanRes.status).toBe(200);
    const scanRun = (await scanRes.json()) as { id: string; status: string };

    // List scan history
    const historyRes = await ctx.app.request('/api/admin/scan/history', {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(historyRes.status).toBe(200);
    const historyBody = (await historyRes.json()) as {
      total: number;
      runs: Array<{ id: string; status: string; triggeredByUsername: string | null }>;
    };
    expect(historyBody.total).toBeGreaterThanOrEqual(1);
    expect(historyBody.runs[0]!.id).toBe(scanRun.id);
    expect(historyBody.runs[0]!.triggeredByUsername).toBe('admin');

    // Scan run items should include inline changes from book_history
    const itemsRes = await ctx.app.request(`/api/admin/scan/${scanRun.id}/items`, {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(itemsRes.status).toBe(200);
    const itemsBody = (await itemsRes.json()) as {
      items: Array<{ bookId: string | null; action: string; changes?: Array<{ field: string }> }>;
    };
    const missingItem = itemsBody.items.find((i) => i.bookId === bookId);
    expect(missingItem?.action).toBe('missing');
    expect(missingItem?.changes?.some((c) => c.field === 'missingAt')).toBe(true);

    // Book history entry should carry scanRunId
    const bookHistRes = await ctx.app.request(`/api/books/${bookId}/history`, {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    const bookHist = (await bookHistRes.json()) as {
      entries: Array<{ scanRunId: string | null }>;
    };
    expect(bookHist.entries[0]?.scanRunId).toBe(scanRun.id);

    // Clear scan history -> deletes scan run, preserves book_history with scanRunId = null
    const clearRes = await ctx.app.request('/api/admin/scan/history', {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(clearRes.status).toBe(200);
    expect(
      ((await clearRes.json()) as { deletedCount: number }).deletedCount
    ).toBeGreaterThanOrEqual(1);

    const bookHistAfterRes = await ctx.app.request(`/api/books/${bookId}/history`, {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    const bookHistAfter = (await bookHistAfterRes.json()) as {
      entries: Array<{ scanRunId: string | null }>;
    };
    expect(bookHistAfter.entries).toHaveLength(1);
    expect(bookHistAfter.entries[0]?.scanRunId).toBeNull();
  });

  it('enriches legacy scan_update entries from scan_run_items and resolves library names', async () => {
    const admin = await registerUser(ctx.app, 'admin', 'admin1234');
    const nowIso = new Date().toISOString();
    const lib = ctx.deps.db.select().from(libraries).get()!;
    const secondLibId = generateId();
    ctx.deps.db
      .insert(libraries)
      .values({ id: secondLibId, name: 'LitRPG', createdAt: nowIso, updatedAt: nowIso })
      .run();

    const scanRunId = generateId();
    ctx.deps.db
      .insert(scanRuns)
      .values({
        id: scanRunId,
        status: 'completed',
        libraryId: lib.id,
        startedAt: nowIso,
        finishedAt: nowIso,
        booksAdded: 0,
        booksUpdated: 1,
        booksMissing: 0,
        tracksScanned: 2,
        tracksSkipped: 0,
        tracksMoved: 0,
      })
      .run();

    ctx.deps.db
      .insert(scanRunItems)
      .values({
        id: generateId(),
        scanRunId,
        bookId,
        libraryId: lib.id,
        title: 'Original Title',
        author: 'Original Author',
        action: 'updated',
        reasonsJson: JSON.stringify(['2 audio files modified', 'Cover refreshed']),
        createdAt: nowIso,
      })
      .run();

    // 1. Legacy scan_update with scanRunId + empty changes -> enriched from scan_run_items
    ctx.deps.db
      .insert(bookHistory)
      .values({
        id: generateId(),
        bookId,
        action: 'scan_update',
        source: 'scanner',
        summary: 'Updated book',
        changesJson: '[]',
        scanRunId,
        createdAt: '2026-12-01T02:14:00.000Z',
      })
      .run();

    // 2. Legacy scan_update without scanRunId -> friendly fallback summary
    ctx.deps.db
      .insert(bookHistory)
      .values({
        id: generateId(),
        bookId,
        action: 'scan_update',
        source: 'scanner',
        summary: 'Updated book',
        changesJson: '[]',
        scanRunId: null,
        createdAt: '2026-12-01T01:00:00.000Z',
      })
      .run();

    // 3. Move library entry -> libraryId UUIDs resolved to library names
    ctx.deps.db
      .insert(bookHistory)
      .values({
        id: generateId(),
        bookId,
        action: 'move_library',
        source: 'organizer',
        summary: 'Moved book to another library',
        changesJson: JSON.stringify([
          { field: 'libraryId', before: lib.id, after: secondLibId, revertible: false },
        ]),
        scanRunId: null,
        createdAt: '2026-12-02T01:00:00.000Z',
      })
      .run();

    const res = await ctx.app.request(`/api/books/${bookId}/history`, {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      entries: Array<{
        action: string;
        summary: string;
        changes: Array<{ field: string; before: unknown; after: unknown; revertible: boolean }>;
      }>;
    };

    const moveEntry = body.entries.find((e) => e.action === 'move_library');
    expect(moveEntry?.changes[0]).toMatchObject({
      field: 'libraryId',
      before: lib.name,
      after: 'LitRPG',
    });

    const enrichedScan = body.entries.find((e) =>
      e.summary.includes('2 audio files modified, Cover refreshed')
    );
    expect(enrichedScan).toBeDefined();
    expect(enrichedScan?.changes).toEqual([
      {
        field: 'scanReasons',
        before: null,
        after: ['2 audio files modified', 'Cover refreshed'],
        revertible: false,
      },
    ]);

    const fallbackScan = body.entries.find(
      (e) => e.summary === 'Scanner refreshed book files (no metadata changes recorded)'
    );
    expect(fallbackScan).toBeDefined();
  });
});
