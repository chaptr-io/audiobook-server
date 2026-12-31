import { existsSync } from 'node:fs';
import { basename, extname, resolve } from 'node:path';
import { asc, eq, inArray, isNull } from 'drizzle-orm';
import type { AppDatabase } from '../../db';
import {
  bookEbooks,
  books,
  type LibraryFolder,
  libraries,
  libraryFolders,
  series,
  tracks,
} from '../../db/schema';
import { getInboxConfig } from '../../lib/app-settings';
import {
  extractSequenceMaxInt,
  type LibraryOrganizationConfig,
  type OrganizeBookTemplateContext,
  parseLibraryOrganizationConfig,
  renderBookFolderPath,
  renderEbookFilename,
  renderEbookFolderPath,
  renderTrackFilename,
  validateAndNormalizeManualFolderPath,
} from '../../lib/organizer-template';
import { normalizeForMatch } from '../../lib/path-metadata';
import {
  getPathOverlapRelation,
  isEmptyDir,
  isRealPathInsideAnyRoot,
  isStrictlyInsideRoot,
  normalizeRelPosix,
  type PathOverlapRelation,
} from '../../lib/path-safety';
import {
  isStandaloneAudioRelativePath,
  isStandaloneBookFileRelativePath,
} from '../../lib/series-folder';
import { computeSeriesStatsFromBooks } from '../organizer/series-stats';
import { MAX_WINDOWS_PATH_WARNING, type SeriesAggregateStats } from '../organizer/types';
import { type BookRelationsDTO, loadBookRelationsMap, splitNames } from '../relations';
import { normalizeInboxAudioFilename } from './scan';
import {
  type InboxConflictTarget,
  type InboxDeps,
  type InboxDuplicateWarning,
  type InboxEbookInfo,
  type InboxImportAction,
  type InboxMediaKind,
  type InboxPreviewInput,
  type InboxStagedItem,
  type InboxTargetBookSummary,
  type InboxTrackInfo,
  InboxValidationError,
} from './types';
import { computeQuickFileFingerprint } from './upload';

import { getDefaultOrganizationConfig } from '../../lib/app-settings';
import { isDramatizedText } from '../../lib/dramatized';

function describeInboxBookConflict(
  targetRelativePath: string,
  other: { title: string; relativePath: string; missingAt: string | null }
): { reason: string; relation: PathOverlapRelation; relativePath: string } {
  const otherRel = normalizeRelPosix(other.relativePath);
  const relation = getPathOverlapRelation(targetRelativePath, otherRel);
  const isMissing = other.missingAt !== null;

  if (isMissing) {
    if (relation === 'ancestor') {
      return {
        reason: `Destination is inside missing book "${other.title}"'s folder (${otherRel}) — prune missing books first`,
        relation,
        relativePath: otherRel,
      };
    }
    if (relation === 'descendant') {
      return {
        reason: `Destination would contain missing book "${other.title}" (${otherRel}) — prune missing books first`,
        relation,
        relativePath: otherRel,
      };
    }
    return {
      reason: `Destination is reserved by missing book "${other.title}" (${otherRel}) — prune missing books first`,
      relation,
      relativePath: otherRel,
    };
  }

  if (relation === 'ancestor') {
    return {
      reason: `Destination is inside existing book "${other.title}"'s folder (${otherRel}) — organize or move "${other.title}" into its own subfolder first, or edit this book's metadata/destination`,
      relation,
      relativePath: otherRel,
    };
  }
  if (relation === 'descendant') {
    return {
      reason: `Destination would contain existing book "${other.title}" (${otherRel}) — move "${other.title}" out of this folder first, or change this book's destination`,
      relation,
      relativePath: otherRel,
    };
  }
  return {
    reason: `Destination matches existing book "${other.title}"'s folder (${otherRel}) — check for duplicates or edit metadata/destination to use a distinct folder`,
    relation,
    relativePath: otherRel,
  };
}

function describeInboxPeerConflict(
  targetRelativePath: string,
  peerTitle: string,
  peerRelativePath: string
): { reason: string; relation: PathOverlapRelation; relativePath: string } {
  const peerRel = normalizeRelPosix(peerRelativePath);
  const relation = getPathOverlapRelation(targetRelativePath, peerRel);
  if (relation === 'ancestor') {
    return {
      reason: `Destination is nested inside "${peerTitle}"'s destination (${peerRel}) in this batch — edit metadata/destination on one item or uncheck one`,
      relation,
      relativePath: peerRel,
    };
  }
  if (relation === 'descendant') {
    return {
      reason: `Destination would contain "${peerTitle}"'s destination (${peerRel}) in this batch — edit metadata/destination on one item or uncheck one`,
      relation,
      relativePath: peerRel,
    };
  }
  return {
    reason: `Destination matches "${peerTitle}"'s destination (${peerRel}) in this batch — edit metadata/destination on one item or uncheck one`,
    relation,
    relativePath: peerRel,
  };
}

function describePotentialInboxPeerConflict(
  targetRelativePath: string,
  peerTitle: string,
  peerRelativePath: string
): { reason: string; relation: 'same' | 'ancestor' | 'descendant'; relativePath: string } {
  const peerRel = normalizeRelPosix(peerRelativePath);
  const relation = getPathOverlapRelation(targetRelativePath, peerRel);
  if (relation === 'ancestor') {
    return {
      reason: `Potential conflict: destination is nested inside "${peerTitle}"'s destination (${peerRel}) in this inbox — selecting both will cause a conflict`,
      relation,
      relativePath: peerRel,
    };
  }
  if (relation === 'descendant') {
    return {
      reason: `Potential conflict: destination would contain "${peerTitle}"'s destination (${peerRel}) in this inbox — selecting both will cause a conflict`,
      relation,
      relativePath: peerRel,
    };
  }
  return {
    reason: `Potential conflict: destination matches "${peerTitle}"'s destination (${peerRel}) in this inbox — selecting both will cause a conflict`,
    relation,
    relativePath: peerRel,
  };
}

export function getPrimaryNarrator(
  narrators: ReadonlyArray<string> | null | undefined,
  fallback?: string | null
): string | null {
  if (narrators) {
    for (const raw of narrators) {
      const trimmed = raw.trim();
      if (trimmed) return trimmed;
    }
  }
  if (fallback) {
    const parts = splitNames(fallback);
    if (parts[0]?.trim()) return parts[0].trim();
  }
  return null;
}

interface SeriesEntryLike {
  name: string;
  seq: string | null;
}

interface EditionContext {
  title: string | null | undefined;
  subtitle: string | null | undefined;
  seriesEntries: SeriesEntryLike[];
  primaryNarrator?: string | null;
  dramatized?: boolean;
}

function normalizeSeriesIndex(raw: string | null | undefined): string | null {
  const trimmed = (raw ?? '').trim().replace(/^#\s*/, '');
  if (!trimmed) return null;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    return String(Number(trimmed));
  }
  return trimmed.toLowerCase();
}

function isDramatizedEdition(ctx: EditionContext): boolean {
  if (ctx.dramatized) return true;
  if (ctx.title && isDramatizedText(ctx.title)) return true;
  if (ctx.subtitle && isDramatizedText(ctx.subtitle)) return true;
  return ctx.seriesEntries.some((s) => isDramatizedText(s.name));
}

