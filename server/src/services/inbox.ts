import { createHash } from 'node:crypto';
import {
  closeSync,
  cpSync,
  createWriteStream,
  existsSync,
  linkSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
} from 'node:fs';
import { basename, dirname, extname, join, posix, resolve, sep } from 'node:path';
import { asc, eq, isNull } from 'drizzle-orm';
import type { AppConfig } from '../config';
import type { AppDatabase } from '../db';
import {
  books,
  type Library,
  type LibraryFolder,
  libraries,
  libraryFolders,
  recycledInboxItems,
} from '../db/schema';
import { getInboxConfig, type InboxRoutingRule } from '../lib/app-settings';
import {
  type AudibleBookMatch,
  type AudibleRegion,
  enrichAudibleCandidate,
  type FetchLike,
  fetchAudibleCoverImage,
  searchAudibleCatalog,
} from '../lib/audible';
import {
  buildQuickMatchSearchQueries,
  pickBestAudibleMatch,
  type QuickMatchBookInput,
  scoreAudibleCandidate,
} from '../lib/audible-match';
import { createConcurrencyLimiter } from '../lib/concurrency';
import { generateId } from '../lib/crypto';
import { rewriteCueFileReferences } from '../lib/cue';
import {
  createAbortError,
  isAbortError,
  isAudioOnlyMedia,
  type ProbeResult,
  probeAudioFile,
} from '../lib/ffprobe';
import type { FileTransferProgress } from '../lib/file-transfer';
import type { MatchMethod } from '../lib/match-status';
import { parseStringListJson } from '../lib/metadata-utils';
import { compareTracks, naturalCompare } from '../lib/natural-sort';
import {
  extractSequenceMaxInt,
  type LibraryOrganizationConfig,
  type OrganizeBookTemplateContext,
  parseLibraryOrganizationConfig,
  renderBookFolderPath,
  renderTrackFilename,
  validateAndNormalizeManualFolderPath,
} from '../lib/organizer-template';
import {
  isPlaceholderAuthorTag,
  isPlaceholderTitleTag,
  isSeriesPlaceholderTitle,
  normalizeForMatch,
  resolvePathFallbackMetadata,
} from '../lib/path-metadata';
import {
  isEmptyDir,
  isStrictlyDescendantCaseInsensitive,
  isStrictlyInsideRoot,
  normalizeRelPosix,
  pathsOverlapCaseInsensitive,
} from '../lib/path-safety';
import { isStandaloneAudioRelativePath } from '../lib/series-folder';
import {
  readSidecarMetadataAsync,
  resolveSidecarCoverPath,
  resolveSidecarCuePath,
  resolveSidecarMetadataPath,
  SIDECAR_COVER_EXTENSIONS,
  type SidecarMetadata,
  writeSidecarCover,
  writeSidecarMetadata,
} from '../lib/sidecar';
import { INBOX_UPLOAD_TMP_PREFIX, isInternalTempName } from '../lib/temp-names';
import { normalizeFolderPath } from './libraries';
import {
  cleanupEmptyAncestorDirs,
  computeLibrarySeriesStats,
  movePathSafe,
  type SeriesAggregateStats,
} from './organizer';
import { loadBookRelationsMap, type SeriesEntryInput, splitNames } from './relations';
import { type BookGroup, groupFilesIntoBooks, walkAudioFiles } from './scanner';

const AUDIO_EXTENSIONS = new Set(['.mp3', '.m4b', '.m4a', '.mp4']);
const COVER_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const ALLOWED_INBOX_UPLOAD_EXTENSIONS = new Set([
  '.mp3',
  '.m4b',
  '.m4a',
  '.mp4',
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.cue',
  '.nfo',
  '.opf',
  '.json',
  '.txt',
]);

/**
 * Normalizes audio-only `.mp4` inbox filenames to standard audiobook extensions on import:
 * - `*.m4b.mp4` -> `*.m4b`
 * - `*.m4a.mp4` -> `*.m4a`
 * - `*.mp4`     -> `*.m4b`
 * All other filenames are returned unchanged.
 */
export function normalizeInboxAudioFilename(filename: string): string {
  const lower = filename.toLowerCase();
  if (!lower.endsWith('.mp4')) return filename;
  if (lower.endsWith('.m4b.mp4') || lower.endsWith('.m4a.mp4')) {
    return filename.slice(0, -4);
  }
  return `${filename.slice(0, -4)}.m4b`;
}
const PREFERRED_COVER_NAMES = ['cover', 'folder', 'front', 'album', 'artwork'];
const MAX_WINDOWS_PATH_WARNING = 240;

export class InboxValidationError extends Error {
  constructor(
    message: string,
    public readonly statusCode: 400 | 404 | 409 = 400
  ) {
    super(message);
    this.name = 'InboxValidationError';
  }
}

export interface InboxPathValidation {
  valid: boolean;
  normalizedPath: string | null;
  exists: boolean;
  error: string | null;
}

export interface InboxTrackInfo {
  filename: string;
  sourceRelativePath: string;
  targetFilename: string;
  title: string | null;
  discNumber: number | null;
  trackNumber: number | null;
  durationSec: number;
  sizeBytes: number;
}

export type InboxSuggestionMatchType =
  | 'subfolder'
  | 'rule'
  | 'series'
  | 'author'
  | 'genre'
  | 'default';

export interface InboxLibrarySuggestion {
  libraryId: string;
  folderId: string;
  reason: string;
  matchType: InboxSuggestionMatchType;
}

export interface InboxDuplicateWarning {
  bookId: string;
  libraryId: string | null;
  libraryName: string | null;
  title: string;
  author: string | null;
  reason: string;
}

export interface InboxStagedItem {
  id: string;
  sourceRelativePath: string;
  sourceKind: 'folder' | 'file';
  selected: boolean;
  title: string;
  subtitle: string | null;
  authors: string[];
  narrators: string[];
  series: string | null;
  seriesIndex: string | null;
  publishedYear: number | null;
  publishedDate: string | null;
  publisher: string | null;
  description: string | null;
  genres: string[];
  tags: string[];
  language: string | null;
  asin: string | null;
  isbn: string | null;
  explicit: boolean;
  abridged: boolean;
  durationSec: number;
  sizeBytes: number;
  trackCount: number;
  hasLocalCover: boolean;
  coverUrl: string | null;
  matchStatus: 'matched' | 'low_confidence' | 'unmatched' | 'manual';
  matchConfidence: number | null;
  matchBreakdown: string | null;
  matchedSource: string | null;
  matchedMethod: MatchMethod | null;
  matchedAt: string | null;
  suggestedLibraryId: string;
  suggestedFolderId: string;
  suggestionReason: string;
  suggestionMatchType: InboxSuggestionMatchType;
  targetLibraryId: string;
  targetFolderId: string;
  targetRelativePath: string;
  schemaTargetRelativePath: string;
  manualTargetRelativePath: string | null;
  status: 'ready' | 'conflict';
  conflictReason: string | null;
  warnings: string[];
  duplicate: InboxDuplicateWarning | null;
  tracks: InboxTrackInfo[];
}

export interface InboxPreviewInput {
  id: string;
  sourceRelativePath: string;
  sourceKind: 'folder' | 'file';
  selected?: boolean;
  title: string;
  subtitle?: string | null;
  authors: string[];
  narrators: string[];
  series?: string | null;
  seriesIndex?: string | null;
  publishedYear?: number | null;
  publishedDate?: string | null;
  publisher?: string | null;
  description?: string | null;
  genres?: string[];
  tags?: string[];
  language?: string | null;
  asin?: string | null;
  isbn?: string | null;
  explicit?: boolean;
  abridged?: boolean;
  durationSec?: number;
  sizeBytes?: number;
  hasLocalCover?: boolean;
  coverUrl?: string | null;
  matchStatus?: 'matched' | 'low_confidence' | 'unmatched' | 'manual';
  matchConfidence?: number | null;
  matchBreakdown?: string | null;
  matchedSource?: string | null;
  matchedMethod?: MatchMethod | null;
  matchedAt?: string | null;
  suggestedLibraryId?: string;
  suggestedFolderId?: string;
  suggestionReason?: string;
  suggestionMatchType?: InboxSuggestionMatchType;
  targetLibraryId: string;
  targetFolderId?: string | null;
  manualTargetRelativePath?: string | null;
  tracks: Array<{
    filename: string;
    sourceRelativePath: string;
    targetFilename?: string;
    title?: string | null;
    discNumber?: number | null;
    trackNumber?: number | null;
    durationSec: number;
    sizeBytes: number;
  }>;
}

export interface InboxDeps {
  config: AppConfig;
  db: AppDatabase;
  fetchFn?: FetchLike;
}

export function validateInboxPath(
  db: AppDatabase,
  rawPath: string | null | undefined
): InboxPathValidation {
  if (!rawPath?.trim()) {
    return {
      valid: false,
      normalizedPath: null,
      exists: false,
      error: 'Inbox folder path is not configured',
    };
  }

  const normalizedPath = normalizeFolderPath(rawPath);
  if (!existsSync(normalizedPath)) {
    return {
      valid: false,
      normalizedPath,
      exists: false,
      error: `Inbox directory does not exist: ${normalizedPath}`,
    };
  }

  try {
    if (!statSync(normalizedPath).isDirectory()) {
      return {
        valid: false,
        normalizedPath,
        exists: true,
        error: `Inbox path is not a directory: ${normalizedPath}`,
      };
    }
  } catch {
    return {
      valid: false,
      normalizedPath,
      exists: false,
      error: `Unable to access inbox directory: ${normalizedPath}`,
    };
  }

  const inboxResolved = resolve(normalizedPath);
  const allFolders = db.select().from(libraryFolders).all();
  for (const folder of allFolders) {
    const libResolved = resolve(folder.fullPath);
    if (inboxResolved === libResolved) {
      return {
        valid: false,
        normalizedPath,
        exists: true,
        error: `Inbox folder cannot be the same as library folder "${folder.fullPath}"`,
      };
    }
    if (inboxResolved.startsWith(libResolved + sep)) {
      return {
        valid: false,
        normalizedPath,
        exists: true,
        error: `Inbox folder cannot be inside library folder "${folder.fullPath}"`,
      };
    }
    if (libResolved.startsWith(inboxResolved + sep)) {
      return {
        valid: false,
        normalizedPath,
        exists: true,
        error: `Inbox folder cannot contain library folder "${folder.fullPath}"`,
      };
    }
  }

  return {
    valid: true,
    normalizedPath,
    exists: true,
    error: null,
  };
}

interface LibraryLookupContext {
  orderedLibraries: Library[];
  libraryById: Map<string, Library>;
  libraryByNormName: Map<string, Library>;
  foldersByLibraryId: Map<string, LibraryFolder[]>;
  activeBookCountByLibId: Map<string, number>;
  seriesCountsByNorm: Map<string, Map<string, { displayName: string; count: number }>>;
  authorCountsByNorm: Map<string, Map<string, { displayName: string; count: number }>>;
  genreCountsByNorm: Map<string, Map<string, { displayName: string; count: number }>>;
}

