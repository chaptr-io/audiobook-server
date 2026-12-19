import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { createDatabase, type DatabaseConnection, runMigrations } from '../db';
import { books, bookVersions, libraries, libraryFolders, tracks } from '../db/schema';
import { probeAudioFile } from '../lib/ffprobe';
import { convertBookAudio } from './audio-converter';
import {
  getAlternateVersionDir,
  getPrimaryBookDir,
  promoteVersionToPrimary,
} from './book-versions';

let tempDir: string;
let libraryRoot: string;
let conn: DatabaseConnection;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'audiobook-versions-test-'));
  libraryRoot = join(tempDir, 'library');
  mkdirSync(libraryRoot, { recursive: true });
  conn = createDatabase(join(tempDir, 'test.db'));
  runMigrations(conn.db);
});

afterEach(() => {
  conn.sqlite.close();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('book-versions directory resolution', () => {
  test('keeps folder-based single-file books inside their book folder', () => {
    const bookRel = 'Michael Chatfield/The Ten Realms/The Ten Realms 01 - The Two Week Curse';
    mkdirSync(join(libraryRoot, bookRel), { recursive: true });

    const book = { id: 'b-1', relativePath: bookRel, isSingleFile: true };
    const primary = getPrimaryBookDir(libraryRoot, book);
    const alt = getAlternateVersionDir(libraryRoot, book, 'ver-orig');

    expect(primary.isStandalone).toBe(false);
    expect(primary.relDir).toBe(bookRel);
    expect(primary.absDir).toBe(resolve(libraryRoot, bookRel));
    expect(alt.relDir).toBe(`${bookRel}/.versions/ver-orig`);
    expect(alt.absDir).toBe(resolve(libraryRoot, `${bookRel}/.versions/ver-orig`));
  });

  test('treats a folder whose name ends in .m4b as a book folder, not a standalone file', () => {
    const bookRel = 'Author/Special Title.m4b';
    mkdirSync(join(libraryRoot, bookRel), { recursive: true });

    const book = { id: 'b-2', relativePath: bookRel, isSingleFile: true };
    const primary = getPrimaryBookDir(libraryRoot, book);
    const alt = getAlternateVersionDir(libraryRoot, book, 'ver-1');

    expect(primary.isStandalone).toBe(false);
    expect(primary.relDir).toBe(bookRel);
    expect(alt.relDir).toBe(`${bookRel}/.versions/ver-1`);
  });

  test('resolves parent directory for standalone single-file books in a subfolder', () => {
    const bookRel = 'Author/Standalone Book.m4b';
    mkdirSync(join(libraryRoot, 'Author'), { recursive: true });
    writeFileSync(join(libraryRoot, bookRel), 'fake');

    const book = { id: 'b-3', relativePath: bookRel, isSingleFile: true };
    const primary = getPrimaryBookDir(libraryRoot, book);
    const alt = getAlternateVersionDir(libraryRoot, book, 'ver-1');

    expect(primary.isStandalone).toBe(true);
    expect(primary.relDir).toBe('Author');
    expect(primary.absDir).toBe(resolve(libraryRoot, 'Author'));
    expect(alt.relDir).toBe('Author/.versions/ver-1');
  });

  test('resolves library root for root-level standalone single-file books', () => {
    const bookRel = 'Root Book.m4b';
    writeFileSync(join(libraryRoot, bookRel), 'fake');

    const book = { id: 'b-4', relativePath: bookRel, isSingleFile: true };
    const primary = getPrimaryBookDir(libraryRoot, book);
    const alt = getAlternateVersionDir(libraryRoot, book, 'ver-1');

    expect(primary.isStandalone).toBe(true);
    expect(primary.relDir).toBe('');
    expect(primary.absDir).toBe(libraryRoot);
    expect(alt.relDir).toBe('.versions/b-4/ver-1');
  });
});

describe('convertBookAudio and promoteVersionToPrimary for folder-based single-file books', () => {
  test('keeps converted file and .versions inside the book folder rather than moving into the series folder', async () => {
    const seriesRel = 'Michael Chatfield/The Ten Realms';
    const bookFolderName = 'The Ten Realms 01 - The Two Week Curse';
    const bookRel = `${seriesRel}/${bookFolderName}`;
    const filename = `${bookFolderName}.m4b`;
    const trackRel = `${bookRel}/${filename}`;

    const bookAbsDir = join(libraryRoot, bookRel);
    mkdirSync(bookAbsDir, { recursive: true });
    const sourceAudioAbs = join(bookAbsDir, filename);

    const gen = Bun.spawnSync([
      'ffmpeg',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=2',
      '-ac',
      '1',
      '-ar',
      '44100',
      '-c:a',
      'aac',
      '-b:a',
      '64k',
      '-f',
      'mp4',
      sourceAudioAbs,
    ]);
    if (gen.exitCode !== 0) {
      return; // ffmpeg unavailable in environment
    }

    const now = new Date().toISOString();
    conn.db
      .insert(libraries)
      .values({
        id: 'lib-1',
        name: 'LitRPG',
        createdAt: now,
        updatedAt: now,
      })
      .run();
    conn.db
      .insert(libraryFolders)
      .values({
        id: 'folder-1',
        libraryId: 'lib-1',
        fullPath: libraryRoot,
        createdAt: now,
      })
      .run();
    conn.db
      .insert(books)
      .values({
        id: 'book-1',
        libraryId: 'lib-1',
        folderId: 'folder-1',
        title: 'The Two Week Curse',
        author: 'Michael Chatfield',
        series: 'The Ten Realms',
        seriesIndex: '1',
        relativePath: bookRel,
        narrator: 'Todd Menesses',
        publisher: 'Mountaindale Press',
        asin: 'B07H2R4M9V',
        description: 'Two friends enter the Ten Realms.',
        durationSec: 2,
        isSingleFile: true,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    conn.db
      .insert(tracks)
      .values({
        id: 'track-1',
        bookId: 'book-1',
        folderId: 'folder-1',
        trackIndex: 0,
        relativePath: trackRel,
        filename,
        title: 'The Two Week Curse',
        sizeBytes: Bun.file(sourceAudioAbs).size,
        mtimeMs: Date.now(),
        durationSec: 2,
        fingerprint: 'fp-1',
        mimeType: 'audio/mp4',
        codec: 'aac',
        bitrate: 64000,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const result = await convertBookAudio(conn.db, 'book-1', {
      format: 'opus',
      bitrate: '48k',
      mono: true,
      originalHandling: 'keep',
    });

    // Converted file must live inside the book folder, NOT in the parent series folder
    expect(result.outputRelativePath).toBe(trackRel);
    expect(existsSync(join(libraryRoot, trackRel))).toBe(true);
    expect(existsSync(join(libraryRoot, seriesRel, filename))).toBe(false);

    // Converted M4B must have full database metadata embedded (not just title/artist/album)
    const probed = await probeAudioFile(join(libraryRoot, trackRel));
    expect(probed.narrator).toBe('Todd Menesses');
    expect(probed.publisher).toBe('Mountaindale Press');
    expect(probed.asin).toBe('B07H2R4M9V');
    expect(probed.series).toBe('The Ten Realms');
    expect(probed.description).toBe('Two friends enter the Ten Realms.');

    // Original version must be stored inside <bookFolder>/.versions/<sourceVersionId>/, NOT <seriesFolder>/.versions/
    const altOrigRel = `${bookRel}/.versions/${result.sourceVersionId}/${filename}`;
    expect(existsSync(join(libraryRoot, altOrigRel))).toBe(true);
    expect(existsSync(join(libraryRoot, seriesRel, '.versions'))).toBe(false);

    // Book relativePath must still be the book folder
    const updatedBook = conn.db.select().from(books).where(eq(books.id, 'book-1')).get()!;
    expect(updatedBook.relativePath).toBe(bookRel);
    expect(updatedBook.isSingleFile).toBe(true);

    // Promoting the original version back to primary must also keep everything inside the book folder
    await promoteVersionToPrimary(conn.db, 'book-1', result.sourceVersionId);

    expect(existsSync(join(libraryRoot, trackRel))).toBe(true);
    expect(existsSync(join(libraryRoot, seriesRel, filename))).toBe(false);
    expect(
      existsSync(join(libraryRoot, `${bookRel}/.versions/${result.versionId}/${filename}`))
    ).toBe(true);
    expect(existsSync(join(libraryRoot, seriesRel, '.versions'))).toBe(false);

    const bookAfterPromote = conn.db.select().from(books).where(eq(books.id, 'book-1')).get()!;
    expect(bookAfterPromote.relativePath).toBe(bookRel);
    expect(bookAfterPromote.isSingleFile).toBe(true);

    const versions = conn.db
      .select()
      .from(bookVersions)
      .where(eq(bookVersions.bookId, 'book-1'))
      .all();
    const primaryVersion = versions.find((v) => v.isPrimary);
    expect(primaryVersion?.id).toBe(result.sourceVersionId);
  });
});
