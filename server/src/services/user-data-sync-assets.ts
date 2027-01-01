import { randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { and, desc, eq } from 'drizzle-orm';
import { authors, bookEbookAlignments, books } from '../db/schema';
import { getBookHistoryEnabled, getWriteSidecarCover } from '../lib/app-settings';
import { archiveBookCover } from '../lib/cover-history';
import { extractCoverPaletteJsonFromFile } from '../lib/cover-palette';
import { invalidateCoverThumbnail } from '../lib/cover-thumbs';
import {
  EBOOK_MIME_TYPE,
  listBookEbooks,
  MAX_EBOOK_BYTES,
  resolveBookEbookAbsPath,
  saveBookEbookBytesAsync,
} from '../lib/ebook-files';
import { validateEbookBuffer } from '../lib/ebook-formats';
import { imageExtFromMime, inspectImageBytes, inspectImageFile } from '../lib/image-info';
import { resolveCoverPath } from '../lib/path-safety';
import { toCoverHashToken } from '../lib/serializers';
import { writeSidecarCoverAsync } from '../lib/sidecar';
import { resolveAlignmentAbsPath } from './ebook-aligner';
import type { AppDependencies } from '../types';
import { getBookRootDir } from './libraries';
import { restoreArchivedReadingProgressForBook } from './progress-archive';

export const SYNC_MAX_IMAGE_BYTES = 15 * 1024 * 1024; // 15 MiB
export const SYNC_MAX_EBOOK_BYTES = MAX_EBOOK_BYTES;
export const SYNC_MAX_ALIGNMENT_BYTES = 50 * 1024 * 1024; // 50 MiB

export interface SyncAssetFileInfo {
  fullPath: string;
  hash: string;
  mime: string;
  mtimeMs: number;
}

export function inspectLocalBookCover(
  coversDir: string,
  coverPath: string | null | undefined,
  knownHash: string | null | undefined,
  knownMime: string | null | undefined
): SyncAssetFileInfo | null {
  const fullPath = resolveCoverPath(coversDir, coverPath);
  if (!fullPath || !existsSync(fullPath)) return null;

  let mtimeMs = 0;
  try {
    const st = statSync(fullPath);
    if (!st.isFile() || st.size <= 0) return null;
    mtimeMs = Math.round(st.mtimeMs);
  } catch {
    return null;
  }

  let hash = knownHash ?? null;
  let mime = knownMime ?? null;
  if (!hash || !mime) {
    const meta = inspectImageFile(fullPath);
    if (!meta) return null;
    hash = hash ?? toCoverHashToken(meta.sha256);
    mime = mime ?? meta.mimeType ?? 'image/jpeg';
  }
  if (!hash) return null;

  return {
    fullPath,
    hash,
    mime: mime || 'image/jpeg',
    mtimeMs,
  };
}

export function inspectLocalAuthorImage(
  coversDir: string,
  imagePath: string | null | undefined,
  knownHash?: string | null
): SyncAssetFileInfo | null {
  const fullPath = resolveCoverPath(coversDir, imagePath);
  if (!fullPath || !existsSync(fullPath)) return null;

  let mtimeMs = 0;
  try {
    const st = statSync(fullPath);
    if (!st.isFile() || st.size <= 0) return null;
    mtimeMs = Math.round(st.mtimeMs);
  } catch {
    return null;
  }

  if (knownHash) {
    return {
      fullPath,
      hash: knownHash,
      mime: 'image/jpeg',
      mtimeMs,
    };
  }

  const meta = inspectImageFile(fullPath);
  if (!meta) return null;
  const hash = toCoverHashToken(meta.sha256);
  if (!hash) return null;

  return {
    fullPath,
    hash,
    mime: meta.mimeType ?? 'image/jpeg',
    mtimeMs,
  };
}

async function inspectLocalBookCoverAsync(
  coversDir: string,
  coverPath: string | null | undefined,
  knownHash: string | null | undefined,
  knownMime: string | null | undefined
): Promise<SyncAssetFileInfo | null> {
  const fullPath = resolveCoverPath(coversDir, coverPath);
  if (!fullPath) return null;

  let mtimeMs = 0;
  try {
    const st = await stat(fullPath);
    if (!st.isFile() || st.size <= 0) return null;
    mtimeMs = Math.round(st.mtimeMs);
  } catch {
    return null;
  }

  let hash = knownHash ?? null;
  let mime = knownMime ?? null;
  if (!hash || !mime) {
    try {
      const buf = await readFile(fullPath);
      const meta = inspectImageBytes(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
      hash = hash ?? toCoverHashToken(meta.sha256);
      mime = mime ?? meta.mimeType ?? 'image/jpeg';
    } catch {
      return null;
    }
  }
  if (!hash) return null;

  return {
    fullPath,
    hash,
    mime: mime || 'image/jpeg',
    mtimeMs,
  };
}

async function inspectLocalAuthorImageAsync(
  coversDir: string,
  imagePath: string | null | undefined,
  knownHash?: string | null
): Promise<SyncAssetFileInfo | null> {
  const fullPath = resolveCoverPath(coversDir, imagePath);
  if (!fullPath) return null;

  let mtimeMs = 0;
  try {
    const st = await stat(fullPath);
    if (!st.isFile() || st.size <= 0) return null;
    mtimeMs = Math.round(st.mtimeMs);
  } catch {
    return null;
  }

  if (knownHash) {
    return {
      fullPath,
      hash: knownHash,
      mime: 'image/jpeg',
      mtimeMs,
    };
  }

  try {
    const buf = await readFile(fullPath);
    const meta = inspectImageBytes(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
    const hash = toCoverHashToken(meta.sha256);
    if (!hash) return null;
    return {
      fullPath,
      hash,
      mime: meta.mimeType ?? 'image/jpeg',
      mtimeMs,
    };
  } catch {
    return null;
  }
}

export async function preinspectSyncBookCovers(
  coversDir: string,
  entries: ReadonlyArray<{
    id: string;
    coverPath: string | null | undefined;
    coverHash: string | null | undefined;
    coverMime: string | null | undefined;
  }>,
  concurrency = 16
): Promise<Map<string, SyncAssetFileInfo | null>> {
  const result = new Map<string, SyncAssetFileInfo | null>();
  if (entries.length === 0) return result;
  let nextIdx = 0;
  const workerCount = Math.min(concurrency, entries.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIdx < entries.length) {
        const idx = nextIdx++;
        const entry = entries[idx]!;
        const info = await inspectLocalBookCoverAsync(
          coversDir,
          entry.coverPath,
          entry.coverHash,
          entry.coverMime
        );
        result.set(entry.id, info);
      }
    })
  );
  return result;
}