function isDistinctEditionOrSeriesEntry(a: EditionContext, b: EditionContext): boolean {
  // Dramatized adaptations and standard editions are distinct works.
  if (isDramatizedEdition(a) !== isDramatizedEdition(b)) {
    return true;
  }

  const normNarratorA = a.primaryNarrator ? normalizeForMatch(a.primaryNarrator) : '';
  const normNarratorB = b.primaryNarrator ? normalizeForMatch(b.primaryNarrator) : '';
  if (normNarratorA && normNarratorB && normNarratorA !== normNarratorB) {
    return true;
  }

  for (const sa of a.seriesEntries) {
    const aName = normalizeForMatch(sa.name);
    const aSeq = normalizeSeriesIndex(sa.seq);
    if (!aName || !aSeq) continue;
    const matching = b.seriesEntries.find((sb) => normalizeForMatch(sb.name) === aName);
    if (matching) {
      const bSeq = normalizeSeriesIndex(matching.seq);
      if (bSeq !== null && bSeq !== aSeq) {
        return true;
      }
    }
  }

  return false;
}

function extractAudioExtensions(filenames: ReadonlyArray<string>): string[] {
  const exts = new Set<string>();
  for (const filename of filenames) {
    const ext = extname(filename).trim().toLowerCase();
    if (ext) exts.add(ext);
  }
  return Array.from(exts).sort();
}

function formatExtensionDiffSuffix(
  itemExts: ReadonlyArray<string>,
  otherExts: ReadonlyArray<string>
): string {
  if (itemExts.length === 0 || otherExts.length === 0) return '';
  const itemKey = itemExts.join('/');
  const otherKey = otherExts.join('/');
  if (itemKey === otherKey) return '';
  return ` (different format: ${itemKey} vs ${otherKey})`;
}

type PreviewDbBookRow = {
  id: string;
  libraryId: string | null;
  folderId: string | null;
  relativePath: string;
  title: string;
  subtitle: string | null;
  author: string | null;
  narrator: string | null;
  series: string | null;
  seriesIndex: string | null;
  asin: string | null;
  isbn: string | null;
  dramatized: boolean;
  missingAt: string | null;
};

interface FolderBookPathEntry {
  book: PreviewDbBookRow;
  relNorm: string;
  relLower: string;
  sortKey: string;
  isFile: boolean;
}

interface FolderBookPathIndex {
  byExactLower: Map<string, FolderBookPathEntry[]>;
  sorted: FolderBookPathEntry[];
}

export interface PreviewLibrarySnapshot {
  allLibraries: Array<typeof libraries.$inferSelect>;
  libById: Map<string, typeof libraries.$inferSelect>;
  allFolders: LibraryFolder[];
  folderById: Map<string, LibraryFolder>;
  foldersByLibId: Map<string, LibraryFolder[]>;
  allDbBooks: PreviewDbBookRow[];
  orderedDbBooks: PreviewDbBookRow[];
  relMap: Map<string, BookRelationsDTO>;
  dbByAsin: Map<string, PreviewDbBookRow[]>;
  dbByIsbn: Map<string, PreviewDbBookRow[]>;
  dbByTitleSortedAuthors: Map<string, PreviewDbBookRow[]>;
  dbByTitlePrimaryAuthor: Map<string, PreviewDbBookRow[]>;
  dbBookByIdAll: Map<string, PreviewDbBookRow>;
  libOrderIndex: Map<string, number>;
  existingSeriesByNorm: Map<
    string,
    { id: string; libraryCounts: Map<string, number>; trackedLibraryId: string | null }
  >;
  ebookBookIds: Set<string>;
  audioBookIds: Set<string>;
  folderBookIndexByFolderId: Map<string, FolderBookPathIndex>;
  activeDbBooksByLibId: Map<string, PreviewDbBookRow[]>;
  serverDefaultOrg: LibraryOrganizationConfig;
  baseOrgConfigByLibId: Map<string, LibraryOrganizationConfig>;
  baseSeriesStatsByLibId: Map<string, Map<string, SeriesAggregateStats>>;
}

export interface PreviewInboxOptions {
  snapshot?: PreviewLibrarySnapshot;
  skipDiskConflictCheck?: boolean;
  diskConflictCache?: Map<string, boolean>;
}

const normalizeIsbn = (raw: string | null | undefined): string =>
  (raw ?? '').replace(/[^0-9a-zA-Z]/g, '').toUpperCase();

const buildSortedAuthorsKey = (authorsList: string[]): string => {
  const normalized = authorsList
    .map((a) => normalizeForMatch(a))
    .filter(Boolean)
    .sort();
  return normalized.join('|');
};

function toPathSweepSortKey(relLower: string): string {
  return relLower.replace(/\//g, '\0');
}

function findOverlappingDbBookInFolder(
  index: FolderBookPathIndex | undefined,
  targetRelativePath: string,
  excludeBookId: string | null
): PreviewDbBookRow | null {
  if (!index || index.sorted.length === 0) return null;
  const targetLower = normalizeRelPosix(targetRelativePath).toLowerCase();
  if (!targetLower) return null;

  // 1. Exact path match (O(1))
  const exactHits = index.byExactLower.get(targetLower);
  if (exactHits) {
    for (const entry of exactHits) {
      if (excludeBookId && entry.book.id === excludeBookId) continue;
      return entry.book;
    }
  }

  // 2. Ancestor path match (O(depth)): check every parent directory prefix of targetLower.
  // Standalone book files cannot be ancestors of a folder, matching the original condition.
  let slashIdx = targetLower.lastIndexOf('/');
  while (slashIdx > 0) {
    const ancestorLower = targetLower.slice(0, slashIdx);
    const ancestorHits = index.byExactLower.get(ancestorLower);
    if (ancestorHits) {
      for (const entry of ancestorHits) {
        if (entry.isFile) continue;
        if (excludeBookId && entry.book.id === excludeBookId) continue;
        return entry.book;
      }
    }
    slashIdx = ancestorLower.lastIndexOf('/');
  }

  // 3. Descendant path match (O(log B)): binary search for entries starting with `${targetLower}/`
  const prefixSortKey = toPathSweepSortKey(`${targetLower}/`);
  const sorted = index.sorted;
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid]!.sortKey < prefixSortKey) lo = mid + 1;
    else hi = mid;
  }
  for (let i = lo; i < sorted.length; i++) {
    const entry = sorted[i]!;
    if (!entry.sortKey.startsWith(prefixSortKey)) break;
    if (excludeBookId && entry.book.id === excludeBookId) continue;
    return entry.book;
  }

  return null;
}

