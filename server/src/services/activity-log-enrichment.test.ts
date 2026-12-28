import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { createDatabase, type DatabaseConnection, runMigrations } from '../db';
import { libraries, users } from '../db/schema';
import type { HonoEnv } from '../types';
import {
  type ActivityCategory,
  attachActivityEventRecorder,
  createActivityAuditMiddleware,
  queryActivityLog,
} from './activity-log';
import { EventBus } from './events';

let tempDir: string;
let conn: DatabaseConnection;
let events: EventBus;
let detach: () => void;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'audiobook-activity-enrich-test-'));
  conn = createDatabase(join(tempDir, 'test.db'));
  runMigrations(conn.db);
  const now = new Date().toISOString();
  conn.db
    .insert(users)
    .values({
      id: 'user-1',
      username: 'alice',
      usernameLower: 'alice',
      passwordHash: 'hash',
      role: 'admin',
      createdAt: now,
      updatedAt: now,
    })
    .run();
  conn.db
    .insert(libraries)
    .values({
      id: 'lib-1',
      name: 'Sci-Fi',
      icon: 'headphones',
      usePathFallback: true,
      displayOrder: 0,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  events = new EventBus();
  detach = attachActivityEventRecorder(conn.db, events);
});

afterEach(() => {
  detach();
  conn.sqlite.close();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('activity-log enrichment across categories', () => {
  test('batch_progress records transfer metrics, timestamps, stage, ownerUserId, and truncation flags', () => {
    const results = Array.from({ length: 120 }, (_, i) => ({
      bookId: `book-${i}`,
      title: `Book ${i}`,
      status: i === 0 ? ('failed' as const) : ('succeeded' as const),
      message: i === 0 ? 'Write error' : undefined,
    }));

    events.emitBatchProgress({
      jobId: 'batch-1',
      kind: 'embed',
      ownerUserId: 'user-1',
      status: 'completed',
      totalBooks: 120,
      completedBooks: 120,
      succeededCount: 119,
      skippedCount: 0,
      failedCount: 1,
      currentBookId: null,
      currentBookTitle: null,
      percent: 100,
      stage: 'Finalizing',
      transferredBytes: 1024 * 1024 * 50,
      totalBytes: 1024 * 1024 * 50,
      transferBytesPerSec: 1024 * 1024 * 10,
      startedAt: '2026-12-07T12:00:00.000Z',
      finishedAt: '2026-12-07T12:00:05.000Z',
      results,
      error: null,
    });

    const res = queryActivityLog(conn.db, { category: 'job' });
    expect(res.entries).toHaveLength(1);
    const entry = res.entries[0]!;
    expect(entry.actorUserId).toBe('user-1');
    expect(entry.actorUsername).toBe('alice');
    expect(entry.details.stage).toBe('Finalizing');
    expect(entry.details.transferredBytes).toBe(1024 * 1024 * 50);
    expect(entry.details.bytesPerSec).toBe(1024 * 1024 * 10);
    expect(entry.details.totalResults).toBe(120);
    expect(entry.details.resultsTruncated).toBe(true);
    expect((entry.details.results as unknown[]).length).toBe(100);
  });

  test('embed_progress records completedTracks, stage, currentFile, and timestamps', () => {
    events.emitEmbedProgress({
      jobId: 'embed-1',
      bookId: 'book-1',
      bookTitle: 'Dune',
      batchJobId: null,
      status: 'completed',
      stage: 'completed',
      currentTrack: 4,
      totalTracks: 4,
      trackFilename: '04-chapter.m4b',
      percent: 100,
      transferBytesPerSec: 5_000_000,
      transferredBytes: 50_000_000,
      totalBytes: 50_000_000,
      startedAt: '2026-12-07T12:00:00.000Z',
      finishedAt: '2026-12-07T12:00:10.000Z',
      error: null,
    });

    const res = queryActivityLog(conn.db, { category: 'job' });
    expect(res.entries).toHaveLength(1);
    const entry = res.entries[0]!;
    expect(entry.details.completedTracks).toBe(4);
    expect(entry.details.totalTracks).toBe(4);
    expect(entry.details.currentFile).toBe('04-chapter.m4b');
    expect(entry.details.stage).toBe('completed');
    expect(entry.details.durationMs).toBe(10_000);
  });

  test('HTTP audit middleware captures IP, userAgent, query, safe changedKeys, and resolves library target while redacting secrets', async () => {
    const app = new Hono<HonoEnv>();
    app.use('*', createActivityAuditMiddleware(conn.db, { trustProxy: true }));
    app.patch('/api/libraries/:id', (c) => c.json({ ok: true }));

    const response = await app.request(
      'http://localhost/api/libraries/lib-1?force=true&token=supersecret',
      {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': '203.0.113.42, 10.0.0.1',
          'user-agent': 'Mozilla/5.0 TestBrowser',
        },
        body: JSON.stringify({
          name: 'Sci-Fi Classics',
          apiKey: 'secret-api-key-value',
          password: 'super-secret-password',
        }),
      }
    );

    expect(response.status).toBe(200);
    const res = queryActivityLog(conn.db, { category: 'admin' });
    expect(res.entries).toHaveLength(1);
    const entry = res.entries[0]!;
    expect(entry.targetType).toBe('library');
    expect(entry.targetId).toBe('lib-1');
    expect(entry.targetLabel).toBe('Sci-Fi');
    expect(entry.details.ip).toBe('10.0.0.1');
    expect(entry.details.userAgent).toBe('Mozilla/5.0 TestBrowser');
    expect(entry.details.query).toEqual({ force: 'true', token: '[redacted]' });
    expect(entry.details.name).toBe('Sci-Fi Classics');
    expect(entry.details.changedKeys).toEqual(['name', 'apiKey', 'password']);
    // Secret values must never be persisted
    const serialized = JSON.stringify(entry.details);
    expect(serialized).not.toContain('secret-api-key-value');
    expect(serialized).not.toContain('super-secret-password');
    expect(serialized).not.toContain('supersecret');
  });

  test('HTTP audit middleware ignores spoofed proxy headers when trustProxy=false and survives malformed percent-encoding (M7)', async () => {
    const app = new Hono<HonoEnv>();
    app.use('*', createActivityAuditMiddleware(conn.db, { trustProxy: false }));
    app.patch('/api/libraries/:id', (c) => c.json({ ok: true }));

    const response = await app.request('http://localhost/api/libraries/%E0%A4%A', {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': '198.51.100.77',
        'x-real-ip': '198.51.100.88',
      },
      body: JSON.stringify({ name: 'Renamed' }),
    });

    expect(response.status).toBe(200);
    const res = queryActivityLog(conn.db, { category: 'admin' });
    expect(res.entries).toHaveLength(1);
    expect(res.entries[0]?.details.ip).toBeUndefined();
    expect(res.entries[0]?.targetId).toBe('%E0%A4%A');
  });

  test('HTTP audit middleware classifies collections, ratings, catalog entities, Hardcover, and admin sub-routes without false positives', async () => {
    const app = new Hono<HonoEnv>();
    app.use('*', createActivityAuditMiddleware(conn.db));
    app.all('*', (c) => c.json({ ok: true }));

    // Should be logged with specific actions & summaries
    const expectedLogged: Array<{
      method: string;
      path: string;
      body?: Record<string, unknown>;
      category: ActivityCategory;
      action: string;
      summaryPrefix: string;
    }> = [
      {
        method: 'POST',
        path: '/api/collections',
        body: { name: 'Favorites' },
        category: 'user',
        action: 'collection_post',
        summaryPrefix: 'Created collection: Favorites',
      },
      {
        method: 'POST',
        path: '/api/collections/col-1/books',
        category: 'user',
        action: 'collection_book_add',
        summaryPrefix: 'Added book to collection',
      },
      {
        method: 'PUT',
        path: '/api/collections/col-1/books/reorder',
        category: 'user',
        action: 'collection_reorder',
        summaryPrefix: 'Reordered collection books',
      },
      {
        method: 'PUT',
        path: '/api/books/book-1/user-rating',
        category: 'user',
        action: 'user_rating_update',
        summaryPrefix: 'Rated book',
      },
      {
        method: 'DELETE',
        path: '/api/books/book-1/user-rating',
        category: 'user',
        action: 'user_rating_delete',
        summaryPrefix: 'Cleared book rating',
      },
      {
        method: 'DELETE',
        path: '/api/books/book-1/files',
        category: 'book',
        action: 'book_file_delete',
        summaryPrefix: 'Deleted book file',
      },
      {
        method: 'POST',
        path: '/api/organize/execute',
        category: 'book',
        action: 'organize_apply',
        summaryPrefix: 'Organized library files',
      },
      {
        method: 'PATCH',
        path: '/api/authors/auth-1',
        category: 'book',
        action: 'author_update',
        summaryPrefix: 'Updated author',
      },
      {
        method: 'POST',
        path: '/api/authors/normalize-roles',
        category: 'book',
        action: 'author_normalize_roles',
        summaryPrefix: 'Normalized author roles',
      },
      {
        method: 'PATCH',
        path: '/api/narrators/nar-1',
        category: 'book',
        action: 'narrator_update',
        summaryPrefix: 'Updated narrator',
      },
      {
        method: 'PATCH',
        path: '/api/series/ser-1',
        category: 'book',
        action: 'series_update',
        summaryPrefix: 'Updated series',
      },
      {
        method: 'POST',
        path: '/api/tracked-books',
        category: 'user',
        action: 'tracked_book_post',
        summaryPrefix: 'Added tracked book',
      },
      {
        method: 'POST',
        path: '/api/missing-books/unmonitored',
        category: 'user',
        action: 'missing_book_unmonitor',
        summaryPrefix: 'Muted missing book',
      },
      {
        method: 'PUT',
        path: '/api/hardcover/settings',
        category: 'sync',
        action: 'hardcover_settings_update',
        summaryPrefix: 'Updated Hardcover settings',
      },
      {
        method: 'PUT',
        path: '/api/hardcover/books/book-1/match',
        category: 'sync',
        action: 'hardcover_book_match',
        summaryPrefix: 'Linked Hardcover book',
      },
      {
        method: 'POST',
        path: '/api/hardcover/books/book-1/sync',
        category: 'sync',
        action: 'hardcover_book_sync',
        summaryPrefix: 'Synced book to Hardcover',
      },
      {
        method: 'DELETE',
        path: '/api/admin/backups/backup-1.tar.gz',
        category: 'admin',
        action: 'backup_delete',
        summaryPrefix: 'Deleted backup',
      },
      {
        method: 'POST',
        path: '/api/admin/schedules',
        category: 'admin',
        action: 'schedule_post',
        summaryPrefix: 'Created scheduled task',
      },
      {
        method: 'POST',
        path: '/api/admin/sso/providers',
        category: 'admin',
        action: 'sso_provider_post',
        summaryPrefix: 'Created SSO provider',
      },
    ];

    for (const item of expectedLogged) {
      const res = await app.request(`http://localhost${item.path}`, {
        method: item.method,
        headers: item.body ? { 'content-type': 'application/json' } : undefined,
        body: item.body ? JSON.stringify(item.body) : undefined,
      });
      expect(res.status).toBe(200);
    }

    // Should be skipped (read-only or already logged by dedicated service)
    const expectedSkipped: Array<{ method: string; path: string }> = [
      { method: 'POST', path: '/api/organize/preview' },
      { method: 'POST', path: '/api/admin/backups' },
      { method: 'POST', path: '/api/admin/backups/backup-1.tar.gz/restore' },
      { method: 'POST', path: '/api/admin/backups/restore-upload/start' },
      { method: 'POST', path: '/api/admin/sso/providers/sso-1/test' },
      { method: 'POST', path: '/api/hardcover/sync-all' },
      { method: 'POST', path: '/api/hardcover/test' },
      { method: 'POST', path: '/api/series/track' },
      { method: 'POST', path: '/api/authors/merge' },
      { method: 'POST', path: '/api/narrators/merge' },
    ];

    for (const item of expectedSkipped) {
      const res = await app.request(`http://localhost${item.path}`, { method: item.method });
      expect(res.status).toBe(200);
    }

    const all = queryActivityLog(conn.db, { limit: 100 });
    expect(all.entries).toHaveLength(expectedLogged.length);
    for (const item of expectedLogged) {
      const match = all.entries.find((e) => e.action === item.action);
      expect(match).toBeDefined();
      expect(match?.category).toBe(item.category);
      expect(match?.summary.startsWith(item.summaryPrefix)).toBe(true);
    }
  });
});