export async function preinspectSyncAuthorImages(
  coversDir: string,
  entries: ReadonlyArray<{
    id: string;
    imagePath: string | null | undefined;
    imageHash?: string | null | undefined;
  }>,
  concurrency = 16
): Promise<Map<string, SyncAssetFileInfo | null>> {
  const result = new Map<string, SyncAssetFileInfo | null>();
  if (entries.length === 0) return result;
  let nextIdx = 0;
  const workerCount = Math.min(concurrency, entries.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIdx < entries.length) {
        const idx = nextIdx++;
        const entry = entries[idx]!;
        const info = await inspectLocalAuthorImageAsync(
          coversDir,
          entry.imagePath,
          entry.imageHash
        );
        result.set(entry.id, info);
      }
    })
  );
  return result;
}

export function readSyncBookCoverBytes(
  deps: AppDependencies,
  bookId: string
): {
  bytes: Uint8Array;
  mime: string;
  mtimeMs: number;
  hash: string;
  coverUpdatedAt: string | null;
} | null {
  const row = deps.db
    .select({
      coverPath: books.coverPath,
      coverMime: books.coverMime,
      coverHash: books.coverHash,
      coverUpdatedAt: books.coverUpdatedAt,
    })
    .from(books)
    .where(eq(books.id, bookId))
    .get();
  if (!row?.coverPath) return null;

  const info = inspectLocalBookCover(
    deps.config.coversDir,
    row.coverPath,
    row.coverHash,
    row.coverMime
  );
  if (!info) return null;

  try {
    const buf = readFileSync(info.fullPath);
    if (buf.byteLength === 0 || buf.byteLength > SYNC_MAX_IMAGE_BYTES) return null;
    return {
      bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength),
      mime: info.mime,
      mtimeMs: info.mtimeMs,
      hash: info.hash,
      coverUpdatedAt: row.coverUpdatedAt ?? null,
    };
  } catch {
    return null;
  }
}

