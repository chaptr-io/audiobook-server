import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase, type DatabaseConnection, runMigrations } from '../../db';
import { books, libraries, libraryFolders, tracks } from '../../db/schema';
import { previewInboxItems } from './preview';
import type { InboxDeps, InboxPreviewInput } from './types';

let tempDir: string;
let libraryDir: string;
let conn: DatabaseConnection;

const LIB_ID = '11111111-1111-4111-8111-111111111111';
const FOLDER_ID = '22222222-2222-4222-8222-222222222222';

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'audiobook-inbox-preview-test-'));
  libraryDir = join(tempDir, 'library');
  mkdirSync(libraryDir, { recursive: true });
  conn = createDatabase(join(tempDir, 'test.db'));
  runMigrations(conn.db);

  const now = new Date().toISOString();
  conn.db
    .insert(libraries)
    .values({
      id: LIB_ID,
      name: 'litrpg',
      displayOrder: 0,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  conn.db
    .insert(libraryFolders)
    .values({
      id: FOLDER_ID,
      libraryId: LIB_ID,
      fullPath: libraryDir,
      createdAt: now,
    })
    .run();
});

afterEach(() => {
  conn.sqlite.close();
  rmSync(tempDir, { recursive: true, force: true });
});

function makeDeps(): InboxDeps {
  return {
    db: conn.db,
    config: { dataDir: tempDir } as unknown as InboxDeps['config'],
  };
}

function seedBook(overrides: Partial<typeof books.$inferInsert> = {}) {
  const now = new Date().toISOString();
  const id = overrides.id ?? 'book-1';
  conn.db
    .insert(books)
    .values({
      id,
      libraryId: LIB_ID,
      folderId: FOLDER_ID,
      relativePath: `Yuri Vinokuroff/The Hunter's Code/${id}`,
      title: "The Hunter's Code",
      author: 'Yuri Vinokuroff, Oleg Sapphire',
      series: "The Hunter's Code",
      seriesIndex: '1',
      createdAt: now,
      updatedAt: now,
      ...overrides,
    })
    .run();
}

function seedTrack(bookId: string, filename: string, trackIndex = 0) {
  const now = new Date().toISOString();
  conn.db
    .insert(tracks)
    .values({
      id: `track-${bookId}-${trackIndex}`,
      bookId,
      folderId: FOLDER_ID,
      relativePath: `${bookId}/${filename}`,
      filename,
      trackIndex,
      durationSec: 3600,
      sizeBytes: 1024,
      mtimeMs: Date.now(),
      fingerprint: `fp-${bookId}-${trackIndex}`,
      mimeType: filename.endsWith('.mp3') ? 'audio/mpeg' : 'audio/mp4',
      createdAt: now,
      updatedAt: now,
    })
    .run();
}

function makePreviewInput(overrides: Partial<InboxPreviewInput> = {}): InboxPreviewInput {
  return {
    id: 'staged-1',
    sourceRelativePath: "The Hunter's Code 17",
    sourceKind: 'folder',
    selected: true,
    title: "The Hunter's Code",
    authors: ['Yuri Vinokuroff', 'Oleg Sapphire'],
    narrators: [],
    series: "The Hunter's Code",
    seriesIndex: '17',
    targetLibraryId: LIB_ID,
    targetFolderId: FOLDER_ID,
    tracks: [
      {
        sourceRelativePath: "The Hunter's Code 17/track01.m4b",
        filename: 'track01.m4b',
        durationSec: 3600,
        sizeBytes: 1024,
        trackNumber: 1,
        discNumber: null,
        title: "The Hunter's Code",
      },
    ],
    ...overrides,
  };
}

