import type { Database } from 'bun:sqlite';
import { realpathSync, rmSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import type { AppConfig } from '../config';
import type { AppDatabase } from '../db';
import {
  type Book,
  books,
  type Library,
  type LibraryFolder,
  libraries,
  libraryFolders,
  type Track,
} from '../db/schema';
import { getDefaultOrganizationConfig, getScanUsePathFallback } from '../lib/app-settings';
import { invalidateCoverThumbnail } from '../lib/cover-thumbs';
import { generateId } from '../lib/crypto';
import {
  type LibraryOrganizationConfig,
  parseLibraryOrganizationConfig,
} from '../lib/organizer-template';
import { resolveCoverPath } from '../lib/path-safety';
import { archiveBooksUserData } from './progress-archive';
import { cleanupOrphanedEntities } from './relations';

export const LIBRARY_ICONS = [
  'headphones',
  'book',
  'book-open',
  'library',
  'rocket',
  'zap',
  'radio',
  'sparkles',
  'sword',
  'ghost',
  'globe',
  'compass',
  'flame',
  'heart',
  'skull',
  'crown',
  'music',
  'mic',
  'folder',
  'star',
  'wand',
  'brain',
  'shield',
  'scroll',
] as const;

export interface LibraryFolderDTO {
  id: string;
  fullPath: string;
  clientPath: string | null;
  createdAt: string;
}

export interface LibraryListOptions {
  includeClientPaths?: boolean;
  includeFullPaths?: boolean;
  allowedLibraryIds?: string[] | null;
  excludeExplicit?: boolean;
}

export interface LibrarySummaryDTO {
  id: string;
  name: string;
  icon: string;
  usePathFallback: boolean;
  organization: LibraryOrganizationConfig;
  hasCustomOrganization: boolean;
  displayOrder: number;
  bookCount: number;
  isScanning: boolean;
  folders: LibraryFolderDTO[];
  createdAt: string;
  updatedAt: string;
}

export function normalizeFolderPath(rawPath: string): string {
  const trimmed = rawPath.trim();
  const resolved = resolve(trimmed);
  if (resolved.length > 1) {
    return resolved.replace(/\/+$/, '');
  }
  return resolved;
}

const FORBIDDEN_SYSTEM_LIBRARY_DIRS = [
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

function resolveCanonicalPath(p: string): string {
  const abs = resolve(p);
  try {
    return realpathSync(abs);
  } catch {
    return abs;
  }
}

function pathIsSameOrInsideCaseInsensitive(child: string, parent: string): boolean {
  const c = child.toLowerCase();
  const p = parent.toLowerCase();
  const prefix = p.endsWith(sep) ? p : p + sep;
  return c === p || c.startsWith(prefix);
}

/**
 * Validates that a library folder path (after symlink resolution) is not the
 * filesystem root, a sensitive OS/application directory, or overlapping with
 * protected server data directories (DATA_DIR, coversDir, etc.).
 */
export function validateLibraryFolderSafety(
  dirPath: string,
  protectedDirs: readonly string[]
): string | null {
  const canon = resolveCanonicalPath(dirPath);
  if (canon === resolve(canon, '..')) {
    return 'Library folder cannot be the filesystem root directory';
  }
  for (const sysDir of FORBIDDEN_SYSTEM_LIBRARY_DIRS) {
    const sysResolved = resolveCanonicalPath(sysDir);
    if (
      pathIsSameOrInsideCaseInsensitive(canon, sysResolved) ||
      pathIsSameOrInsideCaseInsensitive(sysResolved, canon)
    ) {
      return `Library folder cannot overlap with system directory "${sysDir}"`;
    }
  }
  for (const rawProtected of protectedDirs) {
    const trimmed = rawProtected.trim();
    if (!trimmed) continue;
    const protectedResolved = resolveCanonicalPath(trimmed);
    if (
      pathIsSameOrInsideCaseInsensitive(canon, protectedResolved) ||
      pathIsSameOrInsideCaseInsensitive(protectedResolved, canon)
    ) {
      return `Library folder cannot overlap with server data directory "${trimmed}"`;
    }
  }
  return null;
}

/**
 * Validates that candidate library folders do not overlap (equal, ancestor, or
 * descendant after symlink resolution) with each other or with existing folders
 * belonging to other libraries.
 */
export function validateLibraryFolderOverlaps(
  candidatePaths: ReadonlyArray<string>,
  existingFolders: ReadonlyArray<{ libraryId: string; fullPath: string }>,
  excludeLibraryId?: string
): string | null {
  const resolvedCandidates = candidatePaths.map((raw) => ({
    raw,
    resolved: resolveCanonicalPath(raw),
  }));

  for (let i = 0; i < resolvedCandidates.length; i++) {
    const a = resolvedCandidates[i]!;
    for (let j = i + 1; j < resolvedCandidates.length; j++) {
      const b = resolvedCandidates[j]!;
      if (a.resolved.toLowerCase() === b.resolved.toLowerCase()) {
        return `Duplicate library folder path: "${b.raw}" resolves to the same directory as "${a.raw}"`;
      }
      if (
        pathIsSameOrInsideCaseInsensitive(a.resolved, b.resolved) ||
        pathIsSameOrInsideCaseInsensitive(b.resolved, a.resolved)
      ) {
        return `Library folders cannot overlap: "${a.raw}" and "${b.raw}" are nested`;
      }
    }
  }

  for (const existing of existingFolders) {
    if (excludeLibraryId && existing.libraryId === excludeLibraryId) continue;
    const existingResolved = resolveCanonicalPath(existing.fullPath);
    for (const candidate of resolvedCandidates) {
      if (candidate.resolved.toLowerCase() === existingResolved.toLowerCase()) {
        return `Library folder "${candidate.raw}" is already used by another library`;
      }
      if (pathIsSameOrInsideCaseInsensitive(candidate.resolved, existingResolved)) {
        return `Library folder "${candidate.raw}" cannot be inside existing library folder "${existing.fullPath}"`;
      }
      if (pathIsSameOrInsideCaseInsensitive(existingResolved, candidate.resolved)) {
        return `Library folder "${candidate.raw}" cannot contain existing library folder "${existing.fullPath}"`;
      }
    }
  }

  return null;
}

/**
 * Validates and normalizes an optional client-side folder path (Windows drive,
 * UNC share, WSL path, or POSIX path). Does NOT check server disk existence.
 */
export function normalizeClientPath(rawPath: string | null | undefined): {
  value: string | null;
  error: string | null;
} {
  if (rawPath === null || rawPath === undefined) {
    return { value: null, error: null };
  }
  const trimmed = rawPath.trim();
  if (!trimmed) {
    return { value: null, error: null };
  }
  if (/[\x00-\x1f\x7f]/.test(trimmed)) {
    return { value: null, error: 'Client folder path contains invalid control characters' };
  }
  if (trimmed.includes('"')) {
    return { value: null, error: 'Client folder path cannot contain double quotes' };
  }

  // UNC path (\\server\share... or //server/share...)
  if (trimmed.startsWith('\\\\') || trimmed.startsWith('//')) {
    const rest = trimmed
      .slice(2)
      .replace(/[\\/]+/g, '\\')
      .replace(/^\\+/, '')
      .replace(/\\+$/, '');
    const parts = rest.split('\\').filter(Boolean);
    if (parts.length < 2) {
      return {
        value: null,
        error: 'UNC client path must include both host and share (e.g. \\\\NAS\\Audiobooks)',
      };
    }
    return { value: `\\\\${parts.join('\\')}`, error: null };
  }

  // Windows drive letter path (Z:\..., Z:/..., or Z:)
  if (/^[A-Za-z]:/.test(trimmed)) {
    const drive = trimmed[0]!.toUpperCase();
    const afterDrive = trimmed
      .slice(2)
      .replace(/[\\/]+/g, '\\')
      .replace(/^\\+/, '')
      .replace(/\\+$/, '');
    if (!afterDrive) {
      return { value: `${drive}:\\`, error: null };
    }
    return { value: `${drive}:\\${afterDrive}`, error: null };
  }

  // Windows-style relative/other path containing backslashes
  if (trimmed.includes('\\')) {
    const collapsed = trimmed.replace(/[\\/]+/g, '\\').replace(/\\+$/, '');
    return { value: collapsed || null, error: null };
  }

  // POSIX path (/Volumes/Audiobooks, /mnt/audiobooks, etc.)
  const collapsedPosix = trimmed.replace(/\/+/g, '/');
  if (collapsedPosix === '/') {
    return { value: '/', error: null };
  }
  return { value: collapsedPosix.replace(/\/+$/, ''), error: null };
}

/**
 * Ensures at least one default library exists on fresh startup (pointing to AUDIOBOOKS_DIR)
 * and backfills any pre-migration books/tracks that have NULL library_id/folder_id.
 */
export function ensureDefaultLibrary(
  db: AppDatabase,
  sqlite: Database,
  audiobooksDir: string
): { library: Library; folder: LibraryFolder } {
  const nowIso = new Date().toISOString();
  const defaultPath = normalizeFolderPath(audiobooksDir);

  const allLibs = db
    .select()
    .from(libraries)
    .orderBy(asc(libraries.displayOrder), asc(libraries.createdAt))
    .all();

  let defaultLib = allLibs[0];
  let defaultFolder: LibraryFolder | undefined;

  if (!defaultLib) {
    const libId = generateId();
    const folderId = generateId();
    const tx = sqlite.transaction(() => {
      db.insert(libraries)
        .values({
          id: libId,
          name: 'Audiobooks',
          icon: 'headphones',
          displayOrder: 0,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .run();

      db.insert(libraryFolders)
        .values({
          id: folderId,
          libraryId: libId,
          fullPath: defaultPath,
          createdAt: nowIso,
        })
        .run();
    });
    tx();

    defaultLib = db.select().from(libraries).where(eq(libraries.id, libId)).get()!;
    defaultFolder = db.select().from(libraryFolders).where(eq(libraryFolders.id, folderId)).get()!;
  } else {
    const libFolders = db
      .select()
      .from(libraryFolders)
      .where(eq(libraryFolders.libraryId, defaultLib.id))
      .orderBy(asc(libraryFolders.createdAt))
      .all();

    defaultFolder = libFolders[0];
    if (!defaultFolder) {
      const folderId = generateId();
      db.insert(libraryFolders)
        .values({
          id: folderId,
          libraryId: defaultLib.id,
          fullPath: defaultPath,
          createdAt: nowIso,
        })
        .run();
      defaultFolder = db
        .select()
        .from(libraryFolders)
        .where(eq(libraryFolders.id, folderId))
        .get()!;
    }
  }

  // Backfill any pre-migration books or tracks missing library_id / folder_id
  const orphanBooks = db.select({ id: books.id }).from(books).where(isNull(books.libraryId)).all();

  const orphanFolderBooks = db
    .select({ id: books.id })
    .from(books)
    .where(isNull(books.folderId))
    .all();

  if (orphanBooks.length > 0 || orphanFolderBooks.length > 0) {
    const tx = sqlite.transaction(() => {
      db.update(books).set({ libraryId: defaultLib!.id }).where(isNull(books.libraryId)).run();
      db.update(books)
        .set({ folderId: defaultFolder!.id })
        .where(and(isNull(books.folderId), eq(books.libraryId, defaultLib!.id)))
        .run();
      // Backfill any remaining folderId IS NULL books in other libraries using a folder from their own library
      sqlite.exec(
        `UPDATE books
         SET folder_id = (
           SELECT lf.id FROM library_folders lf
           WHERE lf.library_id = books.library_id
           ORDER BY lf.created_at ASC
           LIMIT 1
         )
         WHERE folder_id IS NULL AND library_id IS NOT NULL`
      );
    });
    tx();
  }

  // Backfill tracks.folder_id from their parent book's folder_id
  sqlite.exec(
    `UPDATE tracks
     SET folder_id = (SELECT folder_id FROM books WHERE books.id = tracks.book_id)
     WHERE folder_id IS NULL;`
  );

  return { library: defaultLib, folder: defaultFolder };
}

export function loadLibraryFolderRootMap(db: AppDatabase): Map<string, string> {
  const rows = db
    .select({ id: libraryFolders.id, fullPath: libraryFolders.fullPath })
    .from(libraryFolders)
    .all();
  const map = new Map<string, string>();
  for (const row of rows) {
    if (row.fullPath) {
      map.set(row.id, row.fullPath);
    }
  }
  return map;
}

export function resolveBookRootDirFromMap(
  folderRootMap: ReadonlyMap<string, string>,
  config: AppConfig,
  book: Pick<Book, 'folderId'>
): string {
  if (book.folderId) {
    const fullPath = folderRootMap.get(book.folderId);
    if (fullPath) return fullPath;
  }
  return config.AUDIOBOOKS_DIR;
}

export function resolveTrackRootDirFromMap(
  folderRootMap: ReadonlyMap<string, string>,
  bookFolderIdByBookId: ReadonlyMap<string, string | null>,
  config: AppConfig,
  track: Pick<Track, 'folderId' | 'bookId'>
): string {
  if (track.folderId) {
    const fullPath = folderRootMap.get(track.folderId);
    if (fullPath) return fullPath;
  }
  const bookFolderId = bookFolderIdByBookId.get(track.bookId);
  if (bookFolderId) {
    const fullPath = folderRootMap.get(bookFolderId);
    if (fullPath) return fullPath;
  }
  return config.AUDIOBOOKS_DIR;
}

export function getBookRootDir(
  db: AppDatabase,
  config: AppConfig,
  book: Pick<Book, 'folderId'>
): string {
  if (book.folderId) {
    const folder = db
      .select({ fullPath: libraryFolders.fullPath })
      .from(libraryFolders)
      .where(eq(libraryFolders.id, book.folderId))
      .get();
    if (folder?.fullPath) {
      return folder.fullPath;
    }
  }
  return config.AUDIOBOOKS_DIR;
}

export function getTrackRootDir(
  db: AppDatabase,
  config: AppConfig,
  track: Pick<Track, 'folderId' | 'bookId'>
): string {
  if (track.folderId) {
    const folder = db
      .select({ fullPath: libraryFolders.fullPath })
      .from(libraryFolders)
      .where(eq(libraryFolders.id, track.folderId))
      .get();
    if (folder?.fullPath) {
      return folder.fullPath;
    }
  }

  const book = db
    .select({ folderId: books.folderId })
    .from(books)
    .where(eq(books.id, track.bookId))
    .get();
  if (book) {
    return getBookRootDir(db, config, book);
  }
  return config.AUDIOBOOKS_DIR;
}

export function listLibrariesWithStats(
  db: AppDatabase,
  runningLibraryIds: ReadonlySet<string> = new Set(),
  options: LibraryListOptions = {}
): LibrarySummaryDTO[] {
  const includeClientPaths = options.includeClientPaths === true;
  const includeFullPaths = options.includeFullPaths !== false;
  const allowedSet =
    options.allowedLibraryIds !== undefined && options.allowedLibraryIds !== null
      ? new Set(options.allowedLibraryIds)
      : null;

  if (allowedSet && allowedSet.size === 0) {
    return [];
  }

  const allLibs = db
    .select()
    .from(libraries)
    .orderBy(asc(libraries.displayOrder), asc(libraries.createdAt))
    .all()
    .filter((lib) => !allowedSet || allowedSet.has(lib.id));

  const allFolders = db.select().from(libraryFolders).orderBy(asc(libraryFolders.createdAt)).all();

  const countRows = db
    .select({
      libraryId: books.libraryId,
      count: sql<number>`COUNT(*)`,
    })
    .from(books)
    .where(
      options.excludeExplicit
        ? and(isNull(books.missingAt), isNull(books.trashedAt), eq(books.explicit, false))
        : and(isNull(books.missingAt), isNull(books.trashedAt))
    )
    .groupBy(books.libraryId)
    .all();

  const foldersByLib = new Map<string, LibraryFolderDTO[]>();
  for (const f of allFolders) {
    const list = foldersByLib.get(f.libraryId) ?? [];
    list.push({
      id: f.id,
      fullPath: includeFullPaths ? f.fullPath : '',
      clientPath: includeClientPaths ? (f.clientPath ?? null) : null,
      createdAt: f.createdAt,
    });
    foldersByLib.set(f.libraryId, list);
  }

  const countByLib = new Map<string, number>();
  for (const row of countRows) {
    if (row.libraryId) {
      countByLib.set(row.libraryId, Number(row.count) || 0);
    }
  }

  const serverDefaultOrg = getDefaultOrganizationConfig(db);
  const scanUsePathFallback = getScanUsePathFallback(db);

  return allLibs.map((lib) => ({
    id: lib.id,
    name: lib.name,
    icon: lib.icon,
    usePathFallback: scanUsePathFallback,
    organization: parseLibraryOrganizationConfig(lib.organizationConfigJson, serverDefaultOrg),
    hasCustomOrganization: Boolean(lib.organizationConfigJson),
    displayOrder: lib.displayOrder,
    bookCount: countByLib.get(lib.id) ?? 0,
    isScanning: runningLibraryIds.has(lib.id),
    folders: foldersByLib.get(lib.id) ?? [],
    createdAt: lib.createdAt,
    updatedAt: lib.updatedAt,
  }));
}

export function getLibraryWithStats(
  db: AppDatabase,
  libraryId: string,
  runningLibraryIds: ReadonlySet<string> = new Set(),
  options: LibraryListOptions = {}
): LibrarySummaryDTO | null {
  const includeClientPaths = options.includeClientPaths === true;
  const includeFullPaths = options.includeFullPaths !== false;
  const lib = db.select().from(libraries).where(eq(libraries.id, libraryId)).get();
  if (!lib) return null;

  const folders = db
    .select()
    .from(libraryFolders)
    .where(eq(libraryFolders.libraryId, libraryId))
    .orderBy(asc(libraryFolders.createdAt))
    .all();

  const countRow = db
    .select({ count: sql<number>`COUNT(*)` })
    .from(books)
    .where(
      options.excludeExplicit
        ? and(
            eq(books.libraryId, libraryId),
            isNull(books.missingAt),
            isNull(books.trashedAt),
            eq(books.explicit, false)
          )
        : and(eq(books.libraryId, libraryId), isNull(books.missingAt), isNull(books.trashedAt))
    )
    .get();

  const serverDefaultOrg = getDefaultOrganizationConfig(db);
  const scanUsePathFallback = getScanUsePathFallback(db);

  return {
    id: lib.id,
    name: lib.name,
    icon: lib.icon,
    usePathFallback: scanUsePathFallback,
    organization: parseLibraryOrganizationConfig(lib.organizationConfigJson, serverDefaultOrg),
    hasCustomOrganization: Boolean(lib.organizationConfigJson),
    displayOrder: lib.displayOrder,
    bookCount: Number(countRow?.count) || 0,
    isScanning: runningLibraryIds.has(lib.id),
    folders: folders.map((f) => ({
      id: f.id,
      fullPath: includeFullPaths ? f.fullPath : '',
      clientPath: includeClientPaths ? (f.clientPath ?? null) : null,
      createdAt: f.createdAt,
    })),
    createdAt: lib.createdAt,
    updatedAt: lib.updatedAt,
  };
}

export interface DeletedBookCoverRef {
  id: string;
  coverPath: string | null;
}

export function cleanupDeletedBookCovers(
  coversDir: string,
  deletedBooks: ReadonlyArray<DeletedBookCoverRef>
): void {
  for (const b of deletedBooks) {
    const coverAbs = resolveCoverPath(coversDir, b.coverPath);
    if (coverAbs) {
      try {
        rmSync(coverAbs, { force: true });
      } catch {
        // ignore cover cleanup failure
      }
    }
    invalidateCoverThumbnail(coversDir, b.id);
  }
}

export function deleteLibraryWithCleanup(
  db: AppDatabase,
  sqlite: Database,
  coversDir: string,
  libraryId: string
): boolean {
  const existing = db.select().from(libraries).where(eq(libraries.id, libraryId)).get();
  if (!existing) return false;

  const libBooks = db
    .select({ id: books.id, coverPath: books.coverPath })
    .from(books)
    .where(eq(books.libraryId, libraryId))
    .all();

  const tx = sqlite.transaction(() => {
    archiveBooksUserData(
      db,
      libBooks.map((b) => b.id)
    );
    db.delete(libraries).where(eq(libraries.id, libraryId)).run();
    cleanupOrphanedEntities(db);
  });
  tx();

  cleanupDeletedBookCovers(coversDir, libBooks);

  return true;
}

/**
 * Archives user data and deletes a library folder row inside an active SQLite
 * transaction. Caller MUST invoke `cleanupOrphanedEntities(db)` before commit
 * and `cleanupDeletedBookCovers(coversDir, returned)` after commit.
 */
export function deleteLibraryFolderInTx(db: AppDatabase, folderId: string): DeletedBookCoverRef[] {
  const folderBooks = db
    .select({ id: books.id, coverPath: books.coverPath })
    .from(books)
    .where(eq(books.folderId, folderId))
    .all();

  archiveBooksUserData(
    db,
    folderBooks.map((b) => b.id)
  );
  db.delete(libraryFolders).where(eq(libraryFolders.id, folderId)).run();
  return folderBooks;
}

export function deleteLibraryFolderWithCleanup(
  db: AppDatabase,
  sqlite: Database,
  coversDir: string,
  folderId: string
): void {
  let folderBooks: DeletedBookCoverRef[] = [];
  const tx = sqlite.transaction(() => {
    folderBooks = deleteLibraryFolderInTx(db, folderId);
    cleanupOrphanedEntities(db);
  });
  tx();

  cleanupDeletedBookCovers(coversDir, folderBooks);
}
