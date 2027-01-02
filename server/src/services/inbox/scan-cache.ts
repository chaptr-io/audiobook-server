import { stat as statAsync } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { eq } from 'drizzle-orm';
import type { AppDatabase } from '../../db';
import { appSettings } from '../../db/schema';
import { getInboxConfig } from '../../lib/app-settings';
import type { AudibleRegion } from '../../lib/audible';
import { isAbortError } from '../../lib/ffprobe';
import { normalizeRelPosix } from '../../lib/path-safety';
import { isStandaloneBookFileRelativePath } from '../../lib/series-folder';
import {
  resolveSidecarCoverPath,
  resolveSidecarMetadataPath,
  SIDECAR_COVER_EXTENSIONS,
} from '../../lib/sidecar';
import { normalizeFolderPath } from '../libraries';
import { type BookGroup, groupFilesIntoBooks, walkAudioFiles } from '../scanner';
import { getGroupEpubPaths } from '../scanner/metadata-resolver';
import { validateInboxPathAsync } from './path-validation';
import {
  AUDIO_EXTENSIONS,
  type InboxBookPathListResult,
  type InboxCountResult,
  type InboxDeps,
  type InboxStagedItem,
} from './types';

export const INBOX_LISTING_CACHE_TTL_MS = 5_000;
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

export function setInboxListingCache(inboxPath: string, result: InboxBookPathListResult): void {
  inboxListingCache.set(inboxPath, {
    expiresAt: Date.now() + INBOX_LISTING_CACHE_TTL_MS,
    result,
  });
}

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

export async function computeBookGroupFingerprintAsync(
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
      setInboxListingCache(normalizedPath, result);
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
