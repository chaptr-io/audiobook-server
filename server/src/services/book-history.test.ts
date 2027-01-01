import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { createDatabase, type DatabaseConnection, runMigrations } from '../db';
import {
  activityLog,
  authors,
  bookAuthors,
  bookHistory,
  books,
  libraries,
  libraryFolders,
  users,
} from '../db/schema';
import {
  getBookHistoryPage,
  parseBookHistoryChanges,
  recordBookDiff,
  recordBookHistory,
  summarizeChanges,
} from './book-history';
import { EventBus } from './events';
import { moveBooksToRecycleBin, restoreRecycledBooks } from './recycle-bin';
import { refreshBookSummaries } from './relations';

let tempDir: string;
let conn: DatabaseConnection;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'audiobook-book-history-test-'));
  conn = createDatabase(join(tempDir, 'test.db'));
  runMigrations(conn.db);
  const now = new Date().toISOString();
  conn.db
    .insert(users)
    .values({
      id: 'u-1',
      username: 'admin',
      usernameLower: 'admin',
      passwordHash: 'hash',
      role: 'admin',
      createdAt: now,
      updatedAt: now,
    })
    .run();
});

afterEach(() => {
  conn.sqlite.close();
  rmSync(tempDir, { recursive: true, force: true });
});

function seedBook(overrides: Partial<typeof books.$inferInsert> = {}) {
  const now = new Date().toISOString();
  const id = overrides.id ?? 'book-1';
  conn.db
    .insert(books)
    .values({
      id,
      title: 'The Way of Kings',
      author: 'Brandon Sanderson',
      narrator: 'Michael Kramer',
      series: 'The Stormlight Archive',
      seriesIndex: '1',
      relativePath: 'Brandon Sanderson/The Way of Kings',
      durationSec: 3600,
      isSingleFile: false,
      createdAt: now,
      updatedAt: now,
      ...overrides,
    })
    .run();
  return conn.db.select().from(books).where(eq(books.id, id)).get()!;
}

