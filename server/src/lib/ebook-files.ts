import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, extname, join, posix, relative, resolve, sep } from 'node:path';
import { eq } from 'drizzle-orm';
import type { AppConfig } from '../config';
import type { AppDatabase } from '../db';
import { type Book, type BookEbookRow, bookEbooks } from '../db/schema';
import { getBookRootDir } from '../services/libraries';
import {
  isEmptyDir,
  isInsideRoot,
  isRealPathInsideAnyRoot,
  normalizeRelPosix,
  resolvePathInsideRoot,
} from './path-safety';

export const EBOOK_MIME_TYPE = 'application/epub+zip';
export const MAX_EBOOK_BYTES = 150 * 1024 * 1024; // 150 MiB

const ZIP_LOCAL_FILE_HEADER = [0x50, 0x4b, 0x03, 0x04] as const;
const CONTAINER_XML_MARKER = Buffer.from('META-INF/container.xml', 'utf8');

function isReadOnlyFsError(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | null)?.code;
  return code === 'EROFS' || code === 'EACCES' || code === 'EPERM';
}

export function sanitizeEbookFilename(
  rawFilename: string | null | undefined,
  fallbackStem: string
): string {
  const base = basename((rawFilename ?? '').trim().replace(/\\/g, '/'));
  const stem = base.toLowerCase().endsWith('.epub') ? base.slice(0, -5) : base;
  const cleaned = stem
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 180);
  const safeStem =
    cleaned ||
    fallbackStem
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120) ||
    'book';
  return `${safeStem}.epub`;
}

/**
 * Validates that a buffer is a plausible EPUB archive:
 * - non-empty and within MAX_EBOOK_BYTES
 * - starts with a ZIP local file header (`PK\x03\x04`)
 * - contains the standard `META-INF/container.xml` entry name in its ZIP headers
 */
export function validateEpubBuffer(
  buffer: Uint8Array
): { ok: true } | { ok: false; error: string } {
  if (buffer.byteLength < 30) {
    return { ok: false, error: 'EPUB file is empty or truncated.' };
  }
  if (buffer.byteLength > MAX_EBOOK_BYTES) {
    return {
      ok: false,
      error: `EPUB file exceeds the ${Math.round(MAX_EBOOK_BYTES / (1024 * 1024))} MB size limit.`,
    };
  }
  for (let i = 0; i < ZIP_LOCAL_FILE_HEADER.length; i++) {
    if (buffer[i] !== ZIP_LOCAL_FILE_HEADER[i]) {
      return { ok: false, error: 'File is not a valid EPUB (invalid ZIP header).' };
    }
  }
  const buf = Buffer.isBuffer(buffer)
    ? buffer
    : Buffer.from(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  if (buf.indexOf(CONTAINER_XML_MARKER) === -1) {
    return {
      ok: false,
      error: 'File is not a valid EPUB (missing META-INF/container.xml).',
    };
  }
  return { ok: true };
}

export function computeBufferSha256(buffer: Uint8Array): string {
  return createHash('sha256').update(buffer).digest('hex');
}

export async function computeFileSha256(absPath: string): Promise<string> {
  const hasher = createHash('sha256');
  const stream = Bun.file(absPath).stream();
  const reader = stream.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) hasher.update(value);
    }
  } finally {
    reader.releaseLock();
  }
  return hasher.digest('hex');
}

export function toPosixRelPath(rootDir: string, absPath: string): string {
  const rel = relative(rootDir, absPath);
  return sep === '/' ? rel : rel.split(sep).join(posix.sep);
}

/**
 * Resolves the absolute on-disk path for a `book_ebooks` row while enforcing
 * path-safety and symlink containment inside either the book's library folder root
 * or `config.ebooksDir`.
 */
