import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { mkdir, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, posix, relative, resolve, sep } from 'node:path';
import { and, asc, eq, isNull } from 'drizzle-orm';
import type { AppConfig } from '../config';
import type { AppDatabase } from '../db';
import {
  type Book,
  bookEbookAlignments,
  type BookEbookRow,
  bookEbooks,
  bookVersions,
  tracks,
} from '../db/schema';
import { getBookRootDir } from '../services/libraries';
import {
  EBOOK_MIME_TYPE,
  getEbookExtension,
  getEbookFormatPriority,
  getEbookMimeType,
  isEbookFilename,
  MAX_EBOOK_BYTES,
  stripBookFileExtension,
  stripEbookExtension,
  validateEbookBuffer,
} from './ebook-formats';
import {
  isEmptyDir,
  isInsideRoot,
  isRealPathInsideAnyRoot,
  normalizeRelPosix,
  resolvePathInsideRoot,
} from './path-safety';
import { isStandaloneFileBook } from './series-folder';

export { EBOOK_MIME_TYPE, MAX_EBOOK_BYTES };
export const ALIGNMENT_SIDECAR_FILENAME = 'alignment.json';
const MAX_ALIGNMENT_SIDECAR_BYTES = 50 * 1024 * 1024; // 50 MiB

function isReadOnlyFsError(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | null)?.code;
  return code === 'EROFS' || code === 'EACCES' || code === 'EPERM';
}

export function sanitizeEbookFilename(
  rawFilename: string | null | undefined,
  fallbackStem: string,
  preferredExt?: string | null
): string {
  const base = basename((rawFilename ?? '').trim().replace(/\\/g, '/'));
  const detectedExt = getEbookExtension(base);
  const ext = (preferredExt && getEbookExtension(`book${preferredExt}`)) || detectedExt || '.epub';
  const stem = detectedExt ? base.slice(0, base.length - detectedExt.length) : base;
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
  return `${safeStem}${ext}`;
}

/**
 * Validates that a buffer is a plausible EPUB archive.
 * Retained for backward compatibility; prefer `validateEbookBuffer` for multi-format ebooks.
 */
export function validateEpubBuffer(
  buffer: Uint8Array
): { ok: true } | { ok: false; error: string } {
  const res = validateEbookBuffer(buffer, 'book.epub');
  return res.ok ? { ok: true } : { ok: false, error: res.error };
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
  if (!config.ebooksDir) return;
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
 * Resolves the book's directory on disk when it is a folder-based book (including
 * single-M4B books that live in their own folder, where `book.isSingleFile` is true
 * even though `book.relativePath` is a directory). Returns `null` for standalone
 * single-file books whose `relativePath` points directly to an audio file.
 */
export function resolveBookFolderDirForSidecar(
  rootDir: string,
  bookRelativePath: string
): string | null {
  const resolvedRoot = resolve(rootDir);
  const bookDirAbs = resolve(resolvedRoot, bookRelativePath);
  if (!isInsideRoot(resolvedRoot, bookDirAbs)) return null;
  if (isStandaloneFileBook(bookRelativePath, { absBookPath: bookDirAbs })) return null;
  try {
    if (!statSync(bookDirAbs).isDirectory()) return null;
  } catch {
    return null;
  }
  return bookDirAbs;
}

/**
 * Computes the canonical `.epub` filename for a book:
 * - Single active primary audio track (e.g. `Undying Mercenaries 07 - Rogue World.m4b`):
 *   matches the audio track's stem (`Undying Mercenaries 07 - Rogue World.epub`).
 * - Multi-track folder book (e.g. `Chapter 01.mp3`, `Chapter 02.mp3` inside `Dune/`):
 *   matches the book folder name (`Dune.epub`), falling back to `book.title`.
 * - Standalone file book without tracks: matches the book path stem, falling back to `book.title`.
 */
