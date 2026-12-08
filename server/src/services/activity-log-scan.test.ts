import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase, type DatabaseConnection, runMigrations } from '../db';
import { users } from '../db/schema';
import { attachActivityEventRecorder, queryActivityLog } from './activity-log';
import { EventBus, type ScanProgressState } from './events';

let tempDir: string;
let conn: DatabaseConnection;
let events: EventBus;
let detach: () => void;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'audiobook-activity-scan-test-'));
  conn = createDatabase(join(tempDir, 'test.db'));
  runMigrations(conn.db);
  const now = new Date().toISOString();
  conn.db
    .insert(users)
    .values({
      id: 'user-admin',
      username: 'admin',
      usernameLower: 'admin',
      passwordHash: 'hash',
      role: 'admin',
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

describe('attachActivityEventRecorder scan telemetry', () => {
  test('persists rich scan metrics, actor, triggerSource, reasons, and per-library summary', () => {
    const progress: ScanProgressState = {
      runId: 'run-12345678',
      libraryId: null,
      libraryName: 'All Libraries',
      phase: 'completed',
      triggerSource: 'scheduled',
      triggeredBy: 'user-admin',
      force: true,
      processedBooks: 120,
      totalBooks: 120,
      booksAdded: 2,
      booksUpdated: 5,
      booksUnchanged: 113,
      booksMissing: 1,
      booksRestored: 1,
      tracksScanned: 30,
      tracksSkipped: 400,
      tracksMoved: 3,
      tracksMissing: 2,
      coversRefreshed: 4,
      chaptersUpdated: 2,
      sidecarsRead: 10,
      totalTracks: 430,
      discoveredDirs: 145,
      discoveredFiles: 430,
      concurrency: 4,
      currentBookTitle: null,
      percent: 100,
      startedAt: '2026-12-07T10:00:00.000Z',
      finishedAt: '2026-12-07T10:00:05.000Z',
      discoveryMs: 800,
      scanningMs: 3900,
      error: null,
      totalChangedBooks: 8,
      changedBooksTruncated: false,
      reasonCounts: {
        'Metadata updated (title)': 3,
        'Cover refreshed': 4,
        Restored: 1,
      },
      librariesScanned: [
        {
          libraryId: 'lib-1',
          libraryName: 'Sci-Fi',
          folderPaths: ['/media/scifi'],
          totalBooks: 80,
          processedBooks: 80,
          booksAdded: 2,
          booksUpdated: 3,
          booksUnchanged: 75,
          booksMissing: 0,
          booksRestored: 1,
          tracksScanned: 20,
          tracksSkipped: 260,
          tracksMoved: 3,
          tracksMissing: 0,
          coversRefreshed: 3,
          chaptersUpdated: 1,
          sidecarsRead: 6,
          discoveredDirs: 95,
          discoveredFiles: 280,
          discoveryMs: 500,
          scanningMs: 2500,
          durationMs: 3100,
        },
        {
          libraryId: 'lib-2',
          libraryName: 'Fantasy',
          folderPaths: ['/media/fantasy'],
          totalBooks: 40,
          processedBooks: 40,
          booksAdded: 0,
          booksUpdated: 2,
          booksUnchanged: 38,
          booksMissing: 1,
          booksRestored: 0,
          tracksScanned: 10,
          tracksSkipped: 140,
          tracksMoved: 0,
          tracksMissing: 2,
          coversRefreshed: 1,
          chaptersUpdated: 1,
          sidecarsRead: 4,
          discoveredDirs: 50,
          discoveredFiles: 150,
          discoveryMs: 300,
          scanningMs: 1400,
          durationMs: 1900,
        },
      ],
      changedBooks: [
        {
          bookId: 'book-1',
          libraryId: 'lib-1',
          title: 'Dune',
          author: 'Frank Herbert',
          action: 'updated',
          reasons: ['Metadata updated (title)', 'Cover refreshed'],
        },
      ],
    };

    events.emitScanProgress(progress);

    const result = queryActivityLog(conn.db, { category: 'scan' });
    expect(result.entries).toHaveLength(1);
    const entry = result.entries[0]!;
    expect(entry.action).toBe('scan_completed');
    expect(entry.actorUserId).toBe('user-admin');
    expect(entry.actorUsername).toBe('admin');
    expect(entry.details.triggerSource).toBe('scheduled');
    expect(entry.details.force).toBe(true);
    expect(entry.details.concurrency).toBe(4);
    expect(entry.details.durationMs).toBe(5000);
    expect(entry.details.discoveryMs).toBe(800);
    expect(entry.details.scanningMs).toBe(3900);
    expect(entry.details.discoveredDirs).toBe(145);
    expect(entry.details.discoveredFiles).toBe(430);
    expect(entry.details.booksUnchanged).toBe(113);
    expect(entry.details.booksRestored).toBe(1);
    expect(entry.details.tracksMissing).toBe(2);
    expect(entry.details.coversRefreshed).toBe(4);
    expect(entry.details.chaptersUpdated).toBe(2);
    expect(entry.details.sidecarsRead).toBe(10);
    expect(entry.details.totalChangedBooks).toBe(8);
    expect(entry.details.reasonCounts).toEqual({
      'Metadata updated (title)': 3,
      'Cover refreshed': 4,
      Restored: 1,
    });
    expect(Array.isArray(entry.details.librariesScanned)).toBe(true);
    expect((entry.details.librariesScanned as unknown[]).length).toBe(2);
  });

  test('caps inline changedBooks at 100 and marks changedBooksTruncated when total exceeds 100', () => {
    const manyBooks = Array.from({ length: 130 }, (_, idx) => ({
      bookId: `book-${idx}`,
      libraryId: 'lib-1',
      title: `Book ${idx}`,
      author: 'Author',
      action: 'updated' as const,
      reasons: ['Cover refreshed'],
    }));

    events.emitScanProgress({
      runId: 'run-many',
      libraryId: 'lib-1',
      libraryName: 'Sci-Fi',
      phase: 'completed',
      processedBooks: 130,
      totalBooks: 130,
      booksAdded: 0,
      booksUpdated: 130,
      booksMissing: 0,
      tracksScanned: 0,
      tracksSkipped: 130,
      tracksMoved: 0,
      currentBookTitle: null,
      percent: 100,
      startedAt: '2026-12-07T10:00:00.000Z',
      finishedAt: '2026-12-07T10:00:02.000Z',
      error: null,
      totalChangedBooks: 130,
      changedBooks: manyBooks,
    });

    const result = queryActivityLog(conn.db, { category: 'scan' });
    const entry = result.entries[0]!;
    expect((entry.details.changedBooks as unknown[]).length).toBe(100);
    expect(entry.details.totalChangedBooks).toBe(130);
    expect(entry.details.changedBooksTruncated).toBe(true);
  });
});