export function readSyncAuthorImageBytes(
  deps: AppDependencies,
  authorId: string
): { bytes: Uint8Array; mime: string; mtimeMs: number; hash: string } | null {
  const row = deps.db
    .select({ imagePath: authors.imagePath, imageHash: authors.imageHash })
    .from(authors)
    .where(eq(authors.id, authorId))
    .get();
  if (!row?.imagePath) return null;

  const info = inspectLocalAuthorImage(deps.config.coversDir, row.imagePath, row.imageHash);
  if (!info) return null;

  try {
    const buf = readFileSync(info.fullPath);
    if (buf.byteLength === 0 || buf.byteLength > SYNC_MAX_IMAGE_BYTES) return null;
    return {
      bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength),
      mime: info.mime,
      mtimeMs: info.mtimeMs,
      hash: info.hash,
    };
  } catch {
    return null;
  }
}

export async function writeSyncBookCoverBytes(
  deps: AppDependencies,
  bookId: string,
  bytes: Uint8Array,
  options?: { mtimeMs?: number | null; mime?: string | null; coverUpdatedAt?: string | null }
): Promise<{ coverHash: string; coverMime: string } | null> {
  if (bytes.byteLength === 0 || bytes.byteLength > SYNC_MAX_IMAGE_BYTES) {
    return null;
  }
  const existing = deps.db.select().from(books).where(eq(books.id, bookId)).get();
  if (!existing) return null;

  const meta = inspectImageBytes(bytes);
  const coverHash = toCoverHashToken(meta.sha256);
  if (!coverHash || !meta.mimeType || !meta.format) return null;
  const coverMime = meta.mimeType;

  const historyEnabled = getBookHistoryEnabled(deps.db);
  if (historyEnabled && existing.coverPath) {
    archiveBookCover(deps.config.coversDir, bookId, existing.coverPath, existing.coverHash);
  }

  const relPath = `${bookId}.jpg`;
  const fullPath = resolveCoverPath(deps.config.coversDir, relPath);
  if (!fullPath) return null;

  mkdirSync(dirname(fullPath), { recursive: true });
  const tmpPath = `${fullPath}.sync-tmp-${process.pid}-${Date.now()}-${randomUUID()}`;
  try {
    writeFileSync(tmpPath, bytes);
    renameSync(tmpPath, fullPath);
  } catch (err) {
    rmSync(tmpPath, { force: true });
    throw err;
  }
  if (existing.coverPath && existing.coverPath !== relPath) {
    const oldCoverAbs = resolveCoverPath(deps.config.coversDir, existing.coverPath);
    if (oldCoverAbs && oldCoverAbs !== fullPath) {
      rmSync(oldCoverAbs, { force: true });
    }
  }
  if (options?.mtimeMs && Number.isFinite(options.mtimeMs) && options.mtimeMs > 0) {
    try {
      const mtimeDate = new Date(options.mtimeMs);
      utimesSync(fullPath, mtimeDate, mtimeDate);
    } catch {
      // Best-effort mtime preservation
    }
  }

  const sidecarExt = imageExtFromMime(coverMime) ?? '.jpg';
  if (existing.missingAt === null && existing.trashedAt === null && getWriteSidecarCover(deps.db)) {
    const bookRootDir = getBookRootDir(deps.db, deps.config, existing);
    const writtenSidecarCover = await writeSidecarCoverAsync(
      bookRootDir,
      existing.relativePath,
      sidecarExt,
      bytes
    );
    if (
      writtenSidecarCover &&
      options?.mtimeMs &&
      Number.isFinite(options.mtimeMs) &&
      options.mtimeMs > 0
    ) {
      try {
        const mtimeDate = new Date(options.mtimeMs);
        utimesSync(writtenSidecarCover, mtimeDate, mtimeDate);
      } catch {
        // Best-effort mtime preservation
      }
    }
  }

  const paletteJson = await extractCoverPaletteJsonFromFile(fullPath).catch(() => null);
  if (historyEnabled) {
    archiveBookCover(deps.config.coversDir, bookId, relPath, coverHash);
  }

  // Preserve exact source coverUpdatedAt semantics (null stays null for uncurated covers)
  // and never rewind books.updatedAt backward.
  const nextCoverUpdatedAt =
    options?.coverUpdatedAt !== undefined ? options.coverUpdatedAt : existing.coverUpdatedAt;
  const candidateUpdatedMs = Math.max(
    Date.parse(existing.updatedAt) || 0,
    nextCoverUpdatedAt ? Date.parse(nextCoverUpdatedAt) || 0 : 0
  );
  const nextUpdatedAt =
    candidateUpdatedMs > 0 ? new Date(candidateUpdatedMs).toISOString() : existing.updatedAt;

  deps.db
    .update(books)
    .set({
      coverPath: relPath,
      coverMime,
      coverHash,
      coverPaletteJson: paletteJson,
      coverUpdatedAt: nextCoverUpdatedAt,
      updatedAt: nextUpdatedAt,
    })
    .where(eq(books.id, bookId))
    .run();

  invalidateCoverThumbnail(deps.config.coversDir, bookId);
  deps.events.emitLibraryUpdated('cover_updated', bookId);
  return { coverHash, coverMime };
}