export function resolveCanonicalEbookFilename(
  db: AppDatabase,
  book: Pick<Book, 'id' | 'title' | 'relativePath'>,
  fallbackFilename?: string | null
): string {
  const preferredExt = getEbookExtension(fallbackFilename) ?? '.epub';
  const nonPrimaryVersionIds = new Set(
    db
      .select({ id: bookVersions.id })
      .from(bookVersions)
      .where(and(eq(bookVersions.bookId, book.id), eq(bookVersions.isPrimary, false)))
      .all()
      .map((v) => v.id)
  );
  const activePrimaryTracks = db
    .select({ filename: tracks.filename, versionId: tracks.versionId })
    .from(tracks)
    .where(and(eq(tracks.bookId, book.id), isNull(tracks.missingAt)))
    .orderBy(asc(tracks.trackIndex))
    .all()
    .filter((t) => !t.versionId || !nonPrimaryVersionIds.has(t.versionId));

  if (activePrimaryTracks.length === 1) {
    const trackName = activePrimaryTracks[0]!.filename;
    const stem = basename(trackName, extname(trackName));
    if (stem.trim()) {
      return sanitizeEbookFilename(stem, book.title, preferredExt);
    }
  }

  const normalizedRel = normalizeRelPosix(book.relativePath);
  if (normalizedRel) {
    const base = basename(normalizedRel);
    const stem = isStandaloneFileBook(normalizedRel) ? stripBookFileExtension(base) : base;
    if (stem.trim()) {
      return sanitizeEbookFilename(stem, book.title, preferredExt);
    }
  }

  return sanitizeEbookFilename(fallbackFilename, book.title, preferredExt);
}

/**
 * Renames a library-stored companion EPUB on disk (and updates `book_ebooks`)
 * to match the book's canonical `.epub` filename (single audio stem or folder name).
 * Non-fatal on read-only mounts or collisions with another existing `.epub`.
 */
export function syncLibraryEbookFilename(
  db: AppDatabase,
  book: Pick<Book, 'id' | 'title' | 'relativePath'>,
  rootDir: string
): boolean {
  const existing = db.select().from(bookEbooks).where(eq(bookEbooks.bookId, book.id)).get();
  if (!existing || existing.storageKind !== 'library') return false;

  const desiredFilename = resolveCanonicalEbookFilename(db, book, existing.filename);
  if (desiredFilename === existing.filename) return false;

  const resolvedRoot = resolve(rootDir);
  const currentAbs = resolvePathInsideRoot(resolvedRoot, existing.relativePath, { strict: true });
  if (
    !currentAbs ||
    !existsSync(currentAbs) ||
    !isRealPathInsideAnyRoot([resolvedRoot], currentAbs)
  ) {
    return false;
  }

  const desiredAbs = resolve(dirname(currentAbs), desiredFilename);
  if (
    !isInsideRoot(dirname(currentAbs), desiredAbs) ||
    !isRealPathInsideAnyRoot([resolvedRoot], desiredAbs)
  ) {
    return false;
  }

  const isCaseOnlyRename = currentAbs.toLowerCase() === desiredAbs.toLowerCase();
  if (existsSync(desiredAbs) && !isCaseOnlyRename) {
    return false;
  }

  try {
    renameSync(currentAbs, desiredAbs);
    const st = statSync(desiredAbs);
    const desiredRel = normalizeRelPosix(toPosixRelPath(resolvedRoot, desiredAbs));
    db.update(bookEbooks)
      .set({
        filename: desiredFilename,
        relativePath: desiredRel,
        mtimeMs: Math.trunc(st.mtimeMs),
        updatedAt: new Date().toISOString(),
      })
      .where(eq(bookEbooks.bookId, book.id))
      .run();
    return true;
  } catch {
    return false;
  }
}

/**
 * Saves an uploaded or synced companion EPUB for a book:
 * - Folder-based books (including single-M4B books inside a book folder) write directly
 *   into the book's library folder (`storage_kind = 'library'`).
 * - Standalone single-file books or read-only library mounts fall back to
 *   `DATA_DIR/ebooks/<bookId>/` (`storage_kind = 'managed'`).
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
  const safeFilename = resolveCanonicalEbookFilename(db, book, rawFilename);
  const sha256 = computeBufferSha256(bytes);
  const nowIso = new Date().toISOString();

  let storageKind: 'library' | 'managed' = 'managed';
  let folderId: string | null = null;
  let relativePath = '';
  let targetAbsPath = '';
  let fellBackToManaged = false;

  // HTTP server-to-server sync (`source === 'sync'`) must never mutate host library folders;
  // keep synced companion ebooks in DATA_DIR-managed storage so they remain portable and re-exportable.
  if (source !== 'sync') {
    const rootDir = resolve(getBookRootDir(db, config, book));
    const bookDirAbs = resolveBookFolderDirForSidecar(rootDir, book.relativePath);
    if (bookDirAbs) {
      const candidateAbs = resolve(bookDirAbs, safeFilename);
      if (
        isInsideRoot(bookDirAbs, candidateAbs) &&
        isRealPathInsideAnyRoot([rootDir], candidateAbs)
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
    mimeType: getEbookMimeType(safeFilename),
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

async function writeFileAtomicallyAsync(targetAbsPath: string, bytes: Uint8Array): Promise<void> {
  const dir = dirname(targetAbsPath);
  await mkdir(dir, { recursive: true });
  const tmpPath = join(
    dir,
    `.ebook-tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );
  try {
    await writeFile(tmpPath, bytes);
    await rename(tmpPath, targetAbsPath);
  } catch (err) {
    try {
      await unlink(tmpPath);
    } catch {
      // ignore
    }
    throw err;
  }
}

/**
 * Non-blocking async variant of `saveBookEbookBytes` for up to 150 MiB companion ebooks
 * so uploads, inbox imports, and S2S sync never stall Bun's event loop.
 */
