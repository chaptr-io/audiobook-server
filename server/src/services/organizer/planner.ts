import { existsSync } from 'node:fs';
import { access, readdir } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import type { AppConfig } from '../../config';
import type { AppDatabase } from '../../db';
import {
  type Book,
  bookEbooks,
  type BookEbookRow,
  bookSeries,
  books,
  type Library,
  type LibraryFolder,
  libraries,
  libraryFolders,
  series,
  type Track,
  tracks,
} from '../../db/schema';
import { getDefaultOrganizationConfig } from '../../lib/app-settings';
import { runWithConcurrency } from '../../lib/concurrency';
import { naturalCompare } from '../../lib/natural-sort';
import {
  type LibraryOrganizationConfig,
  mergeLibraryOrganizationConfig,
  type OrganizeBookTemplateContext,
  parseLibraryOrganizationConfig,
  renderBookFolderPath,
  renderEbookFolderPath,
  renderTrackFilename,
  validateAndNormalizeManualFolderPath,
  validateAndNormalizeManualTrackFilename,
  validateLibraryOrganizationConfig,
} from '../../lib/organizer-template';
import {
  getPathOverlapRelation,
  isEmptyDir,
  isStrictlyDescendantCaseInsensitive,
  isStrictlyInsideRoot,
  normalizeRelPosix,
  pathsOverlapCaseInsensitive,
} from '../../lib/path-safety';
import { isStandaloneFileBook } from '../../lib/series-folder';
import { getNonPrimaryVersionIds } from '../book-versions';
import type { MetadataEmbedder } from '../embedder';
import {
  type BookRelationsDTO,
  compareSeriesSequence,
  loadBookRelationsMap,
  splitNames,
} from '../relations';
import { ancestorContainsOnlyDescendantChain, isCompanionOnlyDir, isSameInode } from './fs-ops';
import { computeLibrarySeriesStats } from './series-stats';
import {
  type InternalOrganizePlan,
  MAX_WINDOWS_PATH_WARNING,
  type OrganizeBookPlanItem,
  type OrganizeConflictBookRef,
  type OrganizeRequest,
  type OrganizeTrackChange,
  OrganizeValidationError,
  type SeriesAggregateStats,
} from './types';

export function describeBookPathConflict(
  targetRelativePath: string,
  other: { id: string; title: string; relativePath: string; missingAt?: string | null }
): { reason: string; conflictBook: OrganizeConflictBookRef } {
  const targetRel = normalizeRelPosix(targetRelativePath);
  const otherRel = normalizeRelPosix(other.relativePath);
  const relation: OrganizeConflictBookRef['relation'] = getPathOverlapRelation(targetRel, otherRel);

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

function describeBatchPathConflict(
  targetRelativePath: string,
  otherTitle: string,
  otherRelativePath: string
): string {
  const otherRel = normalizeRelPosix(otherRelativePath);
  const relation = getPathOverlapRelation(targetRelativePath, otherRel);
  if (relation === 'ancestor') {
    return `Target folder is nested inside "${otherTitle}"'s target folder (${otherRel}) in this batch — edit metadata or set a custom path on one of the books`;
  }
  if (relation === 'descendant') {
    return `Target folder would contain "${otherTitle}"'s target folder (${otherRel}) in this batch — edit metadata or set a custom path on one of the books`;
  }
  return `Target folder matches "${otherTitle}"'s target folder (${otherRel}) in this batch — edit metadata or set a custom path on one of the books`;
}

function compareBooksBySeriesAndNumber(a: Book, b: Book): number {
  const authorCmp = naturalCompare(a.author ?? '', b.author ?? '');
  if (authorCmp !== 0) return authorCmp;
  const seriesCmp = naturalCompare(a.series ?? '', b.series ?? '');
  if (seriesCmp !== 0) return seriesCmp;
  return compareSeriesSequence(a.seriesIndex, b.seriesIndex, a.title, b.title);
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
      .where(
        and(eq(books.libraryId, req.libraryId), isNull(books.missingAt), isNull(books.trashedAt))
      )
      .all();
    libBooks.sort(compareBooksBySeriesAndNumber);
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
              isNull(books.missingAt),
              isNull(books.trashedAt)
            )
          : and(
              eq(bookSeries.seriesId, req.seriesId),
              isNull(books.missingAt),
              isNull(books.trashedAt)
            )
      )
      .all();

    joined.sort((a, b) => {
      const seqA = a.sequence?.trim() || null;
      const seqB = b.sequence?.trim() || null;
      if (seqA !== seqB) {
        const seqCmp = compareSeriesSequence(seqA, seqB, '', '');
        if (seqCmp !== 0) return seqCmp;
      }
      const seriesCmp = naturalCompare(a.book.series ?? '', b.book.series ?? '');
      if (seriesCmp !== 0) return seriesCmp;
      return compareSeriesSequence(
        a.book.seriesIndex,
        b.book.seriesIndex,
        a.book.title,
        b.book.title
      );
    });
    return { targetBooks: joined.map((r) => r.book), targetedSeriesId: req.seriesId };
  }

  if (req.scope === 'book') {
    if (!req.bookId) {
      throw new OrganizeValidationError('bookId is required for book scope', 400);
    }
    const book = db
      .select()
      .from(books)
      .where(and(eq(books.id, req.bookId), isNull(books.trashedAt)))
      .get();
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
  const found = db
    .select()
    .from(books)
    .where(and(inArray(books.id, uniqueIds), isNull(books.trashedAt)))
    .all();
  const byId = new Map(found.map((b) => [b.id, b]));
  const ordered: Book[] = [];
  for (const id of uniqueIds) {
    const b = byId.get(id);
    if (b) ordered.push(b);
  }
  ordered.sort(compareBooksBySeriesAndNumber);
  return { targetBooks: ordered, targetedSeriesId: null };
}

