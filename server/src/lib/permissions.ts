import { eq, inArray, isNull, type SQL, sql } from 'drizzle-orm';
import type { AppDatabase } from '../db';
import { books, type User, userLibraries } from '../db/schema';
import type { AuthContext, EffectiveUserPermissions } from '../types';

export interface UserPermissionsDTO {
  canAccessAllLibraries: boolean;
  canDownload: boolean;
  canAccessExplicit: boolean;
  allowedLibraryIds: string[];
}

export function loadUserAllowedLibraryIds(db: AppDatabase, userId: string): string[] {
  const rows = db
    .select({ libraryId: userLibraries.libraryId })
    .from(userLibraries)
    .where(eq(userLibraries.userId, userId))
    .all();
  return rows.map((r) => r.libraryId).sort();
}

export function loadAllowedLibraryIdsMap(
  db: AppDatabase,
  userIds: string[]
): Map<string, string[]> {
  const map = new Map<string, string[]>();
  if (userIds.length === 0) return map;

  const rows = db
    .select({ userId: userLibraries.userId, libraryId: userLibraries.libraryId })
    .from(userLibraries)
    .where(inArray(userLibraries.userId, userIds))
    .all();

  for (const row of rows) {
    const list = map.get(row.userId) ?? [];
    list.push(row.libraryId);
    map.set(row.userId, list);
  }
  for (const list of map.values()) {
    list.sort();
  }
  return map;
}

export function resolveEffectivePermissions(
  user: Pick<User, 'role' | 'canAccessAllLibraries' | 'canDownload' | 'canAccessExplicit'>,
  allowedLibraryIds: string[]
): EffectiveUserPermissions {
  if (user.role === 'admin') {
    return {
      canAccessAllLibraries: true,
      canDownload: true,
      canAccessExplicit: true,
      allowedLibraryIds: null,
    };
  }
  return {
    canAccessAllLibraries: user.canAccessAllLibraries,
    canDownload: user.canDownload,
    canAccessExplicit: user.canAccessExplicit,
    allowedLibraryIds: user.canAccessAllLibraries ? null : [...allowedLibraryIds].sort(),
  };
}

export function serializeUserPermissions(
  user: Pick<User, 'role' | 'canAccessAllLibraries' | 'canDownload' | 'canAccessExplicit'>,
  allowedLibraryIds: string[],
  effective = true
): UserPermissionsDTO {
  if (effective && user.role === 'admin') {
    return {
      canAccessAllLibraries: true,
      canDownload: true,
      canAccessExplicit: true,
      allowedLibraryIds: [],
    };
  }
  return {
    canAccessAllLibraries: user.canAccessAllLibraries,
    canDownload: user.canDownload,
    canAccessExplicit: user.canAccessExplicit,
    allowedLibraryIds: [...allowedLibraryIds].sort(),
  };
}

export function canAccessLibrary(auth: AuthContext, libraryId: string | null | undefined): boolean {
  if (auth.role === 'admin' || auth.permissions.allowedLibraryIds === null) {
    return true;
  }
  if (!libraryId) return false;
  return auth.permissions.allowedLibraryIds.includes(libraryId);
}

/**
 * Checks whether a 0-book tracked series should be visible in the given library scope.
 */
export function canAccessTrackedSeries(
  auth: AuthContext,
  trackedLibraryId: string | null | undefined,
  requestedLibraryId?: string | null
): boolean {
  if (requestedLibraryId) {
    if (!canAccessLibrary(auth, requestedLibraryId)) return false;
    if (trackedLibraryId) return trackedLibraryId === requestedLibraryId;
    return auth.role === 'admin' || auth.permissions.allowedLibraryIds === null;
  }
  if (!trackedLibraryId) {
    return auth.role === 'admin' || auth.permissions.allowedLibraryIds === null;
  }
  return canAccessLibrary(auth, trackedLibraryId);
}

export function canAccessBook(
  auth: AuthContext,
  book: {
    libraryId: string | null;
    explicit: boolean;
    missingAt?: string | null;
    trashedAt?: string | null;
  }
): boolean {
  if (auth.role === 'admin') {
    return true;
  }
  if (book.missingAt || book.trashedAt) {
    return false;
  }
  if (book.explicit && !auth.permissions.canAccessExplicit) {
    return false;
  }
  return canAccessLibrary(auth, book.libraryId);
}

export function canUserDownload(auth: AuthContext): boolean {
  return auth.role === 'admin' || auth.permissions.canDownload;
}

export function isContentRestricted(auth: AuthContext): boolean {
  return (
    auth.role !== 'admin' &&
    (auth.permissions.allowedLibraryIds !== null || !auth.permissions.canAccessExplicit)
  );
}

export function buildAccessibleBooksConditions(
  auth: AuthContext,
  requestedLibraryId?: string
): { impossible: boolean; conditions: SQL[] } {
  const conditions: SQL[] = [isNull(books.trashedAt)];

  if (auth.role !== 'admin' && auth.permissions.allowedLibraryIds !== null) {
    const allowed = auth.permissions.allowedLibraryIds;
    if (allowed.length === 0) {
      return { impossible: true, conditions: [sql`1 = 0`] };
    }
    if (requestedLibraryId) {
      if (!allowed.includes(requestedLibraryId)) {
        return { impossible: true, conditions: [sql`1 = 0`] };
      }
      conditions.push(eq(books.libraryId, requestedLibraryId));
    } else {
      conditions.push(inArray(books.libraryId, allowed));
    }
  } else if (requestedLibraryId) {
    conditions.push(eq(books.libraryId, requestedLibraryId));
  }

  if (auth.role !== 'admin' && !auth.permissions.canAccessExplicit) {
    conditions.push(eq(books.explicit, false));
  }

  return { impossible: false, conditions };
}

export function getAccessScopeEtagKey(auth: AuthContext): string {
  if (auth.role === 'admin') {
    return 'admin';
  }
  const libsKey =
    auth.permissions.allowedLibraryIds === null
      ? '*'
      : auth.permissions.allowedLibraryIds.join(',');
  return `u:${auth.permissions.canAccessAllLibraries ? 1 : 0}:${auth.permissions.canAccessExplicit ? 1 : 0}:${libsKey}`;
}