export async function saveBookEbookBytesAsync(
  db: AppDatabase,
  config: AppConfig,
  book: Pick<Book, 'id' | 'title' | 'libraryId' | 'folderId' | 'relativePath' | 'isSingleFile'>,
  bytes: Uint8Array,
  rawFilename: string | null | undefined,
  source: 'upload' | 'sync' = 'upload'
): Promise<SaveUploadedEbookResult> {
  const existing = db.select().from(bookEbooks).where(eq(bookEbooks.bookId, book.id)).get();
  const safeFilename = resolveCanonicalEbookFilename(db, book, rawFilename);
  const sha256 = computeBufferSha256(bytes);
  const nowIso = new Date().toISOString();

  let storageKind: 'library' | 'managed' = 'managed';
  let folderId: string | null = null;
  let relativePath = '';
  let targetAbsPath = '';
  let fellBackToManaged = false;

  // HTTP server-to-server sync (`source === 'sync'`) must never mutate host library folders;
  // keep synced companion ebooks in DATA_DIR-managed storage so they remain portable and re-exportable.
  if (source !== 'sync') {
    const rootDir = resolve(getBookRootDir(db, config, book));
    const bookDirAbs = resolveBookFolderDirForSidecar(rootDir, book.relativePath);
    if (bookDirAbs) {
      const candidateAbs = resolve(bookDirAbs, safeFilename);
      if (
        isInsideRoot(bookDirAbs, candidateAbs) &&
        isRealPathInsideAnyRoot([rootDir], candidateAbs)
      ) {
        try {
          await writeFileAtomicallyAsync(candidateAbs, bytes);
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
  }

  if (!targetAbsPath) {
    const managedRel = `${book.id}/${safeFilename}`;
    const managedAbs = resolvePathInsideRoot(config.ebooksDir, managedRel, { strict: true });
    if (!managedAbs) {
      throw new Error('Failed to resolve managed ebook path');
    }
    await writeFileAtomicallyAsync(managedAbs, bytes);
    storageKind = 'managed';
    folderId = null;
    relativePath = managedRel;
    targetAbsPath = managedAbs;
  }

  const st = await stat(targetAbsPath);
  const mtimeMs = Math.trunc(st.mtimeMs);
  const sizeBytes = bytes.byteLength;

  if (existing) {
    const prevAbs = resolveBookEbookAbsPath(db, config, book, existing);
    if (prevAbs && prevAbs !== targetAbsPath && existsSync(prevAbs)) {
      if (
        existing.storageKind === 'managed' ||
        existing.source === 'upload' ||
        existing.source === 'sync'
      ) {
        try {
          await unlink(prevAbs);
          if (existing.storageKind === 'managed') {
            const parent = dirname(prevAbs);
            if (isInsideRoot(config.ebooksDir, parent) && isEmptyDir(parent)) {
              await rm(parent, { recursive: true, force: true });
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
    mimeType: getEbookMimeType(safeFilename),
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
 * Deterministically picks the best ebook candidate from a book directory:
 * prefers higher-priority formats (`.epub` > `.azw3` > `.mobi`/`.azw` > `.fb2` > `.cbz` > `.pdf`),
 * then a stem matching the book title or folder name, then alphabetical.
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
    const stem = stripEbookExtension(absPath);
    const stemNorm = normalize(stem);
    let score = 0;
    if (titleNorm && stemNorm === titleNorm) score = 3;
    else if (folderNorm && stemNorm === folderNorm) score = 2;
    else if (titleNorm && (stemNorm.includes(titleNorm) || titleNorm.includes(stemNorm))) score = 1;
    return {
      absPath,
      name: basename(absPath).toLowerCase(),
      priority: getEbookFormatPriority(absPath),
      score,
    };
  });

  scored.sort(
    (a, b) => a.priority - b.priority || b.score - a.score || a.name.localeCompare(b.name)
  );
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
  epubAbsPaths: readonly string[],
  config?: Pick<AppConfig, 'ebooksDir'>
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
    if (!st.isFile() || st.size > MAX_EBOOK_BYTES || st.size < 20) {
      return;
    }
  } catch {
    return;
  }

  const relPath = normalizeRelPosix(toPosixRelPath(folderRootDir, chosen));
  const mtimeMs = Math.trunc(st.mtimeMs);
  const sizeBytes = st.size;
  const filename = basename(chosen);
  const mimeType = getEbookMimeType(filename);

  if (
    existing &&
    existing.storageKind === 'library' &&
    existing.folderId === folderId &&
    existing.relativePath === relPath &&
    existing.sizeBytes === sizeBytes &&
    existing.mtimeMs === mtimeMs &&
    existing.mimeType === mimeType
  ) {
    syncScannedBookAlignmentSidecar(db, config, bookId, dirname(chosen), existing.sha256);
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
        mimeType,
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
        mimeType,
        sizeBytes,
        mtimeMs,
        sha256,
        source: 'scan',
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();
  }

  syncScannedBookAlignmentSidecar(db, config, bookId, dirname(chosen), sha256);
}

/**
 * Imports a sidecar `alignment.json` sitting inside a book's folder into
 * `DATA_DIR/ebooks/<bookId>/` and `book_ebook_alignments` when its `ebookSha256`
 * matches the book's current EPUB and no ready alignment exists yet.
 */
export function syncScannedBookAlignmentSidecar(
  db: AppDatabase,
  config: Pick<AppConfig, 'ebooksDir'> | undefined,
  bookId: string,
  bookDirAbs: string,
  expectedEbookSha256: string
): boolean {
  if (!config?.ebooksDir) return false;
  const sidecarAbs = join(bookDirAbs, ALIGNMENT_SIDECAR_FILENAME);
  if (!existsSync(sidecarAbs)) return false;

  try {
    const st = statSync(sidecarAbs);
    if (!st.isFile() || st.size < 20 || st.size > MAX_ALIGNMENT_SIDECAR_BYTES) return false;

    const existingReady = db
      .select()
      .from(bookEbookAlignments)
      .where(and(eq(bookEbookAlignments.bookId, bookId), eq(bookEbookAlignments.status, 'ready')))
      .all()
      .find((row) => row.ebookSha256 === expectedEbookSha256);
    if (existingReady) return false;

    const raw = readFileSync(sidecarAbs, 'utf8');
    const parsed = JSON.parse(raw) as {
      version?: number;
      ebookSha256?: string;
      matchedRatio?: number;
      cues?: unknown[];
    };
    if (
      parsed?.version !== 1 ||
      parsed.ebookSha256 !== expectedEbookSha256 ||
      !Array.isArray(parsed.cues) ||
      parsed.cues.length === 0
    ) {
      return false;
    }

    const primaryVersion = db
      .select({ id: bookVersions.id })
      .from(bookVersions)
      .where(and(eq(bookVersions.bookId, bookId), eq(bookVersions.isPrimary, true)))
      .get();
    const versionId = primaryVersion?.id ?? 'primary';
    const safeVer = versionId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'primary';
    const relPath = `${bookId}/alignment-${safeVer}.json`;
    const destAbs = resolvePathInsideRoot(config.ebooksDir, relPath, { strict: true });
    if (!destAbs) return false;

    writeFileAtomically(destAbs, new TextEncoder().encode(raw));
    const nowIso = new Date().toISOString();
    const matchedRatio =
      typeof parsed.matchedRatio === 'number' && Number.isFinite(parsed.matchedRatio)
        ? Math.max(0, Math.min(1, parsed.matchedRatio))
        : 1;

    db.insert(bookEbookAlignments)
      .values({
        bookId,
        versionId,
        ebookSha256: expectedEbookSha256,
        status: 'ready',
        alignmentPath: relPath,
        cueCount: parsed.cues.length,
        matchedRatio,
        whisperModel: 'sidecar',
        durationMs: null,
        error: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .onConflictDoUpdate({
        target: [bookEbookAlignments.bookId, bookEbookAlignments.versionId],
        set: {
          ebookSha256: expectedEbookSha256,
          status: 'ready',
          alignmentPath: relPath,
          cueCount: parsed.cues.length,
          matchedRatio,
          whisperModel: 'sidecar',
          error: null,
          updatedAt: nowIso,
        },
      })
      .run();
    return true;
  } catch {
    return false;
  }
}

/**
 * Finds supported ebook files directly inside a folder-based book directory (non-recursive).
 */
export function findEbooksInBookDir(bookDirAbs: string): string[] {
  try {
    const entries = readdirSync(bookDirAbs, { withFileTypes: true });
    const results: string[] = [];
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      if (entry.isFile() && isEbookFilename(entry.name)) {
        results.push(join(bookDirAbs, entry.name));
      }
    }
    return results;
  } catch {
    return [];
  }
}