function buildLibraryLookupContext(db: AppDatabase): LibraryLookupContext {
  const orderedLibraries = db
    .select()
    .from(libraries)
    .orderBy(asc(libraries.displayOrder), asc(libraries.createdAt))
    .all();
  const libraryById = new Map(orderedLibraries.map((l) => [l.id, l]));
  const libraryByNormName = new Map<string, Library>();
  for (const lib of orderedLibraries) {
    const norm = normalizeForMatch(lib.name);
    if (norm && !libraryByNormName.has(norm)) {
      libraryByNormName.set(norm, lib);
    }
  }

  const allFolders = db.select().from(libraryFolders).orderBy(asc(libraryFolders.createdAt)).all();
  const foldersByLibraryId = new Map<string, LibraryFolder[]>();
  for (const f of allFolders) {
    const list = foldersByLibraryId.get(f.libraryId) ?? [];
    list.push(f);
    foldersByLibraryId.set(f.libraryId, list);
  }

  const activeBooks = db.select().from(books).where(isNull(books.missingAt)).all();
  const relMap = loadBookRelationsMap(
    db,
    activeBooks.map((b) => b.id)
  );

  const activeBookCountByLibId = new Map<string, number>();
  const seriesCountsByNorm = new Map<string, Map<string, { displayName: string; count: number }>>();
  const authorCountsByNorm = new Map<string, Map<string, { displayName: string; count: number }>>();
  const genreCountsByNorm = new Map<string, Map<string, { displayName: string; count: number }>>();

  for (const book of activeBooks) {
    if (!book.libraryId) continue;
    activeBookCountByLibId.set(
      book.libraryId,
      (activeBookCountByLibId.get(book.libraryId) ?? 0) + 1
    );
    const rel = relMap.get(book.id);

    const bookSeriesNames =
      rel && rel.seriesList.length > 0
        ? rel.seriesList.map((s) => s.name)
        : book.series
          ? [book.series]
          : [];

    for (const sName of bookSeriesNames) {
      const norm = normalizeForMatch(sName);
      if (!norm) continue;
      let libCounts = seriesCountsByNorm.get(norm);
      if (!libCounts) {
        libCounts = new Map();
        seriesCountsByNorm.set(norm, libCounts);
      }
      const prev = libCounts.get(book.libraryId);
      if (prev) {
        prev.count += 1;
      } else {
        libCounts.set(book.libraryId, { displayName: sName.trim(), count: 1 });
      }
    }

    const bookAuthorNames =
      rel && rel.authors.length > 0 ? rel.authors.map((a) => a.name) : splitNames(book.author);
    for (const aName of bookAuthorNames) {
      const norm = normalizeForMatch(aName);
      if (!norm) continue;
      let libCounts = authorCountsByNorm.get(norm);
      if (!libCounts) {
        libCounts = new Map();
        authorCountsByNorm.set(norm, libCounts);
      }
      const prev = libCounts.get(book.libraryId);
      if (prev) {
        prev.count += 1;
      } else {
        libCounts.set(book.libraryId, { displayName: aName.trim(), count: 1 });
      }
    }

    const bookGenresAndTags = new Map<string, string>();
    for (const rawTerm of [
      ...parseStringListJson(book.genresJson),
      ...parseStringListJson(book.tagsJson),
    ]) {
      const norm = normalizeForMatch(rawTerm);
      if (norm && !bookGenresAndTags.has(norm)) {
        bookGenresAndTags.set(norm, rawTerm.trim());
      }
    }
    for (const [norm, displayName] of bookGenresAndTags.entries()) {
      let libCounts = genreCountsByNorm.get(norm);
      if (!libCounts) {
        libCounts = new Map();
        genreCountsByNorm.set(norm, libCounts);
      }
      const prev = libCounts.get(book.libraryId);
      if (prev) {
        prev.count += 1;
      } else {
        libCounts.set(book.libraryId, { displayName, count: 1 });
      }
    }
  }

  return {
    orderedLibraries,
    libraryById,
    libraryByNormName,
    foldersByLibraryId,
    activeBookCountByLibId,
    seriesCountsByNorm,
    authorCountsByNorm,
    genreCountsByNorm,
  };
}

function pickWinningLibraryFromCounts(
  counts: Map<string, { displayName: string; count: number }> | undefined,
  ctx: LibraryLookupContext
): { libraryId: string; folderId: string; displayName: string } | null {
  if (!counts || counts.size === 0) return null;

  let bestLibId: string | null = null;
  let bestCount = -1;
  let bestOrder = Number.MAX_SAFE_INTEGER;
  let bestDisplay = '';

  const orderIndex = new Map(ctx.orderedLibraries.map((l, idx) => [l.id, idx]));

  for (const [libId, entry] of counts.entries()) {
    const libFolders = ctx.foldersByLibraryId.get(libId);
    if (!libFolders || libFolders.length === 0) continue;
    const order = orderIndex.get(libId) ?? Number.MAX_SAFE_INTEGER;
    if (entry.count > bestCount || (entry.count === bestCount && order < bestOrder)) {
      bestLibId = libId;
      bestCount = entry.count;
      bestOrder = order;
      bestDisplay = entry.displayName;
    }
  }

  if (!bestLibId) return null;
  const folderId = ctx.foldersByLibraryId.get(bestLibId)![0]!.id;
  return { libraryId: bestLibId, folderId, displayName: bestDisplay };
}

export interface SuggestTargetLibraryMetadata {
  sourcePathForSubfolder?: string | null;
  title?: string | null;
  subtitle?: string | null;
  series?: string | null;
  authors: string[];
  narrators?: string[];
  publisher?: string | null;
  genres?: string[];
  tags?: string[];
}

function getTopLevelInboxSubfolder(relPath: string | null | undefined): string | null {
  if (!relPath) return null;
  const norm = normalizeRelPosix(relPath);
  const slashIdx = norm.indexOf('/');
  if (slashIdx <= 0) return null;
  return norm.slice(0, slashIdx).trim() || null;
}

function matchesRoutingRule(
  rule: InboxRoutingRule,
  metadata: SuggestTargetLibraryMetadata
): boolean {
  const normPattern = normalizeForMatch(rule.pattern);
  if (!normPattern) return false;

  const haystackContains = (values: Array<string | null | undefined>): boolean =>
    values.some((v) => {
      if (!v) return false;
      const normVal = normalizeForMatch(v);
      return normVal.length > 0 && normVal.includes(normPattern);
    });

  switch (rule.field) {
    case 'title':
      return haystackContains([metadata.title]);
    case 'subtitle':
      return haystackContains([metadata.subtitle]);
    case 'genre':
      return haystackContains(metadata.genres ?? []);
    case 'tag':
      return haystackContains(metadata.tags ?? []);
    case 'author':
      return haystackContains(metadata.authors);
    case 'narrator':
      return haystackContains(metadata.narrators ?? []);
    case 'series':
      return haystackContains([metadata.series]);
    case 'publisher':
      return haystackContains([metadata.publisher]);
    case 'keyword':
      return haystackContains([
        metadata.title,
        metadata.subtitle,
        metadata.series,
        ...metadata.authors,
        ...(metadata.narrators ?? []),
        metadata.publisher,
        ...(metadata.genres ?? []),
        ...(metadata.tags ?? []),
        metadata.sourcePathForSubfolder,
      ]);
  }
}

export function suggestTargetLibrary(
  ctx: LibraryLookupContext,
  defaultLibraryId: string | null,
  routingRules: InboxRoutingRule[],
  metadata: SuggestTargetLibraryMetadata
): InboxLibrarySuggestion {
  // 1. Inbox subfolder matching a library name (e.g. inbox/Sci-Fi/...)
  const topSubfolder = getTopLevelInboxSubfolder(metadata.sourcePathForSubfolder);
  if (topSubfolder) {
    const matchedLib = ctx.libraryByNormName.get(normalizeForMatch(topSubfolder));
    if (matchedLib) {
      const libFolders = ctx.foldersByLibraryId.get(matchedLib.id);
      if (libFolders && libFolders.length > 0) {
        return {
          libraryId: matchedLib.id,
          folderId: libFolders[0]!.id,
          reason: `Inbox subfolder "${topSubfolder}"`,
          matchType: 'subfolder',
        };
      }
    }
  }

  // 2. Ordered custom routing rules
  for (const rule of routingRules) {
    if (!rule.enabled) continue;
    const libFolders = ctx.foldersByLibraryId.get(rule.libraryId);
    if (!libFolders || libFolders.length === 0) continue;
    if (matchesRoutingRule(rule, metadata)) {
      return {
        libraryId: rule.libraryId,
        folderId: libFolders[0]!.id,
        reason: `Matches rule: ${rule.field} "${rule.pattern}"`,
        matchType: 'rule',
      };
    }
  }

  // 3. Existing series match
  if (metadata.series) {
    const normSeries = normalizeForMatch(metadata.series);
    if (normSeries) {
      const winner = pickWinningLibraryFromCounts(ctx.seriesCountsByNorm.get(normSeries), ctx);
      if (winner) {
        return {
          libraryId: winner.libraryId,
          folderId: winner.folderId,
          reason: `Matches existing series "${winner.displayName}"`,
          matchType: 'series',
        };
      }
    }
  }

  // 4. Existing author match
  for (const authorName of metadata.authors) {
    const normAuthor = normalizeForMatch(authorName);
    if (!normAuthor) continue;
    const winner = pickWinningLibraryFromCounts(ctx.authorCountsByNorm.get(normAuthor), ctx);
    if (winner) {
      return {
        libraryId: winner.libraryId,
        folderId: winner.folderId,
        reason: `Matches existing author "${winner.displayName}"`,
        matchType: 'author',
      };
    }
  }

  // 5. Automatic genre/tag affinity for brand-new authors across 2+ populated libraries
  const populatedLibIds = ctx.orderedLibraries
    .filter(
      (lib) =>
        (ctx.foldersByLibraryId.get(lib.id)?.length ?? 0) > 0 &&
        (ctx.activeBookCountByLibId.get(lib.id) ?? 0) > 0
    )
    .map((lib) => lib.id);

  if (populatedLibIds.length >= 2) {
    const candidateTerms = new Map<string, string>();
    for (const rawTerm of [...(metadata.genres ?? []), ...(metadata.tags ?? [])]) {
      const norm = normalizeForMatch(rawTerm);
      if (norm && !candidateTerms.has(norm)) {
        candidateTerms.set(norm, rawTerm.trim());
      }
    }

    if (candidateTerms.size > 0) {
      const uniform = 1 / populatedLibIds.length;
      const scoresByLib = new Map<string, number>();
      const topTermsByLib = new Map<string, Array<{ label: string; weight: number }>>();

      for (const [normTerm, displayLabel] of candidateTerms.entries()) {
        const countsByLib = ctx.genreCountsByNorm.get(normTerm);
        if (!countsByLib) continue;

        const propByLib = new Map<string, { prop: number; count: number; label: string }>();
        let totalProp = 0;
        for (const libId of populatedLibIds) {
          const entry = countsByLib.get(libId);
          const totalInLib = ctx.activeBookCountByLibId.get(libId) ?? 0;
          if (!entry || entry.count <= 0 || totalInLib <= 0) continue;
          const prop = entry.count / totalInLib;
          totalProp += prop;
          propByLib.set(libId, {
            prop,
            count: entry.count,
            label: entry.displayName || displayLabel,
          });
        }

        if (totalProp <= 0) continue;

        for (const [libId, info] of propByLib.entries()) {
          const share = info.prop / totalProp;
          if (share <= uniform) continue;
          const contrib = (share - uniform) * Math.log2(1 + info.count);
          scoresByLib.set(libId, (scoresByLib.get(libId) ?? 0) + contrib);
          const list = topTermsByLib.get(libId) ?? [];
          list.push({ label: info.label, weight: contrib });
          topTermsByLib.set(libId, list);
        }
      }

      if (scoresByLib.size > 0) {
        const orderIndex = new Map(ctx.orderedLibraries.map((l, idx) => [l.id, idx]));
        const ranked = Array.from(scoresByLib.entries()).sort((a, b) => {
          if (b[1] !== a[1]) return b[1] - a[1];
          return (
            (orderIndex.get(a[0]) ?? Number.MAX_SAFE_INTEGER) -
            (orderIndex.get(b[0]) ?? Number.MAX_SAFE_INTEGER)
          );
        });
        const [bestLibId, bestScore] = ranked[0]!;
        const secondBestScore = ranked[1]?.[1] ?? 0;
        if (bestScore > 0.15 && (secondBestScore === 0 || bestScore >= secondBestScore * 1.35)) {
          const bestLib = ctx.libraryById.get(bestLibId);
          const folderId = ctx.foldersByLibraryId.get(bestLibId)![0]!.id;
          const topLabels = (topTermsByLib.get(bestLibId) ?? [])
            .sort((a, b) => b.weight - a.weight)
            .map((t) => t.label)
            .slice(0, 2);
          const detail = topLabels.length > 0 ? ` (${topLabels.join(', ')})` : '';
          return {
            libraryId: bestLibId,
            folderId,
            reason: `Matches ${bestLib?.name ?? 'library'} genres${detail}`,
            matchType: 'genre',
          };
        }
      }
    }
  }

  // 6. Default library fallback
  if (defaultLibraryId) {
    const defFolders = ctx.foldersByLibraryId.get(defaultLibraryId);
    if (defFolders && defFolders.length > 0) {
      return {
        libraryId: defaultLibraryId,
        folderId: defFolders[0]!.id,
        reason: 'Default library',
        matchType: 'default',
      };
    }
  }

  for (const lib of ctx.orderedLibraries) {
    const folders = ctx.foldersByLibraryId.get(lib.id);
    if (folders && folders.length > 0) {
      return {
        libraryId: lib.id,
        folderId: folders[0]!.id,
        reason: 'Default library',
        matchType: 'default',
      };
    }
  }

  throw new InboxValidationError('No libraries with folders are configured', 400);
}

