import { existsSync, statSync } from 'node:fs';
import { realpath as realpathAsync, stat as statAsync } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { AppDatabase } from '../../db';
import { libraryFolders } from '../../db/schema';
import { createAbortError, isAbortError } from '../../lib/ffprobe';
import { pathIsSameOrInsideCaseInsensitive, resolveCanonicalPath } from '../../lib/path-safety';
import { normalizeFolderPath } from '../libraries';
import type { InboxPathValidation } from './types';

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

export interface InboxPathFsOps {
  stat: (p: string) => Promise<{ isDirectory(): boolean }>;
  realpath: (p: string) => Promise<string>;
}

const DEFAULT_INBOX_PATH_FS_OPS: InboxPathFsOps = {
  stat: (p) => statAsync(p),
  realpath: (p) => realpathAsync(p),
};

export class FsProbeTimeoutError extends Error {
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

function validateInboxPathOverlaps(
  normalizedPath: string,
  inboxResolved: string,
  resolvedSystemDirs: Array<{ raw: string; resolved: string }>,
  resolvedProtectedDirs: Array<{ raw: string; resolved: string }>,
  resolvedLibraryFolders: Array<{ raw: string; resolved: string }>
): InboxPathValidation {
  if (inboxResolved === resolve(inboxResolved, '..')) {
    return {
      valid: false,
      normalizedPath,
      exists: true,
      error: 'Inbox folder cannot be the filesystem root directory',
    };
  }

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