describe('previewInboxItems duplicate detection', () => {
  test('does not flag a different book number in the same series as a title+author duplicate', () => {
    seedBook({ id: 'book-1', seriesIndex: '1' });

    const [result] = previewInboxItems(makeDeps(), [makePreviewInput({ seriesIndex: '17' })]);
    expect(result?.duplicate).toBeNull();
  });

  test('still flags the same book number in the same series even when earlier books exist', () => {
    seedBook({ id: 'book-1', seriesIndex: '1' });
    seedBook({ id: 'book-17', seriesIndex: '17' });

    const [result] = previewInboxItems(makeDeps(), [makePreviewInput({ seriesIndex: '17' })]);
    expect(result?.duplicate).not.toBeNull();
    expect(result?.duplicate?.bookId).toBe('book-17');
  });

  test('normalizes leading zeros when comparing series numbers', () => {
    seedBook({ id: 'book-1', seriesIndex: '1' });

    const [result] = previewInboxItems(makeDeps(), [makePreviewInput({ seriesIndex: '01' })]);
    expect(result?.duplicate).not.toBeNull();
    expect(result?.duplicate?.bookId).toBe('book-1');
  });

  test('still flags a duplicate when seriesIndex is missing on the staged item', () => {
    seedBook({ id: 'book-1', seriesIndex: '1' });

    const [result] = previewInboxItems(makeDeps(), [makePreviewInput({ seriesIndex: null })]);
    expect(result?.duplicate).not.toBeNull();
    expect(result?.duplicate?.bookId).toBe('book-1');
  });

  test('appends directional format difference for intra-batch duplicates with different extensions', () => {
    const mp3Item = makePreviewInput({
      id: 'staged-mp3',
      sourceRelativePath: 'The Alloy of Law MP3',
      title: 'The Alloy of Law',
      authors: ['Brandon Sanderson'],
      series: 'The Mistborn Saga',
      seriesIndex: '4',
      tracks: [
        {
          sourceRelativePath: 'The Alloy of Law MP3/01.mp3',
          filename: '01.mp3',
          durationSec: 1800,
          sizeBytes: 1024,
          trackNumber: 1,
          discNumber: null,
          title: 'Part 1',
        },
        {
          sourceRelativePath: 'The Alloy of Law MP3/02.mp3',
          filename: '02.mp3',
          durationSec: 1800,
          sizeBytes: 1024,
          trackNumber: 2,
          discNumber: null,
          title: 'Part 2',
        },
      ],
    });
    const m4bItem = makePreviewInput({
      id: 'staged-m4b',
      sourceRelativePath: 'The Alloy of Law.m4b',
      sourceKind: 'file',
      title: 'The Alloy of Law',
      authors: ['Brandon Sanderson'],
      series: 'Wax and Wayne',
      seriesIndex: '1',
      tracks: [
        {
          sourceRelativePath: 'The Alloy of Law.m4b',
          filename: 'The Alloy of Law.m4b',
          durationSec: 3600,
          sizeBytes: 2048,
          trackNumber: 1,
          discNumber: null,
          title: 'The Alloy of Law',
        },
      ],
    });

    const [resMp3, resM4b] = previewInboxItems(makeDeps(), [mp3Item, m4bItem]);
    expect(resMp3?.duplicate?.reason).toBe(
      'Duplicate title & author in this inbox batch (different format: .mp3 vs .m4b)'
    );
    expect(resM4b?.duplicate?.reason).toBe(
      'Duplicate title & author in this inbox batch (different format: .m4b vs .mp3)'
    );
  });

  test('does not append format difference for intra-batch duplicates with matching extensions', () => {
    const itemA = makePreviewInput({
      id: 'staged-a',
      sourceRelativePath: 'Copy A.m4b',
      sourceKind: 'file',
      title: 'The Alloy of Law',
      authors: ['Brandon Sanderson'],
      series: 'The Mistborn Saga',
      seriesIndex: '4',
    });
    const itemB = makePreviewInput({
      id: 'staged-b',
      sourceRelativePath: 'Copy B.m4b',
      sourceKind: 'file',
      title: 'The Alloy of Law',
      authors: ['Brandon Sanderson'],
      series: 'Wax and Wayne',
      seriesIndex: '1',
    });

    const [resA, resB] = previewInboxItems(makeDeps(), [itemA, itemB]);
    expect(resA?.duplicate?.reason).toBe('Duplicate title & author in this inbox batch');
    expect(resB?.duplicate?.reason).toBe('Duplicate title & author in this inbox batch');
  });

  test('appends format difference for existing library duplicate with different extensions', () => {
    seedBook({
      id: 'book-lib',
      title: 'The Alloy of Law',
      author: 'Brandon Sanderson',
      series: 'The Mistborn Saga',
      seriesIndex: '4',
    });
    seedTrack('book-lib', 'The Alloy of Law.m4b');

    const [result] = previewInboxItems(makeDeps(), [
      makePreviewInput({
        title: 'The Alloy of Law',
        authors: ['Brandon Sanderson'],
        series: 'The Mistborn Saga',
        seriesIndex: '4',
        tracks: [
          {
            sourceRelativePath: 'The Alloy of Law/01.mp3',
            filename: '01.mp3',
            durationSec: 1800,
            sizeBytes: 1024,
            trackNumber: 1,
            discNumber: null,
            title: 'Part 1',
          },
        ],
      }),
    ]);

    expect(result?.duplicate?.bookId).toBe('book-lib');
    expect(result?.duplicate?.reason).toBe(
      'Matching title & author already exist in library (different format: .mp3 vs .m4b)'
    );
  });

  test('does not append format difference for existing library duplicate with matching extensions', () => {
    seedBook({
      id: 'book-lib',
      title: 'The Alloy of Law',
      author: 'Brandon Sanderson',
      series: 'The Mistborn Saga',
      seriesIndex: '4',
    });
    seedTrack('book-lib', 'The Alloy of Law.m4b');

    const [result] = previewInboxItems(makeDeps(), [
      makePreviewInput({
        title: 'The Alloy of Law',
        authors: ['Brandon Sanderson'],
        series: 'The Mistborn Saga',
        seriesIndex: '4',
      }),
    ]);

    expect(result?.duplicate?.bookId).toBe('book-lib');
    expect(result?.duplicate?.reason).toBe('Matching title & author already exist in library');
  });
});