function getRawFallbackTitle(bookRelPath: string): string {
  const base = basename(bookRelPath);
  const ext = extname(base).toLowerCase();
  if (AUDIO_EXTENSIONS.has(ext) && base.length > ext.length) {
    return base.slice(0, -ext.length);
  }
  return base || 'Untitled';
}

function groupHasLocalCover(group: BookGroup, probes: ProbeResult[], inboxPath: string): boolean {
  if (probes.some((p) => p.hasEmbeddedCover)) {
    return true;
  }

  if (group.coverSearchDirs.length === 0 && group.files.length === 1) {
    const file = group.files[0]!;
    const imgs = group.imagesByDir.get(file.dirRelPath) ?? [];
    const expectedStem = basename(file.filename, file.ext).toLowerCase();
    return imgs.some((p) => basename(p, extname(p)).toLowerCase() === expectedStem);
  }

  for (const dir of group.coverSearchDirs) {
    const imgs = group.imagesByDir.get(dir);
    if (imgs && imgs.length > 0) {
      return true;
    }
  }

  for (const imgExt of SIDECAR_COVER_EXTENSIONS) {
    const sidecarCover = resolveSidecarCoverPath(inboxPath, group.bookRelPath, imgExt);
    if (sidecarCover && existsSync(sidecarCover)) {
      return true;
    }
  }

  return false;
}

async function readInboxGroupSidecar(
  group: BookGroup,
  inboxPath: string
): Promise<SidecarMetadata | null> {
  const isFileBook = AUDIO_EXTENSIONS.has(extname(group.bookRelPath).toLowerCase());
  if (isFileBook) {
    const sidecarPath = resolveSidecarMetadataPath(inboxPath, group.bookRelPath);
    return sidecarPath ? readSidecarMetadataAsync(sidecarPath) : null;
  }

  const folderSidecar =
    group.sidecarPathByLower?.get(group.bookRelPath.toLowerCase()) ??
    join(inboxPath, group.bookRelPath, 'metadata.json');
  return readSidecarMetadataAsync(folderSidecar);
}

function buildInitialGroupMetadata(
  group: BookGroup,
  probes: ProbeResult[],
  sidecar: SidecarMetadata | null
) {
  const firstProbe = probes[0];
  const taggedAuthors = splitNames(firstProbe?.albumArtist ?? firstProbe?.artist).filter(
    (name) => !isPlaceholderAuthorTag(name)
  );
  const pathFallback = resolvePathFallbackMetadata({
    relativePath: group.bookRelPath,
    trackFilenames: group.files.map((f) => f.filename),
    isSingleFile: group.isSingleFile,
    knownAuthors: taggedAuthors,
  });

  const rawTaggedTitle =
    group.files.length > 1
      ? (firstProbe?.album ?? firstProbe?.title ?? null)
      : (firstProbe?.title ?? firstProbe?.album ?? null);
  const effectiveTaggedTitle =
    rawTaggedTitle &&
    !isPlaceholderTitleTag(rawTaggedTitle) &&
    !(pathFallback && isSeriesPlaceholderTitle(rawTaggedTitle, pathFallback))
      ? rawTaggedTitle
      : null;

  const taggedNarrators = splitNames(firstProbe?.narrator).filter(
    (name) => !isPlaceholderAuthorTag(name)
  );
  const taggedSeriesList: SeriesEntryInput[] =
    firstProbe?.seriesList && firstProbe.seriesList.length > 0
      ? firstProbe.seriesList.map((s) => ({ name: s.name, sequence: s.sequence }))
      : firstProbe?.series
        ? [{ name: firstProbe.series, sequence: firstProbe.seriesIndex }]
        : [];
  const taggedSeriesIndex =
    taggedSeriesList.length > 0
      ? (taggedSeriesList[0]?.sequence ?? null)
      : (firstProbe?.seriesIndex ?? null);
  const probeSeriesList: SeriesEntryInput[] =
    taggedSeriesList.length > 0
      ? taggedSeriesList
      : pathFallback?.series
        ? [{ name: pathFallback.series, sequence: taggedSeriesIndex ?? pathFallback.seriesIndex }]
        : [];

  const baseAuthors =
    taggedAuthors.length > 0
      ? taggedAuthors
      : pathFallback?.author
        ? splitNames(pathFallback.author)
        : [];
  const baseNarrators =
    taggedNarrators.length > 0
      ? taggedNarrators
      : pathFallback?.narrator
        ? splitNames(pathFallback.narrator)
        : [];

  const authors = sidecar?.authors && sidecar.authors.length > 0 ? sidecar.authors : baseAuthors;
  const narrators =
    sidecar?.narrators && sidecar.narrators.length > 0 ? sidecar.narrators : baseNarrators;
  const seriesList =
    sidecar?.seriesList && sidecar.seriesList.length > 0 ? sidecar.seriesList : probeSeriesList;

  const lowerTagKeys = new Set(Object.keys(firstProbe?.rawTags ?? {}).map((k) => k.toLowerCase()));
  const hasAbridgedTag = lowerTagKeys.has('abridged');

  return {
    title:
      sidecar?.title ??
      effectiveTaggedTitle ??
      pathFallback?.title ??
      getRawFallbackTitle(group.bookRelPath),
    subtitle: sidecar?.subtitle ?? firstProbe?.subtitle ?? null,
    authors,
    narrators,
    series: seriesList[0]?.name ?? null,
    seriesIndex: seriesList[0]?.sequence ?? taggedSeriesIndex ?? pathFallback?.seriesIndex ?? null,
    publishedYear:
      sidecar?.publishedYear ?? firstProbe?.publishedYear ?? pathFallback?.publishedYear ?? null,
    publishedDate: sidecar?.publishedDate ?? firstProbe?.publishedDate ?? null,
    publisher: sidecar?.publisher ?? firstProbe?.publisher ?? null,
    description: sidecar?.description ?? firstProbe?.description ?? null,
    genres: sidecar?.genres ?? firstProbe?.genres ?? [],
    tags: sidecar?.tags ?? firstProbe?.tags ?? [],
    language: sidecar?.language ?? firstProbe?.language ?? null,
    asin: sidecar?.asin ?? firstProbe?.asin ?? pathFallback?.asin ?? null,
    isbn: sidecar?.isbn ?? firstProbe?.isbn ?? null,
    explicit: sidecar?.explicit ?? firstProbe?.explicit ?? false,
    abridged:
      sidecar?.abridged ??
      (hasAbridgedTag ? (firstProbe?.abridged ?? false) : (pathFallback?.abridged ?? false)),
    matchedSource: sidecar?.matchedSource ?? null,
    matchedMethod: sidecar?.matchedMethod ?? null,
    matchedAt: sidecar?.matchedAt ?? null,
  };
}

async function runAutoQuickMatchForStagedBook(params: {
  input: QuickMatchBookInput;
  region: AudibleRegion;
  fetchFn: FetchLike;
  signal?: AbortSignal;
}): Promise<{
  match: AudibleBookMatch | null;
  confidence: number | null;
  breakdown: string | null;
}> {
  const { input, region, fetchFn, signal } = params;
  let match: AudibleBookMatch | null = null;
  const pooledCandidates: AudibleBookMatch[] = [];
  const seenAsins = new Set<string>();

  if (input.asin && input.asin.trim().length > 0) {
    const asinRes = await searchAudibleCatalog(
      { asin: input.asin.trim(), region },
      fetchFn,
      signal
    );
    for (const item of asinRes.items) {
      const key = item.asin.toUpperCase();
      if (!seenAsins.has(key)) {
        seenAsins.add(key);
        pooledCandidates.push(item);
      }
    }
    match = pickBestAudibleMatch(input, asinRes.items);
  }

  if (!match) {
    const queries = buildQuickMatchSearchQueries(input);
    for (let passIdx = 0; passIdx < queries.length; passIdx++) {
      const q = queries[passIdx]!;
      if (signal?.aborted) {
        throw createAbortError('Inbox scan cancelled');
      }
      const batchRes = await searchAudibleCatalog(
        {
          title: q.title,
          author: q.author,
          asin: q.asin,
          region,
          numResults: 12,
          preferKeywords: q.preferKeywords,
        },
        fetchFn,
        signal
      );
      for (const item of batchRes.items) {
        const key = item.asin.toUpperCase();
        if (!seenAsins.has(key)) {
          seenAsins.add(key);
          pooledCandidates.push(item);
        }
      }
      const bestSoFar = pickBestAudibleMatch(input, pooledCandidates);
      if (bestSoFar) {
        const bestScored = scoreAudibleCandidate(input, bestSoFar);
        const confirmsSeriesOrSeq =
          bestScored.sequenceStatus === 'match' ||
          (bestScored.seriesScore !== null && bestScored.seriesScore >= 0.7);
        const hasSeriesQueryRemaining = queries.slice(passIdx + 1).some((nq) => nq.preferKeywords);
        if (confirmsSeriesOrSeq || !hasSeriesQueryRemaining) {
          match = bestSoFar;
          break;
        }
      }
    }

    if (!match && pooledCandidates.length > 0) {
      match = pickBestAudibleMatch(input, pooledCandidates);
    }
  }

  if (!match) {
    let bestDisqualifiedScore: number | null = null;
    let bestDisqualifiedBreakdown: string | null = null;
    for (const cand of pooledCandidates) {
      const scored = scoreAudibleCandidate(input, cand);
      if (bestDisqualifiedScore === null || scored.confidencePercent > bestDisqualifiedScore) {
        bestDisqualifiedScore = scored.confidencePercent;
        bestDisqualifiedBreakdown = scored.breakdown;
      }
    }
    return {
      match: null,
      confidence: bestDisqualifiedScore,
      breakdown: bestDisqualifiedBreakdown,
    };
  }

  const scored = scoreAudibleCandidate(input, match);
  const enriched = await enrichAudibleCandidate(match, region, fetchFn, signal);
  return {
    match: enriched,
    confidence: scored.confidencePercent,
    breakdown: scored.breakdown,
  };
}

export interface InboxScanProgressUpdate {
  stage: string;
  totalBooks: number;
  completedBooks: number;
  currentTitle?: string | null;
  percent: number;
}

export interface InboxImportItemProgressUpdate {
  stage: string;
  currentFile?: string | null;
  transferredBytes?: number | null;
  totalBytes?: number | null;
  transferBytesPerSec?: number | null;
  bookFraction?: number;
}

export interface InboxCountResult {
  count: number;
  configured: boolean;
  valid: boolean;
}

export interface InboxBookPathListResult {
  inboxPath: string | null;
  configured: boolean;
  valid: boolean;
  bookPaths: string[];
}

/**
 * Lists normalized relative paths of audiobooks currently waiting in the inbox
 * folder using lightweight filesystem grouping (no ffprobe or Audible lookups).
 */