export function buildPreviewLibrarySnapshot(db: AppDatabase): PreviewLibrarySnapshot {
  const allLibraries = db
    .select()
    .from(libraries)
    .orderBy(asc(libraries.displayOrder), asc(libraries.createdAt))
    .all();
  const libById = new Map(allLibraries.map((l) => [l.id, l]));

  const allFolders = db.select().from(libraryFolders).orderBy(asc(libraryFolders.createdAt)).all();
  const folderById = new Map(allFolders.map((f) => [f.id, f]));
  const foldersByLibId = new Map<string, LibraryFolder[]>();
  for (const f of allFolders) {
    const list = foldersByLibId.get(f.libraryId) ?? [];
    list.push(f);
    foldersByLibId.set(f.libraryId, list);
  }

  // Load only the columns needed for duplicate checks & folder collision checks
  const allDbBooks: PreviewDbBookRow[] = db
    .select({
      id: books.id,
      libraryId: books.libraryId,
      folderId: books.folderId,
      relativePath: books.relativePath,
      title: books.title,
      subtitle: books.subtitle,
      author: books.author,
      narrator: books.narrator,
      series: books.series,
      seriesIndex: books.seriesIndex,
      asin: books.asin,
      isbn: books.isbn,
      dramatized: books.dramatized,
      missingAt: books.missingAt,
    })
    .from(books)
    .where(isNull(books.trashedAt))
    .all();
  const relMap: Map<string, BookRelationsDTO> =
    allDbBooks.length > 0
      ? loadBookRelationsMap(db, undefined, { includeMediaStats: false })
      : new Map();

  // Prefer active (non-missing) books first when building duplicate lookup maps
  const orderedDbBooks = [
    ...allDbBooks.filter((b) => b.missingAt === null),
    ...allDbBooks.filter((b) => b.missingAt !== null),
  ];

  const dbByAsin = new Map<string, PreviewDbBookRow[]>();
  const dbByIsbn = new Map<string, PreviewDbBookRow[]>();
  const dbByTitleSortedAuthors = new Map<string, PreviewDbBookRow[]>();
  const dbByTitlePrimaryAuthor = new Map<string, PreviewDbBookRow[]>();

  for (const b of orderedDbBooks) {
    if (b.asin?.trim()) {
      const k = b.asin.trim().toUpperCase();
      const list = dbByAsin.get(k) ?? [];
      list.push(b);
      dbByAsin.set(k, list);
    }
    const cleanIsbn = normalizeIsbn(b.isbn);
    if (cleanIsbn) {
      const list = dbByIsbn.get(cleanIsbn) ?? [];
      list.push(b);
      dbByIsbn.set(cleanIsbn, list);
    }
    const normTitle = normalizeForMatch(b.title);
    if (normTitle) {
      const rel = relMap.get(b.id);
      const authorNames =
        rel && rel.authors.length > 0 ? rel.authors.map((a) => a.name) : splitNames(b.author);
      const primaryAuthor = authorNames[0] ?? '';
      const sortedAuthorsKey = buildSortedAuthorsKey(authorNames);

      const tsaKey = `${normTitle}::${sortedAuthorsKey}`;
      const tsaList = dbByTitleSortedAuthors.get(tsaKey) ?? [];
      tsaList.push(b);
      dbByTitleSortedAuthors.set(tsaKey, tsaList);

      const tpaKey = `${normTitle}::${normalizeForMatch(primaryAuthor)}`;
      const tpaList = dbByTitlePrimaryAuthor.get(tpaKey) ?? [];
      tpaList.push(b);
      dbByTitlePrimaryAuthor.set(tpaKey, tpaList);
    }
  }

  const dbBookByIdAll = new Map(allDbBooks.map((b) => [b.id, b]));
  const libOrderIndex = new Map(allLibraries.map((l, idx) => [l.id, idx]));

  const existingSeriesByNorm = new Map<
    string,
    { id: string; libraryCounts: Map<string, number>; trackedLibraryId: string | null }
  >();
  for (const b of orderedDbBooks) {
    if (b.missingAt !== null || !b.libraryId) continue;
    const rel = relMap.get(b.id);
    if (!rel || rel.seriesList.length === 0) continue;
    for (const s of rel.seriesList) {
      if (!s.id) continue;
      const norm = normalizeForMatch(s.name);
      if (!norm) continue;
      let entry = existingSeriesByNorm.get(norm);
      if (!entry) {
        entry = { id: s.id, libraryCounts: new Map(), trackedLibraryId: null };
        existingSeriesByNorm.set(norm, entry);
      }
      entry.libraryCounts.set(b.libraryId, (entry.libraryCounts.get(b.libraryId) ?? 0) + 1);
    }
  }
  const trackedSeriesRows = db
    .select({
      id: series.id,
      name: series.name,
      trackedLibraryId: series.trackedLibraryId,
    })
    .from(series)
    .where(eq(series.tracked, true))
    .all();
  for (const row of trackedSeriesRows) {
    const norm = normalizeForMatch(row.name);
    if (!norm) continue;
    const trackedLibId =
      row.trackedLibraryId && libById.has(row.trackedLibraryId) ? row.trackedLibraryId : null;
    const existing = existingSeriesByNorm.get(norm);
    if (!existing) {
      existingSeriesByNorm.set(norm, {
        id: row.id,
        libraryCounts: new Map(),
        trackedLibraryId: trackedLibId,
      });
    } else if (!existing.trackedLibraryId && trackedLibId) {
      existing.trackedLibraryId = trackedLibId;
    }
  }

  const ebookBookIds = new Set<string>(
    db
      .select({ bookId: bookEbooks.bookId })
      .from(bookEbooks)
      .all()
      .map((r) => r.bookId)
  );
  const audioBookIds = new Set<string>(
    db
      .selectDistinct({ bookId: tracks.bookId })
      .from(tracks)
      .where(isNull(tracks.missingAt))
      .all()
      .map((r) => r.bookId)
  );

  const folderBookIndexByFolderId = new Map<string, FolderBookPathIndex>();
  const activeDbBooksByLibId = new Map<string, PreviewDbBookRow[]>();
  for (const b of orderedDbBooks) {
    if (b.folderId) {
      let idx = folderBookIndexByFolderId.get(b.folderId);
      if (!idx) {
        idx = { byExactLower: new Map(), sorted: [] };
        folderBookIndexByFolderId.set(b.folderId, idx);
      }
      const relNorm = normalizeRelPosix(b.relativePath);
      const relLower = relNorm.toLowerCase();
      const entry: FolderBookPathEntry = {
        book: b,
        relNorm,
        relLower,
        sortKey: toPathSweepSortKey(relLower),
        isFile: isStandaloneBookFileRelativePath(relNorm),
      };
      const exactList = idx.byExactLower.get(relLower) ?? [];
      exactList.push(entry);
      idx.byExactLower.set(relLower, exactList);
      idx.sorted.push(entry);
    }
    if (b.libraryId && b.missingAt === null) {
      const libList = activeDbBooksByLibId.get(b.libraryId) ?? [];
      libList.push(b);
      activeDbBooksByLibId.set(b.libraryId, libList);
    }
  }
  for (const idx of folderBookIndexByFolderId.values()) {
    idx.sorted.sort((a, b) => (a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0));
  }

  const serverDefaultOrg = getDefaultOrganizationConfig(db);
  const baseOrgConfigByLibId = new Map<string, LibraryOrganizationConfig>();
  const baseSeriesStatsByLibId = new Map<string, Map<string, SeriesAggregateStats>>();

  return {
    allLibraries,
    libById,
    allFolders,
    folderById,
    foldersByLibId,
    allDbBooks,
    orderedDbBooks,
    relMap,
    dbByAsin,
    dbByIsbn,
    dbByTitleSortedAuthors,
    dbByTitlePrimaryAuthor,
    dbBookByIdAll,
    libOrderIndex,
    existingSeriesByNorm,
    ebookBookIds,
    audioBookIds,
    folderBookIndexByFolderId,
    activeDbBooksByLibId,
    serverDefaultOrg,
    baseOrgConfigByLibId,
    baseSeriesStatsByLibId,
  };
}

