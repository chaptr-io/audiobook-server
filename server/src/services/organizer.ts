import type { Database } from 'bun:sqlite';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  unlinkSync,
} from 'node:fs';
import { basename, dirname, extname, join, posix, relative, resolve, sep } from 'node:path';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { AppConfig } from '../config';
import type { AppDatabase } from '../db';
import {
  type Book,
  bookPathHistory,
  bookSeries,
  books,
  type Library,
  type LibraryFolder,
  libraries,
  libraryFolders,
  listeningSessions,
  series,
  type Track,
  tracks,
} from '../db/schema';
import { generateId } from '../lib/crypto';
import { cueReferencesAnyFilename, rewriteCueFileReferences } from '../lib/cue';
import { isAbortError } from '../lib/ffprobe';
import { copyPathRecursiveWithProgress, type FileTransferProgress } from '../lib/file-transfer';
import { findExistingSidecarCoverPath } from '../lib/image-info';
import { naturalCompare } from '../lib/natural-sort';
import {
  extractSequenceMaxInt,
  type LibraryOrganizationConfig,
  mergeLibraryOrganizationConfig,
  type OrganizeBookTemplateContext,
  parseLibraryOrganizationConfig,
  renderBookFolderPath,
  renderTrackFilename,
  validateAndNormalizeManualFolderPath,
  validateAndNormalizeManualTrackFilename,
  validateDistinctTitleFilters,
  validateLibraryOrganizationConfig,
} from '../lib/organizer-template';
import {
  isEmptyDir,
  isStrictlyDescendantCaseInsensitive,
  isStrictlyInsideRoot,
  normalizeRelPosix,
  pathsOverlapCaseInsensitive,
} from '../lib/path-safety';
import { isStandaloneAudioRelativePath, isStandaloneFileBook } from '../lib/series-folder';
import {
  resolveSidecarCoverPath,
  resolveSidecarCuePath,
  resolveSidecarMetadataPath,
  SIDECAR_COVER_EXTENSIONS,
  writeSidecarCoverFromBytesOrCache,
} from '../lib/sidecar';
import { ORG_DIR_TMP_PREFIX, ORG_TRACK_TMP_PREFIX } from '../lib/temp-names';
import { recordBookDiff } from './book-history';
import type { MetadataEmbedder } from './embedder';
import {
  type BookRelationsDTO,
  compareSeriesSequence,
  loadBookRelationsMap,
  splitNames,
} from './relations';

export type OrganizeScope = 'library' | 'series' | 'book' | 'books';

export interface OrganizeBookOverride {
  targetRelativePath?: string;
  trackFilenames?: Record<string, string>;
  pinPath?: boolean;
}

export interface OrganizeRequest {
  scope: OrganizeScope;
  libraryId?: string;
  seriesId?: string;
  bookId?: string;
  bookIds?: string[];
  targetLibraryId?: string;
  targetFolderId?: string;
  options?: {
    renameAudioFiles?: boolean;
    cleanEmptyFolders?: boolean;
    configOverride?: Partial<LibraryOrganizationConfig>;
  };
  bookOverrides?: Record<string, OrganizeBookOverride>;
}

export interface OrganizeTrackChange {
  trackId: string;
  currentRelativePath: string;
  targetRelativePath: string;
  currentFilename: string;
  targetFilename: string;
  schemaTargetFilename: string;
  hasManualOverride: boolean;
  changed: boolean;
}

export interface OrganizeConflictBookRef {
  id: string;
  title: string;
  relativePath: string;
  relation: 'same' | 'ancestor' | 'descendant';
  missing?: boolean;
}

export interface OrganizeBookPlanItem {
  bookId: string;
  libraryId: string;
  folderId: string | null;
  folderFullPath: string;
  targetLibraryId: string;
  targetFolderId: string | null;
  targetFolderFullPath: string;
  libraryChanged: boolean;
  title: string;
  author: string | null;
  series: string | null;
  seriesIndex: string | null;
  status: 'move' | 'unchanged' | 'pinned' | 'conflict' | 'skipped';
  reason: string | null;
  conflictBook?: OrganizeConflictBookRef | null;
  warnings: string[];
  currentRelativePath: string;
  targetRelativePath: string;
  schemaTargetRelativePath: string;
  currentPathKind: 'folder' | 'file';
  folderChanged: boolean;
  trackRenameCount: number;
  isPathPinned: boolean;
  hasManualOverride: boolean;
  pinPathAfterMove: boolean;
  tracks: OrganizeTrackChange[];
}

export interface OrganizePlan {
  totalBooks: number;
  willMoveCount: number;
  unchangedCount: number;
  pinnedCount: number;
  conflictCount: number;
  skippedCount: number;
  totalTrackRenames: number;
  items: OrganizeBookPlanItem[];
}

export interface InternalOrganizePlan {
  plan: OrganizePlan;
  affectedLibraryIds: string[];
  cleanEmptyFoldersByBookId: Map<string, boolean>;
  srcHasNestedOtherBooksByBookId: Map<string, boolean>;
  pinPathByBookId: Map<string, boolean>;
}

export class OrganizeValidationError extends Error {
  constructor(
    message: string,
    public readonly statusCode: 400 | 404 | 409 = 400
  ) {
    super(message);
    this.name = 'OrganizeValidationError';
  }
}

export interface SeriesAggregateStats {
  maxSequenceInt: number;
  canonicalAuthor: string | null;
}

const MAX_WINDOWS_PATH_WARNING = 240;

function toPosix(p: string): string {
  return sep === '/' ? p : p.split(sep).join(posix.sep);
}

export function describeBookPathConflict(
  targetRelativePath: string,
  other: { id: string; title: string; relativePath: string; missingAt?: string | null }
): { reason: string; conflictBook: OrganizeConflictBookRef } {
  const targetRel = normalizeRelPosix(targetRelativePath);
  const otherRel = normalizeRelPosix(other.relativePath);
  const relation: OrganizeConflictBookRef['relation'] = isStrictlyDescendantCaseInsensitive(
    targetRel,
    otherRel
  )
    ? 'ancestor'
    : isStrictlyDescendantCaseInsensitive(otherRel, targetRel)
      ? 'descendant'
      : 'same';

  const isMissing = Boolean(other.missingAt);
  const conflictBook: OrganizeConflictBookRef = {
    id: other.id,
    title: other.title,
    relativePath: otherRel,
    relation,
    ...(isMissing ? { missing: true } : {}),
  };

  if (isMissing) {
    if (relation === 'ancestor') {
      return {
        reason: `Target folder is inside missing book "${other.title}"'s folder (${otherRel}) — prune missing books first`,
        conflictBook,
      };
    }
    if (relation === 'descendant') {
      return {
        reason: `Target folder would contain missing book "${other.title}" (${otherRel}) — prune missing books first`,
        conflictBook,
      };
    }
    return {
      reason: `Target folder is reserved by missing book "${other.title}" (${otherRel}) — prune missing books first`,
      conflictBook,
    };
  }

  if (relation === 'ancestor') {
    return {
      reason: `Target folder is inside existing book "${other.title}"'s folder (${otherRel}) — organize or move "${other.title}" into its own subfolder first`,
      conflictBook,
    };
  }
  if (relation === 'descendant') {
    return {
      reason: `Target folder would contain existing book "${other.title}" (${otherRel})`,
      conflictBook,
    };
  }
  return {
    reason: `Target folder matches existing book "${other.title}" (${otherRel})`,
    conflictBook,
  };
}

function isSameInode(pathA: string, pathB: string): boolean {
  try {
    const a = statSync(pathA);
    const b = statSync(pathB);
    return a.dev === b.dev && a.ino === b.ino && a.ino !== 0;
  } catch {
    return false;
  }
}

/**
 * Checks whether an ancestor directory (`ancestorAbs`) contains ONLY the single
 * directory chain leading down to `descendantAbs` (so moving `descendantAbs` up
 * into `ancestorAbs` won't collide with unrelated files in `ancestorAbs`).
 */
function ancestorContainsOnlyDescendantChain(ancestorAbs: string, descendantAbs: string): boolean {
  const anc = resolve(ancestorAbs);
  const desc = resolve(descendantAbs);
  if (!desc.startsWith(anc + sep)) return false;

  const relParts = relative(anc, desc).split(sep).filter(Boolean);
  let cur = anc;
  for (let i = 0; i < relParts.length; i++) {
    let entries: string[];
    try {
      entries = readdirSync(cur);
    } catch {
      return false;
    }
    const expected = relParts[i]!;
    if (entries.length !== 1 || entries[0]!.toLowerCase() !== expected.toLowerCase()) {
      return false;
    }
    cur = join(cur, entries[0]!);
  }
  return true;
}

export type { FileTransferProgress };

export interface MovePathSafeOptions {
  signal?: AbortSignal;
  retryDelaysMs?: readonly number[];
  renameFn?: (src: string, dst: string) => void;
  onTransferProgress?: (progress: FileTransferProgress) => void;
  flushIntervalBytes?: number;
}

const TRANSIENT_MOVE_ERROR_CODES = new Set(['EACCES', 'EBUSY', 'EPERM', 'ETXTBSY']);
const DEFAULT_MOVE_RETRY_DELAYS_MS = [200, 500, 1000, 1500] as const;

function createMoveAbortError(): Error {
  const err = new Error('Operation cancelled');
  err.name = 'AbortError';
  return err;
}

function sleepWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(createMoveAbortError());
  }
  return new Promise<void>((resolveSleep, rejectSleep) => {
    const onAbort = () => {
      clearTimeout(timer);
      rejectSleep(createMoveAbortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolveSleep();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Moves a file or directory across the filesystem, retrying transient SMB/CIFS
 * lock and deferred-close errors (`EACCES`, `EBUSY`, `EPERM`, `ETXTBSY`) with
 * abort-aware backoff and falling back to recursive copy+delete on `EXDEV`.
 */
export async function movePathSafe(
  srcAbs: string,
  dstAbs: string,
  options?: MovePathSafeOptions
): Promise<void> {
  const renameOp = options?.renameFn ?? renameSync;
  const retryDelays = options?.retryDelaysMs ?? DEFAULT_MOVE_RETRY_DELAYS_MS;

  for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
    if (options?.signal?.aborted) {
      throw createMoveAbortError();
    }
    try {
      renameOp(srcAbs, dstAbs);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | null)?.code;
      if (code === 'EXDEV') {
        await copyPathRecursiveWithProgress(srcAbs, dstAbs, {
          signal: options?.signal,
          flushIntervalBytes: options?.flushIntervalBytes,
          onProgress: options?.onTransferProgress,
        });
        if (!existsSync(dstAbs)) {
          throw new Error(`Cross-device copy verification failed for ${dstAbs}`);
        }
        rmSync(srcAbs, { recursive: true, force: true });
        return;
      }
      if (code && TRANSIENT_MOVE_ERROR_CODES.has(code)) {
        if (attempt < retryDelays.length) {
          await sleepWithSignal(retryDelays[attempt]!, options?.signal);
          continue;
        }
        const wrapped = new Error(
          `Permission denied or file in use (${code}) moving '${srcAbs}' -> '${dstAbs}' after ${attempt + 1} attempts. If this library is on an SMB/network share, stop playback or close apps accessing this book and verify NAS folder permissions.`
        ) as NodeJS.ErrnoException;
        wrapped.code = code;
        wrapped.cause = err;
        throw wrapped;
      }
      throw err;
    }
  }
}

export function cleanupEmptyAncestorDirs(startDirAbs: string, rootDirAbs: string): void {
  const root = resolve(rootDirAbs);
  let current = resolve(startDirAbs);

  while (current !== root && current.startsWith(root + sep)) {
    let entries: string[];
    try {
      entries = readdirSync(current);
    } catch {
      break;
    }
    if (entries.length > 0) {
      break;
    }
    try {
      rmdirSync(current);
    } catch {
      break;
    }
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
}

/**
 * Computes per-series max sequence integer and canonical primary author across
 * ALL active books in a library so organizing a single book, single series, or
 * entire library always produces identical padding and multi-author grouping.
 */
type SeriesStatsBookRow = Pick<
  Book,
  'id' | 'title' | 'author' | 'series' | 'seriesIndex' | 'missingAt'
>;

export function computeLibrarySeriesStats(
  db: AppDatabase,
  libraryId: string,
  extraBooks: Book[] = [],
  filterSeriesKeys?: ReadonlySet<string>
): Map<string, SeriesAggregateStats> {
  if (filterSeriesKeys && filterSeriesKeys.size === 0) {
    return new Map();
  }

  let existingLibBooks: SeriesStatsBookRow[];
  if (filterSeriesKeys) {
    const targetKeys = Array.from(filterSeriesKeys);
    const linkedBooks = db
      .select({
        id: books.id,
        title: books.title,
        author: books.author,
        series: books.series,
        seriesIndex: books.seriesIndex,
        missingAt: books.missingAt,
      })
      .from(books)
      .innerJoin(bookSeries, eq(bookSeries.bookId, books.id))
      .innerJoin(series, eq(series.id, bookSeries.seriesId))
      .where(
        and(
          eq(books.libraryId, libraryId),
          isNull(books.missingAt),
          inArray(sql`lower(trim(${series.name}))`, targetKeys)
        )
      )
      .all();

    const legacyBooks = db
      .select({
        id: books.id,
        title: books.title,
        author: books.author,
        series: books.series,
        seriesIndex: books.seriesIndex,
        missingAt: books.missingAt,
      })
      .from(books)
      .where(
        and(
          eq(books.libraryId, libraryId),
          isNull(books.missingAt),
          inArray(sql`lower(trim(${books.series}))`, targetKeys)
        )
      )
      .all();

    existingLibBooks = [...linkedBooks, ...legacyBooks];
  } else {
    existingLibBooks = db
      .select({
        id: books.id,
        title: books.title,
        author: books.author,
        series: books.series,
        seriesIndex: books.seriesIndex,
        missingAt: books.missingAt,
      })
      .from(books)
      .where(and(eq(books.libraryId, libraryId), isNull(books.missingAt)))
      .all();
  }

  const mergedById = new Map<string, SeriesStatsBookRow>();
  for (const b of existingLibBooks) {
    mergedById.set(b.id, b);
  }
  for (const b of extraBooks) {
    if (b.missingAt === null && !mergedById.has(b.id)) {
      mergedById.set(b.id, b);
    }
  }
  const libBooks = Array.from(mergedById.values());

  if (libBooks.length === 0) {
    return new Map();
  }

  const relMap = loadBookRelationsMap(
    db,
    libBooks.map((b) => b.id)
  );

  const buckets = new Map<
    string,
    Array<{ title: string; sequence: string | null; primaryAuthor: string | null }>
  >();

  for (const book of libBooks) {
    const rel = relMap.get(book.id);
    const primarySeries =
      rel && rel.seriesList.length > 0
        ? rel.seriesList[0]!
        : book.series
          ? { name: book.series, sequence: book.seriesIndex }
          : null;

    if (!primarySeries?.name.trim()) continue;
    const key = primarySeries.name.trim().toLowerCase();
    if (filterSeriesKeys && !filterSeriesKeys.has(key)) continue;
    const primaryAuthor =
      rel && rel.authors.length > 0 ? rel.authors[0]!.name : (splitNames(book.author)[0] ?? null);

    const list = buckets.get(key) ?? [];
    list.push({
      title: book.title,
      sequence: primarySeries.sequence ?? null,
      primaryAuthor,
    });
    buckets.set(key, list);
  }

  const stats = new Map<string, SeriesAggregateStats>();

  for (const [seriesKey, entries] of buckets.entries()) {
    entries.sort((a, b) => compareSeriesSequence(a.sequence, b.sequence, a.title, b.title));

    let maxSequenceInt = 0;
    const authorCounts = new Map<string, { name: string; count: number; earliestRank: number }>();

    for (let rank = 0; rank < entries.length; rank++) {
      const entry = entries[rank]!;
      const seqMax = extractSequenceMaxInt(entry.sequence);
      if (seqMax !== null && seqMax > maxSequenceInt) {
        maxSequenceInt = seqMax;
      }

      if (entry.primaryAuthor) {
        const aKey = entry.primaryAuthor.trim().toLowerCase();
        const existing = authorCounts.get(aKey);
        if (existing) {
          existing.count += 1;
        } else {
          authorCounts.set(aKey, {
            name: entry.primaryAuthor.trim(),
            count: 1,
            earliestRank: rank,
          });
        }
      }
    }

    let canonicalAuthor: string | null = null;
    if (authorCounts.size > 0) {
      const ranked = Array.from(authorCounts.values()).sort((a, b) => {
        if (b.count !== a.count) return b.count - a.count;
        if (a.earliestRank !== b.earliestRank) return a.earliestRank - b.earliestRank;
        return naturalCompare(a.name, b.name);
      });
      canonicalAuthor = ranked[0]!.name;
    }

    stats.set(seriesKey, {
      maxSequenceInt,
      canonicalAuthor,
    });
  }

  return stats;
}

function resolveTargetBooks(
  db: AppDatabase,
  req: OrganizeRequest
): { targetBooks: Book[]; targetedSeriesId: string | null } {
  if (req.scope === 'library') {
    if (!req.libraryId) {
      throw new OrganizeValidationError('libraryId is required for library scope', 400);
    }
    const lib = db.select().from(libraries).where(eq(libraries.id, req.libraryId)).get();
    if (!lib) {
      throw new OrganizeValidationError('Library not found', 404);
    }
    const libBooks = db
      .select()
      .from(books)
      .where(and(eq(books.libraryId, req.libraryId), isNull(books.missingAt)))
      .all();
    libBooks.sort((a, b) => {
      const authorCmp = naturalCompare(a.author ?? '', b.author ?? '');
      if (authorCmp !== 0) return authorCmp;
      const seriesCmp = naturalCompare(a.series ?? '', b.series ?? '');
      if (seriesCmp !== 0) return seriesCmp;
      return compareSeriesSequence(a.seriesIndex, b.seriesIndex, a.title, b.title);
    });
    return { targetBooks: libBooks, targetedSeriesId: null };
  }

  if (req.scope === 'series') {
    if (!req.seriesId) {
      throw new OrganizeValidationError('seriesId is required for series scope', 400);
    }
    const seriesRow = db.select().from(series).where(eq(series.id, req.seriesId)).get();
    if (!seriesRow) {
      throw new OrganizeValidationError('Series not found', 404);
    }

    const joined = db
      .select({ book: books, sequence: bookSeries.sequence })
      .from(bookSeries)
      .innerJoin(books, eq(bookSeries.bookId, books.id))
      .where(
        req.libraryId
          ? and(
              eq(bookSeries.seriesId, req.seriesId),
              eq(books.libraryId, req.libraryId),
              isNull(books.missingAt)
            )
          : and(eq(bookSeries.seriesId, req.seriesId), isNull(books.missingAt))
      )
      .all();

    joined.sort((a, b) =>
      compareSeriesSequence(a.sequence, b.sequence, a.book.title, b.book.title)
    );
    return { targetBooks: joined.map((r) => r.book), targetedSeriesId: req.seriesId };
  }

  if (req.scope === 'book') {
    if (!req.bookId) {
      throw new OrganizeValidationError('bookId is required for book scope', 400);
    }
    const book = db.select().from(books).where(eq(books.id, req.bookId)).get();
    if (!book) {
      throw new OrganizeValidationError('Audiobook not found', 404);
    }
    return { targetBooks: [book], targetedSeriesId: null };
  }

  // scope === 'books'
  const uniqueIds = Array.from(new Set(req.bookIds ?? []));
  if (uniqueIds.length === 0) {
    throw new OrganizeValidationError('At least one bookId is required', 400);
  }
  const found = db.select().from(books).where(inArray(books.id, uniqueIds)).all();
  const byId = new Map(found.map((b) => [b.id, b]));
  const ordered: Book[] = [];
  for (const id of uniqueIds) {
    const b = byId.get(id);
    if (b) ordered.push(b);
  }
  return { targetBooks: ordered, targetedSeriesId: null };
}

function getEffectiveLibraryConfig(
  lib: Library | undefined,
  options: OrganizeRequest['options']
): LibraryOrganizationConfig {
  const filterErr = validateDistinctTitleFilters(options?.configOverride?.distinctTitleFilters);
  if (filterErr) {
    throw new OrganizeValidationError(`Distinct title filters: ${filterErr}`, 400);
  }
  const base = parseLibraryOrganizationConfig(lib?.organizationConfigJson);
  const patch: Partial<LibraryOrganizationConfig> = {
    ...(options?.configOverride ?? {}),
  };
  if (options?.renameAudioFiles !== undefined) {
    patch.renameAudioFiles = options.renameAudioFiles;
  }
  if (options?.cleanEmptyFolders !== undefined) {
    patch.cleanEmptyFolders = options.cleanEmptyFolders;
  }
  const merged = mergeLibraryOrganizationConfig(base, patch);
  const err = validateLibraryOrganizationConfig(merged);
  if (err) {
    throw new OrganizeValidationError(err, 400);
  }
  return merged;
}

/**
 * Evaluates whether each book's current database folder path and active track
 * filenames conform to its library's active organization schema settings.
 * Pinned books (`organizePathPinned = true`) are considered organized.
 * Runs purely against SQLite records (no filesystem I/O).
 */
export function evaluateBooksOrganizationStatus(
  db: AppDatabase,
  targetBooks: Book[],
  preloadedRelMap?: Map<string, BookRelationsDTO>
): Map<string, boolean> {
  const result = new Map<string, boolean>();
  if (targetBooks.length === 0) return result;

  const unpinnedBooks: Book[] = [];
  for (const book of targetBooks) {
    if (book.organizePathPinned) {
      result.set(book.id, true);
    } else if (!book.libraryId || book.missingAt !== null) {
      result.set(book.id, false);
    } else {
      unpinnedBooks.push(book);
    }
  }

  if (unpinnedBooks.length === 0) return result;

  const targetLibIds = Array.from(
    new Set(unpinnedBooks.map((b) => b.libraryId).filter((id): id is string => Boolean(id)))
  );
  const libRows =
    targetLibIds.length > 0
      ? db.select().from(libraries).where(inArray(libraries.id, targetLibIds)).all()
      : [];
  const libById = new Map(libRows.map((l) => [l.id, l]));

  const unpinnedIds = unpinnedBooks.map((b) => b.id);
  const missingRelIds = preloadedRelMap
    ? unpinnedIds.filter((id) => !preloadedRelMap.has(id))
    : unpinnedIds;
  const loadedRelMap = missingRelIds.length > 0 ? loadBookRelationsMap(db, missingRelIds) : null;

  const seriesKeysByLibId = new Map<string, Set<string>>();
  for (const book of unpinnedBooks) {
    const libId = book.libraryId!;
    const rel = preloadedRelMap?.get(book.id) ?? loadedRelMap?.get(book.id);
    const primarySeriesName =
      rel && rel.seriesList.length > 0 ? rel.seriesList[0]!.name : book.series;
    const trimmed = primarySeriesName?.trim().toLowerCase();
    if (!trimmed) continue;
    let set = seriesKeysByLibId.get(libId);
    if (!set) {
      set = new Set();
      seriesKeysByLibId.set(libId, set);
    }
    set.add(trimmed);
  }

  const configByLibId = new Map<string, LibraryOrganizationConfig>();
  const seriesStatsByLibId = new Map<string, Map<string, SeriesAggregateStats>>();
  for (const libId of targetLibIds) {
    configByLibId.set(
      libId,
      parseLibraryOrganizationConfig(libById.get(libId)?.organizationConfigJson)
    );
    const neededKeys = seriesKeysByLibId.get(libId);
    seriesStatsByLibId.set(
      libId,
      neededKeys && neededKeys.size > 0
        ? computeLibrarySeriesStats(db, libId, [], neededKeys)
        : new Map()
    );
  }

  const activeTracks = db
    .select({
      bookId: tracks.bookId,
      relativePath: tracks.relativePath,
      filename: tracks.filename,
      title: tracks.title,
      discNumber: tracks.discNumber,
      trackIndex: tracks.trackIndex,
    })
    .from(tracks)
    .where(and(inArray(tracks.bookId, unpinnedIds), isNull(tracks.missingAt)))
    .orderBy(asc(tracks.trackIndex))
    .all();

  const tracksByBookId = new Map<string, typeof activeTracks>();
  for (const t of activeTracks) {
    const list = tracksByBookId.get(t.bookId) ?? [];
    list.push(t);
    tracksByBookId.set(t.bookId, list);
  }

  for (const book of unpinnedBooks) {
    const libId = book.libraryId!;
    const lib = libById.get(libId);
    const libConfig = configByLibId.get(libId) ?? parseLibraryOrganizationConfig(undefined);
    const bookTracks = tracksByBookId.get(book.id) ?? [];

    if (bookTracks.length === 0) {
      result.set(book.id, false);
      continue;
    }

    const currentRel = normalizeRelPosix(book.relativePath);
    if (
      !currentRel ||
      isStandaloneFileBook(currentRel, {
        trackRelativePaths: bookTracks.map((t) => t.relativePath),
      })
    ) {
      result.set(book.id, false);
      continue;
    }

    const rel = preloadedRelMap?.get(book.id) ?? loadedRelMap?.get(book.id);
    const primarySeries =
      rel && rel.seriesList.length > 0
        ? rel.seriesList[0]!
        : book.series
          ? { id: '', name: book.series, sequence: book.seriesIndex }
          : null;

    const bookAuthors =
      rel && rel.authors.length > 0 ? rel.authors.map((a) => a.name) : splitNames(book.author);
    const bookPrimaryAuthor = bookAuthors[0] ?? null;
    const bookNarrators =
      rel && rel.narrators.length > 0
        ? rel.narrators.map((n) => n.name)
        : splitNames(book.narrator);

    const seriesStats = primarySeries?.name
      ? seriesStatsByLibId.get(libId)?.get(primarySeries.name.trim().toLowerCase())
      : undefined;

    const effectiveAuthor =
      primarySeries && libConfig.groupMultiAuthorSeries && seriesStats?.canonicalAuthor
        ? seriesStats.canonicalAuthor
        : bookPrimaryAuthor;

    const templateCtx: OrganizeBookTemplateContext = {
      title: book.title,
      subtitle: book.subtitle,
      author: effectiveAuthor,
      bookAuthor: bookPrimaryAuthor,
      authors: bookAuthors,
      series: primarySeries?.name ?? null,
      seriesIndex: primarySeries?.sequence ?? null,
      seriesMaxInt: seriesStats?.maxSequenceInt ?? null,
      publishedYear: book.publishedYear,
      publishedDate: book.publishedDate,
      narrator: bookNarrators[0] ?? null,
      narrators: bookNarrators,
      asin: book.asin,
      publisher: book.publisher,
      libraryName: lib?.name ?? null,
    };

    const folderRender = renderBookFolderPath(libConfig, templateCtx);
    const schemaTargetRel = folderRender.relativePath
      ? normalizeRelPosix(folderRender.relativePath)
      : '';

    if (!schemaTargetRel || currentRel !== schemaTargetRel) {
      result.set(book.id, false);
      continue;
    }

    let tracksMatch = true;
    const seenTrackTargetsLower = new Set<string>();
    for (let idx = 0; idx < bookTracks.length; idx++) {
      const t = bookTracks[idx]!;
      const curTrackRel = normalizeRelPosix(t.relativePath);
      let schemaTargetTrackRel: string;

      if (libConfig.renameAudioFiles) {
        const rendered = renderTrackFilename(libConfig, templateCtx, {
          trackIndex: idx,
          totalTracks: bookTracks.length,
          originalFilename: t.filename,
          trackTitle: t.title,
          discNumber: t.discNumber,
          folderName: folderRender.folderName,
        });
        schemaTargetTrackRel = `${schemaTargetRel}/${rendered.filename}`;
      } else {
        const curRelInsideBook = curTrackRel.startsWith(`${currentRel}/`)
          ? curTrackRel.slice(currentRel.length + 1)
          : t.filename;
        schemaTargetTrackRel = `${schemaTargetRel}/${curRelInsideBook}`;
      }

      const lowerKey = schemaTargetTrackRel.toLowerCase();
      if (curTrackRel !== schemaTargetTrackRel || seenTrackTargetsLower.has(lowerKey)) {
        tracksMatch = false;
        break;
      }
      seenTrackTargetsLower.add(lowerKey);
    }

    result.set(book.id, tracksMatch);
  }

  return result;
}

export function planOrganization(
  deps: { db: AppDatabase; config: AppConfig; embedder: MetadataEmbedder },
  req: OrganizeRequest
): InternalOrganizePlan {
  const { db, config, embedder } = deps;
  const { targetBooks, targetedSeriesId } = resolveTargetBooks(db, req);

  if (req.targetFolderId && !req.targetLibraryId) {
    throw new OrganizeValidationError(
      'targetLibraryId is required when targetFolderId is specified',
      400
    );
  }

  let resolvedTargetLibrary: Library | null = null;
  let resolvedTargetFolder: LibraryFolder | null = null;
  if (req.targetLibraryId) {
    resolvedTargetLibrary =
      db.select().from(libraries).where(eq(libraries.id, req.targetLibraryId)).get() ?? null;
    if (!resolvedTargetLibrary) {
      throw new OrganizeValidationError('Target library not found', 404);
    }

    const targetLibFolders = db
      .select()
      .from(libraryFolders)
      .where(eq(libraryFolders.libraryId, resolvedTargetLibrary.id))
      .orderBy(asc(libraryFolders.createdAt))
      .all();

    if (req.targetFolderId) {
      resolvedTargetFolder = targetLibFolders.find((f) => f.id === req.targetFolderId) ?? null;
      if (!resolvedTargetFolder) {
        throw new OrganizeValidationError('Target folder not found in target library', 404);
      }
    } else {
      resolvedTargetFolder = targetLibFolders[0] ?? null;
      if (!resolvedTargetFolder) {
        throw new OrganizeValidationError('Target library has no folders configured', 400);
      }
    }

    if (!existsSync(resolve(resolvedTargetFolder.fullPath))) {
      throw new OrganizeValidationError('Target library folder does not exist on disk', 400);
    }
  }

  const initialAffectedLibraryIds = Array.from(
    new Set([req.libraryId, req.targetLibraryId].filter((id): id is string => Boolean(id)))
  );

  if (targetBooks.length === 0) {
    return {
      plan: {
        totalBooks: 0,
        willMoveCount: 0,
        unchangedCount: 0,
        pinnedCount: 0,
        conflictCount: 0,
        skippedCount: 0,
        totalTrackRenames: 0,
        items: [],
      },
      affectedLibraryIds: initialAffectedLibraryIds,
      cleanEmptyFoldersByBookId: new Map(),
      srcHasNestedOtherBooksByBookId: new Map(),
      pinPathByBookId: new Map(),
    };
  }

  const sourceLibIds = targetBooks
    .map((b) => b.libraryId)
    .filter((id): id is string => Boolean(id));
  const targetLibIds = Array.from(
    new Set([...sourceLibIds, ...(resolvedTargetLibrary ? [resolvedTargetLibrary.id] : [])])
  );
  const libRows =
    targetLibIds.length > 0
      ? db.select().from(libraries).where(inArray(libraries.id, targetLibIds)).all()
      : [];
  const libById = new Map(libRows.map((l) => [l.id, l]));

  // Validate effective config per library up front
  const effectiveConfigByLibId = new Map<string, LibraryOrganizationConfig>();
  for (const libId of targetLibIds) {
    effectiveConfigByLibId.set(libId, getEffectiveLibraryConfig(libById.get(libId), req.options));
  }
  const fallbackConfig = getEffectiveLibraryConfig(undefined, req.options);

  // Load folder root paths
  const allFolders = db.select().from(libraryFolders).all();
  const folderPathById = new Map(allFolders.map((f) => [f.id, f.fullPath]));

  // Pre-compute per-library series stats for consistent auto-padding & multi-author grouping
  const seriesStatsByLibId = new Map<string, Map<string, SeriesAggregateStats>>();
  for (const libId of targetLibIds) {
    const extraBooks =
      resolvedTargetLibrary && libId === resolvedTargetLibrary.id ? targetBooks : [];
    seriesStatsByLibId.set(libId, computeLibrarySeriesStats(db, libId, extraBooks));
  }

  // Load relations and active tracks for all target books
  const targetBookIds = targetBooks.map((b) => b.id);
  const relMap = loadBookRelationsMap(db, targetBookIds);
  const allTargetTracks = db
    .select()
    .from(tracks)
    .where(and(inArray(tracks.bookId, targetBookIds), isNull(tracks.missingAt)))
    .orderBy(asc(tracks.trackIndex))
    .all();
  const tracksByBookId = new Map<string, Track[]>();
  for (const t of allTargetTracks) {
    const list = tracksByBookId.get(t.bookId) ?? [];
    list.push(t);
    tracksByBookId.set(t.bookId, list);
  }

  // Load ALL books in every touched folder root (including soft-deleted tombstones)
  // for nested-book checks and unique-index collision checks.
  const touchedFolderIds = Array.from(
    new Set([
      ...targetBooks.map((b) => b.folderId).filter((id): id is string => Boolean(id)),
      ...(resolvedTargetFolder ? [resolvedTargetFolder.id] : []),
    ])
  );
  const allBooksInTouchedFolders =
    touchedFolderIds.length > 0
      ? db.select().from(books).where(inArray(books.folderId, touchedFolderIds)).all()
      : db.select().from(books).all();

  const dbBooksByFolderKey = new Map<string, Book[]>();
  for (const b of allBooksInTouchedFolders) {
    const root = b.folderId
      ? (folderPathById.get(b.folderId) ?? config.AUDIOBOOKS_DIR)
      : config.AUDIOBOOKS_DIR;
    const key = `${b.folderId ?? ''}::${resolve(root)}`;
    const list = dbBooksByFolderKey.get(key) ?? [];
    list.push(b);
    dbBooksByFolderKey.set(key, list);
  }

  const cleanEmptyFoldersByBookId = new Map<string, boolean>();
  const srcHasNestedOtherBooksByBookId = new Map<string, boolean>();
  const pinPathByBookId = new Map<string, boolean>();
  const items: OrganizeBookPlanItem[] = [];

  for (const book of targetBooks) {
    const effectiveTargetLibraryId = resolvedTargetLibrary
      ? resolvedTargetLibrary.id
      : (book.libraryId ?? '');
    const effectiveTargetFolderId = resolvedTargetFolder
      ? resolvedTargetFolder.id
      : (book.folderId ?? null);

    const folderFullPath = resolve(
      book.folderId
        ? (folderPathById.get(book.folderId) ?? config.AUDIOBOOKS_DIR)
        : config.AUDIOBOOKS_DIR
    );
    const targetFolderFullPath = resolvedTargetFolder
      ? resolve(resolvedTargetFolder.fullPath)
      : folderFullPath;

    const libraryChanged = Boolean(
      book.libraryId && effectiveTargetLibraryId && effectiveTargetLibraryId !== book.libraryId
    );
    const folderRootChanged =
      effectiveTargetFolderId !== (book.folderId ?? null) ||
      targetFolderFullPath !== folderFullPath;
    const isCrossLocationMove = libraryChanged || folderRootChanged;

    const targetLib = effectiveTargetLibraryId ? libById.get(effectiveTargetLibraryId) : undefined;
    const libConfig = effectiveTargetLibraryId
      ? (effectiveConfigByLibId.get(effectiveTargetLibraryId) ?? fallbackConfig)
      : fallbackConfig;
    cleanEmptyFoldersByBookId.set(book.id, libConfig.cleanEmptyFolders);

    const folderKey = `${book.folderId ?? ''}::${folderFullPath}`;
    const currentRel = normalizeRelPosix(book.relativePath);
    const rel: BookRelationsDTO | undefined = relMap.get(book.id);
    const bookTracks = tracksByBookId.get(book.id) ?? [];
    const currentPathKind: 'folder' | 'file' = isStandaloneFileBook(currentRel, {
      trackRelativePaths: bookTracks.map((t) => t.relativePath),
      absBookPath: resolve(folderFullPath, currentRel),
    })
      ? 'file'
      : 'folder';

    const primarySeries =
      rel && rel.seriesList.length > 0
        ? rel.seriesList[0]!
        : book.series
          ? { id: '', name: book.series, sequence: book.seriesIndex }
          : null;

    const rawBookOverride = req.bookOverrides?.[book.id];
    const hasManualFolder = rawBookOverride?.targetRelativePath !== undefined;
    const rawTrackOverrides = rawBookOverride?.trackFilenames;
    const activeTrackOverrideEntries = rawTrackOverrides
      ? Object.entries(rawTrackOverrides).filter(([, val]) => val.trim().length > 0)
      : [];
    const trackOverridesById = new Map(activeTrackOverrideEntries);
    const hasManualTracks = trackOverridesById.size > 0;
    const hasManualOverride = hasManualFolder || hasManualTracks;
    const isPathPinned = Boolean(book.organizePathPinned);
    const effectivePinPath =
      rawBookOverride?.pinPath !== undefined
        ? rawBookOverride.pinPath
        : isCrossLocationMove
          ? false
          : isPathPinned;

    const makeUnchangedTracks = (): OrganizeTrackChange[] =>
      bookTracks.map((t) => {
        const curTrackRel = normalizeRelPosix(t.relativePath);
        return {
          trackId: t.id,
          currentRelativePath: curTrackRel,
          targetRelativePath: curTrackRel,
          currentFilename: t.filename,
          targetFilename: t.filename,
          schemaTargetFilename: t.filename,
          hasManualOverride: false,
          changed: false,
        };
      });

    const makeBaseItem = (
      status: OrganizeBookPlanItem['status'],
      reason: string | null,
      targetRelativePath = currentRel,
      trackChanges: OrganizeTrackChange[] = [],
      warnings: string[] = [],
      folderChanged = false,
      trackRenameCount = 0,
      extra?: {
        schemaTargetRelativePath?: string;
        hasManualOverride?: boolean;
        pinPathAfterMove?: boolean;
      }
    ): OrganizeBookPlanItem => ({
      bookId: book.id,
      libraryId: book.libraryId ?? '',
      folderId: book.folderId ?? null,
      folderFullPath,
      targetLibraryId: effectiveTargetLibraryId,
      targetFolderId: effectiveTargetFolderId,
      targetFolderFullPath,
      libraryChanged,
      title: book.title,
      author: book.author,
      series: primarySeries?.name ?? null,
      seriesIndex: primarySeries?.sequence ?? null,
      status,
      reason,
      warnings,
      currentRelativePath: currentRel,
      targetRelativePath,
      schemaTargetRelativePath: extra?.schemaTargetRelativePath ?? targetRelativePath,
      currentPathKind,
      folderChanged,
      trackRenameCount,
      isPathPinned,
      hasManualOverride: extra?.hasManualOverride ?? false,
      pinPathAfterMove: extra?.pinPathAfterMove ?? effectivePinPath,
      tracks: trackChanges,
    });

    if (!book.libraryId) {
      items.push(makeBaseItem('skipped', 'Book is not assigned to a library'));
      continue;
    }

    if (book.missingAt !== null) {
      items.push(makeBaseItem('skipped', 'Book files are marked missing on disk'));
      continue;
    }

    if (bookTracks.length === 0) {
      items.push(makeBaseItem('skipped', 'Book has no active audio tracks'));
      continue;
    }

    const srcAbs = resolve(folderFullPath, currentRel);
    if (!currentRel || !isStrictlyInsideRoot(folderFullPath, srcAbs)) {
      items.push(makeBaseItem('skipped', 'Source path is outside library root folder'));
      continue;
    }

    if (!existsSync(srcAbs)) {
      items.push(makeBaseItem('skipped', 'Source path does not exist on disk'));
      continue;
    }

    const missingTrack = bookTracks.find((t) => {
      const tAbs = resolve(folderFullPath, normalizeRelPosix(t.relativePath));
      return !isStrictlyInsideRoot(folderFullPath, tAbs) || !existsSync(tAbs);
    });
    if (missingTrack) {
      items.push(makeBaseItem('skipped', `Audio track missing on disk: ${missingTrack.filename}`));
      continue;
    }

    if (embedder.getJob(book.id)?.status === 'running') {
      items.push(
        makeBaseItem(
          'conflict',
          'Metadata embedding is currently running for this book',
          currentRel,
          makeUnchangedTracks()
        )
      );
      continue;
    }

    // Check if another DB book lives inside this source folder
    const folderDbBooks = dbBooksByFolderKey.get(folderKey) ?? [];
    const srcHasNestedOtherBooks =
      currentPathKind === 'folder' &&
      folderDbBooks.some((other) => {
        if (other.id === book.id) return false;
        const otherRel = normalizeRelPosix(other.relativePath);
        return (
          isStrictlyDescendantCaseInsensitive(otherRel, currentRel) ||
          otherRel.toLowerCase() === currentRel.toLowerCase()
        );
      });
    srcHasNestedOtherBooksByBookId.set(book.id, srcHasNestedOtherBooks);

    // Build template context using series-level stats
    const bookAuthors =
      rel && rel.authors.length > 0 ? rel.authors.map((a) => a.name) : splitNames(book.author);
    const bookPrimaryAuthor = bookAuthors[0] ?? null;
    const bookNarrators =
      rel && rel.narrators.length > 0
        ? rel.narrators.map((n) => n.name)
        : splitNames(book.narrator);

    const seriesStats = primarySeries?.name
      ? seriesStatsByLibId
          .get(effectiveTargetLibraryId)
          ?.get(primarySeries.name.trim().toLowerCase())
      : undefined;

    const effectiveAuthor =
      primarySeries && libConfig.groupMultiAuthorSeries && seriesStats?.canonicalAuthor
        ? seriesStats.canonicalAuthor
        : bookPrimaryAuthor;

    const templateCtx: OrganizeBookTemplateContext = {
      title: book.title,
      subtitle: book.subtitle,
      author: effectiveAuthor,
      bookAuthor: bookPrimaryAuthor,
      authors: bookAuthors,
      series: primarySeries?.name ?? null,
      seriesIndex: primarySeries?.sequence ?? null,
      seriesMaxInt: seriesStats?.maxSequenceInt ?? null,
      publishedYear: book.publishedYear,
      publishedDate: book.publishedDate,
      narrator: bookNarrators[0] ?? null,
      narrators: bookNarrators,
      asin: book.asin,
      publisher: book.publisher,
      libraryName: targetLib?.name ?? null,
    };

    const folderRender = renderBookFolderPath(libConfig, templateCtx);
    const schemaTargetRel = folderRender.relativePath
      ? normalizeRelPosix(folderRender.relativePath)
      : '';

    // Pinned books are skipped by automatic schema runs unless an explicit manual override or cross-library/folder move is requested
    if (isPathPinned && !hasManualOverride && !isCrossLocationMove) {
      items.push(
        makeBaseItem('pinned', null, currentRel, makeUnchangedTracks(), [], false, 0, {
          schemaTargetRelativePath: schemaTargetRel,
          hasManualOverride: false,
          pinPathAfterMove: true,
        })
      );
      continue;
    }

    let targetFolderRel: string;
    let effectiveFolderName: string;
    let warnings: string[];

    if (hasManualFolder) {
      const manualValidation = validateAndNormalizeManualFolderPath(
        rawBookOverride!.targetRelativePath!
      );
      if (manualValidation.error !== null) {
        items.push(
          makeBaseItem(
            'conflict',
            manualValidation.error,
            rawBookOverride!.targetRelativePath!.trim(),
            makeUnchangedTracks(),
            [],
            true,
            0,
            {
              schemaTargetRelativePath: schemaTargetRel,
              hasManualOverride: true,
              pinPathAfterMove: effectivePinPath,
            }
          )
        );
        continue;
      }
      targetFolderRel = manualValidation.normalizedPath;
      effectiveFolderName = manualValidation.folderName;
      warnings = [];
    } else if (
      isPathPinned &&
      hasManualTracks &&
      currentPathKind === 'folder' &&
      !isCrossLocationMove
    ) {
      // Track-filename-only manual edit on an already-pinned folder book: keep its pinned folder
      targetFolderRel = currentRel;
      effectiveFolderName = posix.basename(currentRel);
      warnings = [];
    } else {
      warnings = [...folderRender.warnings];
      if (!folderRender.relativePath) {
        items.push(
          makeBaseItem(
            'conflict',
            'Organization template produced an empty folder path',
            '',
            makeUnchangedTracks(),
            warnings,
            false,
            0,
            {
              schemaTargetRelativePath: '',
              hasManualOverride,
              pinPathAfterMove: effectivePinPath,
            }
          )
        );
        continue;
      }
      targetFolderRel = schemaTargetRel;
      effectiveFolderName = folderRender.folderName;
    }

    const targetFolderAbs = resolve(targetFolderFullPath, targetFolderRel);
    if (!isStrictlyInsideRoot(targetFolderFullPath, targetFolderAbs)) {
      items.push(
        makeBaseItem(
          'conflict',
          hasManualFolder
            ? 'Manual target folder resolves outside the library root folder'
            : 'Organization template resolved outside the library root folder',
          targetFolderRel,
          makeUnchangedTracks(),
          warnings,
          false,
          0,
          {
            schemaTargetRelativePath: schemaTargetRel,
            hasManualOverride,
            pinPathAfterMove: effectivePinPath,
          }
        )
      );
      continue;
    }

    if (
      !hasManualFolder &&
      targetedSeriesId &&
      primarySeries?.id &&
      primarySeries.id !== targetedSeriesId
    ) {
      warnings.push(`Primary series "${primarySeries.name}" determines folder placement`);
    }
    if (currentPathKind === 'file') {
      warnings.push(
        'Standalone file will be moved into its own folder (sidecars normalized to metadata.json / cover.*)'
      );
    }
    if (srcHasNestedOtherBooks) {
      warnings.push(
        'Source folder contains nested books — only this book’s audio and sidecar files will move'
      );
    }

    // Compute per-track targets
    const ownCurrentTrackRelsLower = new Set(
      bookTracks.map((bt) => normalizeRelPosix(bt.relativePath).toLowerCase())
    );
    const trackChanges: OrganizeTrackChange[] = [];
    const seenTrackTargetsLower = new Set<string>();
    let hasTrackCollision = false;
    let trackValidationError: string | null = null;
    let trackDiskCollisionError: string | null = null;
    let trackRenameCount = 0;
    let maxFullPathLen = targetFolderAbs.length;

    for (let idx = 0; idx < bookTracks.length; idx++) {
      const t = bookTracks[idx]!;
      const curTrackRel = normalizeRelPosix(t.relativePath);
      const curRelInsideBook =
        currentPathKind === 'folder' && curTrackRel.startsWith(`${currentRel}/`)
          ? curTrackRel.slice(currentRel.length + 1)
          : t.filename;

      let schemaTargetFilename: string;
      let schemaTargetTrackRel: string;

      if (libConfig.renameAudioFiles) {
        const rendered = renderTrackFilename(libConfig, templateCtx, {
          trackIndex: idx,
          totalTracks: bookTracks.length,
          originalFilename: t.filename,
          trackTitle: t.title,
          discNumber: t.discNumber,
          folderName: effectiveFolderName,
        });
        schemaTargetFilename = rendered.filename;
        schemaTargetTrackRel = `${targetFolderRel}/${schemaTargetFilename}`;
      } else if (currentPathKind === 'file') {
        schemaTargetFilename = t.filename;
        schemaTargetTrackRel = `${targetFolderRel}/${schemaTargetFilename}`;
      } else {
        schemaTargetFilename = basename(curRelInsideBook);
        schemaTargetTrackRel = `${targetFolderRel}/${curRelInsideBook}`;
      }

      const rawManualTrackName = trackOverridesById.get(t.id);
      let targetFilename: string;
      let targetTrackRel: string;
      let trackHasManualOverride = false;

      if (rawManualTrackName !== undefined) {
        trackHasManualOverride = true;
        const trackVal = validateAndNormalizeManualTrackFilename(rawManualTrackName, t.filename);
        if (trackVal.error !== null) {
          if (!trackValidationError) {
            trackValidationError = `${t.filename}: ${trackVal.error}`;
          }
          targetFilename = rawManualTrackName.trim();
          targetTrackRel = `${targetFolderRel}/${targetFilename}`;
        } else {
          targetFilename = trackVal.filename;
          targetTrackRel = `${targetFolderRel}/${targetFilename}`;
        }
      } else {
        targetFilename = schemaTargetFilename;
        targetTrackRel = schemaTargetTrackRel;
      }

      const targetRelInsideBook = targetTrackRel.startsWith(`${targetFolderRel}/`)
        ? targetTrackRel.slice(targetFolderRel.length + 1)
        : targetFilename;
      const renamedInsideBook = curRelInsideBook !== targetRelInsideBook;

      if (renamedInsideBook) {
        trackRenameCount++;
      }

      const targetTrackAbs = resolve(targetFolderFullPath, targetTrackRel);
      if (!isStrictlyInsideRoot(targetFolderFullPath, targetTrackAbs)) {
        if (!trackValidationError) {
          trackValidationError = `${t.filename}: Target filename resolved outside the library root`;
        }
      }

      if (targetTrackAbs.length > maxFullPathLen) {
        maxFullPathLen = targetTrackAbs.length;
      }

      const lowerKey = targetTrackRel.toLowerCase();
      if (seenTrackTargetsLower.has(lowerKey)) {
        hasTrackCollision = true;
      } else {
        seenTrackTargetsLower.add(lowerKey);
      }

      // Guard against overwriting an unrelated file already on disk when renaming in-place
      if (
        !trackValidationError &&
        !isCrossLocationMove &&
        currentRel === targetFolderRel &&
        curTrackRel !== targetTrackRel &&
        !ownCurrentTrackRelsLower.has(lowerKey) &&
        existsSync(targetTrackAbs) &&
        !isSameInode(resolve(folderFullPath, curTrackRel), targetTrackAbs)
      ) {
        if (!trackDiskCollisionError) {
          trackDiskCollisionError = `Target audio filename already exists on disk: ${targetFilename}`;
        }
      }

      trackChanges.push({
        trackId: t.id,
        currentRelativePath: curTrackRel,
        targetRelativePath: targetTrackRel,
        currentFilename: t.filename,
        targetFilename,
        schemaTargetFilename,
        hasManualOverride: trackHasManualOverride,
        changed: curTrackRel !== targetTrackRel || isCrossLocationMove,
      });
    }

    if (trackValidationError) {
      items.push(
        makeBaseItem(
          'conflict',
          trackValidationError,
          targetFolderRel,
          trackChanges,
          warnings,
          currentRel !== targetFolderRel || isCrossLocationMove,
          trackRenameCount,
          {
            schemaTargetRelativePath: schemaTargetRel,
            hasManualOverride,
            pinPathAfterMove: effectivePinPath,
          }
        )
      );
      continue;
    }

    if (hasTrackCollision) {
      items.push(
        makeBaseItem(
          'conflict',
          'Multiple tracks resolved to the same filename',
          targetFolderRel,
          trackChanges,
          warnings,
          currentRel !== targetFolderRel || isCrossLocationMove,
          trackRenameCount,
          {
            schemaTargetRelativePath: schemaTargetRel,
            hasManualOverride,
            pinPathAfterMove: effectivePinPath,
          }
        )
      );
      continue;
    }

    if (trackDiskCollisionError) {
      items.push(
        makeBaseItem(
          'conflict',
          trackDiskCollisionError,
          targetFolderRel,
          trackChanges,
          warnings,
          currentRel !== targetFolderRel || isCrossLocationMove,
          trackRenameCount,
          {
            schemaTargetRelativePath: schemaTargetRel,
            hasManualOverride,
            pinPathAfterMove: effectivePinPath,
          }
        )
      );
      continue;
    }

    if (maxFullPathLen > MAX_WINDOWS_PATH_WARNING) {
      warnings.push(
        `Full path is ${maxFullPathLen} characters (may exceed Windows 260-character MAX_PATH limit)`
      );
    }

    const folderChanged = currentRel !== targetFolderRel || isCrossLocationMove;
    const anyTrackChanged = trackChanges.some((t) => t.changed);

    if (!folderChanged && !anyTrackChanged) {
      items.push(
        makeBaseItem(
          isPathPinned ? 'pinned' : 'unchanged',
          null,
          targetFolderRel,
          trackChanges,
          warnings,
          false,
          0,
          {
            schemaTargetRelativePath: schemaTargetRel,
            hasManualOverride,
            pinPathAfterMove: effectivePinPath,
          }
        )
      );
      continue;
    }

    if (rawBookOverride?.pinPath !== undefined) {
      pinPathByBookId.set(book.id, rawBookOverride.pinPath);
    } else if (isCrossLocationMove && isPathPinned) {
      pinPathByBookId.set(book.id, false);
    }

    items.push(
      makeBaseItem(
        'move',
        null,
        targetFolderRel,
        trackChanges,
        warnings,
        folderChanged,
        trackRenameCount,
        {
          schemaTargetRelativePath: schemaTargetRel,
          hasManualOverride,
          pinPathAfterMove: effectivePinPath,
        }
      )
    );
  }

  // Cross-book & on-disk conflict detection (fixed-point loop so cascading conflicts settle)
  const itemById = new Map(items.map((it) => [it.bookId, it]));
  const srcKeyOf = (it: OrganizeBookPlanItem): string =>
    `${it.folderId ?? ''}::${it.folderFullPath}`;
  const dstKeyOf = (it: OrganizeBookPlanItem): string =>
    `${it.targetFolderId ?? ''}::${it.targetFolderFullPath}`;

  // 1. Intra-batch target overlaps (exact match or ancestor/descendant nesting)
  const itemsByTargetFolderKey = new Map<string, OrganizeBookPlanItem[]>();
  for (const item of items) {
    if (item.status !== 'move') continue;
    const key = dstKeyOf(item);
    const list = itemsByTargetFolderKey.get(key) ?? [];
    list.push(item);
    itemsByTargetFolderKey.set(key, list);
  }

  for (const group of itemsByTargetFolderKey.values()) {
    for (let i = 0; i < group.length; i++) {
      const a = group[i]!;
      for (let j = i + 1; j < group.length; j++) {
        const b = group[j]!;
        if (pathsOverlapCaseInsensitive(a.targetRelativePath, b.targetRelativePath)) {
          if (a.status === 'move') {
            a.status = 'conflict';
            a.reason = `Target folder conflicts with "${b.title}" in this batch`;
          }
          if (b.status === 'move') {
            b.status = 'conflict';
            b.reason = `Target folder conflicts with "${a.title}" in this batch`;
          }
        }
      }
    }
  }

  // 2. Fixed-point check against stationary DB books & non-empty unmanaged disk paths
  let changed = true;
  while (changed) {
    changed = false;

    const movingItemsBySrcFolderKey = new Map<string, OrganizeBookPlanItem[]>();
    const movingBookIds = new Set<string>();
    for (const item of items) {
      if (item.status === 'move') {
        movingBookIds.add(item.bookId);
        const key = srcKeyOf(item);
        const list = movingItemsBySrcFolderKey.get(key) ?? [];
        list.push(item);
        movingItemsBySrcFolderKey.set(key, list);
      }
    }

    for (const item of items) {
      if (item.status !== 'move') continue;
      const dstKey = dstKeyOf(item);
      const folderDbBooks = dbBooksByFolderKey.get(dstKey) ?? [];

      // Check against all non-moving DB books in the target folder root
      for (const other of folderDbBooks) {
        if (other.id === item.bookId) continue;
        if (movingBookIds.has(other.id)) continue;

        const otherRel = normalizeRelPosix(other.relativePath);
        const otherIsFile = isStandaloneFileBook(otherRel, {
          absBookPath: resolve(item.targetFolderFullPath, otherRel),
        });
        const overlaps = otherIsFile
          ? otherRel.toLowerCase() === item.targetRelativePath.toLowerCase() ||
            isStrictlyDescendantCaseInsensitive(otherRel, item.targetRelativePath)
          : pathsOverlapCaseInsensitive(item.targetRelativePath, otherRel);

        if (overlaps) {
          const described = describeBookPathConflict(item.targetRelativePath, other);
          item.status = 'conflict';
          item.reason = described.reason;
          item.conflictBook = described.conflictBook;
          changed = true;
          break;
        }
      }
      if (item.status !== 'move') continue;

      // Check on-disk destination if folder is actually changing or moving across roots
      if (item.folderChanged) {
        const srcRoot = resolve(item.folderFullPath);
        const dstRoot = resolve(item.targetFolderFullPath);
        const isSameRoot = srcRoot === dstRoot;
        const srcAbs = resolve(srcRoot, item.currentRelativePath);
        const dstAbs = resolve(dstRoot, item.targetRelativePath);
        const isCaseOnlySelfPath =
          isSameRoot &&
          item.currentPathKind === 'folder' &&
          srcAbs.toLowerCase() === dstAbs.toLowerCase();
        if (!isCaseOnlySelfPath && existsSync(dstAbs)) {
          const isCaseOnlySelf =
            isSameRoot && item.currentPathKind === 'folder' && isSameInode(srcAbs, dstAbs);

          const isSelfAncestor =
            isSameRoot &&
            item.currentPathKind === 'folder' &&
            isStrictlyDescendantCaseInsensitive(
              item.currentRelativePath,
              item.targetRelativePath
            ) &&
            ancestorContainsOnlyDescendantChain(dstAbs, srcAbs);

          const isSelfDescendant =
            isSameRoot &&
            item.currentPathKind === 'folder' &&
            isStrictlyDescendantCaseInsensitive(item.targetRelativePath, item.currentRelativePath);

          const folderMovers = movingItemsBySrcFolderKey.get(dstKey) ?? [];
          const occupiedByMovingBatchBook = folderMovers.some(
            (other) =>
              other.bookId !== item.bookId &&
              other.folderChanged &&
              pathsOverlapCaseInsensitive(item.targetRelativePath, other.currentRelativePath)
          );

          if (
            !isCaseOnlySelf &&
            !isSelfAncestor &&
            !isSelfDescendant &&
            !occupiedByMovingBatchBook &&
            !isEmptyDir(dstAbs)
          ) {
            item.status = 'conflict';
            item.reason = 'Destination path already exists on disk and is not empty';
            changed = true;
          }
        }
      }
    }
  }

  let willMoveCount = 0;
  let unchangedCount = 0;
  let pinnedCount = 0;
  let conflictCount = 0;
  let skippedCount = 0;
  let totalTrackRenames = 0;

  for (const item of items) {
    if (item.status === 'move') {
      willMoveCount++;
      totalTrackRenames += item.trackRenameCount;
    } else if (item.status === 'unchanged') {
      unchangedCount++;
    } else if (item.status === 'pinned') {
      pinnedCount++;
    } else if (item.status === 'conflict') {
      conflictCount++;
    } else {
      skippedCount++;
    }
  }

  // Ensure any stale references in itemById aren't needed
  void itemById;

  return {
    plan: {
      totalBooks: items.length,
      willMoveCount,
      unchangedCount,
      pinnedCount,
      conflictCount,
      skippedCount,
      totalTrackRenames,
      items,
    },
    affectedLibraryIds: targetLibIds,
    cleanEmptyFoldersByBookId,
    srcHasNestedOtherBooksByBookId,
    pinPathByBookId,
  };
}

async function renameBookTracksTwoPhase(
  bookAbsDir: string,
  trackMoves: Array<{
    trackId: string;
    srcAbs: string;
    dstAbs: string;
  }>,
  moveOptions?: MovePathSafeOptions
): Promise<void> {
  const changing = trackMoves.filter((m) => m.srcAbs !== m.dstAbs);
  if (changing.length === 0) return;

  const staged: Array<{ trackId: string; origSrc: string; tempAbs: string; dstAbs: string }> = [];
  const finalized: Array<{ origSrc: string; dstAbs: string }> = [];
  const rollbackOptions = moveOptions ? { ...moveOptions, signal: undefined } : undefined;

  try {
    // Phase 1: move all changing tracks to unique temporary siblings inside bookAbsDir
    for (const move of changing) {
      const ext = extname(move.srcAbs);
      const tempAbs = join(bookAbsDir, `${ORG_TRACK_TMP_PREFIX}${move.trackId}${ext}`);
      await movePathSafe(move.srcAbs, tempAbs, moveOptions);
      staged.push({
        trackId: move.trackId,
        origSrc: move.srcAbs,
        tempAbs,
        dstAbs: move.dstAbs,
      });
    }

    // Phase 2: move all temp files to their final filenames
    for (const s of staged) {
      mkdirSync(dirname(s.dstAbs), { recursive: true });
      if (s.origSrc.toLowerCase() === s.dstAbs.toLowerCase()) {
        evictStaleCifsDentry(s.dstAbs, 'file');
      }
      if (existsSync(s.dstAbs)) {
        throw new Error(`Destination audio file already exists: ${basename(s.dstAbs)}`);
      }
      await movePathSafe(s.tempAbs, s.dstAbs, moveOptions);
      finalized.push({ origSrc: s.origSrc, dstAbs: s.dstAbs });
    }
  } catch (err) {
    // Roll back finalized tracks first, then remaining staged tracks
    for (let i = finalized.length - 1; i >= 0; i--) {
      const f = finalized[i]!;
      try {
        mkdirSync(dirname(f.origSrc), { recursive: true });
        if (existsSync(f.dstAbs)) await movePathSafe(f.dstAbs, f.origSrc, rollbackOptions);
      } catch {
        // best-effort rollback
      }
    }
    for (let i = staged.length - 1; i >= 0; i--) {
      const s = staged[i]!;
      try {
        if (existsSync(s.tempAbs)) {
          mkdirSync(dirname(s.origSrc), { recursive: true });
          await movePathSafe(s.tempAbs, s.origSrc, rollbackOptions);
        }
      } catch {
        // best-effort rollback
      }
    }
    throw err;
  }

  // Clean up any now-empty subdirectories inside bookAbsDir (e.g. flattened CD1/CD2)
  for (const move of changing) {
    const oldDir = dirname(move.srcAbs);
    if (oldDir !== bookAbsDir) {
      cleanupEmptyAncestorDirs(oldDir, bookAbsDir);
    }
  }
}

/**
 * On Linux CIFS/SMB mounts with `cache=strict` / `actimeo>0`, probing a case-variant
 * path (e.g. `existsSync('/share/XKarnation')` while `/share/Xkarnation` exists)
 * populates a positive kernel dentry for the target casing. After the source entry is
 * renamed to a temporary name, that stale positive dentry can remain in dcache and cause
 * the subsequent `rename(temp, desired)` to preserve the old casing on the SMB server
 * (or cause `existsSync(desired)` / `mkdirSync(desired)` to report a false collision).
 *
 * When `readdirSync(parentDir)` confirms no case-insensitive match for `name` currently
 * exists on disk, issuing an `rmdirSync` (for dirs) or `unlinkSync` (for files) forces
 * the kernel CIFS client to revalidate against the server, receive `ENOENT`, and evict
 * the stale positive dentry before the second rename.
 */
export function evictStaleCifsDentry(
  targetAbs: string,
  kind: 'dir' | 'file',
  ops?: {
    readdirFn?: (dir: string) => string[];
    rmdirFn?: (path: string) => void;
    unlinkFn?: (path: string) => void;
  }
): void {
  const parentDir = dirname(targetAbs);
  const name = basename(targetAbs);
  const nameLower = name.toLowerCase();
  const readDir = ops?.readdirFn ?? ((dir: string) => readdirSync(dir));

  let entries: string[];
  try {
    entries = readDir(parentDir);
  } catch {
    return;
  }

  // Only attempt eviction when the directory listing confirms nothing with this name
  // (in any casing) currently exists on the server.
  if (entries.some((e) => e.toLowerCase() === nameLower)) {
    return;
  }

  try {
    if (kind === 'dir') {
      (ops?.rmdirFn ?? rmdirSync)(targetAbs);
    } else {
      (ops?.unlinkFn ?? unlinkSync)(targetAbs);
    }
  } catch {
    // Expected ENOENT on CIFS/SMB — this is what forces the kernel to drop the stale dentry.
  }
}

function hasExactOnDiskPath(rootDir: string, relPath: string): boolean {
  const segments = normalizeRelPosix(relPath).split('/').filter(Boolean);
  let cur = resolve(rootDir);
  for (const seg of segments) {
    let entries: string[];
    try {
      entries = readdirSync(cur);
    } catch {
      return false;
    }
    if (!entries.includes(seg)) return false;
    cur = join(cur, seg);
  }
  return true;
}

/**
 * On case-insensitive filesystems (e.g. SMB/Windows/NTFS/macOS), `mkdirSync` will not
 * update the capitalization of an already-existing ancestor directory (e.g. `Xkarnation`
 * vs `XKarnation`). This helper walks the ancestor segments of `targetRelPath`, performs
 * a safe two-step temp rename whenever an existing ancestor differs only in case on a
 * case-insensitive filesystem, and updates any sibling books/tracks in SQLite under the
 * renamed prefix so subsequent library scans stay in sync with disk.
 */
export async function ensureAncestorDirCasing(opts: {
  db: AppDatabase;
  sqlite: Database;
  folderRoot: string;
  targetFolderId: string | null;
  targetRelPath: string;
  moveOptions?: MovePathSafeOptions;
  /** Test hook: force treating a case-only match as colliding even on a case-sensitive FS. */
  assumeCaseInsensitive?: boolean;
}): Promise<Array<{ oldPrefix: string; newPrefix: string }>> {
  const {
    db,
    sqlite,
    folderRoot,
    targetFolderId,
    targetRelPath,
    moveOptions,
    assumeCaseInsensitive = false,
  } = opts;

  const normalized = normalizeRelPosix(targetRelPath);
  const segments = normalized.split('/').filter(Boolean);
  const ancestorSegments = segments.slice(0, -1);
  if (ancestorSegments.length === 0) return [];

  let curDir = resolve(folderRoot);
  let curPrefix = '';
  const renamedPrefixes: Array<{ oldPrefix: string; newPrefix: string }> = [];

  for (const seg of ancestorSegments) {
    if (!existsSync(curDir)) break;
    let entries: string[];
    try {
      entries = readdirSync(curDir);
    } catch {
      break;
    }

    if (entries.includes(seg)) {
      curDir = join(curDir, seg);
      curPrefix = curPrefix ? `${curPrefix}/${seg}` : seg;
      continue;
    }

    const existing = entries.find((e) => e.toLowerCase() === seg.toLowerCase());
    if (!existing) {
      // Directory does not exist under any casing; mkdirSync will create it with exact casing.
      break;
    }

    const desiredAbs = join(curDir, seg);
    const existingAbs = join(curDir, existing);
    const isCaseInsensitiveCollision = assumeCaseInsensitive ? true : existsSync(desiredAbs);
    if (!isCaseInsensitiveCollision) {
      // Case-sensitive filesystem: desired casing does not collide with `existing`.
      break;
    }

    let isDir = false;
    try {
      isDir = statSync(existingAbs).isDirectory();
    } catch {
      isDir = false;
    }
    if (!isDir) break;

    const tempAbs = join(curDir, `${ORG_DIR_TMP_PREFIX}${generateId()}`);
    await movePathSafe(existingAbs, tempAbs, moveOptions);
    try {
      evictStaleCifsDentry(desiredAbs, 'dir');
      await movePathSafe(tempAbs, desiredAbs, moveOptions);
    } catch (err) {
      try {
        if (existsSync(tempAbs) && !existsSync(existingAbs)) {
          const rollbackOpts = moveOptions ? { ...moveOptions, signal: undefined } : undefined;
          await movePathSafe(tempAbs, existingAbs, rollbackOpts);
        }
      } catch {
        // best-effort rollback
      }
      throw err;
    }

    let postRenameEntries: string[] = [];
    try {
      postRenameEntries = readdirSync(curDir);
    } catch {
      // ignore; verified below
    }
    if (!postRenameEntries.includes(seg)) {
      throw new Error(
        `Filesystem did not apply case-only directory rename '${existing}' -> '${seg}' in '${curDir}'`
      );
    }

    const oldPrefix = curPrefix ? `${curPrefix}/${existing}` : existing;
    const newPrefix = curPrefix ? `${curPrefix}/${seg}` : seg;
    renamedPrefixes.push({ oldPrefix, newPrefix });

    curDir = desiredAbs;
    curPrefix = newPrefix;
  }

  if (renamedPrefixes.length > 0) {
    const nowIso = new Date().toISOString();
    const bookFolderCond =
      targetFolderId !== null ? eq(books.folderId, targetFolderId) : isNull(books.folderId);
    const trackFolderCond =
      targetFolderId !== null ? eq(tracks.folderId, targetFolderId) : isNull(tracks.folderId);

    const tx = sqlite.transaction(() => {
      for (const { oldPrefix, newPrefix } of renamedPrefixes) {
        const prefixSlash = `${oldPrefix}/`;
        const folderBooks = db
          .select({ id: books.id, relativePath: books.relativePath })
          .from(books)
          .where(bookFolderCond)
          .all();
        for (const b of folderBooks) {
          if (b.relativePath === oldPrefix || b.relativePath.startsWith(prefixSlash)) {
            const updatedRel = newPrefix + b.relativePath.slice(oldPrefix.length);
            db.update(books)
              .set({ relativePath: updatedRel, updatedAt: nowIso })
              .where(eq(books.id, b.id))
              .run();
          }
        }

        const folderTracks = db
          .select({ id: tracks.id, relativePath: tracks.relativePath })
          .from(tracks)
          .where(trackFolderCond)
          .all();
        for (const t of folderTracks) {
          if (t.relativePath.startsWith(prefixSlash)) {
            const updatedRel = newPrefix + t.relativePath.slice(oldPrefix.length);
            db.update(tracks)
              .set({ relativePath: updatedRel, updatedAt: nowIso })
              .where(eq(tracks.id, t.id))
              .run();
          }
        }
      }
    });
    tx();
  }

  return renamedPrefixes;
}

function updateBookAndTracksInDb(
  db: AppDatabase,
  sqlite: Database,
  bookId: string,
  targetBookRelPath: string,
  trackUpdates: Array<{
    trackId: string;
    oldRelPath: string;
    newRelPath: string;
    newFilename: string;
    absPath: string;
  }>,
  organizePathPinned?: boolean,
  targetLocation?: {
    libraryId: string;
    folderId: string | null;
    libraryChanged: boolean;
    folderChanged: boolean;
  }
): void {
  const nowIso = new Date().toISOString();

  // Stat moved tracks outside the SQLite transaction to keep lock time minimal
  const mtimeByTrackId = new Map<string, number>();
  for (const u of trackUpdates) {
    try {
      const st = statSync(u.absPath);
      mtimeByTrackId.set(u.trackId, Math.trunc(st.mtimeMs));
    } catch {
      // ignore if stat fails
    }
  }

  const oldRelSet = new Set(trackUpdates.map((u) => u.oldRelPath));
  const needsTwoPassTrackUpdate =
    !targetLocation?.folderChanged &&
    trackUpdates.some((u) => u.newRelPath !== u.oldRelPath && oldRelSet.has(u.newRelPath));

  const beforeBook = db.select().from(books).where(eq(books.id, bookId)).get();

  const action = targetLocation?.libraryChanged ? 'move_library' : 'organize';
  const changedTracks = trackUpdates
    .filter((u) => u.oldRelPath !== u.newRelPath)
    .map((u) => ({ before: u.oldRelPath, after: u.newRelPath }));

  const tx = sqlite.transaction(() => {
    db.update(books)
      .set({
        relativePath: targetBookRelPath,
        ...(targetLocation?.libraryChanged ? { libraryId: targetLocation.libraryId } : {}),
        ...(targetLocation?.folderChanged ? { folderId: targetLocation.folderId } : {}),
        ...(organizePathPinned !== undefined ? { organizePathPinned } : {}),
        ...(!targetLocation?.libraryChanged ? { organizedAt: nowIso } : {}),
        updatedAt: nowIso,
      })
      .where(eq(books.id, bookId))
      .run();

    if (needsTwoPassTrackUpdate) {
      for (const u of trackUpdates) {
        if (u.newRelPath !== u.oldRelPath) {
          db.update(tracks)
            .set({ relativePath: `__org_tmp__/${u.trackId}` })
            .where(eq(tracks.id, u.trackId))
            .run();
        }
      }
    }

    for (const u of trackUpdates) {
      const mtimeMs = mtimeByTrackId.get(u.trackId);
      db.update(tracks)
        .set({
          relativePath: u.newRelPath,
          filename: u.newFilename,
          ...(targetLocation?.folderChanged ? { folderId: targetLocation.folderId } : {}),
          ...(mtimeMs !== undefined ? { mtimeMs } : {}),
          updatedAt: nowIso,
        })
        .where(eq(tracks.id, u.trackId))
        .run();
    }

    if (targetLocation?.libraryChanged) {
      db.update(listeningSessions)
        .set({
          libraryId: targetLocation.libraryId,
          updatedAt: nowIso,
        })
        .where(eq(listeningSessions.bookId, bookId))
        .run();
    }

    if (beforeBook) {
      db.insert(bookPathHistory)
        .values({
          id: generateId(),
          bookId,
          action,
          previousRelativePath: beforeBook.relativePath,
          newRelativePath: targetBookRelPath,
          trackChangesJson: JSON.stringify(changedTracks),
          actorUserId: null,
          actorUsername: null,
          createdAt: nowIso,
        })
        .run();
    }
  });
  tx();

  if (beforeBook) {
    const afterBook = db.select().from(books).where(eq(books.id, bookId)).get();
    if (afterBook) {
      const extraChanges =
        changedTracks.length > 0
          ? [
              {
                field: 'renamedTracks',
                before: null,
                after:
                  changedTracks.length === 1
                    ? '1 audio file renamed'
                    : `${changedTracks.length} audio files renamed`,
                revertible: false,
              },
            ]
          : undefined;
      recordBookDiff(db, {
        before: beforeBook,
        after: afterBook,
        action,
        source: 'organizer',
        extraChanges,
        recordIfEmpty: true,
      });
    }
  }
}

async function stageBookFolderToTemp(
  db: AppDatabase,
  sqlite: Database,
  item: OrganizeBookPlanItem,
  srcHasNestedOtherBooks: boolean,
  moveOptions?: MovePathSafeOptions
): Promise<{
  stagedBookRel: string;
  stagedBookAbs: string;
  stagedPathKind: 'folder' | 'file';
  stagedTracks: Array<{ trackId: string; currentRelativePath: string; currentFilename: string }>;
}> {
  const folderRoot = resolve(item.folderFullPath);
  const srcAbs = resolve(folderRoot, item.currentRelativePath);
  const tempRel = `${ORG_DIR_TMP_PREFIX}${generateId()}`;
  const tempAbs = resolve(folderRoot, tempRel);

  if (item.currentPathKind === 'file' || srcHasNestedOtherBooks) {
    // Stage into a dedicated temp directory
    mkdirSync(tempAbs, { recursive: true });
    const stagedTracks: Array<{
      trackId: string;
      currentRelativePath: string;
      currentFilename: string;
    }> = [];
    const dbUpdates: Array<{
      trackId: string;
      oldRelPath: string;
      newRelPath: string;
      newFilename: string;
      absPath: string;
    }> = [];

    for (const t of item.tracks) {
      const tSrcAbs = resolve(folderRoot, t.currentRelativePath);
      const stagedFilename =
        item.currentPathKind === 'folder' &&
        t.currentRelativePath.startsWith(`${item.currentRelativePath}/`)
          ? t.currentRelativePath.slice(item.currentRelativePath.length + 1)
          : t.currentFilename;
      const tDstAbs = resolve(tempAbs, stagedFilename);
      mkdirSync(dirname(tDstAbs), { recursive: true });
      await movePathSafe(tSrcAbs, tDstAbs, moveOptions);
      const newRel = toPosix(relative(folderRoot, tDstAbs));
      stagedTracks.push({
        trackId: t.trackId,
        currentRelativePath: newRel,
        currentFilename: basename(tDstAbs),
      });
      dbUpdates.push({
        trackId: t.trackId,
        oldRelPath: t.currentRelativePath,
        newRelPath: newRel,
        newFilename: basename(tDstAbs),
        absPath: tDstAbs,
      });
    }

    if (item.currentPathKind === 'file') {
      const sidecarMeta = resolveSidecarMetadataPath(folderRoot, item.currentRelativePath);
      if (sidecarMeta && existsSync(sidecarMeta)) {
        await movePathSafe(sidecarMeta, join(tempAbs, 'metadata.json'), moveOptions);
      }
      const sidecarCue = resolveSidecarCuePath(folderRoot, item.currentRelativePath);
      if (sidecarCue && existsSync(sidecarCue)) {
        await movePathSafe(sidecarCue, join(tempAbs, basename(sidecarCue)), moveOptions);
      }
      for (const imgExt of SIDECAR_COVER_EXTENSIONS) {
        const sidecarCover = resolveSidecarCoverPath(folderRoot, item.currentRelativePath, imgExt);
        if (sidecarCover && existsSync(sidecarCover)) {
          await movePathSafe(sidecarCover, join(tempAbs, `cover${imgExt}`), moveOptions);
        }
      }
    }

    updateBookAndTracksInDb(db, sqlite, item.bookId, tempRel, dbUpdates);

    return {
      stagedBookRel: tempRel,
      stagedBookAbs: tempAbs,
      stagedPathKind: 'folder',
      stagedTracks,
    };
  }

  // Normal folder book: instant atomic directory rename to temp sibling in root
  await movePathSafe(srcAbs, tempAbs, moveOptions);
  const stagedTracks: Array<{
    trackId: string;
    currentRelativePath: string;
    currentFilename: string;
  }> = [];
  const dbUpdates: Array<{
    trackId: string;
    oldRelPath: string;
    newRelPath: string;
    newFilename: string;
    absPath: string;
  }> = [];

  for (const t of item.tracks) {
    const inside = t.currentRelativePath.startsWith(`${item.currentRelativePath}/`)
      ? t.currentRelativePath.slice(item.currentRelativePath.length + 1)
      : t.currentFilename;
    const newRel = `${tempRel}/${inside}`;
    const absPath = resolve(folderRoot, newRel);
    stagedTracks.push({
      trackId: t.trackId,
      currentRelativePath: newRel,
      currentFilename: t.currentFilename,
    });
    dbUpdates.push({
      trackId: t.trackId,
      oldRelPath: t.currentRelativePath,
      newRelPath: newRel,
      newFilename: t.currentFilename,
      absPath,
    });
  }

  updateBookAndTracksInDb(db, sqlite, item.bookId, tempRel, dbUpdates);

  return {
    stagedBookRel: tempRel,
    stagedBookAbs: tempAbs,
    stagedPathKind: 'folder',
    stagedTracks,
  };
}

function rewriteCueFilesInDirs(renamesByDir: ReadonlyMap<string, Map<string, string>>): void {
  for (const [dirAbs, renameMap] of renamesByDir.entries()) {
    if (renameMap.size === 0 || !existsSync(dirAbs)) continue;
    let entries;
    try {
      entries = readdirSync(dirAbs, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isFile() || extname(entry.name).toLowerCase() !== '.cue') continue;
      rewriteCueFileReferences(join(dirAbs, entry.name), renameMap);
    }
  }
}

export async function executeSingleBookMove(deps: {
  db: AppDatabase;
  sqlite: Database;
  embedder: MetadataEmbedder;
  item: OrganizeBookPlanItem;
  cleanEmptyFolders: boolean;
  srcHasNestedOtherBooks: boolean;
  organizePathPinned?: boolean;
  signal?: AbortSignal;
  moveOptions?: MovePathSafeOptions;
  overrideSource?: {
    currentRelativePath: string;
    currentPathKind: 'folder' | 'file';
    tracks: Array<{ trackId: string; currentRelativePath: string; currentFilename: string }>;
    originalSourceDirForCleanup?: string;
  };
}): Promise<{ status: 'succeeded' | 'skipped' | 'failed'; message: string }> {
  const {
    db,
    sqlite,
    embedder,
    item,
    cleanEmptyFolders,
    srcHasNestedOtherBooks,
    organizePathPinned,
    signal,
    moveOptions,
    overrideSource,
  } = deps;
  const effectiveMoveOptions: MovePathSafeOptions | undefined = moveOptions
    ? { signal, ...moveOptions, onTransferProgress: undefined }
    : signal
      ? { signal }
      : undefined;
  const audioMoveOptions: MovePathSafeOptions | undefined = moveOptions?.onTransferProgress
    ? { ...(effectiveMoveOptions ?? {}), onTransferProgress: moveOptions.onTransferProgress }
    : effectiveMoveOptions;
  const rollbackMoveOptions: MovePathSafeOptions | undefined = effectiveMoveOptions
    ? { ...effectiveMoveOptions, signal: undefined }
    : undefined;

  if (embedder.getJob(item.bookId)?.status === 'running') {
    return { status: 'skipped', message: 'Skipped: metadata embedding started for this book' };
  }

  const srcFolderRoot = resolve(item.folderFullPath);
  const dstFolderRoot = resolve(item.targetFolderFullPath);
  const isSameRoot = srcFolderRoot === dstFolderRoot;
  const currentRel = overrideSource ? overrideSource.currentRelativePath : item.currentRelativePath;
  const currentPathKind = overrideSource ? overrideSource.currentPathKind : item.currentPathKind;
  const targetRel = item.targetRelativePath;

  const srcAbs = resolve(srcFolderRoot, currentRel);
  const dstAbs = resolve(dstFolderRoot, targetRel);

  if (
    !isStrictlyInsideRoot(srcFolderRoot, srcAbs) ||
    !isStrictlyInsideRoot(dstFolderRoot, dstAbs)
  ) {
    return { status: 'failed', message: 'Unsafe path outside library root' };
  }

  if (!existsSync(srcAbs)) {
    return { status: 'failed', message: 'Source path no longer exists on disk' };
  }

  const targetLocation = {
    libraryId: item.targetLibraryId,
    folderId: item.targetFolderId,
    libraryChanged: item.libraryChanged,
    folderChanged: item.targetFolderId !== item.folderId,
  };

  const curTracksById = new Map((overrideSource?.tracks ?? item.tracks).map((t) => [t.trackId, t]));

  // Case 1: Standalone single-file book promoted into a dedicated folder
  if (currentPathKind === 'file') {
    let srcIsDir = false;
    try {
      srcIsDir = statSync(srcAbs).isDirectory();
    } catch {
      srcIsDir = false;
    }
    if (srcIsDir) {
      return {
        status: 'failed',
        message: 'Source path is a directory, not a standalone audio file; refresh plan and retry',
      };
    }
    const oldParentDir = dirname(srcAbs);
    if (existsSync(dstAbs) && !isEmptyDir(dstAbs)) {
      return { status: 'failed', message: 'Destination folder already exists and is not empty' };
    }
    await ensureAncestorDirCasing({
      db,
      sqlite,
      folderRoot: dstFolderRoot,
      targetFolderId: item.targetFolderId,
      targetRelPath: targetRel,
      moveOptions: effectiveMoveOptions,
    });
    mkdirSync(dstAbs, { recursive: true });

    const onlyTrack = item.tracks[0]!;
    const curTrack = curTracksById.get(onlyTrack.trackId) ?? onlyTrack;
    const dstTrackAbs = resolve(dstFolderRoot, onlyTrack.targetRelativePath);
    try {
      await movePathSafe(srcAbs, dstTrackAbs, audioMoveOptions);

      // Move and normalize sidecar metadata.json, .cue & cover.*
      const sidecarMeta = resolveSidecarMetadataPath(srcFolderRoot, currentRel);
      if (sidecarMeta && existsSync(sidecarMeta)) {
        const dstMeta = join(dstAbs, 'metadata.json');
        if (!existsSync(dstMeta)) {
          await movePathSafe(sidecarMeta, dstMeta, effectiveMoveOptions);
        }
      }
      const sidecarCue = resolveSidecarCuePath(srcFolderRoot, currentRel);
      if (sidecarCue && existsSync(sidecarCue)) {
        const targetCueName = `${basename(onlyTrack.targetFilename, extname(onlyTrack.targetFilename))}.cue`;
        const dstCue = join(dstAbs, targetCueName);
        if (!existsSync(dstCue)) {
          await movePathSafe(sidecarCue, dstCue, effectiveMoveOptions);
        }
        if (curTrack.currentFilename !== onlyTrack.targetFilename && existsSync(dstCue)) {
          rewriteCueFileReferences(
            dstCue,
            new Map([[curTrack.currentFilename.toLowerCase(), onlyTrack.targetFilename]])
          );
        }
      }
      for (const imgExt of SIDECAR_COVER_EXTENSIONS) {
        const sidecarCover = resolveSidecarCoverPath(srcFolderRoot, currentRel, imgExt);
        if (sidecarCover && existsSync(sidecarCover)) {
          const dstCover = join(dstAbs, `cover${imgExt}`);
          if (!existsSync(dstCover)) {
            await movePathSafe(sidecarCover, dstCover, effectiveMoveOptions);
          }
        }
      }
    } catch (err) {
      cleanupEmptyAncestorDirs(dstAbs, dstFolderRoot);
      throw err;
    }

    updateBookAndTracksInDb(
      db,
      sqlite,
      item.bookId,
      targetRel,
      [
        {
          trackId: onlyTrack.trackId,
          oldRelPath: curTrack.currentRelativePath,
          newRelPath: onlyTrack.targetRelativePath,
          newFilename: onlyTrack.targetFilename,
          absPath: dstTrackAbs,
        },
      ],
      organizePathPinned,
      targetLocation
    );

    if (cleanEmptyFolders) {
      cleanupEmptyAncestorDirs(oldParentDir, srcFolderRoot);
    }

    return { status: 'succeeded', message: `Moved to ${targetRel}` };
  }

  // Case 2: Folder-based book with nested sibling books inside source directory
  if (srcHasNestedOtherBooks && !overrideSource) {
    if (existsSync(dstAbs) && !isEmptyDir(dstAbs)) {
      return { status: 'failed', message: 'Destination folder already exists and is not empty' };
    }
    await ensureAncestorDirCasing({
      db,
      sqlite,
      folderRoot: dstFolderRoot,
      targetFolderId: item.targetFolderId,
      targetRelPath: targetRel,
      moveOptions: effectiveMoveOptions,
    });
    mkdirSync(dstAbs, { recursive: true });

    const trackMoves = item.tracks.map((t) => {
      const cur = curTracksById.get(t.trackId) ?? t;
      return {
        trackId: t.trackId,
        srcAbs: resolve(srcFolderRoot, cur.currentRelativePath),
        dstAbs: resolve(dstFolderRoot, t.targetRelativePath),
      };
    });

    try {
      await renameBookTracksTwoPhase(dstAbs, trackMoves, audioMoveOptions);

      // Move direct metadata.json / cover.* only if no audio files remain directly in srcAbs
      const remainingDirectEntries = readdirSync(srcAbs, { withFileTypes: true });
      const remainingDirectAudio = remainingDirectEntries.some(
        (e) => e.isFile() && isStandaloneAudioRelativePath(e.name)
      );
      const movedOldFilenamesLower = new Set(
        item.tracks.map((t) => (curTracksById.get(t.trackId) ?? t).currentFilename.toLowerCase())
      );
      const case2RenameMap = new Map<string, string>();
      for (const t of item.tracks) {
        const cur = curTracksById.get(t.trackId) ?? t;
        if (cur.currentFilename !== t.targetFilename) {
          case2RenameMap.set(cur.currentFilename.toLowerCase(), t.targetFilename);
        }
      }
      for (const entry of remainingDirectEntries) {
        if (!entry.isFile() || extname(entry.name).toLowerCase() !== '.cue') continue;
        const srcCue = join(srcAbs, entry.name);
        if (!remainingDirectAudio || cueReferencesAnyFilename(srcCue, movedOldFilenamesLower)) {
          const dstCue = join(dstAbs, entry.name);
          if (!existsSync(dstCue)) {
            await movePathSafe(srcCue, dstCue, effectiveMoveOptions);
          }
          if (case2RenameMap.size > 0 && existsSync(dstCue)) {
            rewriteCueFileReferences(dstCue, case2RenameMap);
          }
        }
      }
      if (!remainingDirectAudio) {
        const srcMeta = join(srcAbs, 'metadata.json');
        if (existsSync(srcMeta) && !existsSync(join(dstAbs, 'metadata.json'))) {
          await movePathSafe(srcMeta, join(dstAbs, 'metadata.json'), effectiveMoveOptions);
        }
        for (const imgExt of SIDECAR_COVER_EXTENSIONS) {
          const srcCover = join(srcAbs, `cover${imgExt}`);
          if (existsSync(srcCover) && !existsSync(join(dstAbs, `cover${imgExt}`))) {
            await movePathSafe(srcCover, join(dstAbs, `cover${imgExt}`), effectiveMoveOptions);
          }
        }
      }
    } catch (err) {
      cleanupEmptyAncestorDirs(dstAbs, dstFolderRoot);
      throw err;
    }

    updateBookAndTracksInDb(
      db,
      sqlite,
      item.bookId,
      targetRel,
      item.tracks.map((t) => {
        const cur = curTracksById.get(t.trackId) ?? t;
        return {
          trackId: t.trackId,
          oldRelPath: cur.currentRelativePath,
          newRelPath: t.targetRelativePath,
          newFilename: t.targetFilename,
          absPath: resolve(dstFolderRoot, t.targetRelativePath),
        };
      }),
      organizePathPinned,
      targetLocation
    );

    if (cleanEmptyFolders) {
      cleanupEmptyAncestorDirs(srcAbs, srcFolderRoot);
    }

    return { status: 'succeeded', message: `Moved to ${targetRel}` };
  }

  // Case 3: Standard folder-based book move + optional track renames
  const folderMovedOnDisk = !isSameRoot || currentRel !== targetRel;
  const oldParentDir = overrideSource?.originalSourceDirForCleanup ?? dirname(srcAbs);

  if (folderMovedOnDisk) {
    await ensureAncestorDirCasing({
      db,
      sqlite,
      folderRoot: dstFolderRoot,
      targetFolderId: item.targetFolderId,
      targetRelPath: targetRel,
      moveOptions: effectiveMoveOptions,
    });

    const isCaseOnlyRename =
      isSameRoot &&
      (srcAbs.toLowerCase() === dstAbs.toLowerCase() ||
        (existsSync(dstAbs) && isSameInode(srcAbs, dstAbs)));
    const isDstInsideSrc = isSameRoot && isStrictlyDescendantCaseInsensitive(targetRel, currentRel);
    const isSrcInsideDst = isSameRoot && isStrictlyDescendantCaseInsensitive(currentRel, targetRel);

    if (isCaseOnlyRename && hasExactOnDiskPath(dstFolderRoot, targetRel)) {
      // Ancestor casing rename already placed this folder at the exact target path on disk.
    } else if (isCaseOnlyRename || isDstInsideSrc || isSrcInsideDst) {
      const tempDirAbs = resolve(srcFolderRoot, `${ORG_DIR_TMP_PREFIX}${generateId()}`);
      await movePathSafe(srcAbs, tempDirAbs, audioMoveOptions);
      try {
        if (isSrcInsideDst) {
          cleanupEmptyAncestorDirs(dirname(srcAbs), srcFolderRoot);
        }
        if (isCaseOnlyRename) {
          evictStaleCifsDentry(dstAbs, 'dir');
        }
        if (existsSync(dstAbs) && isEmptyDir(dstAbs)) {
          rmdirSync(dstAbs);
        }
        mkdirSync(dirname(dstAbs), { recursive: true });
        await movePathSafe(tempDirAbs, dstAbs, audioMoveOptions);
      } catch (err) {
        // Attempt rollback of folder move
        try {
          if (existsSync(tempDirAbs) && !existsSync(srcAbs)) {
            mkdirSync(dirname(srcAbs), { recursive: true });
            await movePathSafe(tempDirAbs, srcAbs, rollbackMoveOptions);
          }
        } catch {
          // best-effort rollback
        }
        cleanupEmptyAncestorDirs(dirname(dstAbs), dstFolderRoot);
        throw err;
      }
    } else {
      if (existsSync(dstAbs)) {
        if (isEmptyDir(dstAbs)) {
          rmdirSync(dstAbs);
        } else {
          return {
            status: 'failed',
            message: 'Destination folder already exists and is not empty',
          };
        }
      }
      try {
        mkdirSync(dirname(dstAbs), { recursive: true });
        await movePathSafe(srcAbs, dstAbs, audioMoveOptions);
      } catch (err) {
        cleanupEmptyAncestorDirs(dirname(dstAbs), dstFolderRoot);
        throw err;
      }
    }
  }

  // Rename tracks inside dstAbs (two-phase staging with rollback)
  const trackMovesInDst = item.tracks.map((t) => {
    const cur = curTracksById.get(t.trackId) ?? t;
    const curRelInFolder = cur.currentRelativePath.startsWith(`${currentRel}/`)
      ? cur.currentRelativePath.slice(currentRel.length + 1)
      : cur.currentFilename;
    return {
      trackId: t.trackId,
      srcAbs: resolve(dstAbs, curRelInFolder),
      dstAbs: resolve(dstFolderRoot, t.targetRelativePath),
    };
  });

  await renameBookTracksTwoPhase(dstAbs, trackMovesInDst, effectiveMoveOptions);

  // Update .cue FILE references (and standalone .cue stem if staged from a single-file book)
  const renamesByDir = new Map<string, Map<string, string>>();
  for (const tm of trackMovesInDst) {
    const oldName = basename(tm.srcAbs);
    const newName = basename(tm.dstAbs);
    if (oldName !== newName) {
      const dirAbs = dirname(tm.dstAbs);
      const dirMap = renamesByDir.get(dirAbs) ?? new Map<string, string>();
      dirMap.set(oldName.toLowerCase(), newName);
      renamesByDir.set(dirAbs, dirMap);
    }
  }
  if (overrideSource && trackMovesInDst.length === 1) {
    const onlyMove = trackMovesInDst[0]!;
    const oldStem = basename(onlyMove.srcAbs, extname(onlyMove.srcAbs));
    const newStem = basename(onlyMove.dstAbs, extname(onlyMove.dstAbs));
    if (oldStem !== newStem) {
      const oldCue = join(dirname(onlyMove.dstAbs), `${oldStem}.cue`);
      const newCue = join(dirname(onlyMove.dstAbs), `${newStem}.cue`);
      if (existsSync(oldCue) && !existsSync(newCue)) {
        await movePathSafe(oldCue, newCue, effectiveMoveOptions);
      }
    }
  }
  rewriteCueFilesInDirs(renamesByDir);

  // Sync SQLite paths & mtime atomically
  updateBookAndTracksInDb(
    db,
    sqlite,
    item.bookId,
    targetRel,
    item.tracks.map((t) => {
      const cur = curTracksById.get(t.trackId) ?? t;
      return {
        trackId: t.trackId,
        oldRelPath: cur.currentRelativePath,
        newRelPath: t.targetRelativePath,
        newFilename: t.targetFilename,
        absPath: resolve(dstFolderRoot, t.targetRelativePath),
      };
    }),
    organizePathPinned,
    targetLocation
  );

  if (cleanEmptyFolders && folderMovedOnDisk) {
    cleanupEmptyAncestorDirs(oldParentDir, srcFolderRoot);
  }

  const parts: string[] = [];
  if (item.folderChanged) parts.push(`Moved to ${targetRel}`);
  if (item.trackRenameCount > 0) {
    parts.push(
      `renamed ${item.trackRenameCount} ${item.trackRenameCount === 1 ? 'file' : 'files'}`
    );
  }
  return {
    status: 'succeeded',
    message: parts.length > 0 ? parts.join(' • ') : `Organized to ${targetRel}`,
  };
}

/**
 * Executes an approved organize plan using topological dependency ordering and
 * temporary staging to break path-swap cycles, reporting per-book progress and
 * honoring AbortSignal cancellation between units of work.
 */
export interface OrganizeBookProgressUpdate {
  stage?: string | null;
  currentFile?: string | null;
  transferredBytes?: number | null;
  totalBytes?: number | null;
  transferBytesPerSec?: number | null;
  bookFraction?: number;
}

export async function executeOrganizePlan(params: {
  db: AppDatabase;
  sqlite: Database;
  embedder: MetadataEmbedder;
  coversDir?: string;
  internalPlan: InternalOrganizePlan;
  selectedBookIds?: ReadonlySet<string>;
  signal?: AbortSignal;
  onStartBook: (bookId: string, title: string) => void;
  onBookProgress?: (bookId: string, update: OrganizeBookProgressUpdate) => void;
  onFinishBook: (result: {
    bookId: string;
    title: string;
    status: 'succeeded' | 'skipped' | 'failed';
    message?: string;
  }) => void;
}): Promise<{ cancelled: boolean; succeededCount: number; modifiedLibraryIds: Set<string> }> {
  const {
    db,
    sqlite,
    embedder,
    coversDir,
    internalPlan,
    selectedBookIds,
    signal,
    onStartBook,
    onBookProgress,
    onFinishBook,
  } = params;

  const movableItems: OrganizeBookPlanItem[] = [];
  const deselectedIds = new Set<string>();

  for (const item of internalPlan.plan.items) {
    if (item.status !== 'move') continue;
    if (selectedBookIds && !selectedBookIds.has(item.bookId)) {
      deselectedIds.add(item.bookId);
      continue;
    }
    movableItems.push(item);
  }

  // If the admin deselected some books from the preview, ensure remaining books
  // don't try to move into a path occupied by a deselected stationary book.
  if (deselectedIds.size > 0) {
    const deselectedItems = internalPlan.plan.items.filter((it) => deselectedIds.has(it.bookId));
    const filtered: OrganizeBookPlanItem[] = [];
    for (const item of movableItems) {
      const blockedByDeselected = deselectedItems.find(
        (d) =>
          d.folderId === item.targetFolderId &&
          d.folderFullPath === item.targetFolderFullPath &&
          pathsOverlapCaseInsensitive(item.targetRelativePath, d.currentRelativePath)
      );
      if (blockedByDeselected) {
        onStartBook(item.bookId, item.title);
        onFinishBook({
          bookId: item.bookId,
          title: item.title,
          status: 'skipped',
          message: `Skipped: destination occupied by deselected book "${blockedByDeselected.title}"`,
        });
      } else {
        filtered.push(item);
      }
    }
    movableItems.length = 0;
    movableItems.push(...filtered);
  }

  // Build dependency graph: A depends on B if A's target path overlaps B's source path in the same folder root
  const byId = new Map(movableItems.map((it) => [it.bookId, it]));
  const dependents = new Map<string, Set<string>>(); // B -> set of A that wait on B
  const inDegree = new Map<string, number>();

  for (const item of movableItems) {
    dependents.set(item.bookId, new Set());
    inDegree.set(item.bookId, 0);
  }

  for (const a of movableItems) {
    for (const b of movableItems) {
      if (a.bookId === b.bookId) continue;
      if (a.targetFolderId !== b.folderId || a.targetFolderFullPath !== b.folderFullPath) continue;
      if (pathsOverlapCaseInsensitive(a.targetRelativePath, b.currentRelativePath)) {
        dependents.get(b.bookId)!.add(a.bookId);
        inDegree.set(a.bookId, (inDegree.get(a.bookId) ?? 0) + 1);
      }
    }
  }

  // Kahn's topological queue
  const queue: string[] = [];
  for (const item of movableItems) {
    if ((inDegree.get(item.bookId) ?? 0) === 0) {
      queue.push(item.bookId);
    }
  }

  const processed = new Set<string>();
  const modifiedLibraryIds = new Set<string>();
  let succeededCount = 0;
  let cancelled = false;

  const runBook = async (
    item: OrganizeBookPlanItem,
    overrideSource?: Parameters<typeof executeSingleBookMove>[0]['overrideSource']
  ) => {
    onStartBook(item.bookId, item.title);
    onBookProgress?.(item.bookId, {
      stage: item.libraryChanged ? 'Moving to library' : 'Moving files',
      currentFile: null,
      transferredBytes: null,
      totalBytes: null,
      transferBytesPerSec: null,
      bookFraction: 0,
    });
    try {
      const outcome = await executeSingleBookMove({
        db,
        sqlite,
        embedder,
        item,
        cleanEmptyFolders: internalPlan.cleanEmptyFoldersByBookId.get(item.bookId) ?? true,
        srcHasNestedOtherBooks:
          internalPlan.srcHasNestedOtherBooksByBookId.get(item.bookId) ?? false,
        organizePathPinned: internalPlan.pinPathByBookId.get(item.bookId),
        signal,
        moveOptions: onBookProgress
          ? {
              onTransferProgress: (p) => {
                onBookProgress(item.bookId, {
                  stage: 'Copying files',
                  currentFile: p.currentFile,
                  transferredBytes: p.transferredBytes,
                  totalBytes: p.totalBytes,
                  transferBytesPerSec: p.bytesPerSec,
                  bookFraction:
                    p.totalBytes > 0 ? Math.min(0.99, p.transferredBytes / p.totalBytes) : 0,
                });
              },
            }
          : undefined,
        overrideSource,
      });
      if (outcome.status === 'succeeded') {
        succeededCount++;
        if (coversDir) {
          const movedBook = db
            .select({ coverPath: books.coverPath, relativePath: books.relativePath })
            .from(books)
            .where(eq(books.id, item.bookId))
            .get();
          if (
            movedBook?.coverPath &&
            !findExistingSidecarCoverPath(item.targetFolderFullPath, movedBook.relativePath)
          ) {
            writeSidecarCoverFromBytesOrCache({
              audiobooksDir: item.targetFolderFullPath,
              bookRelativePath: movedBook.relativePath,
              cachedCoverPath: join(coversDir, movedBook.coverPath),
            });
          }
        }
        if (item.libraryId) modifiedLibraryIds.add(item.libraryId);
        if (item.targetLibraryId) modifiedLibraryIds.add(item.targetLibraryId);
      }
      onFinishBook({
        bookId: item.bookId,
        title: item.title,
        status: outcome.status,
        message: outcome.message,
      });
      return outcome.status === 'succeeded';
    } catch (err) {
      if (isAbortError(err) || signal?.aborted) {
        cancelled = true;
        return false;
      }
      onFinishBook({
        bookId: item.bookId,
        title: item.title,
        status: 'failed',
        message: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  };

  // Drain acyclic ready nodes, breaking any remaining swap cycles via temp staging
  const stagedOverrides = new Map<
    string,
    NonNullable<Parameters<typeof executeSingleBookMove>[0]['overrideSource']>
  >();

  while (processed.size < movableItems.length) {
    // Yield to the event loop between books so streaming, SSE, and cancel requests stay responsive
    await new Promise<void>((resolveTick) => setTimeout(resolveTick, 0));

    if (signal?.aborted) {
      cancelled = true;
      break;
    }

    if (queue.length > 0) {
      const bookId = queue.shift()!;
      if (processed.has(bookId)) continue;
      processed.add(bookId);

      const item = byId.get(bookId)!;
      await runBook(item, stagedOverrides.get(bookId));
      stagedOverrides.delete(bookId);
      if (cancelled) {
        break;
      }

      for (const depId of dependents.get(bookId) ?? []) {
        const nextDeg = (inDegree.get(depId) ?? 1) - 1;
        inDegree.set(depId, nextDeg);
        if (nextDeg === 0 && !processed.has(depId)) {
          queue.push(depId);
        }
      }
      continue;
    }

    // Remaining unprocessed nodes contain at least one dependency cycle (e.g. Book 1 <-> Book 2 swap).
    // Pick an unstaged node that actually blocks at least one other unprocessed node.
    const cycleBreaker = movableItems.find(
      (it) =>
        !processed.has(it.bookId) &&
        !stagedOverrides.has(it.bookId) &&
        Array.from(dependents.get(it.bookId) ?? []).some((depId) => !processed.has(depId))
    );
    if (!cycleBreaker) {
      // Fallback safety: break out for any remaining unprocessed node to guarantee termination
      const fallback = movableItems.find((it) => !processed.has(it.bookId));
      if (!fallback) break;
      processed.add(fallback.bookId);
      await runBook(fallback, stagedOverrides.get(fallback.bookId));
      stagedOverrides.delete(fallback.bookId);
      continue;
    }

    try {
      const staged = await stageBookFolderToTemp(
        db,
        sqlite,
        cycleBreaker,
        internalPlan.srcHasNestedOtherBooksByBookId.get(cycleBreaker.bookId) ?? false,
        signal ? { signal } : undefined
      );
      stagedOverrides.set(cycleBreaker.bookId, {
        currentRelativePath: staged.stagedBookRel,
        currentPathKind: staged.stagedPathKind,
        tracks: staged.stagedTracks,
        originalSourceDirForCleanup: dirname(
          resolve(cycleBreaker.folderFullPath, cycleBreaker.currentRelativePath)
        ),
      });

      // Its original path is now vacated — release all dependents waiting on cycleBreaker!
      for (const depId of dependents.get(cycleBreaker.bookId) ?? []) {
        const nextDeg = (inDegree.get(depId) ?? 1) - 1;
        inDegree.set(depId, nextDeg);
        if (nextDeg === 0 && !processed.has(depId)) {
          queue.push(depId);
        }
      }

      // If cycleBreaker itself now has 0 inDegree, enqueue it too
      if ((inDegree.get(cycleBreaker.bookId) ?? 0) === 0) {
        queue.push(cycleBreaker.bookId);
      }
    } catch (err) {
      // Failed to stage cycle breaker — mark it failed and skip cycle release
      processed.add(cycleBreaker.bookId);
      onStartBook(cycleBreaker.bookId, cycleBreaker.title);
      onFinishBook({
        bookId: cycleBreaker.bookId,
        title: cycleBreaker.title,
        status: 'failed',
        message: err instanceof Error ? err.message : String(err),
      });
      for (const depId of dependents.get(cycleBreaker.bookId) ?? []) {
        const nextDeg = (inDegree.get(depId) ?? 1) - 1;
        inDegree.set(depId, nextDeg);
        if (nextDeg === 0 && !processed.has(depId)) {
          queue.push(depId);
        }
      }
    }
  }

  // If cancellation happened while a cycle-breaker book was staged in a temp directory,
  // immediately finish moving that staged book to its target so nothing stays in `.org-tmp-*`!
  for (const [bookId, override] of stagedOverrides.entries()) {
    if (!processed.has(bookId)) {
      const item = byId.get(bookId);
      if (item) {
        processed.add(bookId);
        await runBook(item, override);
      }
    }
  }

  return { cancelled, succeededCount, modifiedLibraryIds };
}