export async function listInboxBookRelativePaths(
  deps: Pick<InboxDeps, 'config' | 'db'>,
  options: { signal?: AbortSignal } = {}
): Promise<InboxBookPathListResult> {
  const inboxConfig = getInboxConfig(deps.db, deps.config);
  if (!inboxConfig.inboxPath?.trim()) {
    return { inboxPath: null, configured: false, valid: false, bookPaths: [] };
  }

  const validation = validateInboxPath(deps.db, inboxConfig.inboxPath);
  if (!validation.valid || !validation.normalizedPath) {
    return {
      inboxPath: validation.normalizedPath,
      configured: true,
      valid: false,
      bookPaths: [],
    };
  }

  try {
    const walk = await walkAudioFiles(
      validation.normalizedPath,
      'inbox',
      validation.normalizedPath,
      options.signal,
      deps.config.SCAN_CONCURRENCY,
      undefined,
      AUDIO_EXTENSIONS
    );
    const groups = groupFilesIntoBooks(
      walk.audioFiles,
      'inbox',
      validation.normalizedPath,
      walk.imagesByDir,
      walk.metadataDirs,
      walk.sidecarPathByLower,
      walk.cueFilesByDir
    );
    return {
      inboxPath: validation.normalizedPath,
      configured: true,
      valid: true,
      bookPaths: groups.map((g) => normalizeRelPosix(g.bookRelPath)),
    };
  } catch (err) {
    if (isAbortError(err)) throw err;
    return {
      inboxPath: validation.normalizedPath,
      configured: true,
      valid: false,
      bookPaths: [],
    };
  }
}

/**
 * Counts the number of audiobooks currently waiting in the inbox folder using
 * lightweight filesystem grouping (no ffprobe or Audible lookups).
 */
export async function countInboxBooks(
  deps: Pick<InboxDeps, 'config' | 'db'>,
  options: { signal?: AbortSignal } = {}
): Promise<InboxCountResult> {
  const res = await listInboxBookRelativePaths(deps, options);
  return {
    count: res.bookPaths.length,
    configured: res.configured,
    valid: res.valid,
  };
}

export async function scanInbox(
  deps: InboxDeps,
  options: {
    region?: AudibleRegion;
    autoQuickMatch?: boolean;
    signal?: AbortSignal;
    onProgress?: (update: InboxScanProgressUpdate) => void;
  } = {}
): Promise<{
  scannedAt: string;
  inboxPath: string;
  items: InboxStagedItem[];
}> {
  const { config, db } = deps;
  const fetchFn = deps.fetchFn ?? fetch;
  const onProgress = options.onProgress;
  const inboxConfig = getInboxConfig(db, config);
  const validation = validateInboxPath(db, inboxConfig.inboxPath);
  if (!validation.valid || !validation.normalizedPath) {
    throw new InboxValidationError(validation.error ?? 'Inbox path is not configured', 400);
  }

  const inboxPath = validation.normalizedPath;
  const region = options.region ?? inboxConfig.audibleRegion;
  const autoQuickMatch = options.autoQuickMatch ?? inboxConfig.autoQuickMatch;

  onProgress?.({
    stage: 'Discovering inbox files',
    totalBooks: 0,
    completedBooks: 0,
    currentTitle: null,
    percent: 5,
  });

  const walk = await walkAudioFiles(
    inboxPath,
    'inbox',
    inboxPath,
    options.signal,
    config.SCAN_CONCURRENCY,
    undefined,
    AUDIO_EXTENSIONS
  );

  const groups = groupFilesIntoBooks(
    walk.audioFiles,
    'inbox',
    inboxPath,
    walk.imagesByDir,
    walk.metadataDirs,
    walk.sidecarPathByLower,
    walk.cueFilesByDir
  );

  const lookupCtx = buildLibraryLookupContext(db);
  const probeLimiter = createConcurrencyLimiter(config.SCAN_CONCURRENCY);
  const audibleLimiter = createConcurrencyLimiter(2);

  if (groups.length === 0) {
    onProgress?.({
      stage: 'Computing destinations',
      totalBooks: 0,
      completedBooks: 0,
      currentTitle: null,
      percent: 95,
    });
  } else {
    onProgress?.({
      stage: 'Probing audio files',
      totalBooks: groups.length,
      completedBooks: 0,
      currentTitle: null,
      percent: 10,
    });
  }

  let probedCount = 0;
  let matchedCount = 0;
  const activeAudibleTitles: string[] = [];

  const rawStagedInputs: Array<InboxPreviewInput | null> = await Promise.all(
    groups.map(async (group) => {
      if (options.signal?.aborted) {
        throw createAbortError('Inbox scan cancelled');
      }

      const rawProbedFiles = await Promise.all(
        group.files.map(async (file) => {
          const probe = await probeLimiter.run(
            () => probeAudioFile(file.absPath, options.signal).catch(() => null),
            options.signal
          );
          return { file, probe };
        })
      );

      // Filter out video or non-audio .mp4 files so only audio-only .mp4 audiobooks are staged
      const probedFiles = rawProbedFiles.filter(
        ({ file, probe }) => file.ext !== '.mp4' || (probe !== null && isAudioOnlyMedia(probe))
      );

      if (probedFiles.length === 0) {
        probedCount += 1;
        return null;
      }

      probedFiles.sort((a, b) =>
        compareTracks(
          {
            discNumber: a.probe?.discNumber ?? null,
            trackNumber: a.probe?.trackNumber ?? null,
            relativePath: a.file.relPath,
          },
          {
            discNumber: b.probe?.discNumber ?? null,
            trackNumber: b.probe?.trackNumber ?? null,
            relativePath: b.file.relPath,
          }
        )
      );

      const probes = probedFiles.map((p) => p.probe).filter((p): p is ProbeResult => p !== null);

      const sidecar = await readInboxGroupSidecar(group, inboxPath);
      const localMeta = buildInitialGroupMetadata(group, probes, sidecar);

      probedCount += 1;
      if (autoQuickMatch) {
        if (matchedCount === 0) {
          if (probedCount === groups.length) {
            onProgress?.({
              stage: 'Matching on Audible',
              totalBooks: groups.length,
              completedBooks: 0,
              currentTitle: activeAudibleTitles[0] ?? localMeta.title,
              percent: 55,
            });
          } else {
            onProgress?.({
              stage: 'Probing audio files',
              totalBooks: groups.length,
              completedBooks: probedCount,
              currentTitle: localMeta.title,
              percent: Math.min(54, 10 + Math.round((probedCount / groups.length) * 44)),
            });
          }
        }
      } else {
        onProgress?.({
          stage: 'Probing audio files',
          totalBooks: groups.length,
          completedBooks: probedCount,
          currentTitle: localMeta.title,
          percent: 10 + Math.round((probedCount / groups.length) * 80),
        });
      }

      const sourceKind: 'folder' | 'file' = AUDIO_EXTENSIONS.has(
        extname(group.bookRelPath).toLowerCase()
      )
        ? 'file'
        : 'folder';

      const totalDurationSec = probedFiles.reduce((sum, p) => sum + (p.probe?.durationSec ?? 0), 0);
      const totalSizeBytes = probedFiles.reduce((sum, p) => sum + p.file.sizeBytes, 0);
      const hasLocalCover = groupHasLocalCover(group, probes, inboxPath);

      let title = localMeta.title;
      let subtitle = localMeta.subtitle;
      let authors = localMeta.authors;
      let narrators = localMeta.narrators;
      let series = localMeta.series;
      let seriesIndex = localMeta.seriesIndex;
      let publishedYear = localMeta.publishedYear;
      let publishedDate = localMeta.publishedDate;
      let publisher = localMeta.publisher;
      let description = localMeta.description;
      let genres = localMeta.genres;
      let tags = localMeta.tags;
      let language = localMeta.language;
      let asin = localMeta.asin;
      let isbn = localMeta.isbn;
      let explicit = localMeta.explicit;
      let abridged = localMeta.abridged;
      let coverUrl: string | null = null;
      let matchStatus: InboxStagedItem['matchStatus'] = 'unmatched';
      let matchConfidence: number | null = null;
      let matchBreakdown: string | null = null;
      let matchedSource: string | null = localMeta.matchedSource;
      let matchedMethod: MatchMethod | null = localMeta.matchedMethod;
      let matchedAt: string | null = localMeta.matchedAt;

      if (autoQuickMatch) {
        const quickInput: QuickMatchBookInput = {
          title: localMeta.title,
          subtitle: localMeta.subtitle,
          author: localMeta.authors.join(', ') || null,
          authors: localMeta.authors,
          narrator: localMeta.narrators.join(', ') || null,
          narrators: localMeta.narrators,
          series: localMeta.series,
          seriesIndex: localMeta.seriesIndex,
          seriesList: localMeta.series
            ? [{ name: localMeta.series, sequence: localMeta.seriesIndex }]
            : [],
          publishedYear: localMeta.publishedYear,
          durationSec: totalDurationSec > 0 ? totalDurationSec : null,
          asin: localMeta.asin,
          relativePath: group.bookRelPath,
          primaryTrackFilename: probedFiles[0]?.file.filename ?? null,
          trackFilenames: probedFiles.map((p) => p.file.filename),
        };

        const quickRes = await audibleLimiter.run(async () => {
          activeAudibleTitles.push(localMeta.title);
          if (probedCount === groups.length && activeAudibleTitles.length === 1) {
            onProgress?.({
              stage: 'Matching on Audible',
              totalBooks: groups.length,
              completedBooks: matchedCount,
              currentTitle: localMeta.title,
              percent: 55 + Math.round((matchedCount / groups.length) * 35),
            });
          }

          let res: Awaited<ReturnType<typeof runAutoQuickMatchForStagedBook>> | null = null;
          try {
            res = await runAutoQuickMatchForStagedBook({
              input: quickInput,
              region,
              fetchFn,
              signal: options.signal,
            });
          } catch (err) {
            if (isAbortError(err) || options.signal?.aborted) {
              throw err;
            }
            // Non-fatal: fall back to local tags/path metadata when Audible lookup fails
          } finally {
            const idx = activeAudibleTitles.indexOf(localMeta.title);
            if (idx !== -1) {
              activeAudibleTitles.splice(idx, 1);
            }
          }

          matchedCount += 1;
          const resolvedTitle = res?.match?.title || title;
          onProgress?.({
            stage: 'Matching on Audible',
            totalBooks: groups.length,
            completedBooks: matchedCount,
            currentTitle: activeAudibleTitles[0] ?? resolvedTitle,
            percent: 55 + Math.round((matchedCount / groups.length) * 35),
          });
          return res;
        }, options.signal);

        if (quickRes) {
          matchConfidence = quickRes.confidence;
          matchBreakdown = quickRes.breakdown;

          if (quickRes.match) {
            const m = quickRes.match;
            title = m.title || title;
            subtitle = m.subtitle ?? subtitle;
            if (m.authors.length > 0) authors = m.authors;
            if (m.narrators.length > 0) narrators = m.narrators;
            if (m.seriesList.length > 0) {
              series = m.seriesList[0]!.name;
              seriesIndex = m.seriesList[0]!.sequence;
            }
            publishedYear = m.publishedYear ?? publishedYear;
            publishedDate = m.publishedDate ?? publishedDate;
            publisher = m.publisher ?? publisher;
            description = m.description ?? description;
            if (m.genres.length > 0) genres = m.genres;
            if (m.tags.length > 0) tags = m.tags;
            language = m.language ?? language;
            asin = m.asin || asin;
            isbn = m.isbn ?? isbn;
            explicit = m.explicit;
            abridged = m.abridged;
            coverUrl = m.coverUrl ?? null;
            matchedSource = `audible:${m.region}`;
            matchedMethod = 'quick';
            matchedAt = new Date().toISOString();
            matchStatus = (quickRes.confidence ?? 0) >= 75 ? 'matched' : 'low_confidence';
          }
        }
      }

      const suggestion = suggestTargetLibrary(
        lookupCtx,
        inboxConfig.defaultLibraryId,
        inboxConfig.routingRules,
        {
          sourcePathForSubfolder: probedFiles[0]?.file.relPath ?? group.bookRelPath,
          title,
          subtitle,
          series,
          authors,
          narrators,
          publisher,
          genres,
          tags,
        }
      );

      return {
        id: generateId(),
        sourceRelativePath: normalizeRelPosix(group.bookRelPath),
        sourceKind,
        selected: true,
        title,
        subtitle,
        authors,
        narrators,
        series,
        seriesIndex,
        publishedYear,
        publishedDate,
        publisher,
        description,
        genres,
        tags,
        language,
        asin,
        isbn,
        explicit,
        abridged,
        durationSec: totalDurationSec,
        sizeBytes: totalSizeBytes,
        hasLocalCover,
        coverUrl,
        matchStatus,
        matchConfidence,
        matchBreakdown,
        matchedSource,
        matchedMethod,
        matchedAt,
        suggestedLibraryId: suggestion.libraryId,
        suggestedFolderId: suggestion.folderId,
        suggestionReason: suggestion.reason,
        suggestionMatchType: suggestion.matchType,
        targetLibraryId: suggestion.libraryId,
        targetFolderId: suggestion.folderId,
        manualTargetRelativePath: null,
        tracks: probedFiles.map(({ file, probe }) => ({
          filename: file.filename,
          sourceRelativePath: normalizeRelPosix(file.relPath),
          title: probe?.title ?? basename(file.filename, file.ext),
          discNumber: probe?.discNumber ?? null,
          trackNumber: probe?.trackNumber ?? null,
          durationSec: probe?.durationSec ?? 0,
          sizeBytes: file.sizeBytes,
        })),
      };
    })
  );

  const stagedInputs: InboxPreviewInput[] = rawStagedInputs.filter(
    (item): item is InboxPreviewInput => item !== null
  );

  stagedInputs.sort((a, b) => naturalCompare(a.sourceRelativePath, b.sourceRelativePath));

  if (groups.length > 0) {
    onProgress?.({
      stage: 'Computing destinations',
      totalBooks: groups.length,
      completedBooks: groups.length,
      currentTitle: null,
      percent: 95,
    });
  }

  const previewed = previewInboxItems(deps, stagedInputs);
  return {
    scannedAt: new Date().toISOString(),
    inboxPath,
    items: previewed,
  };
}