export function writeSyncAuthorImageBytes(
  deps: AppDependencies,
  authorId: string,
  bytes: Uint8Array,
  options?: { mtimeMs?: number | null }
): { imageHash: string } | null {
  if (bytes.byteLength === 0 || bytes.byteLength > SYNC_MAX_IMAGE_BYTES) {
    return null;
  }
  const existing = deps.db
    .select({ id: authors.id })
    .from(authors)
    .where(eq(authors.id, authorId))
    .get();
  if (!existing) return null;

  const meta = inspectImageBytes(bytes);
  const imageHash = toCoverHashToken(meta.sha256);
  if (!imageHash || !meta.mimeType || !meta.format) return null;

  const relPath = `authors/${authorId}.jpg`;
  const fullPath = resolveCoverPath(deps.config.coversDir, relPath);
  if (!fullPath) return null;

  mkdirSync(dirname(fullPath), { recursive: true });
  const tmpPath = `${fullPath}.sync-tmp-${process.pid}-${Date.now()}-${randomUUID()}`;
  try {
    writeFileSync(tmpPath, bytes);
    renameSync(tmpPath, fullPath);
  } catch (err) {
    rmSync(tmpPath, { force: true });
    throw err;
  }
  if (options?.mtimeMs && Number.isFinite(options.mtimeMs) && options.mtimeMs > 0) {
    try {
      const mtimeDate = new Date(options.mtimeMs);
      utimesSync(fullPath, mtimeDate, mtimeDate);
    } catch {
      // Best-effort mtime preservation
    }
  }

  // Do NOT bump authors.updatedAt here — updatedAt governs author bio LWW, so bumping it
  // during Pull would cause Phase 2 (Push) to clobber a newer remote bio.
  deps.db
    .update(authors)
    .set({
      imagePath: relPath,
      imageHash,
    })
    .where(eq(authors.id, authorId))
    .run();

  invalidateCoverThumbnail(deps.config.coversDir, `author-${authorId}`);
  deps.events.emitLibraryUpdated('book_updated');
  return { imageHash };
}

