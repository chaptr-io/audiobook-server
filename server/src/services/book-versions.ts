import { existsSync, mkdirSync, readdirSync, rmdirSync, rmSync } from 'node:fs';
import { basename, dirname, extname, posix, relative, resolve, sep } from 'node:path';
import { and, asc, desc, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import type { AppDatabase } from '../db';
import {
  bookmarks,
  books,
  bookVersions,
  chapters,
  libraryFolders,
  playbackPositionHistory,
  progress,
  tracks,
} from '../db/schema';
import { getRecycleBinRetentionDays } from '../lib/app-settings';
import { generateId } from '../lib/crypto';
import { UserFacingError } from '../lib/error-response';
import {
  isRealPathInsideAnyRoot,
  isStrictlyInsideRoot,
  resolvePathInsideRoot,
} from '../lib/path-safety';
import { isStandaloneFileBook } from '../lib/series-folder';
import {
  resolveSidecarCoverPath,
  resolveSidecarCuePath,
  resolveSidecarMetadataPath,
  SIDECAR_COVER_EXTENSIONS,
} from '../lib/sidecar';
import { recordActivity } from './activity-log';
import { type BookHistoryActor, recordBookHistory } from './book-history';
import { RECYCLE_BIN_DIR_NAME } from './recycle-bin/types';

function isSafeAlternateVersionDir(libraryRoot: string, dirAbs: string): boolean {
  if (
    !isStrictlyInsideRoot(libraryRoot, dirAbs) ||
    !isRealPathInsideAnyRoot([libraryRoot], dirAbs)
  ) {
    return false;
  }
  const relPosix = toPosixRel(libraryRoot, dirAbs);
  const segments = relPosix.split('/');
  const idx = segments.indexOf(VERSIONS_DIR_NAME);
  return idx >= 0 && idx < segments.length - 1;
}

function isSafeRecycleBinVersionDir(libraryRoot: string, dirAbs: string): boolean {
  const recycleRoot = resolve(libraryRoot, RECYCLE_BIN_DIR_NAME);
  return (
    isStrictlyInsideRoot(recycleRoot, dirAbs) && isRealPathInsideAnyRoot([recycleRoot], dirAbs)
  );
}

export const VERSIONS_DIR_NAME = '.versions';

export interface BookVersionSummary {
  id: string;
  bookId: string;
  label: string;
  format: string;
  codec: string | null;
  bitrate: number | null;
  mono: boolean;
  isPrimary: boolean;
  storageSubdir: string | null;
  trackCount: number;
  totalSizeBytes: number;
  durationSec: number;
  sourceVersionId: string | null;
  createdFrom: 'scan' | 'convert' | 'restore';
  trashedAt: string | null;
  trashedRecycleDir: string | null;
  trashedByUserId: string | null;
  createdAt: string;
  updatedAt: string;
  expiresAt?: string | null;
}

function computeVersionExpiresAt(trashedAt: string | null, retentionDays: number): string | null {
  if (retentionDays <= 0 || !trashedAt) return null;
  const trashedMs = Date.parse(trashedAt);
  if (!Number.isFinite(trashedMs)) return null;
  return new Date(trashedMs + retentionDays * 24 * 60 * 60 * 1000).toISOString();
}

function cleanupEmptyRecycleBinDir(folderFullPath: string): void {
  const binDir = resolve(folderFullPath, RECYCLE_BIN_DIR_NAME);
  try {
    if (existsSync(binDir) && readdirSync(binDir).length === 0) {
      rmdirSync(binDir);
    }
  } catch {
    // ignore cleanup failure
  }
}

export function toPosixRel(rootDir: string, absPath: string): string {
  const rel = relative(rootDir, absPath);
  return sep === '/' ? rel : rel.split(sep).join(posix.sep);
}

function resolveBookDirRel(
  folderFullPath: string,
  book: { relativePath: string }
): { bookDirRel: string; isStandalone: boolean } {
  const normalizedRel = book.relativePath.replace(/\\/g, '/');
  const absBookPath = resolvePathInsideRoot(folderFullPath, normalizedRel) ?? undefined;
  const isStandalone = isStandaloneFileBook(normalizedRel, { absBookPath });
  const bookDirRel = isStandalone ? posix.dirname(normalizedRel) : normalizedRel;
  return { bookDirRel, isStandalone };
}

/**
 * Computes the directory where an alternate version's files live on disk.
 * - Folder-based books: `<libraryFolder>/<bookRelPath>/.versions/<versionId>`
 * - Root-level single-file books: `<libraryFolder>/.versions/<bookId>/<versionId>`
 */
export function getAlternateVersionDir(
  folderFullPath: string,
  book: { id: string; relativePath: string; isSingleFile?: boolean },
  versionId: string
): { absDir: string; relDir: string } {
  const { bookDirRel } = resolveBookDirRel(folderFullPath, book);
  const isRootLevel = !bookDirRel || bookDirRel === '.';
  const relDir = isRootLevel
    ? posix.join(VERSIONS_DIR_NAME, book.id, versionId)
    : posix.join(bookDirRel, VERSIONS_DIR_NAME, versionId);
  const absDir = resolvePathInsideRoot(folderFullPath, relDir);
  if (!absDir) {
    throw new Error(`Invalid alternate version path: ${relDir}`);
  }
  return { absDir, relDir };
}

/**
 * Computes the directory where the Primary version's files live on disk.
 */
export function getPrimaryBookDir(
  folderFullPath: string,
  book: { relativePath: string; isSingleFile?: boolean }
): { absDir: string; relDir: string; isStandalone: boolean } {
  const { bookDirRel, isStandalone } = resolveBookDirRel(folderFullPath, book);
  const relDir = !bookDirRel || bookDirRel === '.' ? '' : bookDirRel;
  const absDir = relDir ? resolvePathInsideRoot(folderFullPath, relDir) : folderFullPath;
  if (!absDir) {
    throw new Error(`Invalid primary book directory: ${relDir}`);
  }
  return { absDir, relDir, isStandalone };
}

import { moveFileSafe } from '../lib/file-transfer';
export { moveFileSafe };

export function inferVersionFormat(filenames: string[]): string {
  const exts = new Set(
    filenames.map((f) => extname(f).replace(/^\./, '').toLowerCase()).filter((e) => e.length > 0)
  );
  if (exts.size === 0) return 'audio';
  if (exts.size === 1) return [...exts][0]!;
  return 'mixed';
}

export function formatVersionLabel(opts: {
  format: string;
  bitrate?: number | string | null;
  mono?: boolean;
  isOriginal?: boolean;
}): string {
  const fmtUpper = opts.format.toUpperCase();
  if (opts.isOriginal) {
    return `Original (${fmtUpper})`;
  }
  const parts = [fmtUpper];
  if (opts.bitrate) {
    const br =
      typeof opts.bitrate === 'number'
        ? `${Math.round(opts.bitrate / 1000)}k`
        : opts.bitrate === 'auto'
          ? 'Auto'
          : opts.bitrate;
    parts.push(br);
  }
  if (opts.mono) {
    parts.push('Mono');
  }
  return parts.join(' · ');
}

/**
 * Attaches any unlinked (`versionId IS NULL`) active tracks on a book to its
 * existing Primary `book_versions` row and refreshes the Primary version's
 * format/codec/bitrate/trackCount/totalSizeBytes/durationSec stats.
 * Returns the Primary version ID if one exists, or null otherwise.
 */
export function syncPrimaryVersionForBook(db: AppDatabase, bookId: string): string | null {
  const existingPrimary = db
    .select()
    .from(bookVersions)
    .where(
      and(
        eq(bookVersions.bookId, bookId),
        eq(bookVersions.isPrimary, true),
        isNull(bookVersions.trashedAt)
      )
    )
    .get();
  if (!existingPrimary) return null;

  const now = new Date().toISOString();
  const unlinkedTrack = db
    .select({ id: tracks.id })
    .from(tracks)
    .where(and(eq(tracks.bookId, bookId), isNull(tracks.versionId), isNull(tracks.missingAt)))
    .limit(1)
    .get();
  if (unlinkedTrack) {
    db.update(tracks)
      .set({ versionId: existingPrimary.id })
      .where(and(eq(tracks.bookId, bookId), isNull(tracks.versionId), isNull(tracks.missingAt)))
      .run();
  }

  const primaryTracks = db
    .select()
    .from(tracks)
    .where(
      and(
        eq(tracks.bookId, bookId),
        eq(tracks.versionId, existingPrimary.id),
        isNull(tracks.missingAt)
      )
    )
    .orderBy(asc(tracks.trackIndex))
    .all();

  if (primaryTracks.length === 0) return existingPrimary.id;

  const format = inferVersionFormat(primaryTracks.map((t) => t.filename));
  const totalSizeBytes = primaryTracks.reduce((sum, t) => sum + t.sizeBytes, 0);
  const durationSec = primaryTracks.reduce((sum, t) => sum + t.durationSec, 0);
  const first = primaryTracks[0]!;
  const nextCodec = first.codec ?? null;
  const nextBitrate = first.bitrate ?? null;
  const nextLabel =
    existingPrimary.createdFrom === 'scan'
      ? formatVersionLabel({ format, isOriginal: true })
      : existingPrimary.label;

  const statsChanged =
    existingPrimary.format !== format ||
    existingPrimary.codec !== nextCodec ||
    existingPrimary.bitrate !== nextBitrate ||
    existingPrimary.trackCount !== primaryTracks.length ||
    existingPrimary.totalSizeBytes !== totalSizeBytes ||
    existingPrimary.durationSec !== durationSec ||
    existingPrimary.label !== nextLabel;

  if (statsChanged) {
    db.update(bookVersions)
      .set({
        label: nextLabel,
        format,
        codec: nextCodec,
        bitrate: nextBitrate,
        trackCount: primaryTracks.length,
        totalSizeBytes,
        durationSec,
        updatedAt: now,
      })
      .where(eq(bookVersions.id, existingPrimary.id))
      .run();
  }

  return existingPrimary.id;
}

/**
 * Ensures a book has a Primary `book_versions` row and that any unlinked tracks
 * are attached to it. Returns the Primary version ID (or null if the book has no tracks).
 */
export function ensurePrimaryVersionForBook(db: AppDatabase, bookId: string): string | null {
  const existingPrimary = db
    .select()
    .from(bookVersions)
    .where(
      and(
        eq(bookVersions.bookId, bookId),
        eq(bookVersions.isPrimary, true),
        isNull(bookVersions.trashedAt)
      )
    )
    .get();

  if (existingPrimary) {
    // Only acquire a write lock when unlinked tracks actually exist (avoids write-on-read on GET /books/:id)
    const unlinkedTrack = db
      .select({ id: tracks.id })
      .from(tracks)
      .where(and(eq(tracks.bookId, bookId), isNull(tracks.versionId)))
      .limit(1)
      .get();
    if (unlinkedTrack) {
      db.update(tracks)
        .set({ versionId: existingPrimary.id })
        .where(and(eq(tracks.bookId, bookId), isNull(tracks.versionId)))
        .run();
      syncPrimaryVersionForBook(db, bookId);
    }
    return existingPrimary.id;
  }

  const bookTracks = db
    .select()
    .from(tracks)
    .where(and(eq(tracks.bookId, bookId), isNull(tracks.missingAt)))
    .orderBy(asc(tracks.trackIndex))
    .all();

  if (bookTracks.length === 0) return null;

  const now = new Date().toISOString();
  const versionId = generateId();
  const format = inferVersionFormat(bookTracks.map((t) => t.filename));
  const totalSizeBytes = bookTracks.reduce((sum, t) => sum + t.sizeBytes, 0);
  const durationSec = bookTracks.reduce((sum, t) => sum + t.durationSec, 0);
  const first = bookTracks[0]!;

  db.transaction((tx) => {
    tx.insert(bookVersions)
      .values({
        id: versionId,
        bookId,
        label: formatVersionLabel({ format, isOriginal: true }),
        format,
        codec: first.codec ?? null,
        bitrate: first.bitrate ?? null,
        mono: false,
        isPrimary: true,
        storageSubdir: null,
        trackCount: bookTracks.length,
        totalSizeBytes,
        durationSec,
        sourceVersionId: null,
        createdFrom: 'scan',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    tx.update(tracks)
      .set({ versionId })
      .where(and(eq(tracks.bookId, bookId), isNull(tracks.versionId)))
      .run();
  });

  return versionId;
}

/**
 * Returns the set of all non-primary (alternate or trashed) version IDs so the
 * library scanner never marks their tracks as missing during a normal scan.
 */
export function getNonPrimaryVersionIds(db: AppDatabase, bookId?: string): Set<string> {
  const rows = bookId
    ? db
        .select({ id: bookVersions.id })
        .from(bookVersions)
        .where(and(eq(bookVersions.bookId, bookId), eq(bookVersions.isPrimary, false)))
        .all()
    : db
        .select({ id: bookVersions.id })
        .from(bookVersions)
        .where(eq(bookVersions.isPrimary, false))
        .all();
  return new Set(rows.map((r) => r.id));
}

export function listBookVersions(
  db: AppDatabase,
  bookId: string,
  options?: { includeTrashed?: boolean }
): BookVersionSummary[] {
  ensurePrimaryVersionForBook(db, bookId);

  const conditions = [eq(bookVersions.bookId, bookId)];
  if (!options?.includeTrashed) {
    conditions.push(isNull(bookVersions.trashedAt));
  }

  const rows = db
    .select()
    .from(bookVersions)
    .where(and(...conditions))
    .orderBy(desc(bookVersions.isPrimary), desc(bookVersions.createdAt))
    .all() as BookVersionSummary[];

  if (!options?.includeTrashed) {
    return rows;
  }

  const retentionDays = getRecycleBinRetentionDays(db);
  return rows.map((row) => ({
    ...row,
    expiresAt: row.trashedAt ? computeVersionExpiresAt(row.trashedAt, retentionDays) : null,
  }));
}

export function pickBookVersion(
  versions: readonly BookVersionSummary[],
  options?: { requestedVersionId?: string | null; userPreferredVersionId?: string | null }
): BookVersionSummary | null {
  const activeVersions = versions.filter((v) => v.trashedAt === null);
  if (activeVersions.length === 0) return null;

  if (options?.requestedVersionId) {
    const match = activeVersions.find((v) => v.id === options.requestedVersionId);
    if (match) return match;
  }

  if (options?.userPreferredVersionId) {
    const match = activeVersions.find((v) => v.id === options.userPreferredVersionId);
    if (match) return match;
  }

  return activeVersions.find((v) => v.isPrimary) ?? activeVersions[0]!;
}

/**
 * Resolves which version to serve for a book given an optional explicit `requestedVersionId`
 * and optional user `preferredVersionId`, falling back to the book's Primary version.
 */
export function resolveBookVersion(
  db: AppDatabase,
  bookId: string,
  options?: { requestedVersionId?: string | null; userPreferredVersionId?: string | null }
): BookVersionSummary | null {
  const activeVersions = listBookVersions(db, bookId, { includeTrashed: false });
  return pickBookVersion(activeVersions, options);
}

/**
 * Maps an overall book timestamp (`overallSec`) into the corresponding `{ trackId, positionSec }`
 * for a given `versionId`.
 */
export function mapOverallPositionToVersion(
  db: AppDatabase,
  versionId: string,
  overallSec: number
): { trackId: string | null; positionSec: number } {
  const versionTracks = db
    .select({
      id: tracks.id,
      durationSec: tracks.durationSec,
    })
    .from(tracks)
    .where(and(eq(tracks.versionId, versionId), isNull(tracks.missingAt)))
    .orderBy(asc(tracks.trackIndex))
    .all();

  if (versionTracks.length === 0) {
    return { trackId: null, positionSec: Math.max(0, overallSec) };
  }

  const clamped = Math.max(0, overallSec);
  let elapsed = 0;
  for (const t of versionTracks) {
    const dur = Math.max(0, t.durationSec);
    if (clamped < elapsed + dur || t === versionTracks[versionTracks.length - 1]) {
      return {
        trackId: t.id,
        positionSec: Math.min(dur > 0 ? dur : clamped - elapsed, Math.max(0, clamped - elapsed)),
      };
    }
    elapsed += dur;
  }

  const last = versionTracks[versionTracks.length - 1]!;
  return { trackId: last.id, positionSec: Math.max(0, last.durationSec) };
}

/**
 * Computes the overall book timestamp (seconds from start of book) for a given track + position.
 */
export function computeOverallPositionForTrack(
  db: AppDatabase,
  trackId: string | null,
  positionSec: number
): number {
  if (!trackId) return Math.max(0, positionSec);
  const track = db.select().from(tracks).where(eq(tracks.id, trackId)).get();
  if (!track) return Math.max(0, positionSec);

  const includeMissing = track.missingAt !== null;
  const siblingTracks = track.versionId
    ? db
        .select({ id: tracks.id, durationSec: tracks.durationSec })
        .from(tracks)
        .where(
          includeMissing
            ? eq(tracks.versionId, track.versionId)
            : and(eq(tracks.versionId, track.versionId), isNull(tracks.missingAt))
        )
        .orderBy(asc(tracks.trackIndex))
        .all()
    : db
        .select({ id: tracks.id, durationSec: tracks.durationSec })
        .from(tracks)
        .where(
          includeMissing
            ? eq(tracks.bookId, track.bookId)
            : and(eq(tracks.bookId, track.bookId), isNull(tracks.missingAt))
        )
        .orderBy(asc(tracks.trackIndex))
        .all();

  let offset = 0;
  for (const t of siblingTracks) {
    if (t.id === track.id) {
      return offset + Math.max(0, positionSec);
    }
    offset += Math.max(0, t.durationSec);
  }
  return Math.max(0, positionSec);
}

/**
 * Promotes an alternate version to become the book's Primary version.
 * Swaps files on disk: current primary -> `.versions/<oldPrimaryId>/`,
 * target version -> book's primary folder.
 */
export async function promoteVersionToPrimary(
  db: AppDatabase,
  bookId: string,
  versionId: string,
  actor?: BookHistoryActor
): Promise<BookVersionSummary> {
  const book = db.select().from(books).where(eq(books.id, bookId)).get();
  if (!book) throw new UserFacingError('Book not found');
  if (book.trashedAt !== null) {
    throw new UserFacingError('Restore the parent audiobook from the Recycle Bin first');
  }
  if (!book.folderId) throw new UserFacingError('Book has no library folder');

  const folder = db.select().from(libraryFolders).where(eq(libraryFolders.id, book.folderId)).get();
  if (!folder) throw new UserFacingError('Library folder not found');

  const targetVersion = db
    .select()
    .from(bookVersions)
    .where(
      and(
        eq(bookVersions.id, versionId),
        eq(bookVersions.bookId, bookId),
        isNull(bookVersions.trashedAt)
      )
    )
    .get();
  if (!targetVersion) throw new UserFacingError('Version not found or is in the Recycle Bin');
  if (targetVersion.isPrimary) return targetVersion as BookVersionSummary;

  const currentPrimary = db
    .select()
    .from(bookVersions)
    .where(
      and(
        eq(bookVersions.bookId, bookId),
        eq(bookVersions.isPrimary, true),
        isNull(bookVersions.trashedAt)
      )
    )
    .get();

  const targetTracks = db
    .select()
    .from(tracks)
    .where(and(eq(tracks.versionId, versionId), isNull(tracks.missingAt)))
    .orderBy(asc(tracks.trackIndex))
    .all();
  if (targetTracks.length === 0) {
    throw new UserFacingError('Target version has no audio tracks');
  }

  const primaryDir = getPrimaryBookDir(folder.fullPath, book);
  if (primaryDir.isStandalone && targetTracks.length > 1) {
    throw new UserFacingError(
      'Cannot promote a multi-track version over a standalone single-file book. Organize the book into its own folder first.'
    );
  }

  const oldTracks = currentPrimary
    ? db
        .select()
        .from(tracks)
        .where(eq(tracks.versionId, currentPrimary.id))
        .orderBy(asc(tracks.trackIndex))
        .all()
    : [];

  // Pre-compute destination paths and check for collisions BEFORE moving any files
  const vacatingAbsPaths = new Set<string>();
  const oldTrackPlans: Array<{
    track: (typeof oldTracks)[number];
    srcAbs: string | null;
    destAbs: string;
    newRelPath: string;
  }> = [];

  let oldPrimaryStorageSubdir: string | null = null;
  if (currentPrimary) {
    const altDest = getAlternateVersionDir(folder.fullPath, book, currentPrimary.id);
    oldPrimaryStorageSubdir = altDest.relDir;
    for (const t of oldTracks) {
      const srcAbs = resolvePathInsideRoot(folder.fullPath, t.relativePath);
      const subRel = primaryDir.relDir
        ? posix.relative(primaryDir.relDir, t.relativePath)
        : basename(t.relativePath);
      const safeSubRel = subRel.startsWith('..') ? basename(t.relativePath) : subRel;
      const destAbs = resolvePathInsideRoot(altDest.absDir, safeSubRel);
      if (!destAbs || !isRealPathInsideAnyRoot([folder.fullPath], destAbs)) {
        throw new Error(`Unsafe destination path: ${safeSubRel}`);
      }
      if (srcAbs && existsSync(srcAbs)) {
        vacatingAbsPaths.add(srcAbs.toLowerCase());
      }
      oldTrackPlans.push({
        track: t,
        srcAbs: srcAbs && existsSync(srcAbs) ? srcAbs : null,
        destAbs,
        newRelPath: toPosixRel(folder.fullPath, destAbs),
      });
    }
  }

  const targetSubdir = targetVersion.storageSubdir;
  const targetTrackPlans: Array<{
    track: (typeof targetTracks)[number];
    srcAbs: string;
    destAbs: string;
    newRelPath: string;
  }> = [];
  const seenPrimaryDests = new Set<string>();

  for (const t of targetTracks) {
    const srcAbs = resolvePathInsideRoot(folder.fullPath, t.relativePath);
    if (!srcAbs || !existsSync(srcAbs)) {
      throw new Error(`Track file missing on disk: ${t.relativePath}`);
    }
    const subRel = targetSubdir
      ? posix.relative(targetSubdir, t.relativePath)
      : basename(t.relativePath);
    const safeSubRel = subRel.startsWith('..') ? basename(t.relativePath) : subRel;
    const destAbs = resolvePathInsideRoot(primaryDir.absDir, safeSubRel);
    if (!destAbs) throw new Error(`Unsafe primary destination path: ${safeSubRel}`);
    const destKey = destAbs.toLowerCase();
    if (seenPrimaryDests.has(destKey)) {
      throw new Error(`Duplicate target track destination: ${safeSubRel}`);
    }
    seenPrimaryDests.add(destKey);
    if (existsSync(destAbs) && !vacatingAbsPaths.has(destAbs.toLowerCase())) {
      throw new Error(
        `Cannot promote version: destination file already exists on disk (${toPosixRel(folder.fullPath, destAbs)})`
      );
    }
    targetTrackPlans.push({
      track: t,
      srcAbs,
      destAbs,
      newRelPath: toPosixRel(folder.fullPath, destAbs),
    });
  }

  const movedFiles: Array<{ from: string; to: string }> = [];
  const oldPrimaryUpdates: Array<{ trackId: string; newRelPath: string }> = [];
  const newPrimaryUpdates: Array<{ trackId: string; newRelPath: string }> = [];

  try {
    // 1. Move current primary's tracks into `.versions/<oldPrimaryId>/`
    if (currentPrimary && oldPrimaryStorageSubdir) {
      const altDest = getAlternateVersionDir(folder.fullPath, book, currentPrimary.id);
      mkdirSync(altDest.absDir, { recursive: true });

      for (const plan of oldTrackPlans) {
        if (plan.srcAbs) {
          await moveFileSafe(plan.srcAbs, plan.destAbs);
          movedFiles.push({ from: plan.srcAbs, to: plan.destAbs });
        }
        oldPrimaryUpdates.push({
          trackId: plan.track.id,
          newRelPath: plan.newRelPath,
        });
      }
    }

    // 2. Move target version's tracks into the primary book folder
    for (const plan of targetTrackPlans) {
      await moveFileSafe(plan.srcAbs, plan.destAbs);
      movedFiles.push({ from: plan.srcAbs, to: plan.destAbs });
      newPrimaryUpdates.push({
        trackId: plan.track.id,
        newRelPath: plan.newRelPath,
      });
    }

    // 3. Commit DB updates inside the rollback guard so DB errors restore moved files
    const now = new Date().toISOString();
    const newIsSingleFile = newPrimaryUpdates.length === 1;
    const newBookRelPath =
      primaryDir.isStandalone && newPrimaryUpdates.length === 1
        ? newPrimaryUpdates[0]!.newRelPath
        : book.relativePath;

    // Rename standalone single-file sidecars if promoting changed the standalone stem
    if (primaryDir.isStandalone && newBookRelPath !== book.relativePath) {
      const oldMeta = resolveSidecarMetadataPath(folder.fullPath, book.relativePath);
      const newMeta = resolveSidecarMetadataPath(folder.fullPath, newBookRelPath);
      if (
        oldMeta &&
        newMeta &&
        oldMeta !== newMeta &&
        existsSync(oldMeta) &&
        !existsSync(newMeta)
      ) {
        await moveFileSafe(oldMeta, newMeta);
        movedFiles.push({ from: oldMeta, to: newMeta });
      }
      const oldCue = resolveSidecarCuePath(folder.fullPath, book.relativePath);
      const newCue = resolveSidecarCuePath(folder.fullPath, newBookRelPath);
      if (oldCue && newCue && oldCue !== newCue && existsSync(oldCue) && !existsSync(newCue)) {
        await moveFileSafe(oldCue, newCue);
        movedFiles.push({ from: oldCue, to: newCue });
      }
      for (const imgExt of SIDECAR_COVER_EXTENSIONS) {
        const oldCov = resolveSidecarCoverPath(folder.fullPath, book.relativePath, imgExt);
        const newCov = resolveSidecarCoverPath(folder.fullPath, newBookRelPath, imgExt);
        if (oldCov && newCov && oldCov !== newCov && existsSync(oldCov) && !existsSync(newCov)) {
          await moveFileSafe(oldCov, newCov);
          movedFiles.push({ from: oldCov, to: newCov });
        }
      }
    }

    db.transaction((tx) => {
      if (currentPrimary) {
        tx.update(bookVersions)
          .set({
            isPrimary: false,
            storageSubdir: oldPrimaryStorageSubdir,
            updatedAt: now,
          })
          .where(eq(bookVersions.id, currentPrimary.id))
          .run();
        for (const u of oldPrimaryUpdates) {
          tx.update(tracks)
            .set({ relativePath: u.newRelPath, updatedAt: now })
            .where(eq(tracks.id, u.trackId))
            .run();
        }
      }

      tx.update(bookVersions)
        .set({
          isPrimary: true,
          storageSubdir: null,
          updatedAt: now,
        })
        .where(eq(bookVersions.id, versionId))
        .run();

      for (const u of newPrimaryUpdates) {
        tx.update(tracks)
          .set({ relativePath: u.newRelPath, folderId: folder.id, updatedAt: now })
          .where(eq(tracks.id, u.trackId))
          .run();
      }

      tx.update(books)
        .set({
          relativePath: newBookRelPath,
          isSingleFile: newIsSingleFile,
          durationSec: targetVersion.durationSec,
          fileMetadataJson: null,
          updatedAt: now,
        })
        .where(eq(books.id, bookId))
        .run();
    });
  } catch (err) {
    // Best-effort rollback of moved files
    for (let i = movedFiles.length - 1; i >= 0; i--) {
      const m = movedFiles[i]!;
      try {
        if (existsSync(m.to)) await moveFileSafe(m.to, m.from);
      } catch {
        // ignore rollback error
      }
    }
    throw err;
  }

  // Clean up now-empty alternate dir for targetVersion only after DB commit succeeds
  if (targetSubdir) {
    const oldAltAbs = resolvePathInsideRoot(folder.fullPath, targetSubdir);
    if (
      oldAltAbs &&
      isSafeAlternateVersionDir(folder.fullPath, oldAltAbs) &&
      existsSync(oldAltAbs)
    ) {
      try {
        rmSync(oldAltAbs, { recursive: true, force: true });
      } catch {
        // ignore cleanup failure after successful commit
      }
    }
  }

  if (actor) {
    recordBookHistory(db, {
      bookId,
      action: 'edit',
      source: 'manual',
      actor,
      summary: `Promoted version "${targetVersion.label}" to Primary`,
    });
  }

  recordActivity(db, {
    category: 'book',
    action: 'version_promote',
    status: 'completed',
    summary: `Promoted "${targetVersion.label}" to Primary for "${book.title}"`,
    actorUserId: actor?.userId ?? null,
    actorUsername: actor?.username ?? null,
    targetType: 'book',
    targetId: bookId,
    targetLabel: book.title,
    details: { bookId, versionId, label: targetVersion.label },
  });

  return db
    .select()
    .from(bookVersions)
    .where(eq(bookVersions.id, versionId))
    .get() as BookVersionSummary;
}

/**
 * Moves a book version to the Recycle Bin.
 * Refuses to trash the last remaining active version of a book.
 * If trashing the Primary version while alternates exist, promotes the newest alternate first.
 */
export async function trashBookVersion(
  db: AppDatabase,
  bookId: string,
  versionId: string,
  actor?: BookHistoryActor
): Promise<BookVersionSummary> {
  const book = db.select().from(books).where(eq(books.id, bookId)).get();
  if (!book) throw new UserFacingError('Book not found');
  if (book.trashedAt !== null) {
    throw new UserFacingError('Restore the parent audiobook from the Recycle Bin first');
  }
  if (!book.folderId) throw new UserFacingError('Book has no library folder');

  const folder = db.select().from(libraryFolders).where(eq(libraryFolders.id, book.folderId)).get();
  if (!folder) throw new UserFacingError('Library folder not found');

  const activeVersions = listBookVersions(db, bookId, { includeTrashed: false });
  const target = activeVersions.find((v) => v.id === versionId);
  if (!target) throw new UserFacingError('Version not found or already in Recycle Bin');
  if (activeVersions.length <= 1) {
    throw new UserFacingError('Cannot delete the only remaining version of a book');
  }

  // If trashing the Primary version, promote the newest alternate first so the book folder stays valid
  let promotedReplacementId: string | null = null;
  if (target.isPrimary) {
    const replacement = activeVersions.find((v) => v.id !== versionId);
    if (!replacement) throw new UserFacingError('No alternate version available to promote');
    await promoteVersionToPrimary(db, bookId, replacement.id, actor);
    promotedReplacementId = replacement.id;
  }

  // Re-fetch target after possible demotion
  const refreshedTarget = db
    .select()
    .from(bookVersions)
    .where(eq(bookVersions.id, versionId))
    .get();
  if (!refreshedTarget) throw new UserFacingError('Version not found');

  const versionTracks = db
    .select()
    .from(tracks)
    .where(and(eq(tracks.versionId, versionId), isNull(tracks.missingAt)))
    .orderBy(asc(tracks.trackIndex))
    .all();

  const timestamp = Date.now();
  const recycleRelDir = posix.join(
    RECYCLE_BIN_DIR_NAME,
    `version-${timestamp}-${versionId.slice(0, 8)}`
  );
  const recycleAbsDir = resolvePathInsideRoot(folder.fullPath, recycleRelDir);
  if (!recycleAbsDir) throw new Error('Invalid recycle bin path');
  mkdirSync(recycleAbsDir, { recursive: true });

  const trackUpdates: Array<{ trackId: string; newRelPath: string }> = [];
  const movedFiles: Array<{ from: string; to: string }> = [];
  const sourceSubdir = refreshedTarget.storageSubdir;

  try {
    for (const t of versionTracks) {
      const srcAbs = resolvePathInsideRoot(folder.fullPath, t.relativePath);
      if (!srcAbs || !existsSync(srcAbs)) continue;
      const subRel = sourceSubdir
        ? posix.relative(sourceSubdir, t.relativePath)
        : basename(t.relativePath);
      const safeSubRel = subRel.startsWith('..') ? basename(t.relativePath) : subRel;
      const destAbs = resolvePathInsideRoot(recycleAbsDir, safeSubRel);
      if (!destAbs) throw new Error(`Unsafe recycle path: ${safeSubRel}`);
      await moveFileSafe(srcAbs, destAbs);
      movedFiles.push({ from: srcAbs, to: destAbs });
      trackUpdates.push({
        trackId: t.id,
        newRelPath: toPosixRel(folder.fullPath, destAbs),
      });
    }

    const now = new Date().toISOString();
    db.transaction((tx) => {
      tx.update(bookVersions)
        .set({
          isPrimary: false,
          storageSubdir: null,
          trashedAt: now,
          trashedRecycleDir: recycleRelDir,
          trashedByUserId: actor?.userId ?? null,
          updatedAt: now,
        })
        .where(eq(bookVersions.id, versionId))
        .run();

      for (const u of trackUpdates) {
        tx.update(tracks)
          .set({ relativePath: u.newRelPath, updatedAt: now })
          .where(eq(tracks.id, u.trackId))
          .run();
      }

      // Clear preferredVersionId and remap progress/bookmarks still pointing at trashed tracks
      // onto the surviving primary version so users don't lose their playback offset.
      const trashedTrackIds = versionTracks.map((t) => t.id);
      const fallbackActiveVersion = resolveBookVersion(tx, bookId);
      if (trashedTrackIds.length > 0 && fallbackActiveVersion) {
        const affectedProgress = tx
          .select()
          .from(progress)
          .where(and(eq(progress.bookId, bookId), inArray(progress.trackId, trashedTrackIds)))
          .all();
        for (const row of affectedProgress) {
          const overallSec = computeOverallPositionForTrack(tx, row.trackId, row.positionSec);
          const mapped = mapOverallPositionToVersion(tx, fallbackActiveVersion.id, overallSec);
          tx.update(progress)
            .set({
              trackId: mapped.trackId,
              positionSec: mapped.positionSec,
              preferredVersionId:
                row.preferredVersionId === versionId ? null : row.preferredVersionId,
              serverUpdatedAt: now,
            })
            .where(and(eq(progress.userId, row.userId), eq(progress.bookId, row.bookId)))
            .run();
        }
        const affectedBookmarks = tx
          .select()
          .from(bookmarks)
          .where(and(eq(bookmarks.bookId, bookId), inArray(bookmarks.trackId, trashedTrackIds)))
          .all();
        for (const bm of affectedBookmarks) {
          const overallSec = computeOverallPositionForTrack(tx, bm.trackId, bm.positionSec);
          const mapped = mapOverallPositionToVersion(tx, fallbackActiveVersion.id, overallSec);
          tx.update(bookmarks)
            .set({
              trackId: mapped.trackId,
              positionSec: mapped.positionSec,
            })
            .where(eq(bookmarks.id, bm.id))
            .run();
        }
      }

      tx.update(progress)
        .set({ preferredVersionId: null })
        .where(eq(progress.preferredVersionId, versionId))
        .run();
    });
  } catch (err) {
    for (let i = movedFiles.length - 1; i >= 0; i--) {
      const m = movedFiles[i]!;
      try {
        if (existsSync(m.to)) {
          mkdirSync(dirname(m.from), { recursive: true });
          await moveFileSafe(m.to, m.from);
        }
      } catch {
        // best-effort rollback
      }
    }
    if (isSafeRecycleBinVersionDir(folder.fullPath, recycleAbsDir) && existsSync(recycleAbsDir)) {
      try {
        rmSync(recycleAbsDir, { recursive: true, force: true });
        cleanupEmptyRecycleBinDir(folder.fullPath);
      } catch {
        // ignore rollback cleanup error
      }
    }
    // If we had promoted a replacement before trashing failed, restore original primary best-effort
    if (promotedReplacementId) {
      try {
        await promoteVersionToPrimary(db, bookId, versionId, actor);
      } catch {
        // best-effort rollback of primary swap
      }
    }
    throw err;
  }

  // Clean up now-empty alternate dir only after DB commit succeeds
  if (sourceSubdir) {
    const oldAltAbs = resolvePathInsideRoot(folder.fullPath, sourceSubdir);
    if (
      oldAltAbs &&
      isSafeAlternateVersionDir(folder.fullPath, oldAltAbs) &&
      existsSync(oldAltAbs)
    ) {
      try {
        rmSync(oldAltAbs, { recursive: true, force: true });
      } catch {
        // ignore cleanup failure after successful commit
      }
    }
  }

  recordActivity(db, {
    category: 'book',
    action: 'version_trash',
    status: 'completed',
    summary: `Moved version "${refreshedTarget.label}" of "${book.title}" to Recycle Bin`,
    actorUserId: actor?.userId ?? null,
    actorUsername: actor?.username ?? null,
    targetType: 'book',
    targetId: bookId,
    targetLabel: book.title,
    details: { bookId, versionId, label: refreshedTarget.label, recycleRelDir },
  });

  return db
    .select()
    .from(bookVersions)
    .where(eq(bookVersions.id, versionId))
    .get() as BookVersionSummary;
}

/**
 * Non-destructively restores a trashed version from the Recycle Bin into `.versions/<versionId>/`
 * as an alternate version.
 */
export async function restoreBookVersion(
  db: AppDatabase,
  bookId: string,
  versionId: string,
  actor?: BookHistoryActor
): Promise<BookVersionSummary> {
  const book = db.select().from(books).where(eq(books.id, bookId)).get();
  if (!book) throw new UserFacingError('Book not found');
  if (book.trashedAt !== null) {
    throw new UserFacingError('Restore the parent audiobook from the Recycle Bin first');
  }
  if (!book.folderId) throw new UserFacingError('Book has no library folder');

  const folder = db.select().from(libraryFolders).where(eq(libraryFolders.id, book.folderId)).get();
  if (!folder) throw new UserFacingError('Library folder not found');

  const version = db
    .select()
    .from(bookVersions)
    .where(
      and(
        eq(bookVersions.id, versionId),
        eq(bookVersions.bookId, bookId),
        isNotNull(bookVersions.trashedAt)
      )
    )
    .get();
  if (!version) throw new UserFacingError('Recycled version not found');
  if (!version.trashedRecycleDir) {
    throw new UserFacingError('Recycled version has no stored backup path');
  }

  const recycleAbsDir = resolvePathInsideRoot(folder.fullPath, version.trashedRecycleDir);
  if (!recycleAbsDir || !existsSync(recycleAbsDir)) {
    throw new UserFacingError('Recycled version files no longer exist on disk');
  }

  const altDest = getAlternateVersionDir(folder.fullPath, book, versionId);
  mkdirSync(altDest.absDir, { recursive: true });

  const versionTracks = db
    .select()
    .from(tracks)
    .where(eq(tracks.versionId, versionId))
    .orderBy(asc(tracks.trackIndex))
    .all();

  const trackUpdates: Array<{ trackId: string; newRelPath: string }> = [];
  const movedFiles: Array<{ from: string; to: string }> = [];

  try {
    for (const t of versionTracks) {
      const srcAbs = resolvePathInsideRoot(folder.fullPath, t.relativePath);
      if (!srcAbs || !existsSync(srcAbs)) {
        throw new Error(`Recycled track file missing: ${t.filename}`);
      }
      const subRel = posix.relative(version.trashedRecycleDir, t.relativePath);
      const safeSubRel = subRel.startsWith('..') ? basename(t.relativePath) : subRel;
      const destAbs = resolvePathInsideRoot(altDest.absDir, safeSubRel);
      if (!destAbs) throw new Error(`Unsafe restore destination: ${safeSubRel}`);
      await moveFileSafe(srcAbs, destAbs);
      movedFiles.push({ from: srcAbs, to: destAbs });
      trackUpdates.push({
        trackId: t.id,
        newRelPath: toPosixRel(folder.fullPath, destAbs),
      });
    }

    const now = new Date().toISOString();
    db.transaction((tx) => {
      tx.update(bookVersions)
        .set({
          isPrimary: false,
          storageSubdir: altDest.relDir,
          trashedAt: null,
          trashedRecycleDir: null,
          trashedByUserId: null,
          updatedAt: now,
        })
        .where(eq(bookVersions.id, versionId))
        .run();

      for (const u of trackUpdates) {
        tx.update(tracks)
          .set({ relativePath: u.newRelPath, folderId: folder.id, missingAt: null, updatedAt: now })
          .where(eq(tracks.id, u.trackId))
          .run();
      }
    });
  } catch (err) {
    for (let i = movedFiles.length - 1; i >= 0; i--) {
      const m = movedFiles[i]!;
      try {
        if (existsSync(m.to)) {
          mkdirSync(dirname(m.from), { recursive: true });
          await moveFileSafe(m.to, m.from);
        }
      } catch {
        // best-effort rollback
      }
    }
    if (isSafeAlternateVersionDir(folder.fullPath, altDest.absDir) && existsSync(altDest.absDir)) {
      try {
        rmSync(altDest.absDir, { recursive: true, force: true });
      } catch {
        // ignore rollback cleanup error
      }
    }
    throw err;
  }

  // Clean up empty recycle bin folder only after DB commit succeeds
  if (isSafeRecycleBinVersionDir(folder.fullPath, recycleAbsDir) && existsSync(recycleAbsDir)) {
    try {
      rmSync(recycleAbsDir, { recursive: true, force: true });
      cleanupEmptyRecycleBinDir(folder.fullPath);
    } catch {
      // ignore cleanup failure after successful commit
    }
  }

  if (actor) {
    recordBookHistory(db, {
      bookId,
      action: 'edit',
      source: 'manual',
      actor,
      summary: `Restored version "${version.label}" from Recycle Bin`,
    });
  }

  recordActivity(db, {
    category: 'book',
    action: 'version_restore',
    status: 'completed',
    summary: `Restored version "${version.label}" of "${book.title}" from Recycle Bin`,
    actorUserId: actor?.userId ?? null,
    actorUsername: actor?.username ?? null,
    targetType: 'book',
    targetId: bookId,
    targetLabel: book.title,
    details: { bookId, versionId, label: version.label },
  });

  return db
    .select()
    .from(bookVersions)
    .where(eq(bookVersions.id, versionId))
    .get() as BookVersionSummary;
}

/**
 * Permanently deletes a trashed version from disk and the database.
 */
export function purgeBookVersion(
  db: AppDatabase,
  versionId: string,
  actor?: BookHistoryActor,
  expectedBookId?: string
): { deletedFiles: boolean; sizeBytes: number } {
  const version = db
    .select()
    .from(bookVersions)
    .where(and(eq(bookVersions.id, versionId), isNotNull(bookVersions.trashedAt)))
    .get();
  if (!version || (expectedBookId && version.bookId !== expectedBookId)) {
    throw new UserFacingError('Recycled version not found');
  }

  const book = db.select().from(books).where(eq(books.id, version.bookId)).get();
  let deletedFiles = false;

  if (book?.folderId && version.trashedRecycleDir) {
    const folder = db
      .select()
      .from(libraryFolders)
      .where(eq(libraryFolders.id, book.folderId))
      .get();
    if (folder) {
      const recycleAbsDir = resolvePathInsideRoot(folder.fullPath, version.trashedRecycleDir);
      if (
        recycleAbsDir &&
        isSafeRecycleBinVersionDir(folder.fullPath, recycleAbsDir) &&
        existsSync(recycleAbsDir)
      ) {
        rmSync(recycleAbsDir, { recursive: true, force: true });
        cleanupEmptyRecycleBinDir(folder.fullPath);
        deletedFiles = true;
      }
    }
  }

  db.transaction((tx) => {
    const versionTrackIds = tx
      .select({ id: tracks.id })
      .from(tracks)
      .where(eq(tracks.versionId, versionId))
      .all()
      .map((t) => t.id);

    if (versionTrackIds.length > 0) {
      // Remap any user progress or bookmarks still referencing this version's tracks onto the active version
      // before deleting tracks (which would otherwise ON DELETE SET NULL trackId and lose offsets).
      const affectedProgress = tx
        .select()
        .from(progress)
        .where(and(eq(progress.bookId, version.bookId), inArray(progress.trackId, versionTrackIds)))
        .all();
      const affectedBookmarks = tx
        .select()
        .from(bookmarks)
        .where(
          and(eq(bookmarks.bookId, version.bookId), inArray(bookmarks.trackId, versionTrackIds))
        )
        .all();
      const affectedHistory = tx
        .select()
        .from(playbackPositionHistory)
        .where(
          and(
            eq(playbackPositionHistory.bookId, version.bookId),
            inArray(playbackPositionHistory.trackId, versionTrackIds)
          )
        )
        .all();
      if (
        affectedProgress.length > 0 ||
        affectedBookmarks.length > 0 ||
        affectedHistory.length > 0
      ) {
        const activeVersion = resolveBookVersion(tx, version.bookId);
        const nowIso = new Date().toISOString();
        for (const row of affectedProgress) {
          const overallSec = computeOverallPositionForTrack(tx, row.trackId, row.positionSec);
          const mapped = activeVersion
            ? mapOverallPositionToVersion(tx, activeVersion.id, overallSec)
            : { trackId: null, positionSec: overallSec };
          tx.update(progress)
            .set({
              trackId: mapped.trackId,
              positionSec: mapped.positionSec,
              serverUpdatedAt: nowIso,
            })
            .where(and(eq(progress.userId, row.userId), eq(progress.bookId, row.bookId)))
            .run();
        }
        for (const bm of affectedBookmarks) {
          const overallSec = computeOverallPositionForTrack(tx, bm.trackId, bm.positionSec);
          const mapped = activeVersion
            ? mapOverallPositionToVersion(tx, activeVersion.id, overallSec)
            : { trackId: null, positionSec: overallSec };
          tx.update(bookmarks)
            .set({
              trackId: mapped.trackId,
              positionSec: mapped.positionSec,
            })
            .where(eq(bookmarks.id, bm.id))
            .run();
        }
        for (const h of affectedHistory) {
          const overallSec = computeOverallPositionForTrack(tx, h.trackId, h.positionSec);
          const mapped = activeVersion
            ? mapOverallPositionToVersion(tx, activeVersion.id, overallSec)
            : { trackId: null, positionSec: overallSec };
          tx.update(playbackPositionHistory)
            .set({
              trackId: mapped.trackId,
              positionSec: mapped.positionSec,
            })
            .where(eq(playbackPositionHistory.id, h.id))
            .run();
        }
      }

      tx.delete(chapters).where(inArray(chapters.trackId, versionTrackIds)).run();
      tx.delete(tracks).where(inArray(tracks.id, versionTrackIds)).run();
    }
    tx.delete(bookVersions).where(eq(bookVersions.id, versionId)).run();
  });

  if (book) {
    recordActivity(db, {
      category: 'book',
      action: 'version_purge',
      status: 'completed',
      summary: `Permanently deleted version "${version.label}" of "${book.title}"`,
      actorUserId: actor?.userId ?? null,
      actorUsername: actor?.username ?? null,
      targetType: 'book',
      targetId: book.id,
      targetLabel: book.title,
      details: {
        bookId: book.id,
        versionId,
        label: version.label,
        sizeBytes: version.totalSizeBytes,
      },
    });
  }

  return { deletedFiles, sizeBytes: version.totalSizeBytes };
}
