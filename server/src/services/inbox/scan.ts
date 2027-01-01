import { existsSync, realpathSync, statSync } from 'node:fs';
import { realpath as realpathAsync, stat as statAsync } from 'node:fs/promises';
import { basename, extname, join, resolve, sep } from 'node:path';
import { eq } from 'drizzle-orm';
import type { AppDatabase } from '../../db';
import { appSettings, libraryFolders } from '../../db/schema';
import {
  type AutoMatchSettings,
  DEFAULT_AUTO_MATCH_SETTINGS,
  getAudioIdentifyResolvedConfig,
  getAutoMatchSettings,
  getGoogleBooksApiKey,
  getInboxConfig,
} from '../../lib/app-settings';
import { identifyAudiobookFromAudio } from '../../lib/audio-identify';
import {
  type AudioIdentifyLibraryNames,
  buildAudioIdentifyLibraryHints,
  loadAudioIdentifyLibraryNames,
} from '../../lib/audio-identify-hints';
import {
  type AudibleBookMatch,
  type AudibleRateLimitGate,
  type AudibleRateLimitWaitInfo,
  type AudibleRegion,
  createAudibleRateLimitGate,
  type FetchLike,
} from '../../lib/audible';
import type { QuickMatchBookInput } from '../../lib/audible-match';
import { runAutoMatchForBook } from '../../lib/auto-match';
import { createConcurrencyLimiter } from '../../lib/concurrency';
import { generateId } from '../../lib/crypto';
import { isEbookFilename, stripEbookExtension } from '../../lib/ebook-formats';
import {
  extractEbookMetadataFromFileAsync as extractEpubMetadataFromFileAsync,
  type EbookParsedMetadata as EpubParsedMetadata,
} from '../../lib/ebook-metadata';
import { probeAudioFileFast } from '../../lib/fast-probe';
import {
  createAbortError,
  isAbortError,
  isAudioOnlyMedia,
  type ProbeResult,
} from '../../lib/ffprobe';
import { type MatchMethod, normalizeMatchSourceUrl } from '../../lib/match-status';
import { detectMultiBookFolderAnomaly } from '../../lib/multi-book-detector';
import { filterTranslatorAuthors, normalizeAuthorNames } from '../../lib/metadata-utils';
import { compareTracks, naturalCompare } from '../../lib/natural-sort';
import { combineProbeAndPathMetadata } from '../../lib/path-metadata';
import { normalizeRelPosix } from '../../lib/path-safety';
import { isStandaloneBookFileRelativePath } from '../../lib/series-folder';
import {
  readSidecarMetadataAsync,
  resolveSidecarCoverPath,
  resolveSidecarMetadataPath,
  SIDECAR_COVER_EXTENSIONS,
  type SidecarMetadata,
} from '../../lib/sidecar';
import { normalizeFolderPath } from '../libraries';
import {
  type CanonicalEntityCache,
  canonicalizeAuthorList,
  canonicalizeNarratorList,
  loadCanonicalEntityCache,
  normalizeEntityDuplicateKey,
  type SeriesEntryInput,
  splitNames,
} from '../relations';
import { type BookGroup, groupFilesIntoBooks, walkAudioFiles } from '../scanner';
import { getGroupEpubPaths } from '../scanner/metadata-resolver';
import { buildPreviewLibrarySnapshot, previewInboxItems } from './preview';
import { buildLibraryLookupContext, suggestTargetLibrary } from './routing';
import {
  AUDIO_EXTENSIONS,
  type InboxBookPathListResult,
  type InboxCountResult,
  type InboxDeps,
  type InboxPathValidation,
  type InboxPreviewInput,
  type InboxScanProgressUpdate,
  type InboxStagedItem,
  InboxValidationError,
} from './types';

/**
 * Canonicalizes author and narrator spellings across an Inbox scan batch:
 * 1. Snaps every name to any existing library author/narrator (exact `nameLower` or fuzzy duplicate key).
 * 2. For brand-new authors/narrators not yet in the DB, reconciles spelling variants within the batch
 *    (e.g. Audible's "B. V. Larson" vs Hardcover's "B.V. Larson") preferring audiobook items, then
 *    higher occurrence count, then alphabetical order.
 */
export function canonicalizeInboxBatchEntities(
  db: AppDatabase,
  items: InboxPreviewInput[],
  cache?: CanonicalEntityCache
): InboxPreviewInput[] {
  if (items.length === 0) return items;
  const entityCache = cache ?? loadCanonicalEntityCache(db);

  // Pass 1: resolve against existing library authors & narrators
  const resolvedItems = items.map((item) => ({
    ...item,
    authors: canonicalizeAuthorList(item.authors, entityCache),
    narrators: canonicalizeNarratorList(item.narrators, entityCache),
  }));

  // Pass 2: reconcile brand-new entities that appear with multiple spellings in the same batch
  type SpellingStats = { name: string; audioCount: number; totalCount: number };
  const authorVariantsByKey = new Map<string, Map<string, SpellingStats>>();
  const narratorVariantsByKey = new Map<string, Map<string, SpellingStats>>();

  const recordVariant = (
    map: Map<string, Map<string, SpellingStats>>,
    fuzzyKey: string,
    name: string,
    isAudio: boolean
  ) => {
    let variants = map.get(fuzzyKey);
    if (!variants) {
      variants = new Map();
      map.set(fuzzyKey, variants);
    }
    const existing = variants.get(name);
    if (existing) {
      existing.totalCount += 1;
      if (isAudio) existing.audioCount += 1;
    } else {
      variants.set(name, { name, audioCount: isAudio ? 1 : 0, totalCount: 1 });
    }
  };

  for (const item of resolvedItems) {
    const isAudio = item.mediaKind !== 'ebook';
    for (const author of item.authors) {
      const fuzzyKey = normalizeEntityDuplicateKey(author);
      if (!fuzzyKey) continue;
      if (
        entityCache.authors.has(author.toLowerCase()) ||
        entityCache.authorsByFuzzyKey.has(fuzzyKey)
      ) {
        continue;
      }
      recordVariant(authorVariantsByKey, fuzzyKey, author, isAudio);
    }
    for (const narrator of item.narrators) {
      const fuzzyKey = normalizeEntityDuplicateKey(narrator);
      if (!fuzzyKey) continue;
      if (
        entityCache.narrators.has(narrator.toLowerCase()) ||
        entityCache.narratorsByFuzzyKey.has(fuzzyKey)
      ) {
        continue;
      }
      recordVariant(narratorVariantsByKey, fuzzyKey, narrator, isAudio);
    }
  }

  const pickBatchWinner = (variants: Map<string, SpellingStats>): string | null => {
    if (variants.size < 2) return null;
    const sorted = Array.from(variants.values()).sort(
      (a, b) =>
        b.audioCount - a.audioCount || b.totalCount - a.totalCount || a.name.localeCompare(b.name)
    );
    return sorted[0]!.name;
  };

  const batchAuthorWinners = new Map<string, string>();
  for (const [fuzzyKey, variants] of authorVariantsByKey) {
    const winner = pickBatchWinner(variants);
    if (winner) batchAuthorWinners.set(fuzzyKey, winner);
  }

  const batchNarratorWinners = new Map<string, string>();
  for (const [fuzzyKey, variants] of narratorVariantsByKey) {
    const winner = pickBatchWinner(variants);
    if (winner) batchNarratorWinners.set(fuzzyKey, winner);
  }

  if (batchAuthorWinners.size === 0 && batchNarratorWinners.size === 0) {
    return resolvedItems;
  }

  const applyWinners = (names: string[], winners: Map<string, string>): string[] => {
    if (winners.size === 0 || names.length === 0) return names;
    const seen = new Set<string>();
    const out: string[] = [];
    for (const raw of names) {
      const fuzzyKey = normalizeEntityDuplicateKey(raw);
      const next = (fuzzyKey && winners.get(fuzzyKey)) || raw;
      const lower = next.toLowerCase();
      if (!seen.has(lower)) {
        seen.add(lower);
        out.push(next);
      }
    }
    return out;
  };

  return resolvedItems.map((item) => ({
    ...item,
    authors: applyWinners(item.authors, batchAuthorWinners),
    narrators: applyWinners(item.narrators, batchNarratorWinners),
  }));
}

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