export async function readSyncBookEbookBytes(
  deps: AppDependencies,
  bookId: string,
  selector?: { ebookId?: string | null; sha256?: string | null }
): Promise<{
  ebookId: string;
  bytes: Buffer;
  sha256: string;
  filename: string;
  label: string | null;
  isPrimary: boolean;
  mime: string;
  updatedAt: string;
} | null> {
  const book = deps.db.select().from(books).where(eq(books.id, bookId)).get();
  if (!book || book.trashedAt) return null;
  const allEbooks = listBookEbooks(deps.db, bookId);
  const ebook =
    (selector?.ebookId ? allEbooks.find((e) => e.id === selector.ebookId) : undefined) ??
    (selector?.sha256 ? allEbooks.find((e) => e.sha256 === selector.sha256) : undefined) ??
    (!selector?.ebookId && !selector?.sha256 ? allEbooks[0] : undefined) ??
    null;
  if (!ebook) return null;
  const absPath = resolveBookEbookAbsPath(deps.db, deps.config, book, ebook);
  if (!absPath || !existsSync(absPath)) return null;
  try {
    const st = await stat(absPath);
    if (!st.isFile() || st.size <= 0 || st.size > SYNC_MAX_EBOOK_BYTES) return null;
    const bytes = await readFile(absPath);
    return {
      ebookId: ebook.id,
      bytes,
      sha256: ebook.sha256,
      filename: ebook.filename,
      label: ebook.label ?? null,
      isPrimary: Boolean(ebook.isPrimary),
      mime: ebook.mimeType || EBOOK_MIME_TYPE,
      updatedAt: ebook.updatedAt,
    };
  } catch {
    return null;
  }
}

export async function writeSyncBookEbookBytes(
  deps: AppDependencies,
  bookId: string,
  bytes: Uint8Array,
  options?: { filename?: string | null; label?: string | null; isPrimary?: boolean }
): Promise<{ ebookId: string; sha256: string; filename: string } | null> {
  if (bytes.byteLength === 0 || bytes.byteLength > SYNC_MAX_EBOOK_BYTES) return null;
  const valid = validateEbookBuffer(bytes, options?.filename ?? undefined);
  if (!valid.ok) return null;
  const book = deps.db.select().from(books).where(eq(books.id, bookId)).get();
  if (!book || book.trashedAt) return null;
  const saved = await saveBookEbookBytesAsync(
    deps.db,
    deps.config,
    book,
    bytes,
    options?.filename ?? `${book.title || 'book'}${valid.extension}`,
    {
      source: 'sync',
      label: options?.label,
      isPrimary: options?.isPrimary,
    }
  );
  // Restore any reading progress staged during Phase 1 before this managed ebook arrived
  restoreArchivedReadingProgressForBook(deps.db, {
    id: book.id,
    asin: book.asin,
    isbn: book.isbn,
    title: book.title,
    author: book.author,
    relativePath: book.relativePath,
  });
  deps.events.emitLibraryUpdated('book_updated');
  return { ebookId: saved.ebook.id, sha256: saved.ebook.sha256, filename: saved.ebook.filename };
}

export async function readSyncBookAlignmentBytes(
  deps: AppDependencies,
  bookId: string,
  selector?: { ebookSha256?: string | null; versionId?: string | null }
): Promise<{
  bytes: Buffer;
  ebookSha256: string;
  versionId: string;
  cueCount: number;
  matchedRatio: number;
  whisperModel: string | null;
  durationMs: number | null;
  updatedAt: string;
} | null> {
  const conditions = [
    eq(bookEbookAlignments.bookId, bookId),
    eq(bookEbookAlignments.status, 'ready'),
  ];
  if (selector?.ebookSha256) {
    conditions.push(eq(bookEbookAlignments.ebookSha256, selector.ebookSha256));
  }
  if (selector?.versionId) {
    conditions.push(eq(bookEbookAlignments.versionId, selector.versionId));
  }
  const row = deps.db
    .select()
    .from(bookEbookAlignments)
    .where(and(...conditions))
    .orderBy(desc(bookEbookAlignments.updatedAt))
    .limit(1)
    .get();
  if (!row) return null;
  const absPath = resolveAlignmentAbsPath(deps.config, row.alignmentPath);
  if (!absPath || !existsSync(absPath)) return null;
  try {
    const st = await stat(absPath);
    if (!st.isFile() || st.size <= 0 || st.size > SYNC_MAX_ALIGNMENT_BYTES) return null;
    const bytes = await readFile(absPath);
    return {
      bytes,
      ebookSha256: row.ebookSha256,
      versionId: row.versionId,
      cueCount: row.cueCount,
      matchedRatio: row.matchedRatio,
      whisperModel: row.whisperModel,
      durationMs: row.durationMs,
      updatedAt: row.updatedAt,
    };
  } catch {
    return null;
  }
}

