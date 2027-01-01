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
import { and, asc, desc, eq, isNull } from 'drizzle-orm';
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
import { generateId } from './crypto';
import {
  EBOOK_MIME_TYPE,
  getEbookExtension,
  getEbookFormatPriority,
  getEbookMimeType,
  isEbookFilename,
  isEpubFormat,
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

export function normalizeEbookLabel(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = raw.replace(/\s+/g, ' ').trim().slice(0, 120);
  return trimmed.length > 0 ? trimmed : null;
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

export function disambiguateEbookFilename(
  desiredFilename: string,
  isTaken: (candidateFilename: string) => boolean
): string {
  if (!isTaken(desiredFilename)) return desiredFilename;
  const ext = getEbookExtension(desiredFilename) ?? extname(desiredFilename);
  const stem = ext
    ? desiredFilename.slice(0, desiredFilename.length - ext.length)
    : desiredFilename;
  for (let i = 2; i < 10_000; i++) {
    const candidate = `${stem} (${i})${ext}`;
    if (!isTaken(candidate)) return candidate;
  }
  return `${stem} (${Date.now()})${ext}`;
}

/**
 * Validates that a buffer is a plausible EPUB archive.
 * Retained for helper compatibility; prefer `validateEbookBuffer` for multi-format ebooks.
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
 * Lists all ebooks attached to a book in deterministic display order
 * (primary first, then creation order, then filename).
 */
export function listBookEbooks(db: AppDatabase, bookId: string): BookEbookRow[] {
  return db
    .select()
    .from(bookEbooks)
    .where(eq(bookEbooks.bookId, bookId))
    .orderBy(desc(bookEbooks.isPrimary), asc(bookEbooks.createdAt), asc(bookEbooks.filename))
    .all();
}

/**
 * Ensures that if a book has >= 1 ebook row, exactly one row is marked `isPrimary = true`.
 * Returns the primary ebook ID, or `null` if the book has no ebooks.
 */
export function ensurePrimaryEbook(
  db: AppDatabase,
  bookId: string,
  bookTitle = '',
  bookRelPath = ''
): string | null {
  const rows = listBookEbooks(db, bookId);
  if (rows.length === 0) return null;

  const currentPrimary = rows.find((r) => r.isPrimary);
  if (currentPrimary) return currentPrimary.id;

  const bestFilename = pickPrimaryEpubFile(
    rows.map((r) => r.filename),
    bookTitle,
    basename(bookRelPath)
  );
  const chosen = (bestFilename ? rows.find((r) => r.filename === bestFilename) : null) ?? rows[0]!;
  const nowIso = new Date().toISOString();
  db.update(bookEbooks)
    .set({ isPrimary: true, updatedAt: nowIso })
    .where(eq(bookEbooks.id, chosen.id))
    .run();
  return chosen.id;
}

/**
 * Updates an ebook's optional user label and/or primary status.
 */
export function updateBookEbookMetadata(
  db: AppDatabase,
  bookId: string,
  ebookId: string,
  patch: { label?: string | null; isPrimary?: boolean }
): BookEbookRow | null {
  const target = db
    .select()
    .from(bookEbooks)
    .where(and(eq(bookEbooks.id, ebookId), eq(bookEbooks.bookId, bookId)))
    .get();
  if (!target) return null;

  const nowIso = new Date().toISOString();
  const nextLabel = patch.label !== undefined ? normalizeEbookLabel(patch.label) : target.label;
  const promoteToPrimary = patch.isPrimary === true && !target.isPrimary;

  db.transaction((tx) => {
    if (promoteToPrimary) {
      tx.update(bookEbooks)
        .set({ isPrimary: false, updatedAt: nowIso })
        .where(and(eq(bookEbooks.bookId, bookId), eq(bookEbooks.isPrimary, true)))
        .run();
    }
    tx.update(bookEbooks)
      .set({
        label: nextLabel,
        ...(promoteToPrimary ? { isPrimary: true } : {}),
        updatedAt: nowIso,
      })
      .where(eq(bookEbooks.id, ebookId))
      .run();
  });

  return db.select().from(bookEbooks).where(eq(bookEbooks.id, ebookId)).get() ?? null;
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

function removeManagedDirIfEmpty(config: AppConfig, bookId: string): void {
  if (!config.ebooksDir) return;
  const dir = resolvePathInsideRoot(config.ebooksDir, bookId, { strict: true });
  if (!dir || !existsSync(dir)) return;
  try {
    if (isInsideRoot(config.ebooksDir, dir) && isEmptyDir(dir)) {
      rmSync(dir, { recursive: true, force: true });
    }
  } catch {
    // ignore cleanup failure
  }
}

export interface SaveUploadedEbookResult {
  ebook: BookEbookRow;
  fellBackToManaged: boolean;
}

export interface SaveBookEbookOptions {
  source?: 'upload' | 'sync';
  label?: string | null;
  isPrimary?: boolean;
  /** When provided, replaces this specific ebook row in place instead of creating a new row. */
  replaceEbookId?: string | null;
  /** When true, preserves sanitized uploaded filename instead of canonicalizing on first ebook. */
  preserveFilename?: boolean;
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
 * Computes the canonical ebook filename for a book:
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
 * Renames a library-stored ebook on disk (and updates `book_ebooks`) to match the
 * book's canonical filename when the book has a single library ebook (or for the
 * primary library ebook if no filename collision exists). Non-fatal on read-only mounts.
 */
export function syncLibraryEbookFilename(
  db: AppDatabase,
  book: Pick<Book, 'id' | 'title' | 'relativePath'>,
  rootDir: string
): boolean {
  const allLibrary = listBookEbooks(db, book.id).filter((e) => e.storageKind === 'library');
  if (allLibrary.length === 0) return false;
  // Only auto-canonicalize when a single library ebook is present so multi-ebook custom filenames stay intact
  if (allLibrary.length > 1) return false;

  const existing = allLibrary[0]!;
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
      .where(eq(bookEbooks.id, existing.id))
      .run();
    return true;
  } catch {
    return false;
  }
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
 * Saves an uploaded or synced ebook for a book without blocking Bun's event loop
 * (for up to 150 MiB ebooks during uploads, inbox imports, and S2S sync):
 * - Folder-based books (including single-M4B books inside a book folder) write directly
 *   into the book's library folder (`storage_kind = 'library'`).
 * - Standalone single-file books, read-only library mounts, or HTTP S2S sync fall back to
 *   `DATA_DIR/ebooks/<bookId>/<ebookId>-<filename>` (`storage_kind = 'managed'`, 1 level deep
 *   so backup/restore copies all files cleanly).
 */
export async function saveBookEbookBytesAsync(
  db: AppDatabase,
  config: AppConfig,
  book: Pick<Book, 'id' | 'title' | 'libraryId' | 'folderId' | 'relativePath' | 'isSingleFile'>,
  bytes: Uint8Array,
  rawFilename: string | null | undefined,
  options: SaveBookEbookOptions = {}
): Promise<SaveUploadedEbookResult> {
  const source = options.source ?? 'upload';
  const existingRows = listBookEbooks(db, book.id);
  const replaceTarget = options.replaceEbookId
    ? (existingRows.find((r) => r.id === options.replaceEbookId) ?? null)
    : null;
  const ebookId = replaceTarget?.id ?? generateId();
  const isFirstEbook =
    existingRows.length === 0 || (replaceTarget !== null && existingRows.length === 1);

  const baseFilename =
    isFirstEbook && !options.preserveFilename && source !== 'sync'
      ? resolveCanonicalEbookFilename(db, book, rawFilename)
      : sanitizeEbookFilename(rawFilename, book.title);
  const sha256 = computeBufferSha256(bytes);
  const nowIso = new Date().toISOString();

  let storageKind: 'library' | 'managed' = 'managed';
  let folderId: string | null = null;
  let relativePath = '';
  let finalFilename = baseFilename;
  let targetAbsPath = '';
  let fellBackToManaged = false;

  // HTTP server-to-server sync (`source === 'sync'`) must never mutate host library folders;
  // keep synced ebooks in DATA_DIR-managed storage so they remain portable and re-exportable.
  if (source !== 'sync') {
    const rootDir = resolve(getBookRootDir(db, config, book));
    const bookDirAbs = resolveBookFolderDirForSidecar(rootDir, book.relativePath);
    if (bookDirAbs) {
      const siblingLibraryPaths = new Set(
        existingRows
          .filter((r) => r.storageKind === 'library' && r.id !== replaceTarget?.id)
          .map((r) => r.relativePath.toLowerCase())
      );
      const replaceTargetRelLower =
        replaceTarget?.storageKind === 'library' ? replaceTarget.relativePath.toLowerCase() : null;

      const chosenFilename = disambiguateEbookFilename(baseFilename, (cand) => {
        const candAbs = resolve(bookDirAbs, cand);
        const candRel = normalizeRelPosix(toPosixRelPath(rootDir, candAbs)).toLowerCase();
        if (siblingLibraryPaths.has(candRel)) return true;
        if (replaceTargetRelLower && candRel === replaceTargetRelLower) return false;
        return existsSync(candAbs);
      });

      const candidateAbs = resolve(bookDirAbs, chosenFilename);
      if (
        isInsideRoot(bookDirAbs, candidateAbs) &&
        isRealPathInsideAnyRoot([rootDir], candidateAbs)
      ) {
        try {
          await writeFileAtomicallyAsync(candidateAbs, bytes);
          storageKind = 'library';
          folderId = book.folderId ?? null;
          relativePath = normalizeRelPosix(toPosixRelPath(rootDir, candidateAbs));
          finalFilename = chosenFilename;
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
    // Keep managed files 1 level deep inside config.ebooksDir/<bookId>/ so backup/restore captures all of them.
    const safeIdPrefix = ebookId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
    const managedFile = `${safeIdPrefix}-${baseFilename}`;
    const managedRel = `${book.id}/${managedFile}`;
    const managedAbs = resolvePathInsideRoot(config.ebooksDir, managedRel, { strict: true });
    if (!managedAbs) {
      throw new Error('Failed to resolve managed ebook path');
    }
    await writeFileAtomicallyAsync(managedAbs, bytes);
    storageKind = 'managed';
    folderId = null;
    relativePath = managedRel;
    finalFilename = baseFilename;
    targetAbsPath = managedAbs;
  }

  const st = await stat(targetAbsPath);
  const mtimeMs = Math.trunc(st.mtimeMs);
  const sizeBytes = bytes.byteLength;

  if (replaceTarget) {
    const prevAbs = resolveBookEbookAbsPath(db, config, book, replaceTarget);
    if (prevAbs && prevAbs !== targetAbsPath && existsSync(prevAbs)) {
      if (
        replaceTarget.storageKind === 'managed' ||
        replaceTarget.source === 'upload' ||
        replaceTarget.source === 'sync'
      ) {
        try {
          await unlink(prevAbs);
          if (replaceTarget.storageKind === 'managed') {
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

  const hasExistingPrimary = existingRows.some((r) => r.isPrimary && r.id !== replaceTarget?.id);
  const wantPrimary =
    options.isPrimary === true ||
    !hasExistingPrimary ||
    (replaceTarget !== null && replaceTarget.isPrimary && options.isPrimary !== false);
  const resolvedLabel =
    options.label !== undefined
      ? normalizeEbookLabel(options.label)
      : (replaceTarget?.label ?? null);

  const row: BookEbookRow = {
    id: ebookId,
    bookId: book.id,
    label: resolvedLabel,
    isPrimary: wantPrimary,
    storageKind,
    folderId,
    relativePath,
    filename: finalFilename,
    mimeType: getEbookMimeType(finalFilename),
    sizeBytes,
    mtimeMs,
    sha256,
    source,
    createdAt: replaceTarget?.createdAt ?? nowIso,
    updatedAt: nowIso,
  };

  db.transaction((tx) => {
    if (wantPrimary) {
      tx.update(bookEbooks)
        .set({ isPrimary: false, updatedAt: nowIso })
        .where(and(eq(bookEbooks.bookId, book.id), eq(bookEbooks.isPrimary, true)))
        .run();
    }
    if (replaceTarget) {
      tx.update(bookEbooks)
        .set({
          label: row.label,
          isPrimary: row.isPrimary,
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
        .where(eq(bookEbooks.id, replaceTarget.id))
        .run();
    } else {
      tx.insert(bookEbooks).values(row).run();
    }
  });

  return { ebook: row, fellBackToManaged };
}

/**
 * Deletes a specific ebook row from a book and optionally its on-disk file + alignments.
 * Managed files under `DATA_DIR/ebooks/` are always removed; library-folder files
 * are removed when `deleteLibraryFile` is true. If the deleted ebook was primary,
 * promotes the best remaining ebook automatically.
 */
export function deleteBookEbook(
  db: AppDatabase,
  config: AppConfig,
  book: Pick<Book, 'id' | 'title' | 'relativePath' | 'libraryId' | 'folderId'>,
  ebookId: string,
  options: { deleteLibraryFile?: boolean } = {}
): { deleted: boolean; fileDeleted: boolean; newPrimaryEbookId: string | null } {
  const existing = db
    .select()
    .from(bookEbooks)
    .where(and(eq(bookEbooks.id, ebookId), eq(bookEbooks.bookId, book.id)))
    .get();
  if (!existing) return { deleted: false, fileDeleted: false, newPrimaryEbookId: null };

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
  }

  // Clean up on-disk alignment JSON files belonging exclusively to this ebook
  const ebookAlignments = db
    .select()
    .from(bookEbookAlignments)
    .where(eq(bookEbookAlignments.ebookId, ebookId))
    .all();
  for (const align of ebookAlignments) {
    const alignAbs = resolvePathInsideRoot(config.ebooksDir, align.alignmentPath, { strict: true });
    if (alignAbs && existsSync(alignAbs)) {
      try {
        unlinkSync(alignAbs);
      } catch {
        // ignore
      }
    }
  }

  db.delete(bookEbooks).where(eq(bookEbooks.id, ebookId)).run();
  removeManagedDirIfEmpty(config, book.id);

  const newPrimaryEbookId = ensurePrimaryEbook(db, book.id, book.title, book.relativePath);
  return { deleted: true, fileDeleted, newPrimaryEbookId };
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
 * Synchronizes ALL scanned ebook files discovered inside a book directory into `book_ebooks`.
 * - Preserves `storage_kind = 'managed'` rows untouched.
 * - Matches `storage_kind = 'library'` rows by normalized `relativePath`, preserving `id`, `label`,
 *   `isPrimary`, `source`, and `createdAt`.
 * - Skips SHA-256 recomputation when `size_bytes`, `mtime_ms`, `folder_id`, and `mime_type` are unchanged.
 * - Prunes vanished `library` rows and guarantees the single-primary invariant.
 */
export async function syncScannedBookEbooks(
  db: AppDatabase,
  bookId: string,
  folderId: string | null,
  folderRootDir: string,
  bookTitle: string,
  bookRelPath: string,
  epubAbsPaths: readonly string[],
  config?: Pick<AppConfig, 'ebooksDir'>
): Promise<BookEbookRow[]> {
  const existingRows = listBookEbooks(db, bookId);
  const existingLibraryRows = existingRows.filter((row) => row.storageKind === 'library');
  const existingLibraryByRel = new Map<string, BookEbookRow>();
  for (const row of existingLibraryRows) {
    existingLibraryByRel.set(normalizeRelPosix(row.relativePath), row);
  }

  const claimedLibraryIds = new Set<string>();
  const touchedDirs = new Set<string>();
  const nowIso = new Date().toISOString();

  interface UnmatchedDiscoveredFile {
    absPath: string;
    relPath: string;
    mtimeMs: number;
    sizeBytes: number;
    filename: string;
    mimeType: string;
  }
  const unmatchedDiscovered: UnmatchedDiscoveredFile[] = [];

  // Pass 1: Match discovered files to existing library rows by exact relativePath (fast path, no SHA recompute)
  for (const absPath of epubAbsPaths) {
    let st: ReturnType<typeof statSync>;
    try {
      st = statSync(absPath);
      if (!st.isFile() || st.size > MAX_EBOOK_BYTES || st.size < 20) {
        continue;
      }
    } catch {
      continue;
    }

    const relPath = normalizeRelPosix(toPosixRelPath(folderRootDir, absPath));
    touchedDirs.add(dirname(absPath));

    const mtimeMs = Math.trunc(st.mtimeMs);
    const sizeBytes = st.size;
    const filename = basename(absPath);
    const mimeType = getEbookMimeType(filename);
    const existing = existingLibraryByRel.get(relPath);

    if (existing && !claimedLibraryIds.has(existing.id)) {
      claimedLibraryIds.add(existing.id);
      if (
        existing.folderId === folderId &&
        existing.sizeBytes === sizeBytes &&
        existing.mtimeMs === mtimeMs &&
        existing.mimeType === mimeType &&
        existing.filename === filename
      ) {
        continue;
      }
      const sha256 = await computeFileSha256(absPath);
      db.update(bookEbooks)
        .set({
          folderId,
          relativePath: relPath,
          filename,
          mimeType,
          sizeBytes,
          mtimeMs,
          sha256,
          source: existing.source === 'upload' ? 'upload' : 'scan',
          updatedAt: nowIso,
        })
        .where(eq(bookEbooks.id, existing.id))
        .run();
    } else {
      unmatchedDiscovered.push({
        absPath,
        relPath,
        mtimeMs,
        sizeBytes,
        filename,
        mimeType,
      });
    }
  }

  // Pass 2: Match moved/renamed library ebooks by SHA-256 (then filename) against remaining unclaimed rows
  // so `book_ebooks.id` (and FK-linked `reading_progress` & `book_ebook_alignments`) survive folder/file moves!
  const remainingUnclaimed = existingLibraryRows.filter((row) => !claimedLibraryIds.has(row.id));
  for (const item of unmatchedDiscovered) {
    const sha256 = await computeFileSha256(item.absPath);
    let movedRowIdx = remainingUnclaimed.findIndex((r) => r.sha256 === sha256);
    if (movedRowIdx === -1) {
      movedRowIdx = remainingUnclaimed.findIndex(
        (r) => r.filename.toLowerCase() === item.filename.toLowerCase()
      );
    }
    if (movedRowIdx !== -1) {
      const movedRow = remainingUnclaimed.splice(movedRowIdx, 1)[0]!;
      claimedLibraryIds.add(movedRow.id);
      db.update(bookEbooks)
        .set({
          folderId,
          relativePath: item.relPath,
          filename: item.filename,
          mimeType: item.mimeType,
          sizeBytes: item.sizeBytes,
          mtimeMs: item.mtimeMs,
          sha256,
          source: movedRow.source === 'upload' ? 'upload' : 'scan',
          updatedAt: nowIso,
        })
        .where(eq(bookEbooks.id, movedRow.id))
        .run();
    } else {
      db.insert(bookEbooks)
        .values({
          id: generateId(),
          bookId,
          label: null,
          isPrimary: false,
          storageKind: 'library',
          folderId,
          relativePath: item.relPath,
          filename: item.filename,
          mimeType: item.mimeType,
          sizeBytes: item.sizeBytes,
          mtimeMs: item.mtimeMs,
          sha256,
          source: 'scan',
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .run();
    }
  }

  // Pass 3: Prune stale library rows whose files disappeared from disk (leave managed rows untouched)
  for (const staleRow of remainingUnclaimed) {
    db.delete(bookEbooks).where(eq(bookEbooks.id, staleRow.id)).run();
  }

  ensurePrimaryEbook(db, bookId, bookTitle, bookRelPath);

  const finalRows = listBookEbooks(db, bookId);
  if (config?.ebooksDir && touchedDirs.size > 0) {
    for (const dirAbs of touchedDirs) {
      syncScannedBookAlignmentSidecar(db, config, bookId, dirAbs, finalRows);
    }
  }

  return finalRows;
}

/**
 * Imports a sidecar `alignment.json` sitting inside a book's folder into
 * `DATA_DIR/ebooks/<bookId>/` and `book_ebook_alignments` when its `ebookSha256`
 * matches one of the book's current EPUBs and no ready alignment exists for it yet.
 */
export function syncScannedBookAlignmentSidecar(
  db: AppDatabase,
  config: Pick<AppConfig, 'ebooksDir'> | undefined,
  bookId: string,
  bookDirAbs: string,
  ebooksForBook?: readonly BookEbookRow[]
): boolean {
  if (!config?.ebooksDir) return false;
  const sidecarAbs = join(bookDirAbs, ALIGNMENT_SIDECAR_FILENAME);
  if (!existsSync(sidecarAbs)) return false;

  try {
    const st = statSync(sidecarAbs);
    if (!st.isFile() || st.size < 20 || st.size > MAX_ALIGNMENT_SIDECAR_BYTES) return false;

    const raw = readFileSync(sidecarAbs, 'utf8');
    const parsed = JSON.parse(raw) as {
      version?: number;
      ebookSha256?: string;
      matchedRatio?: number;
      cues?: unknown[];
    };
    if (
      parsed?.version !== 1 ||
      typeof parsed.ebookSha256 !== 'string' ||
      !parsed.ebookSha256 ||
      !Array.isArray(parsed.cues) ||
      parsed.cues.length === 0
    ) {
      return false;
    }

    const candidates = ebooksForBook ?? listBookEbooks(db, bookId);
    const matchingEbook = candidates.find(
      (eb) =>
        eb.sha256 === parsed.ebookSha256 &&
        isEpubFormat({ filename: eb.filename, mimeType: eb.mimeType })
    );
    if (!matchingEbook) return false;

    const existingReady = db
      .select()
      .from(bookEbookAlignments)
      .where(
        and(
          eq(bookEbookAlignments.ebookId, matchingEbook.id),
          eq(bookEbookAlignments.status, 'ready')
        )
      )
      .all()
      .find((row) => row.ebookSha256 === matchingEbook.sha256);
    if (existingReady) return false;

    const primaryVersion = db
      .select({ id: bookVersions.id })
      .from(bookVersions)
      .where(and(eq(bookVersions.bookId, bookId), eq(bookVersions.isPrimary, true)))
      .get();
    const versionId = primaryVersion?.id ?? 'primary';
    const safeEbookId = matchingEbook.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
    const safeVer = versionId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'primary';
    const relPath = `${bookId}/alignment-${safeEbookId}-${safeVer}.json`;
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
        ebookId: matchingEbook.id,
        versionId,
        ebookSha256: matchingEbook.sha256,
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
        target: [bookEbookAlignments.ebookId, bookEbookAlignments.versionId],
        set: {
          ebookSha256: matchingEbook.sha256,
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
    return results.sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
}