export function previewInboxItems(deps: InboxDeps, inputs: InboxPreviewInput[]): InboxStagedItem[] {
  const { db } = deps;
  if (inputs.length === 0) return [];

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

  // Load existing books for duplicate checks & folder collision checks
  const allDbBooks = db.select().from(books).all();
  const relMap = loadBookRelationsMap(
    db,
    allDbBooks.map((b) => b.id)
  );

  // Prefer active (non-missing) books first when building duplicate lookup maps
  const orderedDbBooks = [
    ...allDbBooks.filter((b) => b.missingAt === null),
    ...allDbBooks.filter((b) => b.missingAt !== null),
  ];

  const normalizeIsbn = (raw: string | null | undefined): string =>
    (raw ?? '').replace(/[^0-9a-zA-Z]/g, '').toUpperCase();

  const buildSortedAuthorsKey = (authorsList: string[]): string => {
    const normalized = authorsList
      .map((a) => normalizeForMatch(a))
      .filter(Boolean)
      .sort();
    return normalized.join('|');
  };

  const dbByAsin = new Map<string, typeof orderedDbBooks>();
  const dbByIsbn = new Map<string, typeof orderedDbBooks>();
  const dbByTitleSortedAuthors = new Map<string, typeof orderedDbBooks>();
  const dbByTitlePrimaryAuthor = new Map<string, typeof orderedDbBooks>();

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

  const dbBooksByFolderId = new Map<string, typeof allDbBooks>();
  for (const b of allDbBooks) {
    if (!b.folderId) continue;
    const list = dbBooksByFolderId.get(b.folderId) ?? [];
    list.push(b);
    dbBooksByFolderId.set(b.folderId, list);
  }

  // Compute per-library organization configs and series stats augmented by staged items
  const orgConfigByLibId = new Map<string, LibraryOrganizationConfig>();
  const seriesStatsByLibId = new Map<string, Map<string, SeriesAggregateStats>>();

  for (const item of inputs) {
    const lib = libById.get(item.targetLibraryId);
    if (!lib) continue;
    if (!orgConfigByLibId.has(lib.id)) {
      orgConfigByLibId.set(lib.id, parseLibraryOrganizationConfig(lib.organizationConfigJson));
      seriesStatsByLibId.set(lib.id, computeLibrarySeriesStats(db, lib.id));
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

  const stagedItems: InboxStagedItem[] = [];

  for (const item of inputs) {
    const lib = libById.get(item.targetLibraryId) ?? allLibraries[0] ?? null;
    if (!lib) {
      throw new InboxValidationError('No target library exists', 400);
    }

    const libFolders = foldersByLibId.get(lib.id) ?? [];
    const requestedFolder = item.targetFolderId ? folderById.get(item.targetFolderId) : undefined;
    const targetFolder =
      requestedFolder && requestedFolder.libraryId === lib.id
        ? requestedFolder
        : (libFolders[0] ?? null);

    const orgConfig =
      orgConfigByLibId.get(lib.id) ?? parseLibraryOrganizationConfig(lib.organizationConfigJson);
    const seriesStats = item.series?.trim()
      ? seriesStatsByLibId.get(lib.id)?.get(item.series.trim().toLowerCase())
      : undefined;

    const primaryAuthor = item.authors[0]?.trim() || null;
    const effectiveAuthor =
      item.series?.trim() && orgConfig.groupMultiAuthorSeries && seriesStats?.canonicalAuthor
        ? seriesStats.canonicalAuthor
        : primaryAuthor;

    const templateCtx: OrganizeBookTemplateContext = {
      title: item.title.trim() || 'Untitled',
      subtitle: item.subtitle ?? null,
      author: effectiveAuthor,
      bookAuthor: primaryAuthor,
      authors: item.authors,
      series: item.series?.trim() || null,
      seriesIndex: item.seriesIndex?.trim() || null,
      seriesMaxInt: seriesStats?.maxSequenceInt ?? null,
      publishedYear: item.publishedYear ?? null,
      publishedDate: item.publishedDate ?? null,
      narrator: item.narrators[0]?.trim() || null,
      narrators: item.narrators,
      asin: item.asin?.trim() || null,
      publisher: item.publisher?.trim() || null,
      libraryName: lib.name,
    };

    const folderRender = renderBookFolderPath(orgConfig, templateCtx);
    const schemaTargetRel = folderRender.relativePath
      ? normalizeRelPosix(folderRender.relativePath)
      : '';

    const manualRelRaw = item.manualTargetRelativePath?.trim() || null;
    let targetRelativePath = schemaTargetRel;
    let effectiveFolderName = folderRender.folderName;
    let conflictReason: string | null = null;
    const warnings = [...folderRender.warnings];

    if (manualRelRaw) {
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
    } else if (targetRelativePath && !conflictReason) {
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
        // Disambiguate duplicate track names until a free filename is found
        const ext = extname(targetFilename);
        const stem = basename(targetFilename, ext);
        let suffix = 2;
        while (seenTrackNames.has(`${stem} (${suffix})${ext}`.toLowerCase())) {
          suffix++;
        }
        targetFilename = `${stem} (${suffix})${ext}`;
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

    if (maxPathLen > MAX_WINDOWS_PATH_WARNING) {
      warnings.push(
        `Destination path is ${maxPathLen} characters (may exceed Windows 260-character MAX_PATH limit)`
      );
    }

    // Duplicate detection against existing DB books (active and missing)
    let duplicate: InboxDuplicateWarning | null = null;
    const makeDbDuplicate = (
      hit: (typeof orderedDbBooks)[number],
      baseReason: string
    ): InboxDuplicateWarning => ({
      bookId: hit.id,
      libraryId: hit.libraryId,
      libraryName: hit.libraryId ? (libById.get(hit.libraryId)?.name ?? null) : null,
      title: hit.title,
      author: hit.author,
      reason: hit.missingAt !== null ? `${baseReason} (currently missing)` : baseReason,
    });

    const cleanAsin = item.asin?.trim().toUpperCase();
    if (cleanAsin) {
      const asinHits = dbByAsin.get(cleanAsin);
      if (asinHits && asinHits.length > 0) {
        duplicate = makeDbDuplicate(asinHits[0]!, `ASIN ${cleanAsin} already exists in library`);
      }
    }
    if (!duplicate) {
      const cleanIsbn = normalizeIsbn(item.isbn);
      if (cleanIsbn) {
        const isbnHits = dbByIsbn.get(cleanIsbn);
        if (isbnHits && isbnHits.length > 0) {
          duplicate = makeDbDuplicate(isbnHits[0]!, `ISBN ${cleanIsbn} already exists in library`);
        }
      }
    }
    if (!duplicate) {
      const normTitle = normalizeForMatch(item.title);
      if (normTitle) {
        const tsaKey = `${normTitle}::${buildSortedAuthorsKey(item.authors)}`;
        const sortedHits = dbByTitleSortedAuthors.get(tsaKey);
        if (sortedHits && sortedHits.length > 0) {
          duplicate = makeDbDuplicate(
            sortedHits[0]!,
            'Matching title & author already exist in library'
          );
        } else {
          const tpaKey = `${normTitle}::${normalizeForMatch(primaryAuthor)}`;
          const primaryHits = dbByTitlePrimaryAuthor.get(tpaKey);
          if (primaryHits && primaryHits.length > 0) {
            duplicate = makeDbDuplicate(
              primaryHits[0]!,
              'Matching title & author already exist in library'
            );
          }
        }
      }
    }

    // Check against existing DB books & disk paths in the target folder
    if (!conflictReason && targetFolder && targetRelativePath) {
      const folderBooks = dbBooksByFolderId.get(targetFolder.id) ?? [];
      for (const other of folderBooks) {
        const otherRel = normalizeRelPosix(other.relativePath);
        const otherIsFile = isStandaloneAudioRelativePath(otherRel);
        const overlaps = otherIsFile
          ? otherRel.toLowerCase() === targetRelativePath.toLowerCase() ||
            isStrictlyDescendantCaseInsensitive(otherRel, targetRelativePath)
          : pathsOverlapCaseInsensitive(targetRelativePath, otherRel);
        if (overlaps) {
          conflictReason = other.missingAt
            ? `Destination conflicts with missing book "${other.title}"`
            : `Destination conflicts with existing book "${other.title}"`;
          break;
        }
      }

      if (!conflictReason) {
        const targetAbs = resolve(targetFolder.fullPath, targetRelativePath);
        if (existsSync(targetAbs) && !isEmptyDir(targetAbs)) {
          conflictReason = `Destination folder already exists on disk: ${targetRelativePath}`;
        }
      }
    }

    const totalDurationSec =
      item.durationSec ?? tracksOut.reduce((sum, t) => sum + t.durationSec, 0);
    const totalSizeBytes = item.sizeBytes ?? tracksOut.reduce((sum, t) => sum + t.sizeBytes, 0);

    const suggestedLibId = item.suggestedLibraryId || lib.id;
    const suggestedFoldId =
      item.suggestedFolderId ||
      (foldersByLibId.get(suggestedLibId)?.[0]?.id ?? targetFolder?.id ?? '');

    stagedItems.push({
      id: item.id,
      sourceRelativePath: normalizeRelPosix(item.sourceRelativePath),
      sourceKind: item.sourceKind,
      selected: item.selected ?? true,
      title: item.title.trim() || 'Untitled',
      subtitle: item.subtitle ?? null,
      authors: item.authors,
      narrators: item.narrators,
      series: item.series?.trim() || null,
      seriesIndex: item.seriesIndex?.trim() || null,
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
      durationSec: totalDurationSec,
      sizeBytes: totalSizeBytes,
      trackCount: tracksOut.length,
      hasLocalCover: item.hasLocalCover ?? false,
      coverUrl: item.coverUrl ?? null,
      matchStatus: item.matchStatus ?? 'unmatched',
      matchConfidence: item.matchConfidence ?? null,
      matchBreakdown: item.matchBreakdown ?? null,
      matchedSource: item.matchedSource ?? null,
      matchedMethod: item.matchedMethod ?? null,
      matchedAt: item.matchedAt ?? null,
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
      warnings,
      duplicate,
      tracks: tracksOut,
    });
  }

  // Intra-batch duplicate book detection among selected items
  const inboxCfgForPreview = getInboxConfig(db, deps.config);
  const previewInboxRoot = inboxCfgForPreview.inboxPath
    ? resolve(inboxCfgForPreview.inboxPath)
    : null;

  const batchByAsin = new Map<string, InboxStagedItem>();
  const batchByIsbn = new Map<string, InboxStagedItem>();
  const batchByTitleAuthors = new Map<string, InboxStagedItem>();
  const batchByFingerprint = new Map<string, InboxStagedItem>();

  const makeBatchDuplicate = (peer: InboxStagedItem, reason: string): InboxDuplicateWarning => ({
    bookId: '',
    libraryId: peer.targetLibraryId || null,
    libraryName: peer.targetLibraryId ? (libById.get(peer.targetLibraryId)?.name ?? null) : null,
    title: peer.title,
    author: peer.authors.join(', ') || null,
    reason,
  });

  for (const item of stagedItems) {
    if (!item.selected) continue;

    const cleanAsin = item.asin?.trim().toUpperCase() || '';
    const cleanIsbn = normalizeIsbn(item.isbn);
    const normTitle = normalizeForMatch(item.title);
    const taKey = normTitle ? `${normTitle}::${buildSortedAuthorsKey(item.authors)}` : '';

    let fingerprint = '';
    if (previewInboxRoot && item.tracks.length > 0) {
      const primaryTrackAbs = resolve(
        previewInboxRoot,
        normalizeRelPosix(item.tracks[0]!.sourceRelativePath)
      );
      if (isStrictlyInsideRoot(previewInboxRoot, primaryTrackAbs)) {
        const fp = computeQuickFileFingerprint(primaryTrackAbs);
        if (fp) {
          fingerprint = `${item.tracks.length}::${fp}`;
        }
      }
    }

    let peer: InboxStagedItem | undefined;
    let peerReason = '';
    if (cleanAsin && batchByAsin.has(cleanAsin)) {
      peer = batchByAsin.get(cleanAsin);
      peerReason = `Duplicate ASIN ${cleanAsin} in this inbox batch`;
    } else if (cleanIsbn && batchByIsbn.has(cleanIsbn)) {
      peer = batchByIsbn.get(cleanIsbn);
      peerReason = `Duplicate ISBN ${cleanIsbn} in this inbox batch`;
    } else if (taKey && batchByTitleAuthors.has(taKey)) {
      peer = batchByTitleAuthors.get(taKey);
      peerReason = 'Duplicate title & author in this inbox batch';
    } else if (fingerprint && batchByFingerprint.has(fingerprint)) {
      peer = batchByFingerprint.get(fingerprint);
      peerReason = 'Identical audio file content in this inbox batch';
    }

    if (peer) {
      if (!item.duplicate) {
        item.duplicate = makeBatchDuplicate(peer, peerReason);
      }
      if (!peer.duplicate) {
        peer.duplicate = makeBatchDuplicate(item, peerReason);
      }
    }

    if (cleanAsin && !batchByAsin.has(cleanAsin)) batchByAsin.set(cleanAsin, item);
    if (cleanIsbn && !batchByIsbn.has(cleanIsbn)) batchByIsbn.set(cleanIsbn, item);
    if (taKey && !batchByTitleAuthors.has(taKey)) batchByTitleAuthors.set(taKey, item);
    if (fingerprint && !batchByFingerprint.has(fingerprint))
      batchByFingerprint.set(fingerprint, item);
  }

  // Intra-batch destination collision check among selected items
  const activeByFolderId = new Map<string, InboxStagedItem[]>();
  for (const item of stagedItems) {
    if (!item.selected || item.status !== 'ready' || !item.targetFolderId) continue;
    const list = activeByFolderId.get(item.targetFolderId) ?? [];
    list.push(item);
    activeByFolderId.set(item.targetFolderId, list);
  }

  for (const group of activeByFolderId.values()) {
    for (let i = 0; i < group.length; i++) {
      const a = group[i]!;
      for (let j = i + 1; j < group.length; j++) {
        const b = group[j]!;
        if (pathsOverlapCaseInsensitive(a.targetRelativePath, b.targetRelativePath)) {
          if (a.status === 'ready') {
            a.status = 'conflict';
            a.conflictReason = `Destination conflicts with "${b.title}" in this batch`;
          }
          if (b.status === 'ready') {
            b.status = 'conflict';
            b.conflictReason = `Destination conflicts with "${a.title}" in this batch`;
          }
        }
      }
    }
  }

  return stagedItems;
}

function collectCompanionFilesRecursive(
  rootBookAbs: string,
  currentDirAbs: string,
  out: Array<{ absPath: string; relFromBook: string; ext: string }>
): void {
  let entries;
  try {
    entries = readdirSync(currentDirAbs, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === '@eaDir' || isInternalTempName(entry.name))
      continue;
    const absPath = join(currentDirAbs, entry.name);
    if (entry.isDirectory()) {
      collectCompanionFilesRecursive(rootBookAbs, absPath, out);
    } else if (entry.isFile()) {
      const ext = extname(entry.name).toLowerCase();
      if (AUDIO_EXTENSIONS.has(ext)) continue;
      const rel = absPath.slice(rootBookAbs.length + 1);
      out.push({ absPath, relFromBook: rel, ext });
    }
  }
}

export async function executeInboxImportItem(
  deps: InboxDeps,
  options: {
    inboxPath: string;
    item: InboxStagedItem;
    writeSidecar: boolean;
    signal?: AbortSignal;
    onProgress?: (update: InboxImportItemProgressUpdate) => void;
  }
): Promise<{
  status: 'succeeded' | 'failed';
  libraryId: string;
  targetRelativePath: string;
  message: string;
}> {
  const { db } = deps;
  const fetchFn = deps.fetchFn ?? fetch;
  const { inboxPath, item, writeSidecar, signal, onProgress } = options;

  if (signal?.aborted) {
    throw createAbortError('Inbox import cancelled');
  }

  const inboxRoot = resolve(inboxPath);
  const folderRow = db
    .select()
    .from(libraryFolders)
    .where(eq(libraryFolders.id, item.targetFolderId))
    .get();
  if (!folderRow || folderRow.libraryId !== item.targetLibraryId) {
    return {
      status: 'failed',
      libraryId: item.targetLibraryId,
      targetRelativePath: item.targetRelativePath,
      message: 'Target library folder not found',
    };
  }

  const targetRoot = resolve(folderRow.fullPath);
  const manualValidation = validateAndNormalizeManualFolderPath(item.targetRelativePath);
  if (manualValidation.error !== null) {
    return {
      status: 'failed',
      libraryId: item.targetLibraryId,
      targetRelativePath: item.targetRelativePath,
      message: manualValidation.error,
    };
  }
  const cleanTargetRel = manualValidation.normalizedPath;
  const targetAbs = resolve(targetRoot, cleanTargetRel);
  if (!isStrictlyInsideRoot(targetRoot, targetAbs)) {
    return {
      status: 'failed',
      libraryId: item.targetLibraryId,
      targetRelativePath: cleanTargetRel,
      message: 'Target path resolves outside library root',
    };
  }

  if (existsSync(targetAbs) && !isEmptyDir(targetAbs)) {
    return {
      status: 'failed',
      libraryId: item.targetLibraryId,
      targetRelativePath: cleanTargetRel,
      message: `Destination already exists: ${cleanTargetRel}`,
    };
  }

  // Validate all source tracks exist inside inboxRoot
  if (item.tracks.length === 0) {
    return {
      status: 'failed',
      libraryId: item.targetLibraryId,
      targetRelativePath: cleanTargetRel,
      message: 'No audio tracks to import',
    };
  }

  const trackSizes: number[] = [];
  for (const t of item.tracks) {
    const srcTrackAbs = resolve(inboxRoot, normalizeRelPosix(t.sourceRelativePath));
    if (!isStrictlyInsideRoot(inboxRoot, srcTrackAbs) || !existsSync(srcTrackAbs)) {
      return {
        status: 'failed',
        libraryId: item.targetLibraryId,
        targetRelativePath: cleanTargetRel,
        message: `Source audio file missing: ${t.filename}`,
      };
    }
    try {
      trackSizes.push(statSync(srcTrackAbs).size);
    } catch {
      trackSizes.push(Math.max(0, t.sizeBytes ?? 0));
    }
  }
  const itemTotalBytes = trackSizes.reduce((sum, s) => sum + s, 0);

  // Always pre-fetch remote Audible cover BEFORE moving any files so a sidecar cover is written
  let remoteCover: { bytes: Uint8Array; ext: '.jpg' | '.png' | '.webp' } | null = null;
  if (item.coverUrl) {
    onProgress?.({
      stage: 'Downloading cover',
      currentFile: null,
      transferredBytes: 0,
      totalBytes: itemTotalBytes > 0 ? itemTotalBytes : null,
      transferBytesPerSec: null,
      bookFraction: 0.02,
    });
    try {
      remoteCover = await fetchAudibleCoverImage(item.coverUrl, fetchFn, signal);
    } catch (err) {
      if (isAbortError(err) || signal?.aborted) {
        throw createAbortError('Inbox import cancelled');
      }
      // Non-fatal: continue import without remote cover if download fails
      remoteCover = null;
    }
  }

  if (signal?.aborted) {
    throw createAbortError('Inbox import cancelled');
  }

  mkdirSync(targetAbs, { recursive: true });

  const trackRenameMap = new Map<string, string>();
  const movedTrackParents: string[] = [];
  const movedFiles: Array<{ srcAbs: string; dstAbs: string }> = [];
  const createdSidecars: string[] = [];
  let completedBytes = 0;

  try {
    for (let i = 0; i < item.tracks.length; i++) {
      const t = item.tracks[i]!;
      const trackSize = trackSizes[i] ?? 0;
      const srcTrackAbs = resolve(inboxRoot, normalizeRelPosix(t.sourceRelativePath));
      const dstTrackAbs = join(targetAbs, t.targetFilename);
      movedTrackParents.push(dirname(srcTrackAbs));
      onProgress?.({
        stage: 'Moving files',
        currentFile: t.filename,
        transferredBytes: completedBytes,
        totalBytes: itemTotalBytes > 0 ? itemTotalBytes : null,
        transferBytesPerSec: null,
        bookFraction: itemTotalBytes > 0 ? Math.min(0.95, completedBytes / itemTotalBytes) : 0,
      });
      await movePathSafe(srcTrackAbs, dstTrackAbs, {
        signal,
        onTransferProgress: onProgress
          ? (p: FileTransferProgress) => {
              const total = itemTotalBytes > 0 ? itemTotalBytes : p.totalBytes;
              const transferred = Math.min(
                total > 0 ? total : completedBytes + p.transferredBytes,
                completedBytes + p.transferredBytes
              );
              onProgress({
                stage: 'Copying files',
                currentFile: p.currentFile ?? t.filename,
                transferredBytes: transferred,
                totalBytes: total > 0 ? total : null,
                transferBytesPerSec: p.bytesPerSec,
                bookFraction: total > 0 ? Math.min(0.95, transferred / total) : 0,
              });
            }
          : undefined,
      });
      movedFiles.push({ srcAbs: srcTrackAbs, dstAbs: dstTrackAbs });
      completedBytes += trackSize;
      onProgress?.({
        stage: 'Moving files',
        currentFile: t.filename,
        transferredBytes: completedBytes,
        totalBytes: itemTotalBytes > 0 ? itemTotalBytes : null,
        transferBytesPerSec: null,
        bookFraction: itemTotalBytes > 0 ? Math.min(0.95, completedBytes / itemTotalBytes) : 0,
      });
      if (t.filename !== t.targetFilename) {
        trackRenameMap.set(t.filename.toLowerCase(), t.targetFilename);
      }
    }

    // Move companion files (covers, .cue, docs, or existing metadata.json when not overwriting)
    if (item.sourceKind === 'file') {
      const srcFileRel = normalizeRelPosix(item.sourceRelativePath);
      const srcMeta = resolveSidecarMetadataPath(inboxRoot, srcFileRel);
      if (srcMeta && existsSync(srcMeta)) {
        if (writeSidecar) {
          rmSync(srcMeta, { force: true });
        } else {
          const dstMeta = join(targetAbs, 'metadata.json');
          if (!existsSync(dstMeta)) {
            await movePathSafe(srcMeta, dstMeta, { signal });
            movedFiles.push({ srcAbs: srcMeta, dstAbs: dstMeta });
          }
        }
      }

      const srcCue = resolveSidecarCuePath(inboxRoot, srcFileRel);
      if (srcCue && existsSync(srcCue)) {
        const targetStem = basename(
          item.tracks[0]!.targetFilename,
          extname(item.tracks[0]!.targetFilename)
        );
        const dstCue = join(targetAbs, `${targetStem}.cue`);
        if (!existsSync(dstCue)) {
          await movePathSafe(srcCue, dstCue, { signal });
          movedFiles.push({ srcAbs: srcCue, dstAbs: dstCue });
        }
        if (trackRenameMap.size > 0 && existsSync(dstCue)) {
          rewriteCueFileReferences(dstCue, trackRenameMap);
        }
      }

      for (const imgExt of SIDECAR_COVER_EXTENSIONS) {
        const srcCover = resolveSidecarCoverPath(inboxRoot, srcFileRel, imgExt);
        if (srcCover && existsSync(srcCover)) {
          if (remoteCover) {
            rmSync(srcCover, { force: true });
          } else {
            const dstCover = join(targetAbs, `cover${imgExt}`);
            if (!existsSync(dstCover)) {
              await movePathSafe(srcCover, dstCover, { signal });
              movedFiles.push({ srcAbs: srcCover, dstAbs: dstCover });
            }
          }
        }
      }
    } else {
      const srcBookAbs = resolve(inboxRoot, normalizeRelPosix(item.sourceRelativePath));
      if (isStrictlyInsideRoot(inboxRoot, srcBookAbs) && existsSync(srcBookAbs)) {
        const companions: Array<{ absPath: string; relFromBook: string; ext: string }> = [];
        collectCompanionFilesRecursive(srcBookAbs, srcBookAbs, companions);

        for (const comp of companions) {
          const baseLower = basename(comp.absPath).toLowerCase();
          if (baseLower === 'metadata.json' && writeSidecar) {
            rmSync(comp.absPath, { force: true });
            continue;
          }
          const isTopLevelImage = !comp.relFromBook.includes(sep) && COVER_EXTENSIONS.has(comp.ext);
          const isPreferredCover =
            isTopLevelImage &&
            PREFERRED_COVER_NAMES.includes(basename(comp.absPath, comp.ext).toLowerCase());
          if (remoteCover && isPreferredCover) {
            rmSync(comp.absPath, { force: true });
            continue;
          }

          // Flatten companion cues/covers directly into targetAbs; disambiguate collisions
          const dstCompAbs = resolveUniqueDestFile(targetAbs, basename(comp.absPath));
          await movePathSafe(comp.absPath, dstCompAbs, { signal });
          movedFiles.push({ srcAbs: comp.absPath, dstAbs: dstCompAbs });
          if (comp.ext === '.cue' && trackRenameMap.size > 0 && existsSync(dstCompAbs)) {
            rewriteCueFileReferences(dstCompAbs, trackRenameMap);
          }
        }
      }
    }

    if (writeSidecar) {
      const sidecarPath = join(targetAbs, 'metadata.json');
      writeSidecarMetadata(sidecarPath, {
        title: item.title,
        subtitle: item.subtitle,
        author: item.authors.join(', ') || null,
        authors: item.authors,
        narrator: item.narrators.join(', ') || null,
        narrators: item.narrators,
        series: item.series,
        seriesIndex: item.seriesIndex,
        seriesList: item.series ? [{ name: item.series, sequence: item.seriesIndex }] : [],
        publisher: item.publisher,
        description: item.description,
        publishedYear: item.publishedYear,
        publishedDate: item.publishedDate,
        genres: item.genres,
        tags: item.tags,
        language: item.language,
        asin: item.asin,
        isbn: item.isbn,
        explicit: item.explicit,
        abridged: item.abridged,
        matchedSource: item.matchedSource,
        matchedMethod: item.matchedMethod,
        matchedAt: item.matchedAt,
      });
      createdSidecars.push(sidecarPath);
    }

    if (remoteCover) {
      const coverPath = writeSidecarCover(
        targetRoot,
        cleanTargetRel,
        remoteCover.ext,
        remoteCover.bytes
      );
      if (coverPath) createdSidecars.push(coverPath);
    }
  } catch (err) {
    // Best-effort rollback of newly written sidecars and already-moved files
    for (const sidecarPath of createdSidecars) {
      try {
        if (existsSync(sidecarPath)) rmSync(sidecarPath, { force: true });
      } catch {
        // ignore
      }
    }
    for (let i = movedFiles.length - 1; i >= 0; i--) {
      const { srcAbs, dstAbs } = movedFiles[i]!;
      try {
        if (existsSync(dstAbs) && !existsSync(srcAbs)) {
          mkdirSync(dirname(srcAbs), { recursive: true });
          await movePathSafe(dstAbs, srcAbs);
        }
      } catch {
        // Best effort: continue rolling back remaining files
      }
    }
    try {
      cleanupEmptyAncestorDirs(targetAbs, targetRoot);
    } catch {
      // ignore
    }
    throw err;
  }

  // Clean up empty source folders strictly inside inboxRoot, preserving any top-level
  // library-named drop subfolder (e.g. inbox/Sci-Fi/) for future drops.
  let cleanupRootAbs = inboxRoot;
  const topSubfolder = getTopLevelInboxSubfolder(
    item.tracks[0]?.sourceRelativePath ?? item.sourceRelativePath
  );
  if (topSubfolder) {
    const normTop = normalizeForMatch(topSubfolder);
    const matchesLibraryName = db
      .select({ name: libraries.name })
      .from(libraries)
      .all()
      .some((l) => normalizeForMatch(l.name) === normTop);
    if (matchesLibraryName) {
      const candidateRoot = resolve(inboxRoot, topSubfolder);
      if (isStrictlyInsideRoot(inboxRoot, candidateRoot)) {
        cleanupRootAbs = candidateRoot;
      }
    }
  }

  for (const parentDir of movedTrackParents) {
    cleanupEmptyAncestorDirs(parentDir, cleanupRootAbs);
  }
  if (item.sourceKind === 'folder') {
    const srcBookAbs = resolve(inboxRoot, normalizeRelPosix(item.sourceRelativePath));
    if (isStrictlyInsideRoot(cleanupRootAbs, srcBookAbs)) {
      cleanupEmptyAncestorDirs(srcBookAbs, cleanupRootAbs);
    }
  }

  return {
    status: 'succeeded',
    libraryId: item.targetLibraryId,
    targetRelativePath: cleanTargetRel,
    message: `Imported to ${cleanTargetRel}`,
  };
}

export interface InboxUploadTarget {
  normalizedRelativePath: string;
  targetAbsPath: string;
  filename: string;
}

export interface InboxUploadResult {
  relativePath: string;
  filename: string;
  sizeBytes: number;
}

const activeInboxUploads = new Set<string>();
const QUICK_FINGERPRINT_CHUNK_BYTES = 64 * 1024;

function computeQuickFileFingerprint(absPath: string): string | null {
  try {
    if (!existsSync(absPath)) return null;
    const st = statSync(absPath);
    if (!st.isFile() || st.size === 0) return null;

    const hash = createHash('sha256');
    const fd = openSync(absPath, 'r');
    try {
      const headLen = Math.min(QUICK_FINGERPRINT_CHUNK_BYTES, st.size);
      const headBuf = Buffer.allocUnsafe(headLen);
      const headRead = readSync(fd, headBuf, 0, headLen, 0);
      hash.update(headBuf.subarray(0, headRead));

      if (st.size > QUICK_FINGERPRINT_CHUNK_BYTES) {
        const tailLen = Math.min(QUICK_FINGERPRINT_CHUNK_BYTES, st.size - headLen);
        const tailPos = st.size - tailLen;
        const tailBuf = Buffer.allocUnsafe(tailLen);
        const tailRead = readSync(fd, tailBuf, 0, tailLen, tailPos);
        hash.update(tailBuf.subarray(0, tailRead));
      }
    } finally {
      closeSync(fd);
    }

    return `${st.size}:${hash.digest('hex')}`;
  } catch {
    return null;
  }
}

function findCaseInsensitiveEntry(dirPath: string, name: string): string | null {
  if (!existsSync(dirPath)) return null;
  const targetLower = name.toLowerCase();
  try {
    const entries = readdirSync(dirPath);
    return entries.find((entry) => entry.toLowerCase() === targetLower) ?? null;
  } catch {
    return null;
  }
}

function hasCaseInsensitiveSibling(dirPath: string, filename: string): boolean {
  return findCaseInsensitiveEntry(dirPath, filename) !== null;
}

function resolveUniqueDestFile(targetDir: string, filename: string): string {
  const initial = join(targetDir, filename);
  if (!existsSync(initial) && !hasCaseInsensitiveSibling(targetDir, filename)) {
    return initial;
  }
  const ext = extname(filename);
  const stem = basename(filename, ext);
  let suffix = 2;
  while (true) {
    const candidateName = `${stem} (${suffix})${ext}`;
    const candidatePath = join(targetDir, candidateName);
    if (!existsSync(candidatePath) && !hasCaseInsensitiveSibling(targetDir, candidateName)) {
      return candidatePath;
    }
    suffix++;
  }
}

function commitTempFileExclusively(tmpPath: string, targetAbsPath: string): void {
  try {
    linkSync(tmpPath, targetAbsPath);
    unlinkSync(tmpPath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'EEXIST') {
      throw new InboxValidationError(
        `File already exists in inbox: ${basename(targetAbsPath)}`,
        409
      );
    }
    if (code === 'EXDEV' || code === 'EPERM' || code === 'ENOTSUP') {
      if (existsSync(targetAbsPath)) {
        throw new InboxValidationError(
          `File already exists in inbox: ${basename(targetAbsPath)}`,
          409
        );
      }
      renameSync(tmpPath, targetAbsPath);
      return;
    }
    throw err;
  }
}

export function resolveInboxUploadTarget(
  inboxPath: string,
  rawRelativePath: string
): InboxUploadTarget {
  const inboxRoot = resolve(inboxPath);
  const trimmed = rawRelativePath.trim();
  if (!trimmed || trimmed.includes('\0')) {
    throw new InboxValidationError('Upload path is required and cannot contain null bytes', 400);
  }
  if (/^[a-zA-Z]:/.test(trimmed) || trimmed.startsWith('/') || trimmed.startsWith('\\')) {
    throw new InboxValidationError('Upload path must be relative to the inbox folder', 400);
  }

  const rawSegments = trimmed.replace(/\\/g, '/').split('/').filter(Boolean);
  if (rawSegments.length === 0) {
    throw new InboxValidationError('Upload path is empty', 400);
  }

  for (const segment of rawSegments) {
    if (segment === '.' || segment === '..') {
      throw new InboxValidationError('Upload path cannot contain "." or ".." segments', 400);
    }
    if (/[\x00-\x1f\x7f]/.test(segment)) {
      throw new InboxValidationError('Upload path contains invalid control characters', 400);
    }
  }

  // Canonicalize existing parent directory segments case-insensitively so Linux
  // doesn't create duplicate "Dune/" and "dune/" folders.
  const canonicalSegments: string[] = [];
  let walkDir = inboxRoot;
  let parentStillExists = existsSync(walkDir);
  for (let i = 0; i < rawSegments.length - 1; i++) {
    const seg = rawSegments[i]!;
    if (parentStillExists) {
      const existing = findCaseInsensitiveEntry(walkDir, seg);
      if (existing) {
        canonicalSegments.push(existing);
        walkDir = join(walkDir, existing);
        continue;
      }
      parentStillExists = false;
    }
    canonicalSegments.push(seg);
    walkDir = join(walkDir, seg);
  }

  const filename = rawSegments[rawSegments.length - 1]!;
  canonicalSegments.push(filename);

  const normalizedRelativePath = canonicalSegments.join('/');
  const ext = extname(filename).toLowerCase();
  if (!ALLOWED_INBOX_UPLOAD_EXTENSIONS.has(ext)) {
    throw new InboxValidationError(
      `Unsupported file type "${ext || filename}". Allowed: .m4b, .mp3, .m4a, .mp4, cover images, and sidecar files.`,
      400
    );
  }

  const targetAbsPath = resolve(inboxRoot, ...canonicalSegments);
  if (!isStrictlyInsideRoot(inboxRoot, targetAbsPath)) {
    throw new InboxValidationError('Upload path escapes the configured inbox folder', 400);
  }

  if (existsSync(targetAbsPath) || hasCaseInsensitiveSibling(dirname(targetAbsPath), filename)) {
    throw new InboxValidationError(`File already exists in inbox: ${normalizedRelativePath}`, 409);
  }

  return { normalizedRelativePath, targetAbsPath, filename };
}

export async function saveInboxUploadStream(
  inboxPath: string,
  rawRelativePath: string,
  body: ReadableStream<Uint8Array> | null
): Promise<InboxUploadResult> {
  if (!body) {
    throw new InboxValidationError('Upload request body is empty', 400);
  }

  const inboxRoot = resolve(inboxPath);
  const { normalizedRelativePath, targetAbsPath, filename } = resolveInboxUploadTarget(
    inboxRoot,
    rawRelativePath
  );

  const reservationKey = `${inboxRoot.toLowerCase()}::${normalizedRelativePath.toLowerCase()}`;
  if (activeInboxUploads.has(reservationKey)) {
    throw new InboxValidationError(`File already exists in inbox: ${normalizedRelativePath}`, 409);
  }
  activeInboxUploads.add(reservationKey);

  const parentDir = dirname(targetAbsPath);
  mkdirSync(parentDir, { recursive: true });

  const tmpPath = join(parentDir, `${INBOX_UPLOAD_TMP_PREFIX}${generateId()}.tmp`);
  const ws = createWriteStream(tmpPath);
  let sizeBytes = 0;

  const streamError = new Promise<never>((_, reject) => {
    ws.once('error', reject);
  });

  try {
    const reader = body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        sizeBytes += value.byteLength;
        if (!ws.write(value)) {
          await Promise.race([
            new Promise<void>((resolveDrain) => ws.once('drain', resolveDrain)),
            streamError,
          ]);
        }
      }
    }

    await Promise.race([new Promise<void>((resolveEnd) => ws.end(resolveEnd)), streamError]);

    if (sizeBytes === 0) {
      throw new InboxValidationError('Uploaded file is empty (0 bytes)', 400);
    }

    if (existsSync(targetAbsPath) || hasCaseInsensitiveSibling(parentDir, filename)) {
      throw new InboxValidationError(
        `File already exists in inbox: ${normalizedRelativePath}`,
        409
      );
    }

    commitTempFileExclusively(tmpPath, targetAbsPath);
    return {
      relativePath: normalizedRelativePath,
      filename,
      sizeBytes,
    };
  } catch (err) {
    try {
      ws.destroy();
    } catch {
      // ignore
    }
    try {
      if (existsSync(tmpPath)) {
        unlinkSync(tmpPath);
      }
    } catch {
      // ignore
    }
    try {
      cleanupEmptyAncestorDirs(parentDir, inboxRoot);
    } catch {
      // ignore
    }
    throw err;
  } finally {
    activeInboxUploads.delete(reservationKey);
  }
}

export type InboxDeleteMode = 'recycle_bin' | 'permanent';

export interface InboxDeleteItemInput {
  sourceRelativePath: string;
  sourceKind: 'folder' | 'file';
  title?: string;
  author?: string | null;
  durationSec?: number;
}

export interface InboxDeleteOptions {
  mode?: InboxDeleteMode;
  actorUserId?: string | null;
}

export interface InboxDeleteResult {
  mode: InboxDeleteMode;
  deletedCount: number;
  deletedPaths: string[];
  recycledIds: string[];
}

function moveInboxPath(src: string, dest: string): void {
  mkdirSync(dirname(dest), { recursive: true });
  try {
    renameSync(src, dest);
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'EXDEV' || code === 'EACCES' || code === 'EBUSY') {
      cpSync(src, dest, { recursive: true, force: true });
      rmSync(src, { recursive: true, force: true });
    } else {
      throw err;
    }
  }
}

