import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'bun:test';
import { createDatabase, runMigrations } from '../db';
import { bookEbooks, books, libraries, tracks } from '../db/schema';
import {
  pickPrimaryEpubFile,
  resolveBookFolderDirForSidecar,
  resolveCanonicalEbookFilename,
  sanitizeEbookFilename,
  syncLibraryEbookFilename,
} from './ebook-files';
import { validateEbookBuffer } from './ebook-formats';

function makeMinimalValidEpubBytes(): Uint8Array {
  const header = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]);
  const body = Buffer.from('META-INF/container.xml dummy content for epub validation', 'utf8');
  return new Uint8Array(Buffer.concat([header, body]));
}

describe('ebook-files helpers', () => {
  it('validates valid EPUB ZIP headers containing META-INF/container.xml', () => {
    expect(validateEbookBuffer(makeMinimalValidEpubBytes(), 'book.epub')).toEqual({
      ok: true,
      format: 'epub',
      extension: '.epub',
      mimeType: 'application/epub+zip',
    });
  });

  it('rejects empty, non-ZIP, or non-EPUB ZIP buffers', () => {
    expect(validateEbookBuffer(new Uint8Array(10), 'book.epub').ok).toBe(false);
    expect(
      validateEbookBuffer(new TextEncoder().encode('not a zip file at all 1234567890'), 'book.epub')
        .ok
    ).toBe(false);
    const nonEpubZip = Buffer.concat([
      Buffer.from([0x50, 0x4b, 0x03, 0x04]),
      Buffer.from('some/other/file.txt padding padding padding', 'utf8'),
    ]);
    expect(validateEbookBuffer(new Uint8Array(nonEpubZip), 'book.epub').ok).toBe(false);
  });

  it('sanitizes filenames and preserves .epub extension', () => {
    expect(sanitizeEbookFilename('../../Dune: Messiah?.epub', 'Fallback')).toBe(
      'Dune Messiah.epub'
    );
    expect(sanitizeEbookFilename('', 'Project Hail Mary')).toBe('Project Hail Mary.epub');
  });

  it('picks the best matching EPUB file deterministically', () => {
    const picked = pickPrimaryEpubFile(
      ['/books/Author/Dune/extras.epub', '/books/Author/Dune/Dune.epub'],
      'Dune',
      'Dune'
    );
    expect(picked).toBe('/books/Author/Dune/Dune.epub');
  });

  it('resolves book folder dir for single-M4B folder books but returns null for standalone files', () => {
    const root = mkdtempSync(join(tmpdir(), 'ebook-sidecar-dir-'));
    try {
      const folderBookRel = 'B. V. Larson/Undying Mercenaries/Undying Mercenaries 07 - Rogue World';
      const folderBookAbs = join(root, folderBookRel);
      mkdirSync(folderBookAbs, { recursive: true });
      writeFileSync(join(folderBookAbs, 'Undying Mercenaries 07 - Rogue World.m4b'), 'audio');

      const standaloneRel = 'Author/Standalone Book.m4b';
      mkdirSync(join(root, 'Author'), { recursive: true });
      writeFileSync(join(root, standaloneRel), 'audio');

      expect(resolveBookFolderDirForSidecar(root, folderBookRel)).toBe(folderBookAbs);
      expect(resolveBookFolderDirForSidecar(root, standaloneRel)).toBeNull();
      expect(resolveBookFolderDirForSidecar(root, '../outside')).toBeNull();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('uses single-track audio stem or folder name for canonical EPUB filename and renames on organize', () => {
    const { db, close } = createDatabase(':memory:');
    runMigrations(db);
    const root = mkdtempSync(join(tmpdir(), 'ebook-canonical-name-'));
    try {
      const now = new Date().toISOString();
      db.insert(libraries)
        .values({ id: 'lib-1', name: 'Main', createdAt: now, updatedAt: now })
        .run();

      // Single-M4B folder book
      const singleRel = 'B. V. Larson/Undying Mercenaries/Undying Mercenaries 07 - Rogue World';
      const singleDir = join(root, singleRel);
      mkdirSync(singleDir, { recursive: true });
      writeFileSync(join(singleDir, 'Rogue World (z-lib).epub'), makeMinimalValidEpubBytes());

      db.insert(books)
        .values({
          id: 'book-single',
          libraryId: 'lib-1',
          title: 'Rogue World',
          relativePath: singleRel,
          isSingleFile: true,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      db.insert(tracks)
        .values({
          id: 't-1',
          bookId: 'book-single',
          trackIndex: 0,
          filename: 'Undying Mercenaries 07 - Rogue World.m4b',
          relativePath: `${singleRel}/Undying Mercenaries 07 - Rogue World.m4b`,
          durationSec: 100,
          sizeBytes: 100,
          mtimeMs: 1,
          fingerprint: 'fp-1',
          mimeType: 'audio/mp4',
          createdAt: now,
          updatedAt: now,
        })
        .run();
      db.insert(bookEbooks)
        .values({
          id: 'ebk-single-1',
          bookId: 'book-single',
          isPrimary: true,
          storageKind: 'library',
          folderId: null,
          relativePath: `${singleRel}/Rogue World (z-lib).epub`,
          filename: 'Rogue World (z-lib).epub',
          mimeType: 'application/epub+zip',
          sizeBytes: 60,
          mtimeMs: 1,
          sha256: 'abc',
          source: 'upload',
          createdAt: now,
          updatedAt: now,
        })
        .run();

      expect(
        resolveCanonicalEbookFilename(
          db,
          { id: 'book-single', title: 'Rogue World', relativePath: singleRel },
          'messy (z-lib).epub'
        )
      ).toBe('Undying Mercenaries 07 - Rogue World.epub');

      const renamed = syncLibraryEbookFilename(
        db,
        { id: 'book-single', title: 'Rogue World', relativePath: singleRel },
        root
      );
      expect(renamed).toBe(true);
      expect(existsSync(join(singleDir, 'Undying Mercenaries 07 - Rogue World.epub'))).toBe(true);
      expect(existsSync(join(singleDir, 'Rogue World (z-lib).epub'))).toBe(false);

      // Multi-track folder book uses folder name instead of Chapter 01
      const multiRel = 'Frank Herbert/Dune';
      db.insert(books)
        .values({
          id: 'book-multi',
          libraryId: 'lib-1',
          title: 'Dune',
          relativePath: multiRel,
          isSingleFile: false,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      db.insert(tracks)
        .values([
          {
            id: 't-m1',
            bookId: 'book-multi',
            trackIndex: 0,
            filename: 'Chapter 01.mp3',
            relativePath: `${multiRel}/Chapter 01.mp3`,
            durationSec: 100,
            sizeBytes: 100,
            mtimeMs: 1,
            fingerprint: 'fp-m1',
            mimeType: 'audio/mpeg',
            createdAt: now,
            updatedAt: now,
          },
          {
            id: 't-m2',
            bookId: 'book-multi',
            trackIndex: 1,
            filename: 'Chapter 02.mp3',
            relativePath: `${multiRel}/Chapter 02.mp3`,
            durationSec: 100,
            sizeBytes: 100,
            mtimeMs: 1,
            fingerprint: 'fp-m2',
            mimeType: 'audio/mpeg',
            createdAt: now,
            updatedAt: now,
          },
        ])
        .run();

      expect(
        resolveCanonicalEbookFilename(
          db,
          { id: 'book-multi', title: 'Dune', relativePath: multiRel },
          'dune-zlib.epub'
        )
      ).toBe('Dune.epub');
    } finally {
      close();
      rmSync(root, { recursive: true, force: true });
    }
  });
});
