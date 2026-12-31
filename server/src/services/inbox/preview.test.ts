import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase, type DatabaseConnection, runMigrations } from '../../db';
import { books, bookSeries, libraries, libraryFolders, series, tracks } from '../../db/schema';
import { buildPreviewLibrarySnapshot, previewInboxItems } from './preview';
import type { InboxDeps, InboxPreviewInput } from './types';
import { computeQuickFileFingerprint } from './upload';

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

function makeDeps(inboxPath?: string): InboxDeps {
  return {
    db: conn.db,
    config: { dataDir: tempDir, INBOX_DIR: inboxPath } as unknown as InboxDeps['config'],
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

  test('does not flag dramatized vs standard edition as an intra-batch duplicate when series indicates dramatized', () => {
    const standard = makePreviewInput({
      id: 'staged-std',
      sourceRelativePath: 'Alcatraz 1.m4b',
      sourceKind: 'file',
      title: 'Alcatraz Versus the Evil Librarians',
      authors: ['Brandon Sanderson'],
      series: 'Alcatraz Versus the Evil Librarians',
      seriesIndex: '1',
      tracks: [
        {
          sourceRelativePath: 'Alcatraz 1.m4b',
          filename: 'Alcatraz 1.m4b',
          durationSec: 24900,
          sizeBytes: 2048,
          trackNumber: 1,
          discNumber: null,
          title: 'Alcatraz Versus the Evil Librarians',
        },
      ],
    });
    const dramatized = makePreviewInput({
      id: 'staged-dram',
      sourceRelativePath: 'Alcatraz 1 Dramatized',
      sourceKind: 'folder',
      title: 'Alcatraz Versus the Evil Librarians',
      authors: ['Brandon Sanderson'],
      series: 'Alcatraz Versus the Evil Librarians (Dramatized)',
      seriesIndex: '1',
      tracks: [
        {
          sourceRelativePath: 'Alcatraz 1 Dramatized/01.mp3',
          filename: '01.mp3',
          durationSec: 21000,
          sizeBytes: 1024,
          trackNumber: 1,
          discNumber: null,
          title: 'Part 1',
        },
      ],
    });

    const [resStd, resDram] = previewInboxItems(makeDeps(), [standard, dramatized]);
    expect(resStd?.duplicate).toBeNull();
    expect(resDram?.duplicate).toBeNull();
  });

  test('still flags two dramatized copies of the same book in an inbox batch', () => {
    const standard = makePreviewInput({
      id: 'staged-std',
      sourceRelativePath: 'Alcatraz 1.m4b',
      sourceKind: 'file',
      title: 'Alcatraz Versus the Evil Librarians',
      authors: ['Brandon Sanderson'],
      series: 'Alcatraz Versus the Evil Librarians',
      seriesIndex: '1',
    });
    const dramMp3 = makePreviewInput({
      id: 'staged-dram-mp3',
      sourceRelativePath: 'Alcatraz 1 Dramatized MP3',
      sourceKind: 'folder',
      title: 'Alcatraz Versus the Evil Librarians',
      authors: ['Brandon Sanderson'],
      series: 'Alcatraz Versus the Evil Librarians (Dramatized)',
      seriesIndex: '1',
      tracks: [
        {
          sourceRelativePath: 'Alcatraz 1 Dramatized MP3/01.mp3',
          filename: '01.mp3',
          durationSec: 21000,
          sizeBytes: 1024,
          trackNumber: 1,
          discNumber: null,
          title: 'Part 1',
        },
      ],
    });
    const dramM4b = makePreviewInput({
      id: 'staged-dram-m4b',
      sourceRelativePath: 'Alcatraz 1 Dramatized.m4b',
      sourceKind: 'file',
      title: 'Alcatraz Versus the Evil Librarians',
      authors: ['Brandon Sanderson'],
      series: 'Alcatraz Versus the Evil Librarians (Dramatized)',
      seriesIndex: '1',
    });

    const [resStd, resDramMp3, resDramM4b] = previewInboxItems(makeDeps(), [
      standard,
      dramMp3,
      dramM4b,
    ]);
    expect(resStd?.duplicate).toBeNull();
    expect(resDramMp3?.duplicate?.peerItemId).toBe('staged-dram-m4b');
    expect(resDramM4b?.duplicate?.peerItemId).toBe('staged-dram-mp3');
  });

  test('does not flag dramatized staged item as a duplicate of standard library book (or vice versa)', () => {
    seedBook({
      id: 'book-std',
      title: 'Alcatraz Versus the Evil Librarians',
      author: 'Brandon Sanderson',
      series: 'Alcatraz Versus the Evil Librarians',
      seriesIndex: '1',
    });

    const [dramRes] = previewInboxItems(makeDeps(), [
      makePreviewInput({
        title: 'Alcatraz Versus the Evil Librarians',
        authors: ['Brandon Sanderson'],
        series: 'Alcatraz Versus the Evil Librarians (Dramatized)',
        seriesIndex: '1',
      }),
    ]);
    expect(dramRes?.duplicate).toBeNull();

    seedBook({
      id: 'book-dram',
      title: 'Alcatraz Versus the Evil Librarians',
      author: 'Brandon Sanderson',
      series: 'Alcatraz Versus the Evil Librarians (Dramatized)',
      seriesIndex: '1',
    });

    const [dramDupRes] = previewInboxItems(makeDeps(), [
      makePreviewInput({
        title: 'Alcatraz Versus the Evil Librarians',
        authors: ['Brandon Sanderson'],
        series: 'Alcatraz Versus the Evil Librarians (Dramatized)',
        seriesIndex: '1',
      }),
    ]);
    expect(dramDupRes?.duplicate?.bookId).toBe('book-dram');
  });

  test('does not flag different book numbers in the same series as intra-batch duplicates', () => {
    const book1 = makePreviewInput({
      id: 'staged-1',
      sourceRelativePath: "The Hunter's Code 1",
      seriesIndex: '1',
    });
    const book17 = makePreviewInput({
      id: 'staged-17',
      sourceRelativePath: "The Hunter's Code 17",
      seriesIndex: '17',
    });

    const [res1, res17] = previewInboxItems(makeDeps(), [book1, book17]);
    expect(res1?.duplicate).toBeNull();
    expect(res17?.duplicate).toBeNull();
  });

  test('keeps intra-batch destination conflict without appending narrator to series metadata when narrators differ', () => {
    const editionA = makePreviewInput({
      id: 'staged-warbreaker-a',
      sourceRelativePath: 'Warbreaker (James Yaegashi).m4b',
      sourceKind: 'file',
      title: 'Warbreaker',
      authors: ['Brandon Sanderson'],
      narrators: ['James Yaegashi', 'Second Narrator'],
      series: 'The Cosmere',
      seriesIndex: null,
      tracks: [
        {
          sourceRelativePath: 'Warbreaker (James Yaegashi).m4b',
          filename: 'Warbreaker (James Yaegashi).m4b',
          durationSec: 89820,
          sizeBytes: 680_000_000,
          trackNumber: 1,
          discNumber: null,
          title: 'Warbreaker',
        },
      ],
    });
    const editionB = makePreviewInput({
      id: 'staged-warbreaker-b',
      sourceRelativePath: 'Warbreaker (Alyssa Bresnahan).m4b',
      sourceKind: 'file',
      title: 'Warbreaker',
      authors: ['Brandon Sanderson'],
      narrators: ['Alyssa Bresnahan'],
      series: 'The Cosmere',
      seriesIndex: null,
      tracks: [
        {
          sourceRelativePath: 'Warbreaker (Alyssa Bresnahan).m4b',
          filename: 'Warbreaker (Alyssa Bresnahan).m4b',
          durationSec: 85320,
          sizeBytes: 1_290_000_000,
          trackNumber: 1,
          discNumber: null,
          title: 'Warbreaker',
        },
      ],
    });

    const [resA, resB] = previewInboxItems(makeDeps(), [editionA, editionB]);
    expect(resA?.status).toBe('conflict');
    expect(resB?.status).toBe('conflict');
    expect(resA?.conflictReason).toBeTruthy();
    expect(resB?.conflictReason).toBeTruthy();
    expect(resA?.conflictTarget).toEqual({
      kind: 'inbox_item',
      bookId: null,
      peerItemId: 'staged-warbreaker-b',
      libraryId: null,
      libraryName: null,
      title: 'Warbreaker',
      relation: 'same',
      relativePath: 'Brandon Sanderson/The Cosmere/Warbreaker',
    });
    expect(resB?.conflictTarget).toEqual({
      kind: 'inbox_item',
      bookId: null,
      peerItemId: 'staged-warbreaker-a',
      libraryId: null,
      libraryName: null,
      title: 'Warbreaker',
      relation: 'same',
      relativePath: 'Brandon Sanderson/The Cosmere/Warbreaker',
    });
    expect(resA?.series).toBe('The Cosmere');
    expect(resB?.series).toBe('The Cosmere');
    expect(resA?.targetRelativePath).toBe('Brandon Sanderson/The Cosmere/Warbreaker');
    expect(resB?.targetRelativePath).toBe('Brandon Sanderson/The Cosmere/Warbreaker');
    expect(resA?.duplicate).toBeNull();
    expect(resB?.duplicate).toBeNull();
    expect(resA?.warnings.some((w) => w.includes('Added narrator to series name'))).toBe(false);
    expect(resB?.warnings.some((w) => w.includes('Added narrator to series name'))).toBe(false);
  });

  test('keeps intra-batch destination conflict when narrators are identical or missing', () => {
    const editionA = makePreviewInput({
      id: 'staged-same-a',
      sourceRelativePath: 'Warbreaker A.m4b',
      sourceKind: 'file',
      title: 'Warbreaker',
      authors: ['Brandon Sanderson'],
      narrators: ['Alyssa Bresnahan'],
      series: 'The Cosmere',
      seriesIndex: null,
    });
    const editionB = makePreviewInput({
      id: 'staged-same-b',
      sourceRelativePath: 'Warbreaker B.m4b',
      sourceKind: 'file',
      title: 'Warbreaker',
      authors: ['Brandon Sanderson'],
      narrators: ['Alyssa Bresnahan'],
      series: 'The Cosmere',
      seriesIndex: null,
    });

    const [resA, resB] = previewInboxItems(makeDeps(), [editionA, editionB]);
    expect(resA?.status).toBe('conflict');
    expect(resB?.status).toBe('conflict');
    expect(resA?.series).toBe('The Cosmere');
    expect(resB?.series).toBe('The Cosmere');
  });

  test('keeps destination conflict without appending narrator to series metadata when conflicting with an existing library book with a different narrator', () => {
    seedBook({
      id: 'book-existing-warbreaker',
      relativePath: 'Brandon Sanderson/The Cosmere/Warbreaker',
      title: 'Warbreaker',
      author: 'Brandon Sanderson',
      narrator: 'Alyssa Bresnahan',
      series: 'The Cosmere',
      seriesIndex: null,
    });

    const [res] = previewInboxItems(makeDeps(), [
      makePreviewInput({
        id: 'staged-james',
        sourceRelativePath: 'Warbreaker James.m4b',
        sourceKind: 'file',
        title: 'Warbreaker',
        authors: ['Brandon Sanderson'],
        narrators: ['James Yaegashi'],
        series: 'The Cosmere',
        seriesIndex: null,
      }),
    ]);

    expect(res?.status).toBe('conflict');
    expect(res?.conflictReason).toBeTruthy();
    expect(res?.conflictTarget).toEqual({
      kind: 'book',
      bookId: 'book-existing-warbreaker',
      peerItemId: null,
      libraryId: LIB_ID,
      libraryName: 'litrpg',
      title: 'Warbreaker',
      missing: false,
      relation: 'same',
      relativePath: 'Brandon Sanderson/The Cosmere/Warbreaker',
    });
    expect(res?.series).toBe('The Cosmere');
    expect(res?.targetRelativePath).toBe('Brandon Sanderson/The Cosmere/Warbreaker');
    expect(res?.duplicate).toBeNull();
    expect(res?.warnings.some((w) => w.includes('Added narrator to series name'))).toBe(false);
  });

  test('keeps intra-batch destination conflict without appending narrator to title metadata for standalone books', () => {
    const editionA = makePreviewInput({
      id: 'staged-standalone-a',
      sourceRelativePath: 'Warbreaker James.m4b',
      sourceKind: 'file',
      title: 'Warbreaker',
      authors: ['Brandon Sanderson'],
      narrators: ['James Yaegashi', 'Second Narrator'],
      series: null,
      seriesIndex: null,
    });
    const editionB = makePreviewInput({
      id: 'staged-standalone-b',
      sourceRelativePath: 'Warbreaker Alyssa.m4b',
      sourceKind: 'file',
      title: 'Warbreaker',
      authors: ['Brandon Sanderson'],
      narrators: ['Alyssa Bresnahan'],
      series: null,
      seriesIndex: null,
    });

    const [resA, resB] = previewInboxItems(makeDeps(), [editionA, editionB]);
    expect(resA?.status).toBe('conflict');
    expect(resB?.status).toBe('conflict');
    expect(resA?.conflictReason).toBeTruthy();
    expect(resB?.conflictReason).toBeTruthy();
    expect(resA?.series).toBeNull();
    expect(resB?.series).toBeNull();
    expect(resA?.title).toBe('Warbreaker');
    expect(resB?.title).toBe('Warbreaker');
    expect(resA?.targetRelativePath).toBe('Brandon Sanderson/Warbreaker');
    expect(resB?.targetRelativePath).toBe('Brandon Sanderson/Warbreaker');
    expect(resA?.duplicate).toBeNull();
    expect(resB?.duplicate).toBeNull();
    expect(resA?.warnings.some((w) => w.includes('Added narrator to title'))).toBe(false);
    expect(resB?.warnings.some((w) => w.includes('Added narrator to title'))).toBe(false);
  });

  test('keeps destination conflict without appending narrator to title metadata when a standalone book conflicts with an existing library book with a different narrator', () => {
    seedBook({
      id: 'book-existing-standalone',
      relativePath: 'Brandon Sanderson/Warbreaker',
      title: 'Warbreaker',
      author: 'Brandon Sanderson',
      narrator: 'Alyssa Bresnahan',
      series: null,
      seriesIndex: null,
    });

    const [res] = previewInboxItems(makeDeps(), [
      makePreviewInput({
        id: 'staged-standalone-james',
        sourceRelativePath: 'Warbreaker James.m4b',
        sourceKind: 'file',
        title: 'Warbreaker',
        authors: ['Brandon Sanderson'],
        narrators: ['James Yaegashi'],
        series: null,
        seriesIndex: null,
      }),
    ]);

    expect(res?.status).toBe('conflict');
    expect(res?.conflictReason).toBeTruthy();
    expect(res?.conflictTarget).toEqual({
      kind: 'book',
      bookId: 'book-existing-standalone',
      peerItemId: null,
      libraryId: LIB_ID,
      libraryName: 'litrpg',
      title: 'Warbreaker',
      missing: false,
      relation: 'same',
      relativePath: 'Brandon Sanderson/Warbreaker',
    });
    expect(res?.series).toBeNull();
    expect(res?.title).toBe('Warbreaker');
    expect(res?.targetRelativePath).toBe('Brandon Sanderson/Warbreaker');
    expect(res?.duplicate).toBeNull();
    expect(res?.warnings.some((w) => w.includes('Added narrator to title'))).toBe(false);
  });

  test('populates conflictTarget with missing=true for missing library book conflicts and null for disk-only conflicts', () => {
    seedBook({
      id: 'book-missing-android',
      relativePath: "John Scalzi/The Android's Dream",
      title: "The Android's Dream",
      author: 'John Scalzi',
      series: null,
      seriesIndex: null,
      missingAt: new Date().toISOString(),
    });

    const diskOnlyDir = join(libraryDir, 'John Scalzi', 'Old Mans War');
    mkdirSync(diskOnlyDir, { recursive: true });
    writeFileSync(join(diskOnlyDir, 'existing.mp3'), Buffer.from('audio'));

    const [missingConflict, diskConflict] = previewInboxItems(makeDeps(), [
      makePreviewInput({
        id: 'staged-missing-conflict',
        sourceRelativePath: 'Judge Sn Goes Golfing.mp3',
        sourceKind: 'file',
        title: 'Judge Sn Goes Golfing',
        authors: ['John Scalzi'],
        series: "The Android's Dream",
        seriesIndex: '1.5',
      }),
      makePreviewInput({
        id: 'staged-disk-conflict',
        sourceRelativePath: 'Old Mans War.mp3',
        sourceKind: 'file',
        title: 'Old Mans War',
        authors: ['John Scalzi'],
        series: null,
        seriesIndex: null,
      }),
    ]);

    expect(missingConflict?.status).toBe('conflict');
    expect(missingConflict?.conflictReason).toContain(
      "Destination is inside missing book \"The Android's Dream\"'s folder (John Scalzi/The Android's Dream)"
    );
    expect(missingConflict?.conflictReason).toContain('prune missing books first');
    expect(missingConflict?.conflictTarget).toEqual({
      kind: 'book',
      bookId: 'book-missing-android',
      peerItemId: null,
      libraryId: LIB_ID,
      libraryName: 'litrpg',
      title: "The Android's Dream",
      missing: true,
      relation: 'ancestor',
      relativePath: "John Scalzi/The Android's Dream",
    });

    expect(diskConflict?.status).toBe('conflict');
    expect(diskConflict?.conflictReason).toContain(
      'Destination folder already exists on disk with untracked files (John Scalzi/Old Mans War)'
    );
    expect(diskConflict?.conflictTarget).toBeNull();
  });

  test('detects identical audio files in the same inbox batch when track count and size match, and ignores unchecked peers', () => {
    const inboxDir = join(tempDir, 'inbox');
    mkdirSync(inboxDir, { recursive: true });

    const sharedBytes = Buffer.from('identical-audiobook-content-for-fingerprint-check');
    const uniqueBytes = Buffer.from('different-audiobook-size');
    writeFileSync(join(inboxDir, 'copy-a.m4b'), sharedBytes);
    writeFileSync(join(inboxDir, 'copy-b.m4b'), sharedBytes);
    writeFileSync(join(inboxDir, 'unique.m4b'), uniqueBytes);

    const itemA = makePreviewInput({
      id: 'staged-copy-a',
      sourceRelativePath: 'copy-a.m4b',
      sourceKind: 'file',
      title: 'First Title',
      authors: ['Author One'],
      series: null,
      seriesIndex: null,
      tracks: [
        {
          sourceRelativePath: 'copy-a.m4b',
          filename: 'copy-a.m4b',
          durationSec: 120,
          sizeBytes: sharedBytes.length,
          trackNumber: 1,
          discNumber: null,
          title: 'First Title',
        },
      ],
    });
    const itemB = makePreviewInput({
      id: 'staged-copy-b',
      sourceRelativePath: 'copy-b.m4b',
      sourceKind: 'file',
      title: 'Completely Different Title',
      authors: ['Author Two'],
      series: null,
      seriesIndex: null,
      tracks: [
        {
          sourceRelativePath: 'copy-b.m4b',
          filename: 'copy-b.m4b',
          durationSec: 120,
          sizeBytes: sharedBytes.length,
          trackNumber: 1,
          discNumber: null,
          title: 'Completely Different Title',
        },
      ],
    });
    const itemUnique = makePreviewInput({
      id: 'staged-unique',
      sourceRelativePath: 'unique.m4b',
      sourceKind: 'file',
      title: 'Unique Book',
      authors: ['Author Three'],
      series: null,
      seriesIndex: null,
      tracks: [
        {
          sourceRelativePath: 'unique.m4b',
          filename: 'unique.m4b',
          durationSec: 60,
          sizeBytes: uniqueBytes.length,
          trackNumber: 1,
          discNumber: null,
          title: 'Unique Book',
        },
      ],
    });

    const [resA, resB, resUnique] = previewInboxItems(makeDeps(inboxDir), [
      itemA,
      itemB,
      itemUnique,
    ]);
    expect(resA?.duplicate?.peerItemId).toBe('staged-copy-b');
    expect(resA?.duplicate?.reason).toContain('Identical audio file content');
    expect(resB?.duplicate?.peerItemId).toBe('staged-copy-a');
    expect(resUnique?.duplicate).toBeNull();

    // Unchecking one peer clears the intra-batch duplicate warning on the other
    const [resAOnly, resBUnchecked] = previewInboxItems(makeDeps(inboxDir), [
      itemA,
      { ...itemB, selected: false },
    ]);
    expect(resAOnly?.duplicate).toBeNull();
    expect(resBUnchecked?.duplicate).toBeNull();
  });

  test('computeQuickFileFingerprint caches unchanged files and updates when file changes', () => {
    const filePath = join(tempDir, 'cached-track.m4b');
    writeFileSync(filePath, Buffer.from('version-1-bytes'));
    const fp1 = computeQuickFileFingerprint(filePath);
    const fp1Again = computeQuickFileFingerprint(filePath);
    expect(fp1).not.toBeNull();
    expect(fp1Again).toBe(fp1);

    writeFileSync(filePath, Buffer.from('version-2-different-length-bytes'));
    const fp2 = computeQuickFileFingerprint(filePath);
    expect(fp2).not.toBeNull();
    expect(fp2).not.toBe(fp1);
  });

  test('computes library series sequence padding from existing active DB books without extra queries', () => {
    // Existing active book #12 in the same series forces 2-digit padding ("02" instead of "2")
    seedBook({
      id: 'book-12',
      relativePath: "Yuri Vinokuroff/The Hunter's Code/12 - The Hunter's Code",
      title: "The Hunter's Code 12",
      author: 'Yuri Vinokuroff',
      series: "The Hunter's Code",
      seriesIndex: '12',
    });

    const [res] = previewInboxItems(makeDeps(), [
      makePreviewInput({
        id: 'staged-book-2',
        sourceRelativePath: "The Hunter's Code 2",
        title: "The Hunter's Code 2",
        authors: ['Yuri Vinokuroff'],
        series: "The Hunter's Code",
        seriesIndex: '2',
      }),
    ]);

    expect(res?.status).toBe('ready');
    expect(res?.targetRelativePath).toContain('02');
  });

  test('defaults selected to false when omitted in preview input', () => {
    const input = makePreviewInput();
    delete input.selected;

    const [res] = previewInboxItems(makeDeps(), [input]);

    expect(res?.selected).toBe(false);
  });

  test('explains ancestor and descendant existing-book conflicts with relation, path, and guidance', () => {
    seedBook({
      id: 'book-android-dream',
      relativePath: "John Scalzi/The Android's Dream",
      title: "The Android's Dream",
      author: 'John Scalzi',
      series: null,
      seriesIndex: null,
    });
    seedBook({
      id: 'book-nested-child',
      relativePath: 'Ryk Brown/Frontiers Saga/01 - Aurora',
      title: 'Aurora',
      author: 'Ryk Brown',
      series: 'Frontiers Saga',
      seriesIndex: '1',
    });

    const [ancestorConflict, descendantConflict] = previewInboxItems(makeDeps(), [
      makePreviewInput({
        id: 'staged-judge-sn',
        sourceRelativePath: 'Judge Sn Goes Golfing.mp3',
        sourceKind: 'file',
        title: 'Judge Sn Goes Golfing',
        authors: ['John Scalzi'],
        series: "The Android's Dream",
        seriesIndex: '1.5',
      }),
      makePreviewInput({
        id: 'staged-parent-folder',
        sourceRelativePath: 'Frontiers Saga.m4b',
        sourceKind: 'file',
        title: 'Frontiers Saga',
        authors: ['Ryk Brown'],
        series: null,
        seriesIndex: null,
      }),
    ]);

    expect(ancestorConflict?.status).toBe('conflict');
    expect(ancestorConflict?.conflictTarget).toMatchObject({
      kind: 'book',
      bookId: 'book-android-dream',
      relation: 'ancestor',
      relativePath: "John Scalzi/The Android's Dream",
    });
    expect(ancestorConflict?.conflictReason).toContain(
      'Destination is inside existing book "The Android\'s Dream"\'s folder'
    );
    expect(ancestorConflict?.conflictReason).toContain('into its own subfolder first');

    expect(descendantConflict?.status).toBe('conflict');
    expect(descendantConflict?.conflictTarget).toMatchObject({
      kind: 'book',
      bookId: 'book-nested-child',
      relation: 'descendant',
      relativePath: 'Ryk Brown/Frontiers Saga/01 - Aurora',
    });
    expect(descendantConflict?.conflictReason).toContain(
      'Destination would contain existing book "Aurora"'
    );
  });

  test('warns about potential intra-batch destination conflicts when an overlapping peer is unselected', () => {
    const selectedStandalone = makePreviewInput({
      id: 'staged-android-standalone',
      selected: true,
      sourceRelativePath: "The Android's Dream.mp3",
      sourceKind: 'file',
      title: "The Android's Dream",
      authors: ['John Scalzi'],
      series: null,
      seriesIndex: null,
    });
    const unselectedSeriesEntry = makePreviewInput({
      id: 'staged-judge-sn-unselected',
      selected: false,
      sourceRelativePath: 'Judge Sn Goes Golfing.mp3',
      sourceKind: 'file',
      title: 'Judge Sn Goes Golfing',
      authors: ['John Scalzi'],
      series: "The Android's Dream",
      seriesIndex: '1.5',
    });

    const [resStandalone, resSeries] = previewInboxItems(makeDeps(), [
      selectedStandalone,
      unselectedSeriesEntry,
    ]);

    expect(resStandalone?.status).toBe('ready');
    expect(resSeries?.status).toBe('ready');
    expect(
      resStandalone?.warnings.some(
        (w) =>
          w.startsWith('Potential conflict:') &&
          w.includes('would contain') &&
          w.includes('Judge Sn Goes Golfing')
      )
    ).toBe(true);
    expect(resStandalone?.potentialConflictTargets).toEqual([
      {
        kind: 'inbox_item',
        bookId: null,
        peerItemId: 'staged-judge-sn-unselected',
        libraryId: null,
        libraryName: null,
        title: 'Judge Sn Goes Golfing',
        relation: 'descendant',
        relativePath:
          "John Scalzi/The Android's Dream/The Android's Dream 01.5 - Judge Sn Goes Golfing",
      },
    ]);
    expect(
      resSeries?.warnings.some(
        (w) =>
          w.startsWith('Potential conflict:') &&
          w.includes('is nested inside') &&
          w.includes("The Android's Dream")
      )
    ).toBe(true);
    expect(resSeries?.potentialConflictTargets).toEqual([
      {
        kind: 'inbox_item',
        bookId: null,
        peerItemId: 'staged-android-standalone',
        libraryId: null,
        libraryName: null,
        title: "The Android's Dream",
        relation: 'ancestor',
        relativePath: "John Scalzi/The Android's Dream",
      },
    ]);
  });

  test('resolves existingSeriesId and existingSeriesLibraryId for active and tracked library series only', () => {
    const now = new Date().toISOString();
    const ACTIVE_SERIES_ID = '33333333-3333-4333-8333-333333333333';
    const TRACKED_SERIES_ID = '44444444-4444-4444-8444-444444444444';
    const ORPHAN_SERIES_ID = '55555555-5555-4555-8555-555555555555';

    conn.db
      .insert(series)
      .values([
        {
          id: ACTIVE_SERIES_ID,
          name: "The Hunter's Code",
          nameLower: "the hunter's code",
          tracked: false,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: TRACKED_SERIES_ID,
          name: 'Tracked Quest',
          nameLower: 'tracked quest',
          tracked: true,
          trackedLibraryId: LIB_ID,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: ORPHAN_SERIES_ID,
          name: 'Orphaned Chronicles',
          nameLower: 'orphaned chronicles',
          tracked: false,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    seedBook({
      id: 'book-active-series',
      title: "The Hunter's Code 1",
      series: "The Hunter's Code",
      seriesIndex: '1',
    });
    conn.db
      .insert(bookSeries)
      .values({
        bookId: 'book-active-series',
        seriesId: ACTIVE_SERIES_ID,
        sequence: '1',
        position: 0,
      })
      .run();

    const [activeMatch, trackedMatch, orphanMatch, newSeriesMatch] = previewInboxItems(makeDeps(), [
      makePreviewInput({
        id: 'staged-active',
        sourceRelativePath: 'active',
        title: "The Hunter's Code 2",
        series: "The Hunter's Code",
        seriesIndex: '2',
      }),
      makePreviewInput({
        id: 'staged-tracked',
        sourceRelativePath: 'tracked',
        title: 'Tracked Quest 1',
        series: 'Tracked Quest',
        seriesIndex: '1',
      }),
      makePreviewInput({
        id: 'staged-orphan',
        sourceRelativePath: 'orphan',
        title: 'Orphaned Chronicles 1',
        series: 'Orphaned Chronicles',
        seriesIndex: '1',
      }),
      makePreviewInput({
        id: 'staged-brand-new',
        sourceRelativePath: 'brand-new',
        title: 'Brand New Saga 1',
        series: 'Brand New Saga',
        seriesIndex: '1',
      }),
    ]);

    expect(activeMatch?.existingSeriesId).toBe(ACTIVE_SERIES_ID);
    expect(activeMatch?.existingSeriesLibraryId).toBe(LIB_ID);
    expect(trackedMatch?.existingSeriesId).toBe(TRACKED_SERIES_ID);
    expect(trackedMatch?.existingSeriesLibraryId).toBe(LIB_ID);
    expect(orphanMatch?.existingSeriesId).toBeNull();
    expect(orphanMatch?.existingSeriesLibraryId).toBeNull();
    expect(newSeriesMatch?.existingSeriesId).toBeNull();
    expect(newSeriesMatch?.existingSeriesLibraryId).toBeNull();
  });

  test('O(N log N) sorted-path sweep catches ancestor/descendant collisions across hyphenated siblings without false positives', () => {
    const snapshot = buildPreviewLibrarySnapshot(conn.db);
    const parent = makePreviewInput({
      id: 'sweep-parent',
      sourceRelativePath: 'parent',
      selected: true,
      title: 'Dune',
      authors: ['Frank Herbert'],
      manualTargetRelativePath: 'Frank Herbert/Dune',
    });
    const hyphenSibling = makePreviewInput({
      id: 'sweep-hyphen',
      sourceRelativePath: 'hyphen',
      selected: true,
      title: 'Dune-Messiah',
      authors: ['Frank Herbert'],
      manualTargetRelativePath: 'Frank Herbert/Dune-Messiah',
    });
    const nestedChild = makePreviewInput({
      id: 'sweep-child',
      sourceRelativePath: 'child',
      selected: true,
      title: 'Dune Bonus',
      authors: ['Frank Herbert'],
      manualTargetRelativePath: 'Frank Herbert/Dune/Bonus',
    });

    const [resParent, resHyphen, resChild] = previewInboxItems(
      makeDeps(),
      [parent, hyphenSibling, nestedChild],
      { snapshot, skipDiskConflictCheck: true }
    );

    expect(resParent?.status).toBe('conflict');
    expect(resChild?.status).toBe('conflict');
    expect(resHyphen?.status).toBe('ready');
    expect(resHyphen?.conflictTarget).toBeNull();
  });
});