describe('book-history tracking', () => {
  test('summarizeChanges formats human-readable summaries for all actions', () => {
    expect(summarizeChanges('trash', [])).toBe('Moved book to Recycle Bin');
    expect(summarizeChanges('restore', [])).toBe('Restored book from Recycle Bin');
    expect(
      summarizeChanges('file_delete', [
        { field: 'deletedFile', before: 'Author/Book/notes.txt', after: null, revertible: false },
      ])
    ).toBe('Deleted file (Author/Book/notes.txt)');
    expect(
      summarizeChanges('relation_rename', [
        { field: 'author', before: 'Old Name', after: 'New Name', revertible: true },
      ])
    ).toBe('Renamed relation (Author)');
    expect(
      summarizeChanges('edit', [
        { field: 'seriesIndex', before: '1', after: '2', revertible: true },
        { field: 'publishedYear', before: 2020, after: 2021, revertible: true },
      ])
    ).toBe('Edited Series #, Year');
    expect(summarizeChanges('scan_update', [])).toBe(
      'Scanner refreshed book files (no metadata changes)'
    );
    expect(
      summarizeChanges('scan_update', [
        {
          field: 'scanReasons',
          before: null,
          after: ['2 audio files modified'],
          revertible: false,
        },
      ])
    ).toBe('Scanner updated book: 2 audio files modified');
    expect(
      summarizeChanges('scan_update', [
        {
          field: 'chapters',
          before: [],
          after: [{ title: 'Ch 1', startSec: 0, endSec: 60 }],
          revertible: true,
        },
        {
          field: 'scanReasons',
          before: null,
          after: ['Chapters updated from .cue'],
          revertible: false,
        },
      ])
    ).toBe('Scanner updated Chapters (Chapters updated from .cue)');
    expect(
      summarizeChanges('scan_add', [
        { field: 'trackCount', before: null, after: 8, revertible: false },
      ])
    ).toBe('Discovered book during library scan (8 tracks)');
    expect(summarizeChanges('scan_missing', [])).toBe(
      'Marked book as missing during library scan (files not found on disk)'
    );
    expect(
      summarizeChanges('embed_metadata', [
        {
          field: 'embeddedItems',
          before: null,
          after: 'Metadata tags, Cover art',
          revertible: false,
        },
        { field: 'embeddedFiles', before: null, after: '4 audio files', revertible: false },
      ])
    ).toBe('Embedded metadata tags, cover art into 4 audio files');
    expect(
      summarizeChanges('organize', [
        { field: 'renamedTracks', before: null, after: '3 audio files renamed', revertible: false },
      ])
    ).toBe('Organized book files (3 audio files renamed)');
    expect(
      summarizeChanges('inbox_import', [
        { field: 'relativePath', before: null, after: 'Author/Book', revertible: false },
      ])
    ).toBe('Imported book from inbox to Author/Book');
  });

  test('recordBookDiff attaches extraChanges such as chapters and deletedFile', () => {
    const before = seedBook();
    const row = recordBookDiff(conn.db, {
      before,
      after: before,
      action: 'file_delete',
      source: 'manual',
      actor: { userId: 'u-1', username: 'admin' },
      extraChanges: [
        {
          field: 'deletedFile',
          before: 'Brandon Sanderson/The Way of Kings/ch1.mp3',
          after: null,
          revertible: false,
        },
      ],
    });

    expect(row).not.toBeNull();
    const changes = parseBookHistoryChanges(row!.changesJson);
    expect(changes).toHaveLength(1);
    expect(changes[0]?.field).toBe('deletedFile');
    expect(row?.summary).toBe('Deleted file (Brandon Sanderson/The Way of Kings/ch1.mp3)');
  });

  test('refreshBookSummaries records relation_rename history entries', () => {
    const now = new Date().toISOString();
    const book = seedBook({ narrator: null, series: null, seriesIndex: null });
    conn.db
      .insert(authors)
      .values({
        id: 'author-1',
        name: 'B. Sanderson',
        nameLower: 'b. sanderson',
        createdAt: now,
        updatedAt: now,
      })
      .run();
    conn.db
      .insert(bookAuthors)
      .values({ bookId: book.id, authorId: 'author-1', position: 0 })
      .run();

    refreshBookSummaries(conn.db, [book.id], now, {
      actor: { userId: 'u-1', username: 'admin' },
      summary: 'Renamed author "Brandon Sanderson" → "B. Sanderson"',
    });

    const page = getBookHistoryPage(conn.db, book.id);
    expect(page.total).toBe(1);
    expect(page.entries[0]?.action).toBe('relation_rename');
    expect(page.entries[0]?.source).toBe('relation');
    expect(page.entries[0]?.summary).toBe('Renamed author "Brandon Sanderson" → "B. Sanderson"');
    const changes = parseBookHistoryChanges(page.entries[0]!.changesJson);
    expect(changes).toEqual([
      {
        field: 'author',
        before: 'Brandon Sanderson',
        after: 'B. Sanderson',
        revertible: true,
      },
    ]);
  });

  test('moveBooksToRecycleBin and restoreRecycledBooks record trash and restore history entries', async () => {
    const now = new Date().toISOString();
    const audiobooksDir = join(tempDir, 'audiobooks');
    const bookDir = join(audiobooksDir, 'Brandon Sanderson/The Way of Kings');
    mkdirSync(bookDir, { recursive: true });
    writeFileSync(join(bookDir, 'part1.mp3'), 'dummy');

    conn.db
      .insert(libraries)
      .values({ id: 'lib-1', name: 'Main', createdAt: now, updatedAt: now })
      .run();
    conn.db
      .insert(libraryFolders)
      .values({
        id: 'folder-1',
        libraryId: 'lib-1',
        fullPath: audiobooksDir,
        createdAt: now,
      })
      .run();

    const book = seedBook({ libraryId: 'lib-1', folderId: 'folder-1' });
    const deps = {
      db: conn.db,
      sqlite: conn.sqlite,
      events: new EventBus(),
      config: {
        audiobooksDir,
        coversDir: join(tempDir, 'covers'),
      } as never,
    };

    const trashRes = await moveBooksToRecycleBin(deps, [book.id], 'u-1', 'admin');
    expect(trashRes.trashedCount).toBe(1);

    const restoreRes = await restoreRecycledBooks(deps, [book.id], {
      userId: 'u-1',
      username: 'admin',
    });
    expect(restoreRes.restoredCount).toBe(1);

    const rows = conn.db.select().from(bookHistory).where(eq(bookHistory.bookId, book.id)).all();
    expect(rows.map((r) => r.action)).toEqual(['trash', 'restore']);
    expect(rows.every((r) => r.source === 'recycle_bin')).toBe(true);
    expect(rows.every((r) => r.actorUsername === 'admin')).toBe(true);
  });

  test('recordBookHistory mirrors convert actions to activity_log under convert category', () => {
    const book = seedBook();
    recordBookHistory(conn.db, {
      bookId: book.id,
      action: 'convert',
      source: 'converter',
      actor: { userId: 'u-1', username: 'admin' },
      summary: 'Converted to M4B (AAC 64k)',
      recordIfEmpty: true,
    });
    recordBookHistory(conn.db, {
      bookId: book.id,
      action: 'edit',
      source: 'manual',
      actor: { userId: 'u-1', username: 'admin' },
      summary: 'Edited Title',
      recordIfEmpty: true,
    });

    const activityRows = conn.db
      .select()
      .from(activityLog)
      .where(eq(activityLog.targetId, book.id))
      .all();
    const convertRow = activityRows.find((r) => r.action === 'convert');
    const editRow = activityRows.find((r) => r.action === 'edit');
    expect(convertRow?.category).toBe('convert');
    expect(editRow?.category).toBe('book');
  });
});