export function previewInboxItems(
  deps: InboxDeps,
  inputs: InboxPreviewInput[],
  options?: PreviewInboxOptions
): InboxStagedItem[] {
  const { db } = deps;
  if (inputs.length === 0) return [];

  const snapshot = options?.snapshot ?? buildPreviewLibrarySnapshot(db);
  const skipDiskConflictCheck = options?.skipDiskConflictCheck === true;
  const diskConflictCache = options?.diskConflictCache ?? new Map<string, boolean>();
  const {
    allLibraries,
    libById,
    folderById,
    foldersByLibId,
    allDbBooks,
    orderedDbBooks,
    relMap,
    dbByAsin,
    dbByIsbn,
    dbByTitleSortedAuthors,
    dbByTitlePrimaryAuthor,
    dbBookByIdAll,
    libOrderIndex,
    existingSeriesByNorm,
    ebookBookIds,
    audioBookIds,
    folderBookIndexByFolderId,
    activeDbBooksByLibId,
    serverDefaultOrg,
    baseOrgConfigByLibId,
    baseSeriesStatsByLibId,
  } = snapshot;

  const getDbBookPrimaryNarrator = (hit: PreviewDbBookRow): string | null => {
    const rel = relMap.get(hit.id);
    return getPrimaryNarrator(
      rel && rel.narrators.length > 0 ? rel.narrators.map((n) => n.name) : null,
      hit.narrator
    );
  };

  const getStagedEditionContext = (
    item: Pick<
      InboxPreviewInput,
      'title' | 'subtitle' | 'series' | 'seriesIndex' | 'narrators' | 'dramatized'
    >
  ): EditionContext => ({
    title: item.title,
    subtitle: item.subtitle,
    seriesEntries: item.series?.trim()
      ? [{ name: item.series, seq: item.seriesIndex ?? null }]
      : [],
    primaryNarrator: getPrimaryNarrator(item.narrators),
    dramatized: item.dramatized ?? false,
  });

  const getDbBookEditionContext = (hit: PreviewDbBookRow): EditionContext => {
    const rel = relMap.get(hit.id);
    const seriesEntries =
      rel && rel.seriesList.length > 0
        ? rel.seriesList.map((s) => ({ name: s.name, seq: s.sequence }))
        : hit.series
          ? [{ name: hit.series, seq: hit.seriesIndex }]
          : [];
    return {
      title: hit.title,
      subtitle: hit.subtitle,
      seriesEntries,
      primaryNarrator: getDbBookPrimaryNarrator(hit),
      dramatized: hit.dramatized,
    };
  };

  const resolveExistingSeries = (
    seriesName: string | null | undefined,
    preferredLibraryId: string
  ): { id: string | null; libraryId: string | null } => {
    const norm = seriesName ? normalizeForMatch(seriesName) : '';
    if (!norm) return { id: null, libraryId: null };
    const entry = existingSeriesByNorm.get(norm);
    if (!entry) return { id: null, libraryId: null };
    if (preferredLibraryId && (entry.libraryCounts.get(preferredLibraryId) ?? 0) > 0) {
      return { id: entry.id, libraryId: preferredLibraryId };
    }
    let bestLibId: string | null = null;
    let bestCount = -1;
    let bestOrder = Number.MAX_SAFE_INTEGER;
    for (const [libId, count] of entry.libraryCounts.entries()) {
      const order = libOrderIndex.get(libId) ?? Number.MAX_SAFE_INTEGER;
      if (count > bestCount || (count === bestCount && order < bestOrder)) {
        bestLibId = libId;
        bestCount = count;
        bestOrder = order;
      }
    }
    return {
      id: entry.id,
      libraryId: bestLibId ?? entry.trackedLibraryId ?? null,
    };
  };

  // Compute per-library organization configs and series stats augmented by staged items
  const orgConfigByLibId = new Map<string, LibraryOrganizationConfig>();
  const seriesStatsByLibId = new Map<string, Map<string, SeriesAggregateStats>>();

  for (const item of inputs) {
    const lib = libById.get(item.targetLibraryId);
    if (!lib) continue;
    if (!orgConfigByLibId.has(lib.id)) {
      let baseOrg = baseOrgConfigByLibId.get(lib.id);
      if (!baseOrg) {
        baseOrg = parseLibraryOrganizationConfig(lib.organizationConfigJson, serverDefaultOrg);
        baseOrgConfigByLibId.set(lib.id, baseOrg);
      }
      orgConfigByLibId.set(lib.id, baseOrg);

      let baseStats = baseSeriesStatsByLibId.get(lib.id);
      if (!baseStats) {
        baseStats = computeSeriesStatsFromBooks(activeDbBooksByLibId.get(lib.id) ?? [], relMap);
        baseSeriesStatsByLibId.set(lib.id, baseStats);
      }
      const clonedStats = new Map<string, SeriesAggregateStats>();
      for (const [k, v] of baseStats.entries()) {
        clonedStats.set(k, { ...v });
      }
      seriesStatsByLibId.set(lib.id, clonedStats);
    }

    const seriesName = item.series?.trim();
    if (seriesName) {
      const statsMap = seriesStatsByLibId.get(lib.id)!;
      const key = seriesName.toLowerCase();
      const existing = statsMap.get(key);
      const seqMax = extractSequenceMaxInt(item.seriesIndex) ?? 0;
      const primaryAuthor = item.authors[0]?.trim() || null;
      if (existing) {
        if (seqMax > existing.maxSequenceInt) {
          existing.maxSequenceInt = seqMax;
        }
        if (!existing.canonicalAuthor && primaryAuthor) {
          existing.canonicalAuthor = primaryAuthor;
        }
      } else {
        statsMap.set(key, {
          maxSequenceInt: seqMax,
          canonicalAuthor: primaryAuthor,
        });
      }
    }
  }

  const evaluateItemPlacement = (
    item: InboxPreviewInput,
    lib: (typeof allLibraries)[number],
    targetFolder: LibraryFolder | null,
    options?: {
      mediaKind: InboxMediaKind;
      importAction: InboxImportAction;
      targetBook: (typeof allDbBooks)[number] | null;
    }
  ) => {
    const mediaKind = options?.mediaKind ?? 'audiobook';
    const importAction = options?.importAction ?? 'create';
    const targetBook = options?.targetBook ?? null;
    const orgConfig =
      orgConfigByLibId.get(lib.id) ??
      parseLibraryOrganizationConfig(lib.organizationConfigJson, serverDefaultOrg);
    const effectiveTitle = item.title.trim() || 'Untitled';
    const effectiveSeries = item.series?.trim() || null;
    const seriesStats = effectiveSeries
      ? seriesStatsByLibId.get(lib.id)?.get(effectiveSeries.toLowerCase())
      : undefined;

    const primaryAuthor = item.authors[0]?.trim() || null;
    const effectiveAuthor =
      effectiveSeries && orgConfig.groupMultiAuthorSeries && seriesStats?.canonicalAuthor
        ? seriesStats.canonicalAuthor
        : primaryAuthor;

    const templateCtx: OrganizeBookTemplateContext = {
      title: effectiveTitle,
      subtitle: item.subtitle ?? null,
      author: effectiveAuthor,
      bookAuthor: primaryAuthor,
      authors: item.authors,
      series: effectiveSeries,
      seriesIndex: item.seriesIndex?.trim() || null,
      seriesMaxInt: seriesStats?.maxSequenceInt ?? null,
      publishedYear: item.publishedYear ?? null,
      publishedDate: item.publishedDate ?? null,
      narrator: item.narrators[0]?.trim() || null,
      narrators: item.narrators,
      asin: item.asin?.trim() || null,
      isbn: item.isbn?.trim() || null,
      publisher: item.publisher?.trim() || null,
      libraryName: lib.name,
      dramatized: item.dramatized ?? false,
    };

    const folderRender =
      mediaKind === 'ebook'
        ? renderEbookFolderPath(orgConfig, templateCtx)
        : renderBookFolderPath(orgConfig, templateCtx);
    const schemaTargetRel = folderRender.relativePath
      ? normalizeRelPosix(folderRender.relativePath)
      : '';

    const manualRelRaw =
      importAction === 'attach_ebook' ? null : item.manualTargetRelativePath?.trim() || null;
    let targetRelativePath = schemaTargetRel;
    let effectiveFolderName = folderRender.folderName;
    let conflictReason: string | null = null;
    let conflictTarget: InboxConflictTarget | null = null;
    const warnings = [...folderRender.warnings];

    if (importAction === 'attach_ebook' && targetBook) {
      targetRelativePath = normalizeRelPosix(targetBook.relativePath);
      effectiveFolderName = basename(targetRelativePath || 'book');
      if (ebookBookIds.has(targetBook.id) && !item.replaceExistingEbook) {
        conflictReason =
          'Target book already has an EPUB attached — enable "Replace existing EPUB" or switch to Create New';
      }
    } else if (importAction === 'merge_audio' && targetBook) {
      const targetBookRel = normalizeRelPosix(targetBook.relativePath);
      if (isStandaloneBookFileRelativePath(targetBookRel)) {
        // Standalone .epub book will be promoted into a book folder during merge
        targetRelativePath = manualRelRaw
          ? (validateAndNormalizeManualFolderPath(manualRelRaw).normalizedPath ?? schemaTargetRel)
          : schemaTargetRel;
      } else {
        targetRelativePath = targetBookRel;
      }
      effectiveFolderName = basename(targetRelativePath || 'book');
    } else if (manualRelRaw) {
      const manualVal = validateAndNormalizeManualFolderPath(manualRelRaw);
      if (manualVal.error !== null) {
        targetRelativePath = manualRelRaw;
        conflictReason = manualVal.error;
      } else {
        targetRelativePath = manualVal.normalizedPath;
        effectiveFolderName = manualVal.folderName;
      }
    } else if (!targetRelativePath) {
      conflictReason = 'Organization template produced an empty destination path';
    }

    if (!targetFolder) {
      conflictReason = conflictReason ?? `Library "${lib.name}" has no folders configured`;
    } else if (targetRelativePath && !conflictReason && importAction !== 'attach_ebook') {
      const targetAbs = resolve(targetFolder.fullPath, targetRelativePath);
      if (!isStrictlyInsideRoot(targetFolder.fullPath, targetAbs)) {
        conflictReason = 'Destination folder resolves outside the target library root';
      }
    }

    // Compute target track filenames
    const seenTrackNames = new Set<string>();
    const tracksOut: InboxTrackInfo[] = [];
    let maxPathLen = targetFolder
      ? resolve(targetFolder.fullPath, targetRelativePath || 'book').length
      : 0;

    for (let idx = 0; idx < item.tracks.length; idx++) {
      const t = item.tracks[idx]!;
      const normalizedFilename = normalizeInboxAudioFilename(t.filename);
      let targetFilename = normalizedFilename;
      if (orgConfig.renameAudioFiles) {
        const rendered = renderTrackFilename(orgConfig, templateCtx, {
          trackIndex: idx,
          totalTracks: item.tracks.length,
          originalFilename: normalizedFilename,
          trackTitle: t.title ?? null,
          discNumber: t.discNumber ?? null,
          folderName: effectiveFolderName || basename(targetRelativePath || 'book'),
        });
        targetFilename = rendered.filename;
      }

      if (seenTrackNames.has(targetFilename.toLowerCase())) {
        conflictReason = conflictReason ?? `Duplicate target track filename: "${targetFilename}"`;
      }
      seenTrackNames.add(targetFilename.toLowerCase());

      if (targetFolder && targetRelativePath) {
        const absTrack = resolve(targetFolder.fullPath, targetRelativePath, targetFilename);
        if (absTrack.length > maxPathLen) maxPathLen = absTrack.length;
      }

      tracksOut.push({
        filename: t.filename,
        sourceRelativePath: normalizeRelPosix(t.sourceRelativePath),
        targetFilename,
        title: t.title ?? null,
        discNumber: t.discNumber ?? null,
        trackNumber: t.trackNumber ?? null,
        durationSec: t.durationSec,
        sizeBytes: t.sizeBytes,
      });
    }

    // Compute target EPUB filename (if present)
    let ebookOut: InboxEbookInfo | null = null;
    if (item.ebook) {
      let targetEbookName = item.ebook.filename;
      if (orgConfig.renameEbookFiles) {
        const rendered = renderEbookFilename(orgConfig, templateCtx, {
          originalFilename: item.ebook.filename,
          folderName: effectiveFolderName || basename(targetRelativePath || 'book'),
        });
        targetEbookName = rendered.filename;
      }
      ebookOut = {
        filename: item.ebook.filename,
        sourceRelativePath: normalizeRelPosix(item.ebook.sourceRelativePath),
        targetFilename: targetEbookName,
        sizeBytes: item.ebook.sizeBytes,
      };
    }

    if (maxPathLen > MAX_WINDOWS_PATH_WARNING) {
      warnings.push(
        `Destination path is ${maxPathLen} characters (may exceed Windows 260-character MAX_PATH limit)`
      );
    }

    // Check against existing DB books & disk paths in the target folder
    if (!conflictReason && targetFolder && targetRelativePath && importAction !== 'attach_ebook') {
      const overlappingDbBook = findOverlappingDbBookInFolder(
        folderBookIndexByFolderId.get(targetFolder.id),
        targetRelativePath,
        targetBook?.id ?? null
      );
      if (overlappingDbBook) {
        const described = describeInboxBookConflict(targetRelativePath, overlappingDbBook);
        conflictReason = described.reason;
        conflictTarget = {
          kind: 'book',
          bookId: overlappingDbBook.id,
          peerItemId: null,
          libraryId: overlappingDbBook.libraryId,
          libraryName: overlappingDbBook.libraryId
            ? (libById.get(overlappingDbBook.libraryId)?.name ?? null)
            : null,
          title: overlappingDbBook.title,
          missing: overlappingDbBook.missingAt !== null,
          relation: described.relation,
          relativePath: described.relativePath,
        };
      }

      if (!conflictReason && !skipDiskConflictCheck && importAction === 'create') {
        const targetAbs = resolve(targetFolder.fullPath, targetRelativePath);
        let hasUntrackedFiles = diskConflictCache.get(targetAbs);
        if (hasUntrackedFiles === undefined) {
          hasUntrackedFiles = existsSync(targetAbs) && !isEmptyDir(targetAbs);
          diskConflictCache.set(targetAbs, hasUntrackedFiles);
        }
        if (hasUntrackedFiles) {
          conflictReason = `Destination folder already exists on disk with untracked files (${targetRelativePath}) — scan the library if it's an existing book, remove or move the folder on disk, or choose a different destination`;
        }
      }
    }

    return {
      title: effectiveTitle,
      series: effectiveSeries,
      primaryAuthor,
      targetRelativePath,
      schemaTargetRelativePath: schemaTargetRel,
      manualTargetRelativePath: manualRelRaw,
      tracksOut,
      ebookOut,
      warnings,
      conflictReason,
      conflictTarget,
    };
  };

  const stagedItems: InboxStagedItem[] = [];

  for (const item of inputs) {
    const mediaKind: InboxMediaKind =
      item.mediaKind ?? (item.tracks.length === 0 && item.ebook ? 'ebook' : 'audiobook');
    const primaryAuthorRaw = item.authors[0]?.trim() || null;

    // Duplicate / existing-book lookup against DB books (active preferred over missing)
    let matchedDbBook: (typeof orderedDbBooks)[number] | null = null;
    let duplicateReason: string | null = null;

    const cleanAsin = item.asin?.trim().toUpperCase();
    if (cleanAsin) {
      const asinHits = dbByAsin.get(cleanAsin);
      if (asinHits && asinHits.length > 0) {
        matchedDbBook = asinHits[0]!;
        duplicateReason = `ASIN ${cleanAsin} already exists in library`;
      }
    }
    if (!matchedDbBook) {
      const cleanIsbn = normalizeIsbn(item.isbn);
      if (cleanIsbn) {
        const isbnHits = dbByIsbn.get(cleanIsbn);
        if (isbnHits && isbnHits.length > 0) {
          matchedDbBook = isbnHits[0]!;
          duplicateReason = `ISBN ${cleanIsbn} already exists in library`;
        }
      }
    }
    if (!matchedDbBook) {
      const normTitle = normalizeForMatch(item.title);
      if (normTitle) {
        const itemEdition = getStagedEditionContext({
          ...item,
          series: item.series?.trim() || null,
        });
        const tsaKey = `${normTitle}::${buildSortedAuthorsKey(item.authors)}`;
        const sortedHit = dbByTitleSortedAuthors
          .get(tsaKey)
          ?.find(
            (hit) => !isDistinctEditionOrSeriesEntry(itemEdition, getDbBookEditionContext(hit))
          );
        if (sortedHit) {
          matchedDbBook = sortedHit;
          duplicateReason = 'Matching title & author already exist in library';
        } else {
          const tpaKey = `${normTitle}::${normalizeForMatch(primaryAuthorRaw)}`;
          const primaryHit = dbByTitlePrimaryAuthor
            .get(tpaKey)
            ?.find(
              (hit) => !isDistinctEditionOrSeriesEntry(itemEdition, getDbBookEditionContext(hit))
            );
          if (primaryHit) {
            matchedDbBook = primaryHit;
            duplicateReason = 'Matching title & author already exist in library';
          }
        }
      }
    }

    // Resolve importAction (create | attach_ebook | merge_audio) & targetBook
    let importAction: InboxImportAction = 'create';
    let targetBook: (typeof allDbBooks)[number] | null = null;

    if (item.forceCreateNew === true) {
      importAction = 'create';
      targetBook = null;
    } else if (item.targetBookId) {
      const explicitTarget = dbBookByIdAll.get(item.targetBookId) ?? null;
      if (explicitTarget && explicitTarget.missingAt === null) {
        if (mediaKind === 'ebook') {
          importAction = 'attach_ebook';
          targetBook = explicitTarget;
        } else if (!audioBookIds.has(explicitTarget.id) && ebookBookIds.has(explicitTarget.id)) {
          importAction = 'merge_audio';
          targetBook = explicitTarget;
        }
      }
    } else if (matchedDbBook && matchedDbBook.missingAt === null) {
      if (mediaKind === 'ebook') {
        importAction = 'attach_ebook';
        targetBook = matchedDbBook;
      } else if (!audioBookIds.has(matchedDbBook.id) && ebookBookIds.has(matchedDbBook.id)) {
        importAction = 'merge_audio';
        targetBook = matchedDbBook;
      }
    }

    const effectiveLibId =
      targetBook?.libraryId && libById.has(targetBook.libraryId)
        ? targetBook.libraryId
        : item.targetLibraryId;
    const lib = libById.get(effectiveLibId) ?? allLibraries[0] ?? null;
    if (!lib) {
      throw new InboxValidationError('No target library exists', 400);
    }

    const libFolders = foldersByLibId.get(lib.id) ?? [];
    const requestedFolderId = targetBook?.folderId ?? item.targetFolderId;
    const requestedFolder = requestedFolderId ? folderById.get(requestedFolderId) : undefined;
    const targetFolder =
      requestedFolder && requestedFolder.libraryId === lib.id
        ? requestedFolder
        : (libFolders[0] ?? null);

    const placement = evaluateItemPlacement(item, lib, targetFolder, {
      mediaKind,
      importAction,
      targetBook,
    });

    const {
      targetRelativePath,
      schemaTargetRelativePath: schemaTargetRel,
      manualTargetRelativePath: manualRelRaw,
      tracksOut,
      ebookOut,
      warnings,
      conflictReason,
      conflictTarget,
    } = placement;

    const duplicate: InboxDuplicateWarning | null =
      matchedDbBook && duplicateReason && targetBook?.id !== matchedDbBook.id
        ? {
            bookId: matchedDbBook.id,
            libraryId: matchedDbBook.libraryId,
            libraryName: matchedDbBook.libraryId
              ? (libById.get(matchedDbBook.libraryId)?.name ?? null)
              : null,
            title: matchedDbBook.title,
            author: matchedDbBook.author,
            reason:
              matchedDbBook.missingAt !== null
                ? `${duplicateReason} (currently missing)`
                : duplicateReason,
          }
        : null;

    const targetBookSummary: InboxTargetBookSummary | null = targetBook
      ? {
          id: targetBook.id,
          libraryId: targetBook.libraryId,
          libraryName: targetBook.libraryId
            ? (libById.get(targetBook.libraryId)?.name ?? null)
            : null,
          title: targetBook.title,
          author: targetBook.author,
          relativePath: normalizeRelPosix(targetBook.relativePath),
          hasAudio: audioBookIds.has(targetBook.id),
          hasEbook: ebookBookIds.has(targetBook.id),
        }
      : null;

    const totalDurationSec =
      item.durationSec ?? tracksOut.reduce((sum, t) => sum + t.durationSec, 0);
    const totalSizeBytes =
      item.sizeBytes ??
      tracksOut.reduce((sum, t) => sum + t.sizeBytes, 0) + (ebookOut?.sizeBytes ?? 0);

    const suggestedLibId = item.suggestedLibraryId || lib.id;
    const suggestedFoldId =
      item.suggestedFolderId ||
      (foldersByLibId.get(suggestedLibId)?.[0]?.id ?? targetFolder?.id ?? '');
    const existingSeriesMatch = resolveExistingSeries(placement.series, lib.id);

    stagedItems.push({
      id: item.id,
      sourceRelativePath: normalizeRelPosix(item.sourceRelativePath),
      sourceKind: item.sourceKind,
      mediaKind,
      importAction,
      forceCreateNew: Boolean(item.forceCreateNew),
      targetBookId: targetBook?.id ?? null,
      targetBookSummary,
      replaceExistingEbook: Boolean(item.replaceExistingEbook),
      ebook: ebookOut,
      selected: item.selected ?? false,
      title: placement.title,
      subtitle: item.subtitle ?? null,
      authors: item.authors,
      narrators: item.narrators,
      series: placement.series,
      seriesIndex: item.seriesIndex?.trim() || null,
      existingSeriesId: existingSeriesMatch.id,
      existingSeriesLibraryId: existingSeriesMatch.libraryId,
      publishedYear: item.publishedYear ?? null,
      publishedDate: item.publishedDate ?? null,
      publisher: item.publisher ?? null,
      description: item.description ?? null,
      genres: item.genres ?? [],
      tags: item.tags ?? [],
      language: item.language ?? null,
      asin: item.asin?.trim() || null,
      isbn: item.isbn?.trim() || null,
      explicit: item.explicit ?? false,
      abridged: item.abridged ?? false,
      dramatized: item.dramatized ?? false,
      durationSec: totalDurationSec,
      sizeBytes: totalSizeBytes,
      trackCount: tracksOut.length,
      hasLocalCover: item.hasLocalCover ?? false,
      coverUrl: item.coverUrl ?? null,
      matchStatus: item.matchStatus ?? 'unmatched',
      matchConfidence: item.matchConfidence ?? null,
      matchBreakdown: item.matchBreakdown ?? null,
      matchedSource: item.matchedSource ?? null,
      matchedSourceUrl: item.matchedSourceUrl ?? null,
      matchedMethod: item.matchedMethod ?? null,
      matchedAt: item.matchedAt ?? null,
      audioTranscript: item.audioTranscript ?? null,
      suggestedLibraryId: suggestedLibId,
      suggestedFolderId: suggestedFoldId,
      suggestionReason: item.suggestionReason ?? 'Default library',
      suggestionMatchType: item.suggestionMatchType ?? 'default',
      targetLibraryId: lib.id,
      targetFolderId: targetFolder?.id ?? '',
      targetRelativePath,
      schemaTargetRelativePath: schemaTargetRel,
      manualTargetRelativePath: manualRelRaw,
      status: conflictReason ? 'conflict' : 'ready',
      conflictReason,
      conflictTarget,
      warnings,
      duplicate,
      folderAnomaly: item.folderAnomaly ?? null,
      embeddedMetadata: item.embeddedMetadata ?? null,
      tracks: tracksOut,
    });
  }

  // Enrich DB duplicate warnings when the staged item and existing library book use different audio formats
  const dbDuplicateBookIds = Array.from(
    new Set(
      stagedItems
        .map((item) => item.duplicate?.bookId)
        .filter((bookId): bookId is string => Boolean(bookId))
    )
  );
  if (dbDuplicateBookIds.length > 0) {
    const dbTrackRows = db
      .select({ bookId: tracks.bookId, filename: tracks.filename })
      .from(tracks)
      .where(inArray(tracks.bookId, dbDuplicateBookIds))
      .all();
    const filenamesByBookId = new Map<string, string[]>();
    for (const row of dbTrackRows) {
      const list = filenamesByBookId.get(row.bookId) ?? [];
      list.push(row.filename);
      filenamesByBookId.set(row.bookId, list);
    }
    const dbBookById = new Map(allDbBooks.map((b) => [b.id, b]));
    for (const item of stagedItems) {
      const dupBookId = item.duplicate?.bookId;
      if (!dupBookId || !item.duplicate) continue;
      const bookFilenames = filenamesByBookId.get(dupBookId) ?? [];
      if (bookFilenames.length === 0) {
        const dbBook = dbBookById.get(dupBookId);
        if (dbBook && isStandaloneAudioRelativePath(dbBook.relativePath)) {
          bookFilenames.push(dbBook.relativePath);
        }
      }
      const itemExts = extractAudioExtensions(item.tracks.map((t) => t.filename));
      const bookExts = extractAudioExtensions(bookFilenames);
      const diffSuffix = formatExtensionDiffSuffix(itemExts, bookExts);
      if (diffSuffix) {
        item.duplicate.reason = `${item.duplicate.reason}${diffSuffix}`;
      }
    }
  }

  // Intra-batch duplicate book detection among selected items
  const inboxCfgForPreview = getInboxConfig(db, deps.config);
  const previewInboxRoot = inboxCfgForPreview.inboxPath
    ? resolve(inboxCfgForPreview.inboxPath)
    : null;

  const batchByAsin = new Map<string, InboxStagedItem>();
  const batchByIsbn = new Map<string, InboxStagedItem>();
  const batchByTitleAuthors = new Map<string, InboxStagedItem[]>();
  const batchByFingerprint = new Map<string, InboxStagedItem>();

  const makeBatchDuplicate = (peer: InboxStagedItem, reason: string): InboxDuplicateWarning => ({
    bookId: '',
    peerItemId: peer.id,
    libraryId: null,
    libraryName: null,
    title: peer.title,
    author: peer.authors.join(', ') || null,
    reason,
  });

  // Pre-count selected items by (trackCount, primaryTrackSize) so we only read/hash
  // audio bytes on disk when 2+ selected items could possibly share a fingerprint.
  const getFingerprintCandidateKey = (item: InboxStagedItem): string | null => {
    if (item.tracks.length === 0) return null;
    const primarySize = item.tracks[0]!.sizeBytes;
    if (!Number.isFinite(primarySize) || primarySize <= 0) return 'unknown';
    return `${item.tracks.length}::${primarySize}`;
  };
  const fingerprintCandidateCounts = new Map<string, number>();
  for (const item of stagedItems) {
    if (!item.selected) continue;
    const key = getFingerprintCandidateKey(item);
    if (!key) continue;
    fingerprintCandidateCounts.set(key, (fingerprintCandidateCounts.get(key) ?? 0) + 1);
  }

  for (const item of stagedItems) {
    if (!item.selected) continue;

    const mediaKey = item.mediaKind ?? 'audiobook';
    const cleanAsin = item.asin?.trim().toUpperCase() || '';
    const cleanIsbn = normalizeIsbn(item.isbn);
    const normTitle = normalizeForMatch(item.title);
    const asinKey = cleanAsin ? `${mediaKey}::${cleanAsin}` : '';
    const isbnKey = cleanIsbn ? `${mediaKey}::${cleanIsbn}` : '';
    const taKey = normTitle
      ? `${mediaKey}::${normTitle}::${buildSortedAuthorsKey(item.authors)}`
      : '';

    let fingerprint = '';
    const candidateKey = getFingerprintCandidateKey(item);
    const shouldComputeFingerprint =
      candidateKey !== null &&
      (candidateKey === 'unknown' || (fingerprintCandidateCounts.get(candidateKey) ?? 0) >= 2);
    if (shouldComputeFingerprint && previewInboxRoot && item.tracks.length > 0) {
      const primaryTrackRel = normalizeRelPosix(item.tracks[0]!.sourceRelativePath);
      const firstSeg = primaryTrackRel.split('/')[0]?.toLowerCase();
      if (primaryTrackRel && firstSeg !== '.recycle-bin') {
        const primaryTrackAbs = resolve(previewInboxRoot, primaryTrackRel);
        if (
          isStrictlyInsideRoot(previewInboxRoot, primaryTrackAbs) &&
          isRealPathInsideAnyRoot([previewInboxRoot], primaryTrackAbs)
        ) {
          const fp = computeQuickFileFingerprint(primaryTrackAbs);
          if (fp) {
            fingerprint = `${item.tracks.length}::${fp}`;
          }
        }
      }
    }

    let peer: InboxStagedItem | undefined;
    let peerReason = '';
    if (asinKey && batchByAsin.has(asinKey)) {
      peer = batchByAsin.get(asinKey);
      peerReason = `Duplicate ASIN ${cleanAsin} in this inbox batch`;
    } else if (isbnKey && batchByIsbn.has(isbnKey)) {
      peer = batchByIsbn.get(isbnKey);
      peerReason = `Duplicate ISBN ${cleanIsbn} in this inbox batch`;
    } else {
      if (taKey) {
        const candidates = batchByTitleAuthors.get(taKey);
        if (candidates) {
          const itemEdition = getStagedEditionContext(item);
          const matchingPeer = candidates.find(
            (candidate) =>
              !isDistinctEditionOrSeriesEntry(itemEdition, getStagedEditionContext(candidate))
          );
          if (matchingPeer) {
            peer = matchingPeer;
            peerReason = 'Duplicate title & author in this inbox batch';
          }
        }
      }
      if (!peer && fingerprint && batchByFingerprint.has(fingerprint)) {
        peer = batchByFingerprint.get(fingerprint);
        peerReason = 'Identical audio file content in this inbox batch';
      }
    }

    if (peer) {
      const itemExts = extractAudioExtensions(item.tracks.map((t) => t.filename));
      const peerExts = extractAudioExtensions(peer.tracks.map((t) => t.filename));
      if (!item.duplicate) {
        item.duplicate = makeBatchDuplicate(
          peer,
          `${peerReason}${formatExtensionDiffSuffix(itemExts, peerExts)}`
        );
      }
      if (!peer.duplicate) {
        peer.duplicate = makeBatchDuplicate(
          item,
          `${peerReason}${formatExtensionDiffSuffix(peerExts, itemExts)}`
        );
      }
    }

    if (asinKey && !batchByAsin.has(asinKey)) batchByAsin.set(asinKey, item);
    if (isbnKey && !batchByIsbn.has(isbnKey)) batchByIsbn.set(isbnKey, item);
    if (taKey) {
      const list = batchByTitleAuthors.get(taKey) ?? [];
      list.push(item);
      batchByTitleAuthors.set(taKey, list);
    }
    if (fingerprint && !batchByFingerprint.has(fingerprint))
      batchByFingerprint.set(fingerprint, item);
  }

  const isComplementaryAudioEbookSameDest = (
    a: InboxStagedItem,
    b: InboxStagedItem,
    relLowerA: string,
    relLowerB: string
  ): boolean =>
    relLowerA === relLowerB &&
    ((a.mediaKind === 'ebook' && b.mediaKind !== 'ebook') ||
      (a.mediaKind !== 'ebook' && b.mediaKind === 'ebook'));

  // Intra-batch destination collision check among selected items (O(N log N) sorted-path sweep).
  const activeByFolderId = new Map<string, InboxStagedItem[]>();
  for (const item of stagedItems) {
    if (!item.selected || item.status !== 'ready' || !item.targetFolderId) continue;
    const list = activeByFolderId.get(item.targetFolderId) ?? [];
    list.push(item);
    activeByFolderId.set(item.targetFolderId, list);
  }

  for (const group of activeByFolderId.values()) {
    if (group.length < 2) continue;
    const entries = group
      .map((item) => {
        const relLower = normalizeRelPosix(item.targetRelativePath).toLowerCase();
        return { item, relLower, sortKey: toPathSweepSortKey(relLower) };
      })
      .sort((a, b) => (a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0));

    const stack: typeof entries = [];
    for (const cur of entries) {
      while (stack.length > 0) {
        const top = stack[stack.length - 1]!;
        if (cur.relLower === top.relLower || cur.relLower.startsWith(`${top.relLower}/`)) {
          break;
        }
        stack.pop();
      }
      for (const ancestor of stack) {
        const a = ancestor.item;
        const b = cur.item;
        if (isComplementaryAudioEbookSameDest(a, b, ancestor.relLower, cur.relLower)) {
          continue;
        }
        if (a.status === 'ready') {
          const described = describeInboxPeerConflict(
            a.targetRelativePath,
            b.title,
            b.targetRelativePath
          );
          a.status = 'conflict';
          a.conflictReason = described.reason;
          a.conflictTarget = {
            kind: 'inbox_item',
            bookId: null,
            peerItemId: b.id,
            libraryId: null,
            libraryName: null,
            title: b.title,
            relation: described.relation,
            relativePath: described.relativePath,
          };
        }
        if (b.status === 'ready') {
          const described = describeInboxPeerConflict(
            b.targetRelativePath,
            a.title,
            a.targetRelativePath
          );
          b.status = 'conflict';
          b.conflictReason = described.reason;
          b.conflictTarget = {
            kind: 'inbox_item',
            bookId: null,
            peerItemId: a.id,
            libraryId: null,
            libraryName: null,
            title: a.title,
            relation: described.relation,
            relativePath: described.relativePath,
          };
        }
      }
      stack.push(cur);
    }
  }

  // Potential intra-batch destination collision warnings when at least one overlapping peer is unselected (O(N log N) sweep).
  const readyByFolderId = new Map<string, InboxStagedItem[]>();
  for (const item of stagedItems) {
    if (item.status !== 'ready' || !item.targetFolderId || !item.targetRelativePath) continue;
    const list = readyByFolderId.get(item.targetFolderId) ?? [];
    list.push(item);
    readyByFolderId.set(item.targetFolderId, list);
  }

  for (const group of readyByFolderId.values()) {
    if (group.length < 2) continue;
    const entries = group
      .map((item) => {
        const relLower = normalizeRelPosix(item.targetRelativePath).toLowerCase();
        return { item, relLower, sortKey: toPathSweepSortKey(relLower) };
      })
      .sort((a, b) => (a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0));

    const stack: typeof entries = [];
    for (const cur of entries) {
      while (stack.length > 0) {
        const top = stack[stack.length - 1]!;
        if (cur.relLower === top.relLower || cur.relLower.startsWith(`${top.relLower}/`)) {
          break;
        }
        stack.pop();
      }
      for (const ancestor of stack) {
        const a = ancestor.item;
        const b = cur.item;
        if (a.selected && b.selected) continue;
        if (isComplementaryAudioEbookSameDest(a, b, ancestor.relLower, cur.relLower)) {
          continue;
        }
        const warnA = describePotentialInboxPeerConflict(
          a.targetRelativePath,
          b.title,
          b.targetRelativePath
        );
        if (!a.warnings.includes(warnA.reason)) a.warnings.push(warnA.reason);
        a.potentialConflictTargets ??= [];
        if (!a.potentialConflictTargets.some((t) => t.peerItemId === b.id)) {
          a.potentialConflictTargets.push({
            kind: 'inbox_item',
            bookId: null,
            peerItemId: b.id,
            libraryId: null,
            libraryName: null,
            title: b.title,
            relation: warnA.relation,
            relativePath: warnA.relativePath,
          });
        }
        const warnB = describePotentialInboxPeerConflict(
          b.targetRelativePath,
          a.title,
          a.targetRelativePath
        );
        if (!b.warnings.includes(warnB.reason)) b.warnings.push(warnB.reason);
        b.potentialConflictTargets ??= [];
        if (!b.potentialConflictTargets.some((t) => t.peerItemId === a.id)) {
          b.potentialConflictTargets.push({
            kind: 'inbox_item',
            bookId: null,
            peerItemId: a.id,
            libraryId: null,
            libraryName: null,
            title: a.title,
            relation: warnB.relation,
            relativePath: warnB.relativePath,
          });
        }
      }
      stack.push(cur);
    }
  }

  return stagedItems;
}