export function resolveBookEbookAbsPath(
  db: AppDatabase,
  config: AppConfig,
  book: Pick<Book, 'id' | 'libraryId' | 'folderId'>,
  ebook: Pick<BookEbookRow, 'storageKind' | 'folderId' | 'relativePath'>
): string | null {
  if (ebook.storageKind === 'managed') {
    const abs = resolvePathInsideRoot(config.ebooksDir, ebook.relativePath, { strict: true });
    if (!abs) return null;
    if (!isRealPathInsideAnyRoot([config.ebooksDir], abs)) return null;
    return abs;
  }

  const rootDir = resolve(
    getBookRootDir(db, config, {
      folderId: ebook.folderId ?? book.folderId,
    })
  );
  const abs = resolvePathInsideRoot(rootDir, ebook.relativePath, { strict: true });
  if (!abs) return null;
  if (!isRealPathInsideAnyRoot([rootDir], abs)) return null;
  return abs;
}

function writeFileAtomically(targetAbsPath: string, data: Uint8Array): void {
  const dir = dirname(targetAbsPath);
  mkdirSync(dir, { recursive: true });
  const tmpPath = join(
    dir,
    `.epub-tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );
  try {
    writeFileSync(tmpPath, data);
    renameSync(tmpPath, targetAbsPath);
  } catch (err) {
    try {
      if (existsSync(tmpPath)) unlinkSync(tmpPath);
    } catch {
      // ignore temp cleanup failure
    }
    throw err;
  }
}

export function removeManagedEbookDir(config: AppConfig, bookId: string): void {
  const dir = resolvePathInsideRoot(config.ebooksDir, bookId, { strict: true });
  if (!dir || !existsSync(dir)) return;
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    // ignore cleanup failure
  }
}

export interface SaveUploadedEbookResult {
  ebook: BookEbookRow;
  fellBackToManaged: boolean;
}

/**
 * Saves an uploaded or synced companion EPUB for a book:
 * - Folder-based books write directly into the book's library folder (`storage_kind = 'library'`).
 * - Standalone single-file books or read-only library mounts fall back to `DATA_DIR/ebooks/<bookId>/` (`storage_kind = 'managed'`).
 */
export function saveBookEbookBytes(
  db: AppDatabase,
  config: AppConfig,
  book: Pick<Book, 'id' | 'title' | 'libraryId' | 'folderId' | 'relativePath' | 'isSingleFile'>,
  bytes: Uint8Array,
  rawFilename: string | null | undefined,
  source: 'upload' | 'sync' = 'upload'
): SaveUploadedEbookResult {
  const existing = db.select().from(bookEbooks).where(eq(bookEbooks.bookId, book.id)).get();
  const safeFilename = sanitizeEbookFilename(rawFilename, book.title);
  const sha256 = computeBufferSha256(bytes);
  const nowIso = new Date().toISOString();

  let storageKind: 'library' | 'managed' = 'managed';
  let folderId: string | null = null;
  let relativePath = '';
  let targetAbsPath = '';
  let fellBackToManaged = false;

  if (!book.isSingleFile) {
    const rootDir = resolve(getBookRootDir(db, config, book));
    const bookDirAbs = resolve(rootDir, book.relativePath);
    const candidateAbs = resolve(bookDirAbs, safeFilename);
    if (
      isInsideRoot(rootDir, bookDirAbs) &&
      isInsideRoot(bookDirAbs, candidateAbs) &&
      isRealPathInsideAnyRoot([rootDir], candidateAbs) &&
      existsSync(bookDirAbs)
    ) {
      try {
        writeFileAtomically(candidateAbs, bytes);
        storageKind = 'library';
        folderId = book.folderId ?? null;
        relativePath = normalizeRelPosix(toPosixRelPath(rootDir, candidateAbs));
        targetAbsPath = candidateAbs;
      } catch (err) {
        if (!isReadOnlyFsError(err)) {
          throw err;
        }
        fellBackToManaged = true;
      }
    } else {
      fellBackToManaged = true;
    }
  }

  if (!targetAbsPath) {
    const managedRel = `${book.id}/${safeFilename}`;
    const managedAbs = resolvePathInsideRoot(config.ebooksDir, managedRel, { strict: true });
    if (!managedAbs) {
      throw new Error('Failed to resolve managed ebook path');
    }
    writeFileAtomically(managedAbs, bytes);
    storageKind = 'managed';
    folderId = null;
    relativePath = managedRel;
    targetAbsPath = managedAbs;
  }

  const st = statSync(targetAbsPath);
  const mtimeMs = Math.trunc(st.mtimeMs);
  const sizeBytes = bytes.byteLength;

  // Clean up previous file if it was at a different path (managed, or previously uploaded library file)
  if (existing) {
    const prevAbs = resolveBookEbookAbsPath(db, config, book, existing);
    if (prevAbs && prevAbs !== targetAbsPath && existsSync(prevAbs)) {
      if (
        existing.storageKind === 'managed' ||
        existing.source === 'upload' ||
        existing.source === 'sync'
      ) {
        try {
          unlinkSync(prevAbs);
          if (existing.storageKind === 'managed') {
            const parent = dirname(prevAbs);
            if (isInsideRoot(config.ebooksDir, parent) && isEmptyDir(parent)) {
              rmSync(parent, { recursive: true, force: true });
            }
          }
        } catch {
          // ignore cleanup failure
        }
      }
    }
  }

  const row: BookEbookRow = {
    bookId: book.id,
    storageKind,
    folderId,
    relativePath,
    filename: safeFilename,
    mimeType: EBOOK_MIME_TYPE,
    sizeBytes,
    mtimeMs,
    sha256,
    source,
    createdAt: existing?.createdAt ?? nowIso,
    updatedAt: nowIso,
  };

  if (existing) {
    db.update(bookEbooks)
      .set({
        storageKind: row.storageKind,
        folderId: row.folderId,
        relativePath: row.relativePath,
        filename: row.filename,
        mimeType: row.mimeType,
        sizeBytes: row.sizeBytes,
        mtimeMs: row.mtimeMs,
        sha256: row.sha256,
        source: row.source,
        updatedAt: row.updatedAt,
      })
      .where(eq(bookEbooks.bookId, book.id))
      .run();
  } else {
    db.insert(bookEbooks).values(row).run();
  }

  return { ebook: row, fellBackToManaged };
}

/**
 * Deletes a book's companion EPUB metadata row and optionally its on-disk file.
 * Managed files under `DATA_DIR/ebooks/` are always removed; library-folder files
 * are removed when `deleteLibraryFile` is true.
 */
export function deleteBookEbook(
  db: AppDatabase,
  config: AppConfig,
  book: Pick<Book, 'id' | 'libraryId' | 'folderId'>,
  options: { deleteLibraryFile?: boolean } = {}
): { deleted: boolean; fileDeleted: boolean } {
  const existing = db.select().from(bookEbooks).where(eq(bookEbooks.bookId, book.id)).get();
  if (!existing) return { deleted: false, fileDeleted: false };

  const shouldDeleteFile =
    existing.storageKind === 'managed' || options.deleteLibraryFile !== false;
  let fileDeleted = false;

  if (shouldDeleteFile) {
    const absPath = resolveBookEbookAbsPath(db, config, book, existing);
    if (absPath && existsSync(absPath)) {
      try {
        unlinkSync(absPath);
        fileDeleted = true;
      } catch {
        // If library mount is read-only, still remove DB link cleanly
      }
    }
    if (existing.storageKind === 'managed') {
      removeManagedEbookDir(config, book.id);
    }
  }

  db.delete(bookEbooks).where(eq(bookEbooks.bookId, book.id)).run();
  return { deleted: true, fileDeleted };
}

/**
 * Deterministically picks the best `.epub` candidate from a book directory:
 * prefers a stem matching the book title or folder name, then alphabetical.
 */
export function pickPrimaryEpubFile(
  epubAbsPaths: readonly string[],
  bookTitle: string,
  folderName: string
): string | null {
  if (epubAbsPaths.length === 0) return null;
  if (epubAbsPaths.length === 1) return epubAbsPaths[0]!;

  const normalize = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  const titleNorm = normalize(bookTitle);
  const folderNorm = normalize(folderName);

  const scored = epubAbsPaths.map((absPath) => {
    const stem = basename(absPath, extname(absPath));
    const stemNorm = normalize(stem);
    let score = 0;
    if (titleNorm && stemNorm === titleNorm) score = 3;
    else if (folderNorm && stemNorm === folderNorm) score = 2;
    else if (titleNorm && (stemNorm.includes(titleNorm) || titleNorm.includes(stemNorm))) score = 1;
    return { absPath, name: basename(absPath).toLowerCase(), score };
  });

  scored.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return scored[0]!.absPath;
}

/**
 * Synchronizes scanned `.epub` files discovered inside a folder-based book directory
 * into `book_ebooks`. Preserves `storage_kind = 'managed'` rows untouched and skips
 * SHA-256 recomputation when `size_bytes` and `mtime_ms` are unchanged.
 */
export async function syncScannedBookEbook(
  db: AppDatabase,
  bookId: string,
  folderId: string | null,
  folderRootDir: string,
  bookTitle: string,
  bookRelPath: string,
  epubAbsPaths: readonly string[]
): Promise<void> {
  const existing = db.select().from(bookEbooks).where(eq(bookEbooks.bookId, bookId)).get();

  // Never clobber an explicit managed EPUB with scan results
  if (existing && existing.storageKind === 'managed') {
    return;
  }

  const chosen = pickPrimaryEpubFile(epubAbsPaths, bookTitle, basename(bookRelPath));
  if (!chosen) {
    // Prune stale library-sourced row if the file was removed from disk
    if (existing && existing.storageKind === 'library') {
      db.delete(bookEbooks).where(eq(bookEbooks.bookId, bookId)).run();
    }
    return;
  }

  let st: ReturnType<typeof statSync>;
  try {
    st = statSync(chosen);
    if (!st.isFile() || st.size > MAX_EBOOK_BYTES || st.size < 30) {
      return;
    }
  } catch {
    return;
  }

  const relPath = normalizeRelPosix(toPosixRelPath(folderRootDir, chosen));
  const mtimeMs = Math.trunc(st.mtimeMs);
  const sizeBytes = st.size;
  const filename = basename(chosen);

  if (
    existing &&
    existing.storageKind === 'library' &&
    existing.folderId === folderId &&
    existing.relativePath === relPath &&
    existing.sizeBytes === sizeBytes &&
    existing.mtimeMs === mtimeMs
  ) {
    return;
  }

  const sha256 = await computeFileSha256(chosen);
  const nowIso = new Date().toISOString();

  if (existing) {
    db.update(bookEbooks)
      .set({
        storageKind: 'library',
        folderId,
        relativePath: relPath,
        filename,
        mimeType: EBOOK_MIME_TYPE,
        sizeBytes,
        mtimeMs,
        sha256,
        source:
          existing.source === 'upload' && existing.relativePath === relPath ? 'upload' : 'scan',
        updatedAt: nowIso,
      })
      .where(eq(bookEbooks.bookId, bookId))
      .run();
  } else {
    db.insert(bookEbooks)
      .values({
        bookId,
        storageKind: 'library',
        folderId,
        relativePath: relPath,
        filename,
        mimeType: EBOOK_MIME_TYPE,
        sizeBytes,
        mtimeMs,
        sha256,
        source: 'scan',
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();
  }
}

/**
 * Finds `.epub` files directly inside a folder-based book directory (non-recursive).
 */
export function findEpubsInBookDir(bookDirAbs: string): string[] {
  try {
    const entries = readdirSync(bookDirAbs, { withFileTypes: true });
    const results: string[] = [];
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      if (entry.isFile() && extname(entry.name).toLowerCase() === '.epub') {
        results.push(join(bookDirAbs, entry.name));
      }
    }
    return results;
  } catch {
    return [];
  }
}