function getEffectiveLibraryConfig(
  lib: Library | undefined,
  options: OrganizeRequest['options'],
  serverDefault: LibraryOrganizationConfig
): LibraryOrganizationConfig {
  const base = parseLibraryOrganizationConfig(lib?.organizationConfigJson, serverDefault);
  const patch: Partial<LibraryOrganizationConfig> = {
    ...options?.configOverride,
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

function buildBookOrganizeTemplateContext(
  book: Book,
  rel: BookRelationsDTO | undefined,
  lib: Library | undefined,
  libConfig: LibraryOrganizationConfig,
  seriesStats: SeriesAggregateStats | undefined
): OrganizeBookTemplateContext {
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
    rel && rel.narrators.length > 0 ? rel.narrators.map((n) => n.name) : splitNames(book.narrator);

  const effectiveAuthor =
    primarySeries && libConfig.groupMultiAuthorSeries && seriesStats?.canonicalAuthor
      ? seriesStats.canonicalAuthor
      : bookPrimaryAuthor;

  return {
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
    dramatized: book.dramatized,
  };
}

/**
 * Computes the expected single-track filename (including `outExt`) for a book
 * according to its library's organization schema when `renameAudioFiles` is enabled.
 * Returns `null` when the book has no library, `renameAudioFiles` is disabled,
 * or the template cannot produce a valid filename.
 */
export function resolveOrganizedSingleTrackFilename(
  db: AppDatabase,
  book: Book,
  outExt: string
): string | null {
  if (!book.libraryId) return null;
  const lib = db.select().from(libraries).where(eq(libraries.id, book.libraryId)).get();
  if (!lib) return null;

  const libConfig = parseLibraryOrganizationConfig(
    lib.organizationConfigJson,
    getDefaultOrganizationConfig(db)
  );
  if (!libConfig.renameAudioFiles) return null;

  const relMap = loadBookRelationsMap(db, [book.id], { includeMediaStats: false });
  const rel = relMap.get(book.id);
  const primarySeriesName =
    rel && rel.seriesList.length > 0 ? rel.seriesList[0]!.name : book.series;
  const trimmedSeries = primarySeriesName?.trim().toLowerCase();
  const seriesStats = trimmedSeries
    ? computeLibrarySeriesStats(db, book.libraryId, [], new Set([trimmedSeries])).get(trimmedSeries)
    : undefined;

  const templateCtx = buildBookOrganizeTemplateContext(book, rel, lib, libConfig, seriesStats);
  const folderRender = renderBookFolderPath(libConfig, templateCtx);
  const normalizedExt = outExt.startsWith('.') ? outExt : `.${outExt}`;
  const rendered = renderTrackFilename(libConfig, templateCtx, {
    trackIndex: 0,
    totalTracks: 1,
    originalFilename: `output${normalizedExt}`,
    trackTitle: book.title,
    discNumber: null,
    folderName: folderRender.folderName || book.title,
  });

  const filename = rendered.filename.trim();
  if (!filename || filename === `output${normalizedExt}`) {
    return null;
  }
  return filename;
}

/**
 * Evaluates whether each book's current database folder path and active track
 * filenames conform to its library's active organization schema settings.
 * Runs purely against SQLite records (no filesystem I/O).
 */
export function evaluateBooksOrganizationStatus(
  db: AppDatabase,
  targetBooks: Book[],
  preloadedRelMap?: Map<string, BookRelationsDTO>
): Map<string, boolean> {
  const result = new Map<string, boolean>();
  if (targetBooks.length === 0) return result;

  const eligibleBooks: Book[] = [];
  for (const book of targetBooks) {
    if (!book.libraryId || book.missingAt !== null) {
      result.set(book.id, false);
    } else {
      eligibleBooks.push(book);
    }
  }

  if (eligibleBooks.length === 0) return result;

  const targetLibIds = Array.from(
    new Set(eligibleBooks.map((b) => b.libraryId).filter((id): id is string => Boolean(id)))
  );
  const libRows =
    targetLibIds.length > 0
      ? db.select().from(libraries).where(inArray(libraries.id, targetLibIds)).all()
      : [];
  const libById = new Map(libRows.map((l) => [l.id, l]));

  const eligibleIds = eligibleBooks.map((b) => b.id);
  const missingRelIds = preloadedRelMap
    ? eligibleIds.filter((id) => !preloadedRelMap.has(id))
    : eligibleIds;
  const loadedRelMap =
    missingRelIds.length > 0
      ? loadBookRelationsMap(db, missingRelIds, { includeMediaStats: false })
      : null;

  const seriesKeysByLibId = new Map<string, Set<string>>();
  for (const book of eligibleBooks) {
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

  const serverDefaultOrg = getDefaultOrganizationConfig(db);
  const configByLibId = new Map<string, LibraryOrganizationConfig>();
  const seriesStatsByLibId = new Map<string, Map<string, SeriesAggregateStats>>();
  for (const libId of targetLibIds) {
    configByLibId.set(
      libId,
      parseLibraryOrganizationConfig(libById.get(libId)?.organizationConfigJson, serverDefaultOrg)
    );
    const neededKeys = seriesKeysByLibId.get(libId);
    seriesStatsByLibId.set(
      libId,
      neededKeys && neededKeys.size > 0
        ? computeLibrarySeriesStats(db, libId, [], neededKeys)
        : new Map()
    );
  }

  const nonPrimaryVersionIds = getNonPrimaryVersionIds(db);
  const activeTracks = db
    .select({
      bookId: tracks.bookId,
      versionId: tracks.versionId,
      relativePath: tracks.relativePath,
      filename: tracks.filename,
      title: tracks.title,
      discNumber: tracks.discNumber,
      trackIndex: tracks.trackIndex,
    })
    .from(tracks)
    .where(and(inArray(tracks.bookId, eligibleIds), isNull(tracks.missingAt)))
    .orderBy(asc(tracks.trackIndex))
    .all();

  const tracksByBookId = new Map<string, typeof activeTracks>();
  for (const t of activeTracks) {
    if (t.versionId && nonPrimaryVersionIds.has(t.versionId)) continue;
    const list = tracksByBookId.get(t.bookId) ?? [];
    list.push(t);
    tracksByBookId.set(t.bookId, list);
  }

  const libraryEbooksByBookId = new Map<string, BookEbookRow>();
  for (const eb of db
    .select()
    .from(bookEbooks)
    .where(and(inArray(bookEbooks.bookId, eligibleIds), eq(bookEbooks.storageKind, 'library')))
    .all()) {
    libraryEbooksByBookId.set(eb.bookId, eb);
  }

  for (const book of eligibleBooks) {
    const libId = book.libraryId!;
    const lib = libById.get(libId);
    const libConfig =
      configByLibId.get(libId) ?? parseLibraryOrganizationConfig(undefined, serverDefaultOrg);
    const bookTracks = tracksByBookId.get(book.id) ?? [];
    const libraryEbook = libraryEbooksByBookId.get(book.id) ?? null;

    if (bookTracks.length === 0 && !libraryEbook) {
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
    const primarySeriesName =
      rel && rel.seriesList.length > 0 ? rel.seriesList[0]!.name : book.series;
    const seriesStats = primarySeriesName
      ? seriesStatsByLibId.get(libId)?.get(primarySeriesName.trim().toLowerCase())
      : undefined;

    const templateCtx = buildBookOrganizeTemplateContext(book, rel, lib, libConfig, seriesStats);

    const folderRender =
      bookTracks.length === 0
        ? renderEbookFolderPath(libConfig, templateCtx)
        : renderBookFolderPath(libConfig, templateCtx);
    const schemaTargetRel = folderRender.relativePath
      ? normalizeRelPosix(folderRender.relativePath)
      : '';

    if (!schemaTargetRel || currentRel !== schemaTargetRel) {
      result.set(book.id, false);
      continue;
    }

    if (bookTracks.length === 0) {
      result.set(book.id, true);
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

const FS_CHECK_CONCURRENCY = 24;

interface CachedDirListing {
  exact: Set<string>;
  lower: Set<string>;
}

export async function planOrganization(
  deps: { db: AppDatabase; config: AppConfig; embedder: MetadataEmbedder },
  req: OrganizeRequest
): Promise<InternalOrganizePlan> {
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
        conflictCount: 0,
        skippedCount: 0,
        totalTrackRenames: 0,
        items: [],
      },
      affectedLibraryIds: initialAffectedLibraryIds,
      cleanEmptyFoldersByBookId: new Map(),
      srcHasNestedOtherBooksByBookId: new Map(),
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
  const serverDefaultOrg = getDefaultOrganizationConfig(db);
  const effectiveConfigByLibId = new Map<string, LibraryOrganizationConfig>();
  for (const libId of targetLibIds) {
    effectiveConfigByLibId.set(
      libId,
      getEffectiveLibraryConfig(libById.get(libId), req.options, serverDefaultOrg)
    );
  }
  const fallbackConfig = getEffectiveLibraryConfig(undefined, req.options, serverDefaultOrg);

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
  const relMap = loadBookRelationsMap(db, targetBookIds, { includeMediaStats: false });
  const nonPrimaryVersionIds = getNonPrimaryVersionIds(db);
  const allTargetTracks = db
    .select()
    .from(tracks)
    .where(and(inArray(tracks.bookId, targetBookIds), isNull(tracks.missingAt)))
    .orderBy(asc(tracks.trackIndex))
    .all();
  const tracksByBookId = new Map<string, Track[]>();
  for (const t of allTargetTracks) {
    if (t.versionId && nonPrimaryVersionIds.has(t.versionId)) continue;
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
      ? db
          .select()
          .from(books)
          .where(and(inArray(books.folderId, touchedFolderIds), isNull(books.trashedAt)))
          .all()
      : db.select().from(books).where(isNull(books.trashedAt)).all();

  interface FolderDbBookEntry {
    book: Book;
    rel: string;
    relLower: string;
    absBookPath: string;
    isFile: boolean | null;
  }

  const dbBooksByFolderKey = new Map<string, FolderDbBookEntry[]>();
  const dbBooksByFolderAndLower = new Map<string, Map<string, FolderDbBookEntry[]>>();
  for (const b of allBooksInTouchedFolders) {
    const root = resolve(
      b.folderId ? (folderPathById.get(b.folderId) ?? config.AUDIOBOOKS_DIR) : config.AUDIOBOOKS_DIR
    );
    const key = `${b.folderId ?? ''}::${root}`;
    const rel = normalizeRelPosix(b.relativePath);
    const relLower = rel.toLowerCase();
    const entry: FolderDbBookEntry = {
      book: b,
      rel,
      relLower,
      absBookPath: resolve(root, rel),
      isFile: null,
    };
    const list = dbBooksByFolderKey.get(key) ?? [];
    list.push(entry);
    dbBooksByFolderKey.set(key, list);

    let lowerMap = dbBooksByFolderAndLower.get(key);
    if (!lowerMap) {
      lowerMap = new Map();
      dbBooksByFolderAndLower.set(key, lowerMap);
    }
    const bucket = lowerMap.get(relLower) ?? [];
    bucket.push(entry);
    lowerMap.set(relLower, bucket);
  }
  for (const list of dbBooksByFolderKey.values()) {
    list.sort((a, b) => (a.relLower < b.relLower ? -1 : a.relLower > b.relLower ? 1 : 0));
  }

  const lowerBoundFolderEntries = (list: readonly FolderDbBookEntry[], target: string): number => {
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (list[mid]!.relLower < target) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    return lo;
  };

  const getEntryIsFile = (entry: FolderDbBookEntry): boolean => {
    if (entry.isFile === null) {
      entry.isFile = isStandaloneFileBook(entry.rel, { absBookPath: entry.absBookPath });
    }
    return entry.isFile;
  };

  const cleanEmptyFoldersByBookId = new Map<string, boolean>();
  const srcHasNestedOtherBooksByBookId = new Map<string, boolean>();
  const items: OrganizeBookPlanItem[] = [];

  // Pre-fetch directory listings asynchronously with bounded concurrency so we never
  // block the event loop with thousands of sequential existsSync() calls.
  const dirListingCache = new Map<string, CachedDirListing | null>();
  const dirsToRead = new Set<string>();
  for (const book of targetBooks) {
    if (book.missingAt !== null) continue;
    const folderFullPath = resolve(
      book.folderId
        ? (folderPathById.get(book.folderId) ?? config.AUDIOBOOKS_DIR)
        : config.AUDIOBOOKS_DIR
    );
    const currentRel = normalizeRelPosix(book.relativePath);
    if (!currentRel) continue;
    const srcAbs = resolve(folderFullPath, currentRel);
    if (!isStrictlyInsideRoot(folderFullPath, srcAbs)) continue;

    const bookTracks = tracksByBookId.get(book.id) ?? [];
    const currentPathKind: 'folder' | 'file' = isStandaloneFileBook(currentRel, {
      trackRelativePaths: bookTracks.map((t) => t.relativePath),
    })
      ? 'file'
      : 'folder';

    if (currentPathKind === 'folder') {
      dirsToRead.add(srcAbs);
    } else {
      dirsToRead.add(dirname(srcAbs));
    }

    for (const t of bookTracks) {
      const tAbs = resolve(folderFullPath, normalizeRelPosix(t.relativePath));
      if (isStrictlyInsideRoot(folderFullPath, tAbs)) {
        dirsToRead.add(dirname(tAbs));
      }
    }
  }

  await runWithConcurrency(Array.from(dirsToRead), FS_CHECK_CONCURRENCY, async (dirAbs) => {
    try {
      const entries = await readdir(dirAbs);
      const exact = new Set(entries);
      const lower = new Set(entries.map((e) => e.toLowerCase()));
      dirListingCache.set(dirAbs, { exact, lower });
    } catch {
      dirListingCache.set(dirAbs, null);
    }
  });

  const cachedFileExists = (absPath: string): boolean => {
    const parentListing = dirListingCache.get(dirname(absPath));
    if (parentListing === undefined) return existsSync(absPath);
    if (parentListing === null) return false;
    const name = basename(absPath);
    if (parentListing.exact.has(name)) return true;
    // On case-insensitive filesystems, only fall back to existsSync if a case-insensitive match exists
    if (parentListing.lower.has(name.toLowerCase())) return existsSync(absPath);
    return false;
  };

  const planLibraryEbooksByBookId = new Map<string, BookEbookRow>();
  if (targetBooks.length > 0) {
    const targetIds = targetBooks.map((b) => b.id);
    for (const eb of db
      .select()
      .from(bookEbooks)
      .where(and(inArray(bookEbooks.bookId, targetIds), eq(bookEbooks.storageKind, 'library')))
      .all()) {
      planLibraryEbooksByBookId.set(eb.bookId, eb);
    }
  }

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
      seriesId: primarySeries?.id || null,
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
      isMatched: Boolean(book.matchedAt),
      hasManualOverride: extra?.hasManualOverride ?? false,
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

    const libraryEbook = planLibraryEbooksByBookId.get(book.id) ?? null;

    if (bookTracks.length === 0 && !libraryEbook) {
      items.push(makeBaseItem('skipped', 'Book has no active audio tracks or library EPUB'));
      continue;
    }

    const srcAbs = resolve(folderFullPath, currentRel);
    if (!currentRel || !isStrictlyInsideRoot(folderFullPath, srcAbs)) {
      items.push(makeBaseItem('skipped', 'Source path is outside library root folder'));
      continue;
    }

    const srcExists =
      currentPathKind === 'folder'
        ? dirListingCache.has(srcAbs)
          ? dirListingCache.get(srcAbs) !== null
          : existsSync(srcAbs)
        : cachedFileExists(srcAbs);
    if (!srcExists) {
      items.push(makeBaseItem('skipped', 'Source path does not exist on disk'));
      continue;
    }

    const missingTrack = bookTracks.find((t) => {
      const tAbs = resolve(folderFullPath, normalizeRelPosix(t.relativePath));
      return !isStrictlyInsideRoot(folderFullPath, tAbs) || !cachedFileExists(tAbs);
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

    // Check if another DB book lives inside this source folder (O(log N) via sorted entries)
    const folderDbBooks = dbBooksByFolderKey.get(folderKey) ?? [];
    let srcHasNestedOtherBooks = false;
    if (currentPathKind === 'folder' && folderDbBooks.length > 0) {
      const currentLower = currentRel.toLowerCase();
      // Exact match check
      const exactBucket = dbBooksByFolderAndLower.get(folderKey)?.get(currentLower);
      if (exactBucket?.some((other) => other.book.id !== book.id)) {
        srcHasNestedOtherBooks = true;
      } else {
        const prefix = currentLower ? `${currentLower}/` : '';
        const startIdx = prefix ? lowerBoundFolderEntries(folderDbBooks, prefix) : 0;
        for (let idx = startIdx; idx < folderDbBooks.length; idx++) {
          const other = folderDbBooks[idx]!;
          if (prefix && !other.relLower.startsWith(prefix)) break;
          if (other.book.id !== book.id) {
            srcHasNestedOtherBooks = true;
            break;
          }
        }
      }
    }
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
      isbn: book.isbn,
      publisher: book.publisher,
      libraryName: targetLib?.name ?? null,
    };

    const folderRender =
      bookTracks.length === 0
        ? renderEbookFolderPath(libConfig, templateCtx)
        : renderBookFolderPath(libConfig, templateCtx);
    const schemaTargetRel = folderRender.relativePath
      ? normalizeRelPosix(folderRender.relativePath)
      : '';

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
            }
          )
        );
        continue;
      }
      targetFolderRel = manualValidation.normalizedPath;
      effectiveFolderName = manualValidation.folderName;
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
        cachedFileExists(targetTrackAbs) &&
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
        makeBaseItem('unchanged', null, targetFolderRel, trackChanges, warnings, false, 0, {
          schemaTargetRelativePath: schemaTargetRel,
          hasManualOverride,
        })
      );
      continue;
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
        }
      )
    );
  }

  // Cross-book & on-disk conflict detection (fixed-point loop so cascading conflicts settle)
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
    if (group.length < 2) continue;
    const sortedGroup = group
      .map((item) => ({
        item,
        lower: normalizeRelPosix(item.targetRelativePath).toLowerCase(),
      }))
      .sort((a, b) => (a.lower < b.lower ? -1 : a.lower > b.lower ? 1 : 0));

    const activeAncestors: Array<{ item: OrganizeBookPlanItem; lower: string }> = [];
    for (const cur of sortedGroup) {
      while (activeAncestors.length > 0) {
        const top = activeAncestors[activeAncestors.length - 1]!;
        const overlaps =
          cur.lower === top.lower || top.lower === '' || cur.lower.startsWith(`${top.lower}/`);
        if (overlaps) break;
        activeAncestors.pop();
      }
      if (activeAncestors.length > 0) {
        const first = activeAncestors[0]!;
        for (const anc of activeAncestors) {
          if (anc.item.status === 'move') {
            anc.item.status = 'conflict';
            anc.item.reason = describeBatchPathConflict(
              anc.item.targetRelativePath,
              cur.item.title,
              cur.item.targetRelativePath
            );
          }
        }
        if (cur.item.status === 'move') {
          cur.item.status = 'conflict';
          cur.item.reason = describeBatchPathConflict(
            cur.item.targetRelativePath,
            first.item.title,
            first.item.targetRelativePath
          );
        }
      }
      activeAncestors.push(cur);
    }
  }

  // Pre-check candidate destination paths asynchronously in parallel batches
  const dstExistsCache = new Map<string, boolean>();
  const dstPathsToCheck = new Set<string>();
  for (const item of items) {
    if (item.status !== 'move' || !item.folderChanged) continue;
    const srcRoot = resolve(item.folderFullPath);
    const dstRoot = resolve(item.targetFolderFullPath);
    const isSameRoot = srcRoot === dstRoot;
    const srcAbs = resolve(srcRoot, item.currentRelativePath);
    const dstAbs = resolve(dstRoot, item.targetRelativePath);
    const isCaseOnlySelfPath =
      isSameRoot &&
      item.currentPathKind === 'folder' &&
      srcAbs.toLowerCase() === dstAbs.toLowerCase();
    if (!isCaseOnlySelfPath) {
      dstPathsToCheck.add(dstAbs);
    }
  }

  await runWithConcurrency(Array.from(dstPathsToCheck), FS_CHECK_CONCURRENCY, async (dstAbs) => {
    try {
      await access(dstAbs);
      dstExistsCache.set(dstAbs, true);
    } catch {
      dstExistsCache.set(dstAbs, false);
    }
  });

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
      const lowerMap = dbBooksByFolderAndLower.get(dstKey);

      // Check against non-moving DB books in the target folder root in O(depth + log N)
      const targetLower = normalizeRelPosix(item.targetRelativePath).toLowerCase();
      let conflictEntry: FolderDbBookEntry | null = null;

      // 1) Exact match (conflicts for both standalone files and folders)
      const exactMatches = lowerMap?.get(targetLower);
      if (exactMatches) {
        for (const other of exactMatches) {
          if (other.book.id === item.bookId || movingBookIds.has(other.book.id)) continue;
          conflictEntry = other;
          break;
        }
      }

      // 2) Ancestor folders of targetLower (only folder books conflict as ancestors)
      if (!conflictEntry && lowerMap) {
        if (targetLower !== '') {
          const rootBucket = lowerMap.get('');
          if (rootBucket) {
            for (const other of rootBucket) {
              if (other.book.id === item.bookId || movingBookIds.has(other.book.id)) continue;
              if (!getEntryIsFile(other)) {
                conflictEntry = other;
                break;
              }
            }
          }
        }
        let slashIdx = targetLower.indexOf('/');
        while (!conflictEntry && slashIdx !== -1) {
          const ancestorLower = targetLower.slice(0, slashIdx);
          const ancBucket = lowerMap.get(ancestorLower);
          if (ancBucket) {
            for (const other of ancBucket) {
              if (other.book.id === item.bookId || movingBookIds.has(other.book.id)) continue;
              if (!getEntryIsFile(other)) {
                conflictEntry = other;
                break;
              }
            }
          }
          slashIdx = targetLower.indexOf('/', slashIdx + 1);
        }
      }

      // 3) Descendants of targetLower (conflicts for both standalone files and folders)
      if (!conflictEntry && folderDbBooks.length > 0) {
        const descPrefix = targetLower ? `${targetLower}/` : '';
        const startIdx = descPrefix ? lowerBoundFolderEntries(folderDbBooks, descPrefix) : 0;
        for (let idx = startIdx; idx < folderDbBooks.length; idx++) {
          const other = folderDbBooks[idx]!;
          if (descPrefix && !other.relLower.startsWith(descPrefix)) break;
          if (other.book.id === item.bookId || movingBookIds.has(other.book.id)) continue;
          conflictEntry = other;
          break;
        }
      }

      if (conflictEntry) {
        const described = describeBookPathConflict(item.targetRelativePath, conflictEntry.book);
        item.status = 'conflict';
        item.reason = described.reason;
        item.conflictBook = described.conflictBook;
        changed = true;
      }
      if (item.status !== 'move') continue;

      // Check on-disk destination if folder is actually changing or moving across roots
      if (item.folderChanged) {
        const srcRoot = resolve(item.folderFullPath);
        const dstRoot = resolve(item.targetFolderFullPath);
        const isSameRoot = srcRoot === dstRoot;
        const srcAbs = resolve(srcRoot, item.currentRelativePath);
        const dstAbs = resolve(dstRoot, item.targetRelativePath);
        const dstExists = dstExistsCache.get(dstAbs) ?? existsSync(dstAbs);
        const isCaseOnlySelfPath =
          isSameRoot &&
          item.currentPathKind === 'folder' &&
          srcAbs.toLowerCase() === dstAbs.toLowerCase() &&
          (!dstExists || isSameInode(srcAbs, dstAbs));
        if (!isCaseOnlySelfPath && dstExists) {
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

          const isStandaloneAlreadyInTargetDir =
            isSameRoot &&
            item.currentPathKind === 'file' &&
            (dirname(srcAbs).toLowerCase() === dstAbs.toLowerCase() ||
              isSameInode(dirname(srcAbs), dstAbs));

          if (isStandaloneAlreadyInTargetDir && item.tracks.length === 1) {
            const dstTrackAbs = resolve(dstRoot, item.tracks[0]!.targetRelativePath);
            if (existsSync(dstTrackAbs) && !isSameInode(srcAbs, dstTrackAbs)) {
              item.status = 'conflict';
              item.reason = `Destination audio file already exists on disk: ${basename(dstTrackAbs)}`;
              changed = true;
              continue;
            }
          }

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
            !isStandaloneAlreadyInTargetDir &&
            !occupiedByMovingBatchBook &&
            !isEmptyDir(dstAbs)
          ) {
            if (isCompanionOnlyDir(dstAbs)) {
              const mergeWarning =
                'Destination folder already exists with leftover non-audio files; existing companion files will be merged (source files take precedence)';
              if (!item.warnings.includes(mergeWarning)) {
                item.warnings.push(mergeWarning);
              }
            } else {
              item.status = 'conflict';
              item.reason = `Destination folder already exists on disk with untracked files (${item.targetRelativePath}) — scan the library if it's an existing book, remove or move the folder on disk, or choose a different destination`;
              changed = true;
            }
          }
        }
      }
    }
  }

  let willMoveCount = 0;
  let unchangedCount = 0;
  let conflictCount = 0;
  let skippedCount = 0;
  let totalTrackRenames = 0;

  for (const item of items) {
    if (item.status === 'move') {
      willMoveCount++;
      totalTrackRenames += item.trackRenameCount;
    } else if (item.status === 'unchanged') {
      unchangedCount++;
    } else if (item.status === 'conflict') {
      conflictCount++;
    } else {
      skippedCount++;
    }
  }

  return {
    plan: {
      totalBooks: items.length,
      willMoveCount,
      unchangedCount,
      conflictCount,
      skippedCount,
      totalTrackRenames,
      items,
    },
    affectedLibraryIds: targetLibIds,
    cleanEmptyFoldersByBookId,
    srcHasNestedOtherBooksByBookId,
  };
}