export async function writeSyncBookAlignmentBytes(
  deps: AppDependencies,
  bookId: string,
  bytes: Uint8Array,
  meta: {
    ebookSha256?: string | null;
    versionId?: string | null;
    whisperModel?: string | null;
    durationMs?: number | null;
    updatedAt?: string | null;
  } = {}
): Promise<{ cueCount: number; matchedRatio: number } | null> {
  if (bytes.byteLength === 0 || bytes.byteLength > SYNC_MAX_ALIGNMENT_BYTES) return null;
  const book = deps.db.select().from(books).where(eq(books.id, bookId)).get();
  if (!book || book.trashedAt) return null;
  const allEbooks = listBookEbooks(deps.db, bookId);
  const ebook = meta.ebookSha256
    ? (allEbooks.find((e) => e.sha256 === meta.ebookSha256) ?? null)
    : (allEbooks[0] ?? null);
  if (!ebook) return null;

  let parsed: { cues?: unknown[]; matchedRatio?: number; whisperModel?: string };
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes)) as typeof parsed;
  } catch {
    return null;
  }
  if (!parsed || !Array.isArray(parsed.cues)) return null;

  const versionId = meta.versionId?.trim() || 'primary';
  const safeEbookId = ebook.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
  const safeVer = versionId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'primary';
  const relPath = `${bookId}/alignment-${safeEbookId}-${safeVer}.json`;
  const absPath = resolveAlignmentAbsPath(deps.config, relPath);
  if (!absPath) return null;

  await mkdir(dirname(absPath), { recursive: true });
  const tmpPath = `${absPath}.sync-tmp-${process.pid}-${Date.now()}-${randomUUID()}`;
  try {
    await writeFile(tmpPath, bytes);
    await rename(tmpPath, absPath);
  } catch (err) {
    await rm(tmpPath, { force: true }).catch(() => {});
    throw err;
  }

  const nowIso = meta.updatedAt || new Date().toISOString();
  const cueCount = parsed.cues.length;
  const matchedRatio =
    typeof parsed.matchedRatio === 'number' && Number.isFinite(parsed.matchedRatio)
      ? Math.max(0, Math.min(1, parsed.matchedRatio))
      : 0;
  const whisperModel = meta.whisperModel ?? parsed.whisperModel ?? null;
  const durationMs =
    typeof meta.durationMs === 'number' && Number.isFinite(meta.durationMs)
      ? Math.max(0, Math.round(meta.durationMs))
      : null;

  deps.db
    .insert(bookEbookAlignments)
    .values({
      bookId,
      ebookId: ebook.id,
      versionId,
      ebookSha256: ebook.sha256,
      alignmentPath: relPath,
      cueCount,
      matchedRatio,
      whisperModel,
      durationMs,
      status: 'ready',
      error: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    })
    .onConflictDoUpdate({
      target: [bookEbookAlignments.ebookId, bookEbookAlignments.versionId],
      set: {
        bookId,
        ebookSha256: ebook.sha256,
        alignmentPath: relPath,
        cueCount,
        matchedRatio,
        whisperModel,
        durationMs,
        status: 'ready',
        error: null,
        updatedAt: nowIso,
      },
    })
    .run();

  deps.events.emitLibraryUpdated('book_updated');
  return { cueCount, matchedRatio };
}