function computeInboxPathSizeBytes(targetPath: string): number {
  if (!existsSync(targetPath)) return 0;
  const st = statSync(targetPath);
  if (st.isFile()) return st.size;
  if (!st.isDirectory()) return 0;
  let total = 0;
  for (const entry of readdirSync(targetPath, { withFileTypes: true })) {
    const child = join(targetPath, entry.name);
    if (entry.isDirectory()) {
      total += computeInboxPathSizeBytes(child);
    } else if (entry.isFile()) {
      try {
        total += statSync(child).size;
      } catch {
        // ignore unreadable entries
      }
    }
  }
  return total;
}

export function deleteInboxItems(
  deps: InboxDeps,
  items: InboxDeleteItemInput[],
  options: InboxDeleteOptions = {}
): InboxDeleteResult {
  const mode: InboxDeleteMode = options.mode ?? 'recycle_bin';
  const inboxConfig = getInboxConfig(deps.db, deps.config);
  const validation = validateInboxPath(deps.db, inboxConfig.inboxPath);
  if (!validation.valid || !validation.normalizedPath) {
    throw new InboxValidationError(
      validation.error ?? 'Inbox folder is not configured or invalid',
      400
    );
  }

  const inboxRoot = resolve(validation.normalizedPath);
  const libraryNormNames = new Set(
    deps.db
      .select({ name: libraries.name })
      .from(libraries)
      .all()
      .map((l) => normalizeForMatch(l.name))
      .filter(Boolean)
  );

  // Pre-validate all paths before mutating anything on disk
  const validated: Array<{
    relPath: string;
    targetAbs: string;
    sourceKind: 'folder' | 'file';
    title?: string;
    author?: string | null;
    durationSec?: number;
  }> = [];
  const seenPaths = new Set<string>();

  for (const item of items) {
    const relPath = normalizeRelPosix(item.sourceRelativePath);
    if (!relPath) {
      throw new InboxValidationError('Invalid inbox item path', 400);
    }
    const segments = relPath.split('/');
    if (segments.some((seg) => !seg || seg === '.' || seg === '..')) {
      throw new InboxValidationError(`Invalid inbox item path: ${item.sourceRelativePath}`, 400);
    }

    const targetAbs = resolve(inboxRoot, relPath);
    if (!isStrictlyInsideRoot(inboxRoot, targetAbs)) {
      throw new InboxValidationError(`Path escapes inbox root: ${item.sourceRelativePath}`, 400);
    }

    const dedupeKey = relPath.toLowerCase();
    if (seenPaths.has(dedupeKey)) continue;
    seenPaths.add(dedupeKey);

    if (existsSync(targetAbs)) {
      const st = statSync(targetAbs);
      if (item.sourceKind === 'folder' && !st.isDirectory()) {
        throw new InboxValidationError(`Expected folder at inbox path: ${relPath}`, 400);
      }
      if (item.sourceKind === 'file' && !st.isFile()) {
        throw new InboxValidationError(`Expected file at inbox path: ${relPath}`, 400);
      }
    }

    validated.push({
      relPath,
      targetAbs,
      sourceKind: item.sourceKind,
      title: item.title,
      author: item.author,
      durationSec: item.durationSec,
    });
  }

  const deletedPaths: string[] = [];
  const recycledIds: string[] = [];
  const nowIso = new Date().toISOString();

  for (const entry of validated) {
    if (!existsSync(entry.targetAbs)) {
      continue;
    }

    if (mode === 'recycle_bin') {
      const recycledId = generateId();
      const itemName = basename(entry.relPath);
      const binItemRelDir = posix.join('.recycle-bin', recycledId);
      const binItemAbsDir = resolve(inboxRoot, '.recycle-bin', recycledId);
      const destAbs = join(binItemAbsDir, itemName);
      const binRelativePath = posix.join(binItemRelDir, itemName);

      moveInboxPath(entry.targetAbs, destAbs);

      if (entry.sourceKind === 'file') {
        const srcMeta = resolveSidecarMetadataPath(inboxRoot, entry.relPath);
        if (srcMeta && existsSync(srcMeta)) {
          moveInboxPath(srcMeta, join(binItemAbsDir, basename(srcMeta)));
        }
        const srcCue = resolveSidecarCuePath(inboxRoot, entry.relPath);
        if (srcCue && existsSync(srcCue)) {
          moveInboxPath(srcCue, join(binItemAbsDir, basename(srcCue)));
        }
        for (const imgExt of SIDECAR_COVER_EXTENSIONS) {
          const srcCover = resolveSidecarCoverPath(inboxRoot, entry.relPath, imgExt);
          if (srcCover && existsSync(srcCover)) {
            moveInboxPath(srcCover, join(binItemAbsDir, basename(srcCover)));
          }
        }
      }

      const sizeBytes = computeInboxPathSizeBytes(binItemAbsDir);
      const fallbackTitle =
        entry.sourceKind === 'file'
          ? basename(entry.relPath, extname(entry.relPath))
          : basename(entry.relPath);
      const title = entry.title?.trim() || fallbackTitle;
      const author = entry.author?.trim() || null;
      const durationSec =
        typeof entry.durationSec === 'number' &&
        Number.isFinite(entry.durationSec) &&
        entry.durationSec >= 0
          ? entry.durationSec
          : 0;

      deps.db
        .insert(recycledInboxItems)
        .values({
          id: recycledId,
          title,
          author,
          sourceKind: entry.sourceKind,
          originalRelativePath: entry.relPath,
          binRelativePath,
          inboxRootPath: inboxRoot,
          durationSec,
          sizeBytes,
          filesMoved: true,
          trashedAt: nowIso,
          trashedByUserId: options.actorUserId ?? null,
        })
        .run();

      recycledIds.push(recycledId);
    } else if (entry.sourceKind === 'folder') {
      rmSync(entry.targetAbs, { recursive: true, force: true });
    } else {
      rmSync(entry.targetAbs, { force: true });

      const srcMeta = resolveSidecarMetadataPath(inboxRoot, entry.relPath);
      if (srcMeta && existsSync(srcMeta)) {
        rmSync(srcMeta, { force: true });
      }
      const srcCue = resolveSidecarCuePath(inboxRoot, entry.relPath);
      if (srcCue && existsSync(srcCue)) {
        rmSync(srcCue, { force: true });
      }
      for (const imgExt of SIDECAR_COVER_EXTENSIONS) {
        const srcCover = resolveSidecarCoverPath(inboxRoot, entry.relPath, imgExt);
        if (srcCover && existsSync(srcCover)) {
          rmSync(srcCover, { force: true });
        }
      }
    }

    // Clean up empty ancestor dirs while preserving top-level library-named routing subfolders
    let cleanupRootAbs = inboxRoot;
    const topSubfolder = entry.relPath.split('/')[0];
    if (topSubfolder) {
      const normTop = normalizeForMatch(topSubfolder);
      if (normTop && libraryNormNames.has(normTop)) {
        const candidateRoot = resolve(inboxRoot, topSubfolder);
        if (isStrictlyInsideRoot(inboxRoot, candidateRoot)) {
          cleanupRootAbs = candidateRoot;
        }
      }
    }

    const parentDir = dirname(entry.targetAbs);
    if (isStrictlyInsideRoot(cleanupRootAbs, parentDir)) {
      cleanupEmptyAncestorDirs(parentDir, cleanupRootAbs);
    }

    deletedPaths.push(entry.relPath);
  }

  return {
    mode,
    deletedCount: deletedPaths.length,
    deletedPaths,
    recycledIds,
  };
}