const FORBIDDEN_SYSTEM_INBOX_DIRS = [
  '/etc',
  '/proc',
  '/sys',
  '/dev',
  '/bin',
  '/sbin',
  '/usr',
  '/lib',
  '/lib64',
  '/boot',
  '/root',
  '/app',
];

const DEFAULT_INBOX_FS_PROBE_TIMEOUT_MS = 5_000;

interface InboxPathFsOps {
  stat: (p: string) => Promise<{ isDirectory(): boolean }>;
  realpath: (p: string) => Promise<string>;
}

const DEFAULT_INBOX_PATH_FS_OPS: InboxPathFsOps = {
  stat: (p) => statAsync(p),
  realpath: (p) => realpathAsync(p),
};

class FsProbeTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FsProbeTimeoutError';
  }
}

async function withFsProbeTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<T> {
  if (signal?.aborted) {
    throw createAbortError();
  }
  if (!timeoutMs || timeoutMs <= 0) {
    return promise;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  try {
    return await new Promise<T>((resolvePromise, rejectPromise) => {
      timer = setTimeout(() => {
        rejectPromise(new FsProbeTimeoutError(`Filesystem probe timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      if (signal) {
        onAbort = () => rejectPromise(createAbortError());
        signal.addEventListener('abort', onAbort, { once: true });
      }
      promise.then(resolvePromise, rejectPromise);
    });
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    if (signal && onAbort) signal.removeEventListener('abort', onAbort);
  }
}

function resolveCanonicalPath(p: string): string {
  const abs = resolve(p);
  try {
    return realpathSync(abs);
  } catch {
    return abs;
  }
}

async function resolveCanonicalPathAsync(
  p: string,
  timeoutMs: number,
  fsOps: InboxPathFsOps,
  signal?: AbortSignal
): Promise<string> {
  const abs = resolve(p);
  try {
    return await withFsProbeTimeout(fsOps.realpath(abs), timeoutMs, signal);
  } catch (err) {
    if (isAbortError(err)) throw err;
    return abs;
  }
}

function pathIsSameOrInsideCaseInsensitive(child: string, parent: string): boolean {
  const c = child.toLowerCase();
  const p = parent.toLowerCase();
  return c === p || c.startsWith(p + sep);
}

function validateInboxPathOverlaps(
  normalizedPath: string,
  inboxResolved: string,
  resolvedSystemDirs: Array<{ raw: string; resolved: string }>,
  resolvedProtectedDirs: Array<{ raw: string; resolved: string }>,
  resolvedLibraryFolders: Array<{ raw: string; resolved: string }>
): InboxPathValidation {
  // Reject filesystem root (e.g. "/" or "C:\")
  if (inboxResolved === resolve(inboxResolved, '..')) {
    return {
      valid: false,
      normalizedPath,
      exists: true,
      error: 'Inbox folder cannot be the filesystem root directory',
    };
  }

  // Reject sensitive OS / application directories (exact match or nested inside)
  for (const { raw: sysDir, resolved: sysResolved } of resolvedSystemDirs) {
    if (pathIsSameOrInsideCaseInsensitive(inboxResolved, sysResolved)) {
      return {
        valid: false,
        normalizedPath,
        exists: true,
        error: `Inbox folder cannot be inside system directory "${sysDir}"`,
      };
    }
  }

  // Reject server data/covers/backups directories (exact, inside, or containing them)
  for (const { raw: dir, resolved: protectedResolved } of resolvedProtectedDirs) {
    if (
      pathIsSameOrInsideCaseInsensitive(inboxResolved, protectedResolved) ||
      pathIsSameOrInsideCaseInsensitive(protectedResolved, inboxResolved)
    ) {
      return {
        valid: false,
        normalizedPath,
        exists: true,
        error: `Inbox folder cannot overlap with server data directory "${dir}"`,
      };
    }
  }

  for (const { raw: fullPath, resolved: libResolved } of resolvedLibraryFolders) {
    if (inboxResolved.toLowerCase() === libResolved.toLowerCase()) {
      return {
        valid: false,
        normalizedPath,
        exists: true,
        error: `Inbox folder cannot be the same as library folder "${fullPath}"`,
      };
    }
    if (pathIsSameOrInsideCaseInsensitive(inboxResolved, libResolved)) {
      return {
        valid: false,
        normalizedPath,
        exists: true,
        error: `Inbox folder cannot be inside library folder "${fullPath}"`,
      };
    }
    if (pathIsSameOrInsideCaseInsensitive(libResolved, inboxResolved)) {
      return {
        valid: false,
        normalizedPath,
        exists: true,
        error: `Inbox folder cannot contain library folder "${fullPath}"`,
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

export function validateInboxPath(
  db: AppDatabase,
  rawPath: string | null | undefined,
  protectedDirs?: string[]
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

  const inboxResolved = resolveCanonicalPath(normalizedPath);
  const effectiveProtected = (
    protectedDirs && protectedDirs.length > 0
      ? protectedDirs
      : [process.env.DATA_DIR?.trim() || '/data']
  ).filter((d): d is string => Boolean(d?.trim()));
  const allFolders = db.select().from(libraryFolders).all();

  return validateInboxPathOverlaps(
    normalizedPath,
    inboxResolved,
    FORBIDDEN_SYSTEM_INBOX_DIRS.map((raw) => ({ raw, resolved: resolveCanonicalPath(raw) })),
    effectiveProtected.map((raw) => ({ raw, resolved: resolveCanonicalPath(raw) })),
    allFolders.map((f) => ({ raw: f.fullPath, resolved: resolveCanonicalPath(f.fullPath) }))
  );
}

const INBOX_PATH_VALIDATION_TTL_MS = 10_000;
const inboxPathValidationCacheByDb = new WeakMap<
  AppDatabase,
  Map<string, { expiresAt: number; result: InboxPathValidation }>
>();
const resolvedForbiddenSystemInboxDirs = FORBIDDEN_SYSTEM_INBOX_DIRS.map((raw) => ({
  raw,
  resolved: resolveCanonicalPath(raw),
}));

export function invalidateInboxPathValidationCache(db?: AppDatabase): void {
  if (db) {
    inboxPathValidationCacheByDb.delete(db);
  }
}

export async function validateInboxPathAsync(
  db: AppDatabase,
  rawPath: string | null | undefined,
  protectedDirs?: string[],
  options?: {
    timeoutMs?: number;
    signal?: AbortSignal;
    fsOps?: InboxPathFsOps;
    bypassCache?: boolean;
  }
): Promise<InboxPathValidation> {
  if (!rawPath?.trim()) {
    return {
      valid: false,
      normalizedPath: null,
      exists: false,
      error: 'Inbox folder path is not configured',
    };
  }

  const timeoutMs = options?.timeoutMs ?? DEFAULT_INBOX_FS_PROBE_TIMEOUT_MS;
  const fsOps = options?.fsOps ?? DEFAULT_INBOX_PATH_FS_OPS;
  const signal = options?.signal;
  const normalizedPath = normalizeFolderPath(rawPath);
  const effectiveProtected = (
    protectedDirs && protectedDirs.length > 0
      ? protectedDirs
      : [process.env.DATA_DIR?.trim() || '/data']
  ).filter((d): d is string => Boolean(d?.trim()));

  const useCache = !options?.fsOps && !options?.bypassCache;
  const cacheKey = `${normalizedPath}\0${effectiveProtected.join('\0')}`;
  if (useCache) {
    const dbCache = inboxPathValidationCacheByDb.get(db);
    const hit = dbCache?.get(cacheKey);
    if (hit && hit.expiresAt > Date.now()) {
      return hit.result;
    }
  }

  try {
    const st = await withFsProbeTimeout(fsOps.stat(normalizedPath), timeoutMs, signal);
    if (!st.isDirectory()) {
      return {
        valid: false,
        normalizedPath,
        exists: true,
        error: `Inbox path is not a directory: ${normalizedPath}`,
      };
    }
  } catch (err) {
    if (isAbortError(err)) throw err;
    if (err instanceof FsProbeTimeoutError) {
      return {
        valid: false,
        normalizedPath,
        exists: false,
        error: `Unable to access inbox directory (timed out): ${normalizedPath}`,
      };
    }
    const code = (err as NodeJS.ErrnoException | null)?.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return {
        valid: false,
        normalizedPath,
        exists: false,
        error: `Inbox directory does not exist: ${normalizedPath}`,
      };
    }
    return {
      valid: false,
      normalizedPath,
      exists: false,
      error: `Unable to access inbox directory: ${normalizedPath}`,
    };
  }

  const inboxResolved = await resolveCanonicalPathAsync(normalizedPath, timeoutMs, fsOps, signal);
  const allFolders = db.select().from(libraryFolders).all();

  const [resolvedSystemDirs, resolvedProtectedDirs, resolvedLibraryFolders] = await Promise.all([
    options?.fsOps
      ? Promise.all(
          FORBIDDEN_SYSTEM_INBOX_DIRS.map(async (raw) => ({
            raw,
            resolved: await resolveCanonicalPathAsync(raw, timeoutMs, fsOps, signal),
          }))
        )
      : Promise.resolve(resolvedForbiddenSystemInboxDirs),
    Promise.all(
      effectiveProtected.map(async (raw) => ({
        raw,
        resolved: await resolveCanonicalPathAsync(raw, timeoutMs, fsOps, signal),
      }))
    ),
    Promise.all(
      allFolders.map(async (f) => ({
        raw: f.fullPath,
        resolved: await resolveCanonicalPathAsync(f.fullPath, timeoutMs, fsOps, signal),
      }))
    ),
  ]);

  const result = validateInboxPathOverlaps(
    normalizedPath,
    inboxResolved,
    resolvedSystemDirs,
    resolvedProtectedDirs,
    resolvedLibraryFolders
  );

  if (useCache) {
    let dbCache = inboxPathValidationCacheByDb.get(db);
    if (!dbCache) {
      dbCache = new Map();
      inboxPathValidationCacheByDb.set(db, dbCache);
    }
    dbCache.set(cacheKey, { expiresAt: Date.now() + INBOX_PATH_VALIDATION_TTL_MS, result });
  }

  return result;
}

function getRawFallbackTitle(bookRelPath: string): string {
  const base = basename(bookRelPath);
  if (isEbookFilename(base)) {
    return stripEbookExtension(base) || 'Untitled';
  }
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
  const isFileBook = isStandaloneBookFileRelativePath(group.bookRelPath);
  if (isFileBook) {
    const sidecarPath = resolveSidecarMetadataPath(inboxPath, group.bookRelPath);
    return sidecarPath ? readSidecarMetadataAsync(sidecarPath) : null;
  }

  const defaultSidecar = join(inboxPath, group.bookRelPath, 'metadata.json');
  const folderSidecar =
    group.sidecarPathByLower?.get(resolve(defaultSidecar).toLowerCase()) ?? defaultSidecar;
  return readSidecarMetadataAsync(folderSidecar);
}

export function buildInitialGroupMetadata(
  group: BookGroup,
  probes: ProbeResult[],
  sidecar: SidecarMetadata | null,
  epubMeta: EpubParsedMetadata | null = null
) {
  const firstProbe: ProbeResult | undefined =
    probes[0] ??
    (epubMeta
      ? {
          durationSec: 0,
          codec: null,
          bitrate: null,
          sampleRate: null,
          channels: null,
          title: epubMeta.title,
          album: epubMeta.title,
          subtitle: epubMeta.subtitle,
          artist: epubMeta.authors.length > 0 ? epubMeta.authors.join(', ') : null,
          albumArtist: epubMeta.authors.length > 0 ? epubMeta.authors.join(', ') : null,
          narrator: null,
          series: epubMeta.series,
          seriesIndex: epubMeta.seriesIndex,
          seriesList: epubMeta.series
            ? [{ name: epubMeta.series, sequence: epubMeta.seriesIndex }]
            : [],
          publisher: epubMeta.publisher,
          description: epubMeta.description,
          publishedYear: epubMeta.publishedYear,
          publishedDate: epubMeta.publishedDate,
          genres: epubMeta.genres,
          tags: [],
          language: epubMeta.language,
          asin: epubMeta.asin,
          isbn: epubMeta.isbn,
          explicit: false,
          abridged: false,
          discNumber: null,
          trackNumber: null,
          hasEmbeddedCover: Boolean(epubMeta.coverZipPath),
          chapters: [],
          rawTags: {},
        }
      : undefined);
  const combined = combineProbeAndPathMetadata({
    probe: firstProbe,
    isMultiFile: group.files.length > 1,
    pathFallback: null,
    rawFallbackTitle: getRawFallbackTitle(group.bookRelPath),
    splitNames,
  });

  const authors = normalizeAuthorNames(
    sidecar?.authors && sidecar.authors.length > 0 ? sidecar.authors : combined.authors
  );
  const narrators =
    sidecar?.narrators && sidecar.narrators.length > 0 ? sidecar.narrators : combined.narrators;
  const seriesList: SeriesEntryInput[] =
    sidecar?.seriesList && sidecar.seriesList.length > 0 ? sidecar.seriesList : combined.seriesList;

  return {
    title: sidecar?.title ?? combined.title,
    subtitle: sidecar?.subtitle ?? firstProbe?.subtitle ?? null,
    authors,
    narrators,
    series: seriesList[0]?.name ?? null,
    seriesIndex: seriesList.length > 0 ? (seriesList[0]?.sequence ?? null) : combined.seriesIndex,
    publishedYear: sidecar?.publishedYear ?? combined.publishedYear,
    publishedDate: sidecar?.publishedDate ?? firstProbe?.publishedDate ?? null,
    publisher: sidecar?.publisher ?? combined.publisher,
    description: sidecar?.description ?? firstProbe?.description ?? null,
    genres: sidecar?.genres ?? firstProbe?.genres ?? [],
    tags: sidecar?.tags ?? firstProbe?.tags ?? [],
    language: sidecar?.language ?? firstProbe?.language ?? null,
    asin: sidecar?.asin ?? combined.asin,
    isbn: sidecar?.isbn ?? firstProbe?.isbn ?? null,
    explicit: sidecar?.explicit ?? firstProbe?.explicit ?? false,
    abridged: sidecar?.abridged ?? combined.abridged,
    dramatized: sidecar?.dramatized ?? false,
    matchedSource: sidecar?.matchedSource ?? null,
    matchedSourceUrl: sidecar?.matchedSourceUrl ?? null,
    matchedMethod: sidecar?.matchedMethod ?? null,
    matchedAt: sidecar?.matchedAt ?? null,
    audioTranscript: sidecar?.audioTranscript ?? null,
  };
}

export function resolveAutoMatchCoverUrl(
  match: Pick<AudibleBookMatch, 'source' | 'coverUrl'>,
  hasLocalCover: boolean
): string | null {
  if (!match.coverUrl) return null;
  // Google Books returns print covers or "image not available" placeholders;
  // preserve the audiobook's own embedded/local cover when present.
  if (match.source === 'google_books' && hasLocalCover) return null;
  return match.coverUrl;
}

export async function runAutoQuickMatchForStagedBook(params: {
  input: QuickMatchBookInput;
  region: AudibleRegion;
  fetchFn: FetchLike;
  signal?: AbortSignal;
  isbn?: string | null;
  mediaType?: 'audiobook' | 'ebook';
  googleBooksApiKey?: string;
  hardcoverToken?: string;
  autoMatchSettings?: AutoMatchSettings;
  audibleRateLimitGate?: AudibleRateLimitGate;
  maxAudibleRateLimitRetries?: number;
  onAudibleRateLimitWait?: (info: AudibleRateLimitWaitInfo) => void;
  onStatus?: (detail: string) => void;
}): Promise<{
  match: AudibleBookMatch | null;
  confidence: number | null;
  breakdown: string | null;
}> {
  return runAutoMatchForBook({
    ...params,
    abortMessage: 'Inbox scan cancelled',
    provider: 'auto',
    autoMatchSettings: params.autoMatchSettings ?? DEFAULT_AUTO_MATCH_SETTINGS,
  });
}

/**
 * Lists normalized relative paths of audiobooks currently waiting in the inbox
 * folder using lightweight filesystem grouping (no ffprobe or Audible lookups).
 */
const INBOX_LISTING_CACHE_TTL_MS = 5_000;
const INBOX_SCAN_CACHE_KEY = 'inbox_scan_cache';

export interface InboxSplitFolderEntry {
  trackRelPaths: string[];
  fingerprint: string;
}

export interface PersistedInboxScanCache {
  version: 1;
  scannedAt: string;
  inboxPath: string;
  region: AudibleRegion;
  autoQuickMatch: boolean;
  excludeTranslators: boolean;
  items: InboxStagedItem[];
  fingerprints: Record<string, string>;
  splitFolders?: Record<string, InboxSplitFolderEntry>;
}

const inboxListingCache = new Map<string, { expiresAt: number; result: InboxBookPathListResult }>();
const inboxListingInFlight = new Map<string, Promise<InboxBookPathListResult>>();

export function invalidateInboxListingCache(inboxPath?: string): void {
  if (inboxPath) {
    inboxListingCache.delete(inboxPath);
    inboxListingInFlight.delete(inboxPath);
    return;
  }
  inboxListingCache.clear();
  inboxListingInFlight.clear();
}

const PERSISTED_INBOX_CACHE_FLUSH_DELAY_MS = 1_500;
const persistedInboxScanCacheMem = new WeakMap<AppDatabase, PersistedInboxScanCache | null>();
const persistedInboxScanFlushTimers = new Map<
  AppDatabase,
  { timer: ReturnType<typeof setTimeout>; cache: PersistedInboxScanCache }
>();

function writePersistedInboxScanCacheNow(db: AppDatabase, cache: PersistedInboxScanCache): void {
  const valueJson = JSON.stringify(cache);
  db.insert(appSettings)
    .values({
      key: INBOX_SCAN_CACHE_KEY,
      valueJson,
      updatedAt: new Date().toISOString(),
    })
    .onConflictDoUpdate({
      target: appSettings.key,
      set: {
        valueJson,
        updatedAt: new Date().toISOString(),
      },
    })
    .run();
}

export function flushPersistedInboxScanCache(db?: AppDatabase): void {
  if (db) {
    const pending = persistedInboxScanFlushTimers.get(db);
    if (!pending) return;
    clearTimeout(pending.timer);
    persistedInboxScanFlushTimers.delete(db);
    writePersistedInboxScanCacheNow(db, pending.cache);
    return;
  }
  for (const [targetDb, pending] of persistedInboxScanFlushTimers.entries()) {
    clearTimeout(pending.timer);
    persistedInboxScanFlushTimers.delete(targetDb);
    try {
      writePersistedInboxScanCacheNow(targetDb, pending.cache);
    } catch {
      // Ignore shutdown flush errors on closed DB handles
    }
  }
}

export function loadPersistedInboxScanCache(db: AppDatabase): PersistedInboxScanCache | null {
  if (persistedInboxScanCacheMem.has(db)) {
    return persistedInboxScanCacheMem.get(db) ?? null;
  }
  try {
    const row = db
      .select({ valueJson: appSettings.valueJson })
      .from(appSettings)
      .where(eq(appSettings.key, INBOX_SCAN_CACHE_KEY))
      .get();
    if (!row?.valueJson) return null;
    const parsed = JSON.parse(row.valueJson) as Partial<PersistedInboxScanCache>;
    if (
      parsed.version !== 1 ||
      typeof parsed.scannedAt !== 'string' ||
      typeof parsed.inboxPath !== 'string' ||
      !Array.isArray(parsed.items) ||
      !parsed.fingerprints ||
      typeof parsed.fingerprints !== 'object'
    ) {
      return null;
    }
    if (parsed.items.some((it) => it && it.mediaKind !== 'ebook' && Boolean(it.ebook))) {
      return null;
    }
    const cache = parsed as PersistedInboxScanCache;
    persistedInboxScanCacheMem.set(db, cache);
    return cache;
  } catch {
    return null;
  }
}

export function savePersistedInboxScanCache(db: AppDatabase, cache: PersistedInboxScanCache): void {
  const pending = persistedInboxScanFlushTimers.get(db);
  if (pending) {
    clearTimeout(pending.timer);
    persistedInboxScanFlushTimers.delete(db);
  }
  persistedInboxScanCacheMem.set(db, cache);
  writePersistedInboxScanCacheNow(db, cache);
}

export function updatePersistedInboxScanItems(db: AppDatabase, items: InboxStagedItem[]): void {
  const cached = loadPersistedInboxScanCache(db);
  if (!cached) return;
  const cachedPaths = new Set(cached.items.map((it) => normalizeRelPosix(it.sourceRelativePath)));
  const incomingPaths = new Set(items.map((it) => normalizeRelPosix(it.sourceRelativePath)));
  if (
    cachedPaths.size !== incomingPaths.size ||
    [...incomingPaths].some((p) => !cachedPaths.has(p))
  ) {
    return;
  }
  const nextCache: PersistedInboxScanCache = { ...cached, items };
  persistedInboxScanCacheMem.set(db, nextCache);
  const existing = persistedInboxScanFlushTimers.get(db);
  if (existing) {
    clearTimeout(existing.timer);
  }
  const timer = setTimeout(() => {
    persistedInboxScanFlushTimers.delete(db);
    try {
      writePersistedInboxScanCacheNow(db, nextCache);
    } catch {
      // Ignore flush errors if DB was closed (e.g. in tests or shutdown)
    }
  }, PERSISTED_INBOX_CACHE_FLUSH_DELAY_MS);
  timer.unref?.();
  persistedInboxScanFlushTimers.set(db, { timer, cache: nextCache });
}

export function prunePersistedInboxScanCache(db: AppDatabase, sourceRelativePaths: string[]): void {
  if (sourceRelativePaths.length === 0) return;
  const cached = loadPersistedInboxScanCache(db);
  if (!cached) return;
  const removed = new Set(sourceRelativePaths.map((p) => normalizeRelPosix(p).toLowerCase()));
  const remainingItems = cached.items.filter(
    (it) => !removed.has(normalizeRelPosix(it.sourceRelativePath).toLowerCase())
  );
  if (remainingItems.length === cached.items.length) return;
  const nextFingerprints: Record<string, string> = {};
  for (const [key, fp] of Object.entries(cached.fingerprints)) {
    if (!removed.has(normalizeRelPosix(key).toLowerCase())) {
      nextFingerprints[key] = fp;
    }
  }
  let nextSplitFolders: Record<string, InboxSplitFolderEntry> | undefined;
  if (cached.splitFolders) {
    nextSplitFolders = {};
    for (const [folderKey, entry] of Object.entries(cached.splitFolders)) {
      if (removed.has(normalizeRelPosix(folderKey).toLowerCase())) continue;
      const remainingTracks = entry.trackRelPaths.filter(
        (tp) => !removed.has(normalizeRelPosix(tp).toLowerCase())
      );
      if (remainingTracks.length > 0) {
        nextSplitFolders[folderKey] = { ...entry, trackRelPaths: remainingTracks };
      }
    }
  }
  savePersistedInboxScanCache(db, {
    ...cached,
    items: remainingItems,
    fingerprints: nextFingerprints,
    ...(nextSplitFolders ? { splitFolders: nextSplitFolders } : {}),
  });
}

async function computeBookGroupFingerprintAsync(
  group: BookGroup,
  inboxPath: string
): Promise<string> {
  const fileParts = [...group.files]
    .sort((a, b) => a.relPath.localeCompare(b.relPath))
    .map((f) => `${normalizeRelPosix(f.relPath)}:${f.sizeBytes}:${Math.trunc(f.mtimeMs)}`);
  const sortedEpubs = [...getGroupEpubPaths(group)].sort((a, b) => a.localeCompare(b));
  const epubParts = await Promise.all(
    sortedEpubs.map(async (absPath) => {
      try {
        const st = await statAsync(absPath);
        return `epub:${basename(absPath)}:${st.size}:${Math.trunc(st.mtimeMs)}`;
      } catch {
        return `epub:${basename(absPath)}:0:0`;
      }
    })
  );

  // Include sidecar metadata.json and local cover images in fingerprint so edits invalidate cache
  const extraPaths = new Set<string>();
  const sidecarMetaPath = resolveSidecarMetadataPath(inboxPath, group.bookRelPath);
  if (sidecarMetaPath) extraPaths.add(sidecarMetaPath);
  if (!isStandaloneBookFileRelativePath(group.bookRelPath)) {
    extraPaths.add(join(inboxPath, group.bookRelPath, 'metadata.json'));
  }
  if (group.coverSearchDirs.length === 0 && group.files.length === 1) {
    const file = group.files[0]!;
    const imgs = group.imagesByDir.get(file.dirRelPath) ?? [];
    const expectedStem = basename(file.filename, file.ext).toLowerCase();
    for (const imgPath of imgs) {
      if (basename(imgPath, extname(imgPath)).toLowerCase() === expectedStem) {
        extraPaths.add(imgPath);
      }
    }
  } else {
    for (const dir of group.coverSearchDirs) {
      for (const imgPath of group.imagesByDir.get(dir) ?? []) {
        extraPaths.add(imgPath);
      }
    }
  }
  for (const imgExt of SIDECAR_COVER_EXTENSIONS) {
    const sidecarCover = resolveSidecarCoverPath(inboxPath, group.bookRelPath, imgExt);
    if (sidecarCover) extraPaths.add(sidecarCover);
  }

  const sortedExtra = [...extraPaths].sort((a, b) => a.localeCompare(b));
  const extraParts = (
    await Promise.all(
      sortedExtra.map(async (absPath) => {
        try {
          const st = await statAsync(absPath);
          if (!st.isFile()) return null;
          return `extra:${basename(absPath)}:${st.size}:${Math.trunc(st.mtimeMs)}`;
        } catch {
          return null;
        }
      })
    )
  ).filter((p): p is string => p !== null);

  return [...fileParts, ...epubParts, ...extraParts].join('|');
}

export async function listInboxBookRelativePaths(
  deps: Pick<InboxDeps, 'config' | 'db'>,
  options: { signal?: AbortSignal; bypassCache?: boolean; validationTimeoutMs?: number } = {}
): Promise<InboxBookPathListResult> {
  const inboxConfig = getInboxConfig(deps.db, deps.config);
  if (!inboxConfig.inboxPath?.trim()) {
    return { inboxPath: null, configured: false, valid: false, bookPaths: [] };
  }

  const normalizedPath = normalizeFolderPath(inboxConfig.inboxPath);
  const now = Date.now();
  if (!options.bypassCache) {
    const cached = inboxListingCache.get(normalizedPath);
    if (cached && cached.expiresAt > now) {
      return cached.result;
    }
    const inFlight = inboxListingInFlight.get(normalizedPath);
    if (inFlight && !options.signal) {
      return inFlight;
    }
  }

  const runWalk = async (): Promise<InboxBookPathListResult> => {
    try {
      const validation = await validateInboxPathAsync(
        deps.db,
        inboxConfig.inboxPath,
        [deps.config.DATA_DIR, deps.config.coversDir, deps.config.backupsDir],
        {
          signal: options.signal,
          ...(options.validationTimeoutMs !== undefined
            ? { timeoutMs: options.validationTimeoutMs }
            : {}),
        }
      );
      if (!validation.valid || !validation.normalizedPath) {
        return {
          inboxPath: validation.normalizedPath,
          configured: true,
          valid: false,
          bookPaths: [],
        };
      }

      const validatedPath = validation.normalizedPath;
      const walk = await walkAudioFiles(
        validatedPath,
        'inbox',
        validatedPath,
        options.signal,
        deps.config.SCAN_CONCURRENCY,
        undefined,
        AUDIO_EXTENSIONS
      );
      const groups = groupFilesIntoBooks(
        walk.audioFiles,
        'inbox',
        validatedPath,
        walk.imagesByDir,
        walk.metadataDirs,
        walk.sidecarPathByLower,
        walk.cueFilesByDir,
        walk.epubsByDir,
        { separateEbooks: true }
      );
      const result: InboxBookPathListResult = {
        inboxPath: validatedPath,
        configured: true,
        valid: true,
        bookPaths: groups.map((g) => normalizeRelPosix(g.bookRelPath)),
      };
      inboxListingCache.set(normalizedPath, {
        expiresAt: Date.now() + INBOX_LISTING_CACHE_TTL_MS,
        result,
      });
      return result;
    } catch (err) {
      if (isAbortError(err)) throw err;
      return {
        inboxPath: normalizedPath,
        configured: true,
        valid: false,
        bookPaths: [],
      };
    } finally {
      inboxListingInFlight.delete(normalizedPath);
    }
  };

  const promise = runWalk();
  if (!options.signal) {
    inboxListingInFlight.set(normalizedPath, promise);
  }
  return promise;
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
    force?: boolean;
    skipMatched?: boolean;
    hardcoverToken?: string;
    signal?: AbortSignal;
    onProgress?: (update: InboxScanProgressUpdate) => void;
    onPartialResult?: (result: {
      scannedAt: string;
      inboxPath: string;
      items: InboxStagedItem[];
    }) => void;
  } = {}
): Promise<{
  scannedAt: string;
  inboxPath: string;
  items: InboxStagedItem[];
  splitFolders?: Record<string, InboxSplitFolderEntry>;
}> {
  const { config, db } = deps;
  const fetchFn = deps.fetchFn ?? fetch;
  const onProgress = options.onProgress;
  const onPartialResult = options.onPartialResult;
  const inboxConfig = getInboxConfig(db, config);
  const validation = await validateInboxPathAsync(
    db,
    inboxConfig.inboxPath,
    [config.DATA_DIR, config.coversDir, config.backupsDir],
    { signal: options.signal }
  );
  if (!validation.valid || !validation.normalizedPath) {
    throw new InboxValidationError(validation.error ?? 'Inbox path is not configured', 400);
  }

  const inboxPath = validation.normalizedPath;
  const region = options.region ?? inboxConfig.audibleRegion;
  const autoQuickMatch = options.autoQuickMatch ?? inboxConfig.autoQuickMatch;
  const excludeTranslators = inboxConfig.excludeTranslators;
  const force = options.force ?? false;
  const skipMatched = options.skipMatched ?? false;
  const googleBooksApiKey = getGoogleBooksApiKey(db, config).apiKey ?? undefined;
  const hardcoverToken = options.hardcoverToken;
  const autoMatchSettings = getAutoMatchSettings(db);
  const audioIdentifyConfig = getAudioIdentifyResolvedConfig(db, config);
  const audioIdentifyLimiter = createConcurrencyLimiter(2);
  let audioIdentifyConsecutiveFailures = 0;
  let audioIdentifyCircuitTripped = false;
  const MAX_AUDIO_IDENTIFY_CONSECUTIVE_FAILURES = 2;

  const persistedCache = !force || skipMatched ? loadPersistedInboxScanCache(db) : null;
  const sameInboxCache = persistedCache !== null && persistedCache.inboxPath === inboxPath;
  const canReuseCache =
    !force &&
    sameInboxCache &&
    persistedCache.region === region &&
    persistedCache.autoQuickMatch === autoQuickMatch &&
    persistedCache.excludeTranslators === excludeTranslators;
  const canReuseMatchedCache = skipMatched && sameInboxCache;
  const cachedItemsByPath = new Map<string, InboxStagedItem>();
  if (canReuseCache || canReuseMatchedCache) {
    for (const item of persistedCache.items) {
      cachedItemsByPath.set(normalizeRelPosix(item.sourceRelativePath), item);
    }
  }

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
    walk.cueFilesByDir,
    walk.epubsByDir,
    { separateEbooks: true }
  );

  // Refresh the short-TTL listing cache from the walk we just performed
  inboxListingCache.set(inboxPath, {
    expiresAt: Date.now() + INBOX_LISTING_CACHE_TTL_MS,
    result: {
      inboxPath,
      configured: true,
      valid: true,
      bookPaths: groups.map((g) => normalizeRelPosix(g.bookRelPath)),
    },
  });

  const nextFingerprints: Record<string, string> = {};
  const previewSnapshot = buildPreviewLibrarySnapshot(db);
  const lookupCtx = buildLibraryLookupContext(db, {
    allLibraries: previewSnapshot.allLibraries,
    foldersByLibraryId: previewSnapshot.foldersByLibId,
    relMap: previewSnapshot.relMap,
  });
  let cachedAudioIdentifyLibraryNames: AudioIdentifyLibraryNames | null = null;
  const probeLimiter = createConcurrencyLimiter(config.SCAN_CONCURRENCY);
  const audibleLimiter = createConcurrencyLimiter(4);
  const audibleRateLimitGate = createAudibleRateLimitGate();
  const partialInputsByPath = new Map<string, InboxPreviewInput>();
  let lastPartialEmitMs = 0;
  const canonicalEntityCache = loadCanonicalEntityCache(db);

  const emitPartialSnapshot = (forceEmit = false) => {
    if (!onPartialResult || partialInputsByPath.size === 0) return;
    const now = Date.now();
    if (!forceEmit && now - lastPartialEmitMs < 600) return;
    lastPartialEmitMs = now;
    const sorted = Array.from(partialInputsByPath.values()).sort((a, b) =>
      naturalCompare(a.sourceRelativePath, b.sourceRelativePath)
    );
    const canonicalizedPartial = canonicalizeInboxBatchEntities(db, sorted, canonicalEntityCache);
    const previewedPartial = previewInboxItems(deps, canonicalizedPartial, {
      snapshot: previewSnapshot,
      skipDiskConflictCheck: true,
    });
    onPartialResult({
      scannedAt: new Date().toISOString(),
      inboxPath,
      items: previewedPartial,
    });
  };

  const reusedItems: InboxPreviewInput[] = [];
  const groupsToScan: Array<{ group: BookGroup; relPath: string }> = [];
  const nextSplitFolders: Record<string, InboxSplitFolderEntry> = {};

  const fingerprintsList = await Promise.all(
    groups.map((group) =>
      probeLimiter.run(() => computeBookGroupFingerprintAsync(group, inboxPath), options.signal)
    )
  );

  for (let gi = 0; gi < groups.length; gi++) {
    const group = groups[gi]!;
    const relPath = normalizeRelPosix(group.bookRelPath);
    const fingerprint = fingerprintsList[gi]!;
    nextFingerprints[relPath] = fingerprint;

    // Preserve split-folder items across reloads and incremental/skipMatched rescans
    // when the underlying folder fingerprint has not changed on disk.
    const cachedSplit = persistedCache?.splitFolders?.[relPath];
    if ((canReuseCache || canReuseMatchedCache) && persistedCache && cachedSplit) {
      if (cachedSplit.fingerprint === fingerprint) {
        const splitItems = cachedSplit.trackRelPaths
          .map((tp) => cachedItemsByPath.get(normalizeRelPosix(tp)))
          .filter((it): it is InboxStagedItem => it !== undefined);
        const allFound =
          splitItems.length === cachedSplit.trackRelPaths.length && splitItems.length > 0;
        const allMatched = splitItems.every(
          (it) => it.matchStatus === 'matched' || it.matchStatus === 'manual'
        );
        if (allFound && (canReuseCache || (canReuseMatchedCache && allMatched))) {
          for (const si of splitItems) {
            reusedItems.push(si);
            partialInputsByPath.set(normalizeRelPosix(si.sourceRelativePath), si);
          }
          nextSplitFolders[relPath] = cachedSplit;
          continue;
        }
      }
    }

    if (
      (canReuseCache || canReuseMatchedCache) &&
      persistedCache &&
      persistedCache.fingerprints[relPath] === fingerprint
    ) {
      const cachedItem = cachedItemsByPath.get(relPath);
      const isAlreadyMatched =
        cachedItem?.matchStatus === 'matched' || cachedItem?.matchStatus === 'manual';
      if (cachedItem && (canReuseCache || (canReuseMatchedCache && isAlreadyMatched))) {
        reusedItems.push(cachedItem);
        partialInputsByPath.set(relPath, cachedItem);
        continue;
      }
    }

    groupsToScan.push({ group, relPath });
  }

  if (reusedItems.length > 0 && onPartialResult) {
    emitPartialSnapshot(true);
  }

  const workTotal = groupsToScan.length;
  const skippedSuffix = reusedItems.length > 0 ? ` (${reusedItems.length} skipped)` : '';

  if (workTotal === 0) {
    onProgress?.({
      stage: 'Computing destinations',
      totalBooks: groups.length,
      completedBooks: groups.length,
      currentTitle: null,
      percent: 95,
    });
  } else {
    onProgress?.({
      stage: `Probing audio files${skippedSuffix}`,
      totalBooks: workTotal,
      completedBooks: 0,
      currentTitle: null,
      percent: 10,
    });
  }

  let probedCount = 0;
  let matchedCount = 0;
  const activeQuickMatchById = new Map<string, { title: string; detail: string }>();
  const getPrimaryActiveQuickMatch = (): { title: string | null; detail: string | null } => {
    const firstEntry = activeQuickMatchById.values().next().value as
      | { title: string; detail: string }
      | undefined;
    if (!firstEntry) return { title: null, detail: null };
    const { title: activeTitle, detail: statusDetail } = firstEntry;
    const activeCount = activeQuickMatchById.size;
    const detail = activeCount > 1 ? `${statusDetail} (${activeCount} active)` : statusDetail;
    return { title: activeTitle, detail };
  };

  const rawScannedInputs: Array<InboxPreviewInput | null> = await Promise.all(
    groupsToScan.map(async ({ group, relPath }) => {
      if (options.signal?.aborted) {
        throw createAbortError('Inbox scan cancelled');
      }

      const rawProbedFiles = await Promise.all(
        group.files.map(async (file) => {
          const probe = await probeLimiter.run(
            () => probeAudioFileFast(file.absPath, options.signal).catch(() => null),
            options.signal
          );
          return { file, probe };
        })
      );

      // Filter out video or non-audio .mp4 files so only audio-only .mp4 audiobooks are staged
      const probedFiles = rawProbedFiles.filter(
        ({ file, probe }) => file.ext !== '.mp4' || (probe !== null && isAudioOnlyMedia(probe))
      );

      const groupEpubs = getGroupEpubPaths(group);
      const primaryEpubPath = groupEpubs[0] ?? null;
      const isEbookOnly = probedFiles.length === 0 && primaryEpubPath !== null;

      if (probedFiles.length === 0 && !isEbookOnly) {
        probedCount += 1;
        return null;
      }

      const epubMeta =
        isEbookOnly && primaryEpubPath
          ? await extractEpubMetadataFromFileAsync(primaryEpubPath)
          : null;
      let primaryEpubInfo: InboxPreviewInput['ebook'] = null;
      if (primaryEpubPath) {
        let epubSize = 0;
        try {
          epubSize = statSync(primaryEpubPath).size;
        } catch {
          epubSize = 0;
        }
        const epubRel = normalizeRelPosix(
          primaryEpubPath.startsWith(inboxPath)
            ? primaryEpubPath.slice(inboxPath.length).replace(/^[/\\]+/, '')
            : basename(primaryEpubPath)
        );
        primaryEpubInfo = {
          filename: basename(primaryEpubPath),
          sourceRelativePath: epubRel,
          targetFilename: basename(primaryEpubPath),
          sizeBytes: epubSize,
        };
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
      const localMeta = buildInitialGroupMetadata(group, probes, sidecar, epubMeta);

      probedCount += 1;
      if (autoQuickMatch) {
        if (matchedCount === 0) {
          if (probedCount === workTotal) {
            const active = getPrimaryActiveQuickMatch();
            onProgress?.({
              stage: `Quick Matching${skippedSuffix}`,
              totalBooks: workTotal,
              completedBooks: 0,
              currentTitle: active.title ?? localMeta.title,
              detail: active.detail,
              percent: 55,
            });
          } else {
            onProgress?.({
              stage: `Probing audio files${skippedSuffix}`,
              totalBooks: workTotal,
              completedBooks: probedCount,
              currentTitle: localMeta.title,
              detail: null,
              percent: Math.min(54, 10 + Math.round((probedCount / workTotal) * 44)),
            });
          }
        }
      } else {
        onProgress?.({
          stage: `Probing audio files${skippedSuffix}`,
          totalBooks: workTotal,
          completedBooks: probedCount,
          currentTitle: localMeta.title,
          percent: 10 + Math.round((probedCount / workTotal) * 80),
        });
      }

      const mediaKind: 'audiobook' | 'ebook' = isEbookOnly ? 'ebook' : 'audiobook';
      const sourceKind: 'folder' | 'file' = isStandaloneBookFileRelativePath(group.bookRelPath)
        ? 'file'
        : 'folder';

      const totalDurationSec = probedFiles.reduce((sum, p) => sum + (p.probe?.durationSec ?? 0), 0);
      const totalSizeBytes =
        probedFiles.reduce((sum, p) => sum + p.file.sizeBytes, 0) +
        (primaryEpubInfo?.sizeBytes ?? 0);
      const hasLocalCover =
        groupHasLocalCover(group, probes, inboxPath) || Boolean(epubMeta?.coverZipPath);

      let title = localMeta.title;
      let subtitle = localMeta.subtitle;
      let authors = excludeTranslators
        ? filterTranslatorAuthors(localMeta.authors)
        : localMeta.authors;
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
      let dramatized = localMeta.dramatized;
      const embeddedMetadata = {
        title: localMeta.title,
        subtitle: localMeta.subtitle,
        authors: [...authors],
        narrators: [...localMeta.narrators],
        series: localMeta.series,
        seriesIndex: localMeta.seriesIndex,
        publishedYear: localMeta.publishedYear,
        publishedDate: localMeta.publishedDate,
        publisher: localMeta.publisher,
        description: localMeta.description,
        genres: [...localMeta.genres],
        tags: [...localMeta.tags],
        language: localMeta.language,
        asin: localMeta.asin,
        isbn: localMeta.isbn,
        explicit: localMeta.explicit,
        abridged: localMeta.abridged,
        dramatized: localMeta.dramatized,
        hasSidecar: Boolean(sidecar),
      };
      const hasSidecarMatch = Boolean(
        localMeta.matchedSource || localMeta.matchedMethod || localMeta.matchedAt
      );
      const skipSidecarMatchedQuickMatch = skipMatched && hasSidecarMatch;
      let coverUrl: string | null = null;
      let matchStatus: InboxStagedItem['matchStatus'] = skipSidecarMatchedQuickMatch
        ? localMeta.matchedMethod === 'manual'
          ? 'manual'
          : 'matched'
        : 'unmatched';
      let matchConfidence: number | null = null;
      let matchBreakdown: string | null = null;
      let matchedSource: string | null = localMeta.matchedSource;
      let matchedSourceUrl: string | null = localMeta.matchedSourceUrl;
      let matchedMethod: MatchMethod | null = localMeta.matchedMethod;
      let matchedAt: string | null = localMeta.matchedAt;
      let audioTranscript: string | null = localMeta.audioTranscript;

      const itemId = generateId();
      const tracks = probedFiles.map(({ file, probe }) => ({
        filename: file.filename,
        sourceRelativePath: normalizeRelPosix(file.relPath),
        title: probe?.title ?? basename(file.filename, file.ext),
        discNumber: probe?.discNumber ?? null,
        trackNumber: probe?.trackNumber ?? null,
        durationSec: probe?.durationSec ?? 0,
        sizeBytes: file.sizeBytes,
      }));

      const folderAnomaly =
        sourceKind === 'folder'
          ? detectMultiBookFolderAnomaly(
              probedFiles.map(({ file, probe }) => ({
                filename: file.filename,
                durationSec: probe?.durationSec ?? 0,
                title: probe?.title ?? null,
                album: probe?.album ?? null,
                chapters: probe?.chapters ?? null,
              }))
            )
          : null;

      const buildPreviewInput = (): InboxPreviewInput => {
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
          id: itemId,
          sourceRelativePath: relPath,
          sourceKind,
          mediaKind,
          ebook: primaryEpubInfo,
          selected: false,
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
          dramatized,
          durationSec: totalDurationSec,
          sizeBytes: totalSizeBytes,
          hasLocalCover,
          coverUrl,
          matchStatus,
          matchConfidence,
          matchBreakdown,
          matchedSource,
          matchedSourceUrl,
          matchedMethod,
          matchedAt,
          audioTranscript,
          suggestedLibraryId: suggestion.libraryId,
          suggestedFolderId: suggestion.folderId,
          suggestionReason: suggestion.reason,
          suggestionMatchType: suggestion.matchType,
          targetLibraryId: suggestion.libraryId,
          targetFolderId: suggestion.folderId,
          manualTargetRelativePath: null,
          folderAnomaly,
          embeddedMetadata,
          tracks,
        };
      };

      if (onPartialResult) {
        partialInputsByPath.set(relPath, buildPreviewInput());
        emitPartialSnapshot(probedCount === workTotal);
      }

      if (autoQuickMatch && skipSidecarMatchedQuickMatch) {
        matchedCount += 1;
        const active = getPrimaryActiveQuickMatch();
        onProgress?.({
          stage: `Quick Matching${skippedSuffix}`,
          totalBooks: workTotal,
          completedBooks: matchedCount,
          currentTitle: active.title ?? title,
          detail: active.detail,
          percent: 55 + Math.round((matchedCount / workTotal) * 35),
        });
      } else if (autoQuickMatch) {
        const quickInput: QuickMatchBookInput = {
          title: localMeta.title,
          subtitle: localMeta.subtitle,
          author: localMeta.authors.join(', ') || null,
          authors: localMeta.authors,
          narrator: localMeta.narrators.join(', ') || null,
          narrators: localMeta.narrators,
          language: localMeta.language,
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
          const emitQuickMatchProgress = (stageOverride?: string) => {
            if (probedCount < workTotal && matchedCount === 0 && !stageOverride) return;
            const active = getPrimaryActiveQuickMatch();
            onProgress?.({
              stage: stageOverride ?? `Quick Matching${skippedSuffix}`,
              totalBooks: workTotal,
              completedBooks: matchedCount,
              currentTitle: active.title ?? localMeta.title,
              detail: active.detail,
              percent: 55 + Math.round((matchedCount / workTotal) * 35),
            });
          };

          activeQuickMatchById.set(relPath, {
            title: localMeta.title,
            detail: `Searching Audible (${region.toUpperCase()})`,
          });
          emitQuickMatchProgress();

          let res: Awaited<ReturnType<typeof runAutoQuickMatchForStagedBook>> | null = null;
          try {
            res = await runAutoQuickMatchForStagedBook({
              input: quickInput,
              region,
              fetchFn,
              signal: options.signal,
              isbn: localMeta.isbn,
              mediaType: mediaKind,
              googleBooksApiKey,
              hardcoverToken,
              autoMatchSettings,
              audibleRateLimitGate,
              onStatus: (statusDetail) => {
                activeQuickMatchById.set(relPath, {
                  title: localMeta.title,
                  detail: statusDetail,
                });
                emitQuickMatchProgress();
              },
              onAudibleRateLimitWait: ({ waitMs }) => {
                const waitSec = Math.max(1, Math.ceil(waitMs / 1000));
                activeQuickMatchById.set(relPath, {
                  title: localMeta.title,
                  detail: `Rate limited by Audible — waiting ${waitSec}s…`,
                });
                emitQuickMatchProgress(`Rate limited by Audible — waiting ${waitSec}s…`);
              },
            });
          } catch (err) {
            if (isAbortError(err) || options.signal?.aborted) {
              throw err;
            }
            // Non-fatal: fall back to local tags/path metadata when Quick Match lookup fails
          } finally {
            activeQuickMatchById.delete(relPath);
          }

          matchedCount += 1;
          const resolvedTitle = res?.match?.title || title;
          const active = getPrimaryActiveQuickMatch();
          onProgress?.({
            stage: `Quick Matching${skippedSuffix}`,
            totalBooks: workTotal,
            completedBooks: matchedCount,
            currentTitle: active.title ?? resolvedTitle,
            detail: active.detail,
            percent: 55 + Math.round((matchedCount / workTotal) * 35),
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
            if (m.authors.length > 0) {
              const normalizedMatchAuthors = normalizeAuthorNames(m.authors);
              authors = excludeTranslators
                ? filterTranslatorAuthors(normalizedMatchAuthors)
                : normalizedMatchAuthors;
            }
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
            dramatized = Boolean(m.dramatized);
            coverUrl = resolveAutoMatchCoverUrl(m, hasLocalCover);
            matchedSource =
              m.source === 'audible' || m.source === 'audnexus' ? `audible:${m.region}` : m.source;
            matchedSourceUrl = normalizeMatchSourceUrl(m.sourceUrl);
            matchedMethod = 'quick';
            matchedAt = new Date().toISOString();
            matchStatus =
              (quickRes.confidence ?? 0) >= autoMatchSettings.confidentMatchThreshold
                ? 'matched'
                : 'low_confidence';
          }
        }

        // Optional opt-in Audio Intro/Outro Identification fallback when enabled and the
        // book is unmatched, low-confidence, or still missing a narrator.
        const needsAudioFallback =
          audioIdentifyConfig.enabled &&
          audioIdentifyConfig.configured &&
          audioIdentifyConfig.autoFallbackInInbox &&
          (matchStatus === 'unmatched' ||
            matchStatus === 'low_confidence' ||
            narrators.length === 0);

        if (
          needsAudioFallback &&
          !audioIdentifyCircuitTripped &&
          probedFiles.length > 0 &&
          !options.signal?.aborted
        ) {
          try {
            const firstPath = probedFiles[0]!.file.absPath;
            const lastPath = probedFiles[probedFiles.length - 1]!.file.absPath;
            const identified = await audioIdentifyLimiter.run(async () => {
              activeQuickMatchById.set(relPath, {
                title: localMeta.title,
                detail: 'Transcribing audio intro…',
              });
              const active = getPrimaryActiveQuickMatch();
              onProgress?.({
                stage: `Quick Matching${skippedSuffix}`,
                totalBooks: workTotal,
                completedBooks: matchedCount,
                currentTitle: active.title ?? localMeta.title,
                detail: active.detail,
                percent: 55 + Math.round((matchedCount / workTotal) * 35),
              });
              try {
                cachedAudioIdentifyLibraryNames ??= loadAudioIdentifyLibraryNames(db);
                const hints = buildAudioIdentifyLibraryHints(cachedAudioIdentifyLibraryNames, {
                  title: localMeta.title,
                  authors: localMeta.authors,
                  narrators: localMeta.narrators,
                  series: localMeta.series,
                });
                return await identifyAudiobookFromAudio({
                  trackPaths: [firstPath, lastPath],
                  totalDurationSec: totalDurationSec > 0 ? totalDurationSec : null,
                  settings: audioIdentifyConfig,
                  hints,
                  fetchFn,
                  signal: options.signal,
                });
              } finally {
                activeQuickMatchById.delete(relPath);
              }
            }, options.signal);

            audioIdentifyConsecutiveFailures = 0;
            if (identified.transcript.trim().length > 0) {
              audioTranscript = identified.transcript.trim();
            }
            if (identified.narrators.length > 0 && narrators.length === 0) {
              narrators = identified.narrators;
            }
            if (identified.publisher && !publisher) publisher = identified.publisher;
            if (identified.publishedYear && !publishedYear)
              publishedYear = identified.publishedYear;
            if (identified.abridged !== null) abridged = identified.abridged;
            if (identified.dramatized !== null) dramatized = identified.dramatized;

            const enrichedTitle = identified.title ?? localMeta.title;
            const enrichedAuthors =
              identified.authors.length > 0 ? identified.authors : localMeta.authors;
            const enrichedNarrators =
              identified.narrators.length > 0 ? identified.narrators : narrators;

            if (matchStatus !== 'matched' && (identified.title || identified.authors.length > 0)) {
              const retryRes = await audibleLimiter.run(
                () =>
                  runAutoQuickMatchForStagedBook({
                    input: {
                      ...quickInput,
                      title:
                        identified.dramatized && !/dramatized|graphic\s*audio/i.test(enrichedTitle)
                          ? `${enrichedTitle} (GraphicAudio)`
                          : enrichedTitle,
                      subtitle: identified.subtitle ?? quickInput.subtitle,
                      author: enrichedAuthors.join(', ') || quickInput.author,
                      authors: enrichedAuthors,
                      narrator: enrichedNarrators.join(', ') || quickInput.narrator,
                      narrators: enrichedNarrators,
                      series: identified.series ?? quickInput.series,
                      seriesIndex: identified.seriesIndex ?? quickInput.seriesIndex,
                    },
                    region,
                    fetchFn,
                    signal: options.signal,
                    isbn: localMeta.isbn,
                    googleBooksApiKey,
                    hardcoverToken,
                    autoMatchSettings,
                    audibleRateLimitGate,
                  }),
                options.signal
              );

              if (retryRes.match && (retryRes.confidence ?? 0) >= (matchConfidence ?? 0)) {
                const m = retryRes.match;
                matchConfidence = retryRes.confidence;
                matchBreakdown = retryRes.breakdown
                  ? `${retryRes.breakdown} · Audio intro`
                  : 'Audio intro';
                title = m.title || enrichedTitle;
                subtitle = m.subtitle ?? subtitle;
                if (m.authors.length > 0) {
                  const normalizedMatchAuthors = normalizeAuthorNames(m.authors);
                  authors = excludeTranslators
                    ? filterTranslatorAuthors(normalizedMatchAuthors)
                    : normalizedMatchAuthors;
                }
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
                dramatized = Boolean(m.dramatized || identified.dramatized);
                coverUrl = resolveAutoMatchCoverUrl(m, hasLocalCover);
                matchedSource =
                  m.source === 'audible' || m.source === 'audnexus'
                    ? `audible:${m.region}`
                    : m.source;
                matchedSourceUrl = normalizeMatchSourceUrl(m.sourceUrl);
                matchedMethod = 'quick';
                matchedAt = new Date().toISOString();
                matchStatus =
                  (retryRes.confidence ?? 0) >= autoMatchSettings.confidentMatchThreshold
                    ? 'matched'
                    : 'low_confidence';
              } else if (matchStatus === 'unmatched') {
                if (identified.title) title = identified.title;
                if (identified.subtitle && !subtitle) subtitle = identified.subtitle;
                if (identified.authors.length > 0 && authors.length === 0) {
                  const normalizedIdentifiedAuthors = normalizeAuthorNames(identified.authors);
                  authors = excludeTranslators
                    ? filterTranslatorAuthors(normalizedIdentifiedAuthors)
                    : normalizedIdentifiedAuthors;
                }
                if (identified.series && !series) {
                  series = identified.series;
                  seriesIndex = identified.seriesIndex ?? seriesIndex;
                }
              }
            }
          } catch (err) {
            if (isAbortError(err) || options.signal?.aborted) throw err;
            audioIdentifyConsecutiveFailures++;
            if (
              audioIdentifyConsecutiveFailures >= MAX_AUDIO_IDENTIFY_CONSECUTIVE_FAILURES &&
              !audioIdentifyCircuitTripped
            ) {
              audioIdentifyCircuitTripped = true;
              console.warn(
                `[inbox-scan] Audio intro identification failed ${audioIdentifyConsecutiveFailures} consecutive times (${err instanceof Error ? err.message : String(err)}); skipping remaining audio fallback calls for this scan.`
              );
            }
          }
        }
      }

      const finalInput = buildPreviewInput();
      if (onPartialResult) {
        partialInputsByPath.set(relPath, finalInput);
        emitPartialSnapshot();
      }
      return finalInput;
    })
  );

  const stagedInputs: InboxPreviewInput[] = [
    ...reusedItems,
    ...rawScannedInputs.filter((item): item is InboxPreviewInput => item !== null),
  ];

  stagedInputs.sort((a, b) => naturalCompare(a.sourceRelativePath, b.sourceRelativePath));

  if (groups.length > 0) {
    onProgress?.({
      stage: 'Computing destinations',
      totalBooks: groups.length,
      completedBooks: groups.length,
      currentTitle: null,
      detail: null,
      percent: 95,
    });
  }

  const canonicalizedInputs = canonicalizeInboxBatchEntities(
    db,
    stagedInputs,
    canonicalEntityCache
  );
  const previewed = previewInboxItems(deps, canonicalizedInputs, { snapshot: previewSnapshot });
  const scannedAt = new Date().toISOString();

  savePersistedInboxScanCache(db, {
    version: 1,
    scannedAt,
    inboxPath,
    region,
    autoQuickMatch,
    excludeTranslators,
    items: previewed,
    fingerprints: nextFingerprints,
    ...(Object.keys(nextSplitFolders).length > 0 ? { splitFolders: nextSplitFolders } : {}),
  });

  return {
    scannedAt,
    inboxPath,
    items: previewed,
    ...(Object.keys(nextSplitFolders).length > 0 ? { splitFolders: nextSplitFolders } : {}),
  };
}
