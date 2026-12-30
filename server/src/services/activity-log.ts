import { and, count, desc, eq, lt, or, type SQL, sql } from 'drizzle-orm';
import type { MiddlewareHandler } from 'hono';
import type { AppDatabase } from '../db';
import {
  type ActivityLogRow,
  activityLog,
  books,
  collections,
  libraries,
  users,
} from '../db/schema';
import { generateId } from '../lib/crypto';
import { getClientIp } from '../lib/rate-limit';
import type { TrustProxyPolicy } from '../lib/request-security';
import { readStreamWithLimit } from '../lib/read-body';
import type { HonoEnv } from '../types';
import type { BatchJobState, EventBus, ServerEvent } from './events';

export type ActivityCategory =
  | 'scan'
  | 'job'
  | 'convert'
  | 'book'
  | 'inbox'
  | 'transfer'
  | 'admin'
  | 'auth'
  | 'user'
  | 'sync'
  | 'playback';

export type ActivityStatus = 'completed' | 'failed' | 'cancelled' | 'info';

export interface RecordActivityParams {
  category: ActivityCategory;
  action: string;
  status?: ActivityStatus;
  summary: string;
  actorUserId?: string | null;
  actorUsername?: string | null;
  targetType?: string | null;
  targetId?: string | null;
  targetLabel?: string | null;
  details?: Record<string, unknown> | null;
  createdAt?: string;
  emitEvent?: boolean;
}

export interface ActivityLogEntry {
  id: string;
  category: ActivityCategory;
  action: string;
  status: ActivityStatus;
  summary: string;
  actorUserId: string | null;
  actorUsername: string | null;
  targetType: string | null;
  targetId: string | null;
  targetLabel: string | null;
  details: Record<string, unknown>;
  createdAt: string;
}

function parseDetails(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // ignore malformed json
  }
  return {};
}

function mapRow(row: ActivityLogRow): ActivityLogEntry {
  return {
    id: row.id,
    category: row.category as ActivityCategory,
    action: row.action,
    status: row.status as ActivityStatus,
    summary: row.summary,
    actorUserId: row.actorUserId ?? null,
    actorUsername: row.actorUsername ?? null,
    targetType: row.targetType ?? null,
    targetId: row.targetId ?? null,
    targetLabel: row.targetLabel ?? null,
    details: parseDetails(row.detailsJson),
    createdAt: row.createdAt,
  };
}

let activeEventBus: EventBus | null = null;

/**
 * Records an entry in `activity_log`. Never throws so logging cannot break primary operations.
 */
export function recordActivity(
  db: AppDatabase,
  params: RecordActivityParams
): ActivityLogEntry | null {
  try {
    let actorUsername = params.actorUsername ?? null;
    if (!actorUsername && params.actorUserId) {
      const user = db
        .select({ username: users.username })
        .from(users)
        .where(eq(users.id, params.actorUserId))
        .get();
      actorUsername = user?.username ?? null;
    }

    const row: ActivityLogRow = {
      id: generateId(),
      category: params.category,
      action: params.action,
      status: params.status ?? 'completed',
      summary: params.summary,
      actorUserId: params.actorUserId ?? null,
      actorUsername,
      targetType: params.targetType ?? null,
      targetId: params.targetId ?? null,
      targetLabel: params.targetLabel ?? null,
      toastKind: null,
      detailsJson: JSON.stringify(params.details ?? {}),
      createdAt: params.createdAt ?? new Date().toISOString(),
    };

    db.insert(activityLog).values(row).run();
    if (params.emitEvent !== false) {
      activeEventBus?.emitActivityLogged();
    }
    return mapRow(row);
  } catch (err) {
    console.error('Failed to record activity log entry:', err);
    return null;
  }
}

export interface QueryActivityOptions {
  category?: ActivityCategory;
  status?: ActivityStatus;
  actorUserId?: string;
  q?: string;
  limit?: number;
  offset?: number;
  includeMeta?: boolean;
}

export interface QueryActivityResult {
  entries: ActivityLogEntry[];
  total: number;
  hasMore: boolean;
  categoryCounts: Record<string, number>;
  actors: Array<{ id: string; username: string }>;
}

export function queryActivityLog(
  db: AppDatabase,
  options: QueryActivityOptions = {}
): QueryActivityResult {
  const limit = Math.min(Math.max(1, options.limit ?? 50), 200);
  const offset = Math.max(0, options.offset ?? 0);

  const conditions: SQL[] = [];
  if (options.category) {
    conditions.push(eq(activityLog.category, options.category));
  }
  if (options.status) {
    conditions.push(eq(activityLog.status, options.status));
  }
  if (options.actorUserId) {
    conditions.push(eq(activityLog.actorUserId, options.actorUserId));
  }
  const q = options.q?.trim();
  if (q) {
    const pattern = `%${q.toLowerCase()}%`;
    const searchCond = or(
      sql`lower(${activityLog.summary}) like ${pattern}`,
      sql`lower(coalesce(${activityLog.targetLabel}, '')) like ${pattern}`,
      sql`lower(coalesce(${activityLog.actorUsername}, '')) like ${pattern}`,
      sql`lower(${activityLog.action}) like ${pattern}`
    );
    if (searchCond) conditions.push(searchCond);
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const totalRow = whereClause
    ? db.select({ value: count() }).from(activityLog).where(whereClause).get()
    : db.select({ value: count() }).from(activityLog).get();
  const total = totalRow?.value ?? 0;

  const rows = whereClause
    ? db
        .select()
        .from(activityLog)
        .where(whereClause)
        .orderBy(desc(activityLog.createdAt), desc(activityLog.id))
        .limit(limit)
        .offset(offset)
        .all()
    : db
        .select()
        .from(activityLog)
        .orderBy(desc(activityLog.createdAt), desc(activityLog.id))
        .limit(limit)
        .offset(offset)
        .all();

  const includeMeta = options.includeMeta !== false;
  const categoryCounts: Record<string, number> = {};
  let actorRows: Array<{ id: string; username: string }> = [];

  if (includeMeta) {
    const categoryRows = db
      .select({
        category: activityLog.category,
        count: count(),
      })
      .from(activityLog)
      .groupBy(activityLog.category)
      .all();

    for (const r of categoryRows) {
      categoryCounts[r.category] = r.count;
    }

    actorRows = db
      .select({
        id: users.id,
        username: users.username,
      })
      .from(users)
      .all();
  }

  return {
    entries: rows.map(mapRow),
    total,
    hasMore: offset + rows.length < total,
    categoryCounts,
    actors: actorRows,
  };
}

export function pruneActivityLog(
  db: AppDatabase,
  options: { olderThanDays?: number } = {}
): { deletedCount: number } {
  if (typeof options.olderThanDays === 'number' && options.olderThanDays > 0) {
    const cutoff = new Date(Date.now() - options.olderThanDays * 24 * 60 * 60 * 1000).toISOString();
    const existing = db
      .select({ value: count() })
      .from(activityLog)
      .where(lt(activityLog.createdAt, cutoff))
      .get();
    db.delete(activityLog).where(lt(activityLog.createdAt, cutoff)).run();
    return { deletedCount: existing?.value ?? 0 };
  }
  const existing = db.select({ value: count() }).from(activityLog).get();
  db.delete(activityLog).run();
  return { deletedCount: existing?.value ?? 0 };
}

function durationMsBetween(
  startedAt?: string | null,
  finishedAt?: string | null
): number | undefined {
  if (!startedAt || !finishedAt) return undefined;
  const start = Date.parse(startedAt);
  const end = Date.parse(finishedAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return undefined;
  return end - start;
}

/**
 * Records a consolidated `Jobs` activity log entry for a terminal batch job
 * (`completed`, `failed`, or `cancelled`), including jobs marked failed on server restart.
 */
export function recordBatchJobActivity(db: AppDatabase, j: BatchJobState): void {
  if (j.status !== 'completed' && j.status !== 'failed' && j.status !== 'cancelled') {
    return;
  }
  if (j.kind === 'backup' || j.kind === 'backup_restore' || j.kind === 'server_sync') {
    // Backup/restore and server sync services already record richer dedicated activity entries
    return;
  }
  const kindLabel = j.kind.replace(/_/g, ' ');
  const succeededBooks =
    typeof j.succeededCount === 'number'
      ? j.succeededCount
      : j.results.filter((r) => r.status === 'succeeded').length;
  const failedBooks =
    typeof j.failedCount === 'number'
      ? j.failedCount
      : j.results.filter((r) => r.status === 'failed').length;
  const skippedBooks =
    typeof j.skippedCount === 'number'
      ? j.skippedCount
      : j.results.filter((r) => r.status === 'skipped').length;
  const summary =
    j.status === 'completed'
      ? `Batch ${kindLabel} completed: ${succeededBooks}/${j.totalBooks} succeeded${failedBooks > 0 ? `, ${failedBooks} failed` : ''}`
      : j.status === 'cancelled'
        ? `Batch ${kindLabel} cancelled (${j.completedBooks}/${j.totalBooks})`
        : `Batch ${kindLabel} failed${j.completedBooks > 0 ? ` (${j.completedBooks}/${j.totalBooks})` : ''}${j.error ? `: ${j.error}` : ''}`;

  const totalResults = Math.max(j.results.length, j.completedBooks);
  const inlineResults = j.results.slice(0, 100);
  recordActivity(db, {
    category: 'job',
    action: `batch_${j.kind}`,
    status: j.status,
    summary,
    actorUserId: j.ownerUserId ?? null,
    targetType: 'job',
    targetId: j.jobId,
    targetLabel: kindLabel,
    details: {
      jobId: j.jobId,
      kind: j.kind,
      stage: j.stage ?? undefined,
      startedAt: j.startedAt,
      finishedAt: j.finishedAt ?? undefined,
      totalBooks: j.totalBooks,
      completedBooks: j.completedBooks,
      succeededBooks,
      failedBooks,
      skippedBooks,
      transferredBytes: j.transferredBytes ?? undefined,
      totalBytes: j.totalBytes ?? undefined,
      bytesPerSec: j.transferBytesPerSec ?? undefined,
      durationMs: durationMsBetween(j.startedAt, j.finishedAt),
      error: j.error ?? undefined,
      totalResults,
      resultsTruncated: totalResults > inlineResults.length,
      results: inlineResults,
    },
  });
}

/**
 * Subscribes to the server EventBus and persists terminal toast/background job outcomes
 * (library scans, batch jobs, and standalone metadata embeds) into `activity_log`.
 */
export function attachActivityEventRecorder(db: AppDatabase, events: EventBus): () => void {
  activeEventBus = events;
  const recordedKeys = new Set<string>();

  const markOnce = (key: string): boolean => {
    if (recordedKeys.has(key)) return false;
    recordedKeys.add(key);
    if (recordedKeys.size > 2000) {
      const first = recordedKeys.values().next().value;
      if (first) recordedKeys.delete(first);
    }
    return true;
  };

  return events.subscribe((event: ServerEvent) => {
    if (event.type === 'scan_progress') {
      const p = event.progress;
      if (
        p.phase !== 'completed' &&
        p.phase !== 'failed' &&
        p.phase !== 'cancelled' &&
        p.phase !== 'aborted'
      ) {
        return;
      }
      if (!markOnce(`scan:${p.runId}:${p.phase}`)) return;
      const status: ActivityStatus =
        p.phase === 'completed'
          ? 'completed'
          : p.phase === 'cancelled' || p.phase === 'aborted'
            ? 'cancelled'
            : 'failed';
      const libLabel = p.libraryName ? ` (${p.libraryName})` : '';
      const counts = `+${p.booksAdded} added, ${p.booksUpdated} updated, ${p.booksMissing} missing`;
      const summary =
        status === 'completed'
          ? `Library scan completed${libLabel}: ${counts}`
          : status === 'cancelled'
            ? `Library scan cancelled${libLabel}`
            : `Library scan failed${libLabel}${p.error ? `: ${p.error}` : ''}`;

      const inlineChangedBooks = p.changedBooks?.slice(0, 100);
      const totalChangedBooks = p.totalChangedBooks ?? p.changedBooks?.length ?? 0;

      recordActivity(db, {
        category: 'scan',
        action: `scan_${status}`,
        status,
        summary,
        actorUserId: p.triggeredBy ?? null,
        targetType: p.libraryId ? 'library' : 'scan',
        targetId: p.libraryId ?? p.runId,
        targetLabel: p.libraryName ?? 'All Libraries',
        details: {
          runId: p.runId,
          libraryId: p.libraryId,
          libraryName: p.libraryName,
          triggerSource: p.triggerSource ?? 'manual',
          force: Boolean(p.force),
          concurrency: p.concurrency ?? undefined,
          startedAt: p.startedAt,
          finishedAt: p.finishedAt ?? undefined,
          durationMs: durationMsBetween(p.startedAt, p.finishedAt),
          discoveryMs: p.discoveryMs ?? undefined,
          scanningMs: p.scanningMs ?? undefined,
          discoveredDirs: p.discoveredDirs ?? undefined,
          discoveredFiles: p.discoveredFiles ?? undefined,
          processedBooks: p.processedBooks,
          totalBooks: p.totalBooks,
          totalTracks: p.totalTracks ?? undefined,
          booksAdded: p.booksAdded,
          booksUpdated: p.booksUpdated,
          booksUnchanged: p.booksUnchanged ?? undefined,
          booksMissing: p.booksMissing,
          booksRestored: p.booksRestored ?? undefined,
          tracksScanned: p.tracksScanned,
          tracksSkipped: p.tracksSkipped,
          tracksMoved: p.tracksMoved,
          tracksMissing: p.tracksMissing ?? undefined,
          coversRefreshed: p.coversRefreshed ?? undefined,
          chaptersUpdated: p.chaptersUpdated ?? undefined,
          sidecarsRead: p.sidecarsRead ?? undefined,
          reasonCounts: p.reasonCounts ?? undefined,
          librariesScanned: p.librariesScanned ?? undefined,
          error: p.error ?? undefined,
          totalChangedBooks,
          changedBooksTruncated:
            Boolean(p.changedBooksTruncated) ||
            (inlineChangedBooks !== undefined && totalChangedBooks > inlineChangedBooks.length),
          changedBooks: inlineChangedBooks,
        },
      });
      return;
    }

    if (event.type === 'batch_progress') {
      const j = event.job;
      if (j.status !== 'completed' && j.status !== 'failed' && j.status !== 'cancelled') {
        return;
      }
      if (j.kind === 'backup' || j.kind === 'backup_restore' || j.kind === 'server_sync') {
        // Backup/restore and server sync services already record richer dedicated activity entries
        return;
      }
      if (!markOnce(`batch:${j.jobId}:${j.status}`)) return;
      recordBatchJobActivity(db, j);
      return;
    }

    if (event.type === 'embed_progress') {
      const e = event.job;
      if (e.status !== 'completed' && e.status !== 'failed' && e.status !== 'cancelled') {
        return;
      }
      if (e.batchJobId) return; // Recorded as part of the parent batch job
      if (!markOnce(`embed:${e.jobId}:${e.status}`)) return;
      const summary =
        e.status === 'completed'
          ? `Embedded metadata: ${e.bookTitle}`
          : e.status === 'cancelled'
            ? `Metadata embed cancelled: ${e.bookTitle}`
            : `Metadata embed failed: ${e.bookTitle}${e.error ? ` (${e.error})` : ''}`;

      recordActivity(db, {
        category: 'job',
        action: `embed_${e.status}`,
        status: e.status,
        summary,
        targetType: 'book',
        targetId: e.bookId,
        targetLabel: e.bookTitle,
        details: {
          jobId: e.jobId,
          stage: e.stage,
          startedAt: e.startedAt,
          finishedAt: e.finishedAt ?? undefined,
          completedTracks: e.currentTrack,
          totalTracks: e.totalTracks,
          currentFile: e.trackFilename ?? undefined,
          transferredBytes: e.transferredBytes ?? undefined,
          totalBytes: e.totalBytes ?? undefined,
          bytesPerSec: e.transferBytesPerSec ?? undefined,
          durationMs: durationMsBetween(e.startedAt, e.finishedAt),
          error: e.error ?? undefined,
        },
      });
    }
  });
}

function classifyHttpMutation(
  method: string,
  path: string
): { category: ActivityCategory; action: string; summary: string } | null {
  // Skip high-frequency, read-only, or already-instrumented endpoints
  if (
    /^\/api\/books\/[^/]+\/progress$/.test(path) ||
    path.startsWith('/api/sessions') ||
    path.startsWith('/api/listening-sessions') ||
    path.startsWith('/api/playback-history') ||
    path === '/api/activity/client-event' ||
    path === '/api/activity/playback-event' ||
    path === '/api/auth/refresh' ||
    path === '/api/admin/history' ||
    path.startsWith('/api/books/batch') ||
    /^\/api\/libraries\/[^/]+\/scan/.test(path) ||
    path === '/api/libraries/scan' ||
    path.startsWith('/api/inbox/import') ||
    path.startsWith('/api/inbox/upload') ||
    path === '/api/organize/preview' ||
    (method === 'POST' && path === '/api/admin/backups') ||
    (method === 'POST' &&
      /^\/api\/admin\/backups\/(?:[^/]+\/restore(?:\/start)?|restore-upload(?:\/start)?)$/.test(
        path
      )) ||
    (method === 'POST' && /^\/api\/admin\/sso\/providers\/[^/]+\/test$/.test(path)) ||
    path === '/api/hardcover/sync-all' ||
    path === '/api/hardcover/test' ||
    path === '/api/hardcover/search' ||
    path === '/api/series/track' ||
    path.startsWith('/api/authors/merge') ||
    path.startsWith('/api/narrators/merge') ||
    path === '/api/authors/audnexus/search' ||
    path.endsWith('/audible-missing/refresh') ||
    /\/batch\/(match|check-audible)$/.test(path)
  ) {
    return null;
  }

  // Auth
  if (path.startsWith('/api/auth/')) {
    const seg = path.slice('/api/auth/'.length).replace(/\/+$/, '');
    const labels: Record<string, string> = {
      login: 'User login',
      logout: 'User logout',
      register: 'User registration',
      setup: 'Initial admin setup',
      password: 'Password changed',
    };
    return {
      category: 'auth',
      action: `auth_${seg.replace(/[^a-z0-9]+/gi, '_')}`,
      summary: labels[seg] ?? `Auth: ${method} ${path}`,
    };
  }

  // Admin
  if (path.startsWith('/api/admin/')) {
    const rest = path.slice('/api/admin/'.length);
    if (rest.startsWith('users')) {
      const verb = method === 'POST' ? 'Created' : method === 'DELETE' ? 'Deleted' : 'Updated';
      return {
        category: 'admin',
        action: `admin_user_${method.toLowerCase()}`,
        summary: `${verb} user account`,
      };
    }
    if (rest.startsWith('settings')) {
      return {
        category: 'admin',
        action: 'admin_settings_update',
        summary: 'Updated server settings',
      };
    }
    if (rest.startsWith('recycle-bin')) {
      const verb = rest.includes('restore')
        ? 'Restored'
        : method === 'DELETE'
          ? 'Purged'
          : 'Updated';
      return {
        category: 'admin',
        action: `recycle_bin_${method.toLowerCase()}`,
        summary: `${verb} recycle bin items`,
      };
    }
    if (rest.startsWith('book-history')) {
      return {
        category: 'admin',
        action: 'clear_book_history',
        summary: 'Cleared book change history',
      };
    }
    if (rest.startsWith('backups') && method === 'DELETE') {
      return {
        category: 'admin',
        action: 'backup_delete',
        summary: 'Deleted backup',
      };
    }
    if (rest.startsWith('schedules')) {
      if (rest.endsWith('/run')) {
        return {
          category: 'admin',
          action: 'schedule_run',
          summary: 'Triggered scheduled task',
        };
      }
      const verb = method === 'POST' ? 'Created' : method === 'DELETE' ? 'Deleted' : 'Updated';
      return {
        category: 'admin',
        action: `schedule_${method.toLowerCase()}`,
        summary: `${verb} scheduled task`,
      };
    }
    if (rest.startsWith('sso')) {
      const verb = method === 'POST' ? 'Created' : method === 'DELETE' ? 'Deleted' : 'Updated';
      return {
        category: 'admin',
        action: `sso_provider_${method.toLowerCase()}`,
        summary: `${verb} SSO provider`,
      };
    }
    return {
      category: 'admin',
      action: `admin_${method.toLowerCase()}`,
      summary: `Admin action: ${method} /api/admin/${rest}`,
    };
  }

  // Libraries
  if (path.startsWith('/api/libraries')) {
    const isFolder = path.includes('/folders');
    const entity = isFolder ? 'library folder' : 'library';
    const verb = method === 'POST' ? 'Created' : method === 'DELETE' ? 'Deleted' : 'Updated';
    return {
      category: 'admin',
      action: `${isFolder ? 'library_folder' : 'library'}_${method.toLowerCase()}`,
      summary: `${verb} ${entity}`,
    };
  }

  // Bookmarks
  if (path.includes('/bookmarks')) {
    const verb = method === 'POST' ? 'Created' : method === 'DELETE' ? 'Deleted' : 'Updated';
    return {
      category: 'user',
      action: `bookmark_${method.toLowerCase()}`,
      summary: `${verb} bookmark`,
    };
  }

  // Notes
  if (path.startsWith('/api/notes')) {
    return { category: 'user', action: 'note_update', summary: 'Updated personal notes' };
  }

  // Preferences
  if (path.startsWith('/api/preferences')) {
    return { category: 'user', action: 'preferences_update', summary: 'Updated user preferences' };
  }

  // Collections
  if (path.startsWith('/api/collections')) {
    if (path.endsWith('/books/reorder')) {
      return {
        category: 'user',
        action: 'collection_reorder',
        summary: 'Reordered collection books',
      };
    }
    if (/\/books(\/|$)/.test(path)) {
      return method === 'DELETE'
        ? {
            category: 'user',
            action: 'collection_book_remove',
            summary: 'Removed book from collection',
          }
        : {
            category: 'user',
            action: 'collection_book_add',
            summary: 'Added book to collection',
          };
    }
    const verb = method === 'POST' ? 'Created' : method === 'DELETE' ? 'Deleted' : 'Updated';
    return {
      category: 'user',
      action: `collection_${method.toLowerCase()}`,
      summary: `${verb} collection`,
    };
  }

  // Hardcover (bulk sync-all is already logged by HardcoverSyncService)
  if (path.startsWith('/api/hardcover/')) {
    if (path === '/api/hardcover/settings') {
      return {
        category: 'sync',
        action: 'hardcover_settings_update',
        summary: 'Updated Hardcover settings',
      };
    }
    if (/^\/api\/hardcover\/books\/[^/]+\/match$/.test(path)) {
      return method === 'DELETE'
        ? {
            category: 'sync',
            action: 'hardcover_book_unmatch',
            summary: 'Unlinked Hardcover book',
          }
        : {
            category: 'sync',
            action: 'hardcover_book_match',
            summary: 'Linked Hardcover book',
          };
    }
    if (/^\/api\/hardcover\/books\/[^/]+\/sync$/.test(path)) {
      return {
        category: 'sync',
        action: 'hardcover_book_sync',
        summary: 'Synced book to Hardcover',
      };
    }
    return null;
  }

  // Catalog entities (authors, narrators, series)
  if (path === '/api/authors/normalize-roles') {
    return {
      category: 'book',
      action: 'author_normalize_roles',
      summary: 'Normalized author roles',
    };
  }
  if (/^\/api\/authors\/[^/]+\/image$/.test(path)) {
    return method === 'DELETE'
      ? { category: 'book', action: 'author_image_delete', summary: 'Deleted author image' }
      : { category: 'book', action: 'author_image_update', summary: 'Updated author image' };
  }
  if (/^\/api\/authors\/[^/]+\/audnexus\/apply$/.test(path)) {
    return {
      category: 'book',
      action: 'author_audnexus_apply',
      summary: 'Applied Audnexus author metadata',
    };
  }
  if (/^\/api\/authors\/[^/]+$/.test(path) && method === 'PATCH') {
    return { category: 'book', action: 'author_update', summary: 'Updated author' };
  }
  if (/^\/api\/narrators\/[^/]+$/.test(path) && method === 'PATCH') {
    return { category: 'book', action: 'narrator_update', summary: 'Updated narrator' };
  }
  if (/^\/api\/series\/[^/]+$/.test(path)) {
    if (method === 'DELETE') {
      return { category: 'book', action: 'series_delete', summary: 'Deleted series' };
    }
    if (method === 'PATCH') {
      return { category: 'book', action: 'series_update', summary: 'Updated series' };
    }
  }

  // Tracked books & missing-book monitoring
  if (path.startsWith('/api/tracked-books')) {
    const verb = method === 'POST' ? 'Added' : method === 'DELETE' ? 'Removed' : 'Updated';
    return {
      category: 'user',
      action: `tracked_book_${method.toLowerCase()}`,
      summary: `${verb} tracked book`,
    };
  }
  if (path.startsWith('/api/missing-books/unmonitored')) {
    return method === 'DELETE'
      ? {
          category: 'user',
          action: 'missing_book_monitor',
          summary: 'Restored monitored missing book',
        }
      : {
          category: 'user',
          action: 'missing_book_unmonitor',
          summary: 'Muted missing book',
        };
  }

  // Inbox (non-import/upload, e.g. delete/dismiss)
  if (path.startsWith('/api/inbox')) {
    const verb = method === 'DELETE' ? 'Deleted' : 'Updated';
    return {
      category: 'inbox',
      action: `inbox_${method.toLowerCase()}`,
      summary: `${verb} inbox item`,
    };
  }

  // Books (deletes, file deletes, user ratings — edits/covers/chapters are already logged by bookHistory)
  if (path.startsWith('/api/books/')) {
    if (/^\/api\/books\/[^/]+\/user-rating$/.test(path)) {
      return method === 'DELETE'
        ? { category: 'user', action: 'user_rating_delete', summary: 'Cleared book rating' }
        : { category: 'user', action: 'user_rating_update', summary: 'Rated book' };
    }
    if (/^\/api\/books\/[^/]+\/files$/.test(path) && method === 'DELETE') {
      return { category: 'book', action: 'book_file_delete', summary: 'Deleted book file' };
    }
    if (method === 'DELETE' && /^\/api\/books\/[^/]+$/.test(path)) {
      return { category: 'book', action: 'book_delete', summary: 'Deleted book' };
    }
    return null;
  }

  // Organize (execute only; preview is read-only)
  if (path === '/api/organize/execute') {
    return { category: 'book', action: 'organize_apply', summary: 'Organized library files' };
  }

  return null;
}

const SENSITIVE_KEY_PATTERN =
  /pass(word)?|secret|token|api[-_]?key|auth|cookie|credential|hash|salt|private/i;

const SAFE_BODY_VALUE_KEYS = new Set([
  'name',
  'title',
  'role',
  'isActive',
  'canDownload',
  'canAccessExplicit',
  'canAccessAllLibraries',
  'fullPath',
  'positionSec',
  'icon',
  'usePathFallback',
  'scanUsePathFallback',
  'writeSidecarMetadata',
  'writeSidecarCover',
]);

function safeDecodePathParam(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function extractUserAgent(headers: Headers): string | undefined {
  const ua = headers.get('user-agent')?.trim();
  if (!ua) return undefined;
  return ua.length > 160 ? `${ua.slice(0, 157)}...` : ua;
}

function sanitizeQueryParams(url: string): Record<string, string> | undefined {
  try {
    const parsed = new URL(url);
    const out: Record<string, string> = {};
    let countKeys = 0;
    for (const [k, v] of parsed.searchParams.entries()) {
      if (countKeys >= 15) break;
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = '[redacted]';
      } else {
        out[k] = v.length > 120 ? `${v.slice(0, 117)}...` : v;
      }
      countKeys++;
    }
    return countKeys > 0 ? out : undefined;
  } catch {
    return undefined;
  }
}

function extractSafeBodyAudit(body: unknown): {
  changedKeys?: string[];
  summaryFields?: Record<string, string | number | boolean>;
  username?: string;
} {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return {};
  }
  const record = body as Record<string, unknown>;
  const changedKeys: string[] = [];
  const summaryFields: Record<string, string | number | boolean> = {};
  let username: string | undefined;

  for (const [key, value] of Object.entries(record)) {
    if (key === 'username' && typeof value === 'string' && value.trim()) {
      username = value.trim();
    }
    if (changedKeys.length < 25) {
      changedKeys.push(key);
    }
    if (SENSITIVE_KEY_PATTERN.test(key)) continue;
    if (
      SAFE_BODY_VALUE_KEYS.has(key) &&
      (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
    ) {
      summaryFields[key] =
        typeof value === 'string' && value.length > 120 ? `${value.slice(0, 117)}...` : value;
    }
  }

  return {
    changedKeys: changedKeys.length > 0 ? changedKeys : undefined,
    summaryFields: Object.keys(summaryFields).length > 0 ? summaryFields : undefined,
    username,
  };
}

/**
 * HTTP middleware that records mutating API requests (admin, auth, libraries, bookmarks,
 * notes, preferences, inbox, book deletes) into `activity_log`.
 */
const MAX_AUDIT_JSON_BODY_BYTES = 64 * 1024;

export function createActivityAuditMiddleware(
  db: AppDatabase,
  options?: { trustProxy?: boolean | TrustProxyPolicy }
): MiddlewareHandler<HonoEnv> {
  const trustProxy = options?.trustProxy ?? false;
  return async (c, next) => {
    const method = c.req.method.toUpperCase();
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
      await next();
      return;
    }

    const path = c.req.path;
    const classified = classifyHttpMutation(method, path);
    if (!classified) {
      await next();
      return;
    }

    const startMs = Date.now();
    const resolvedIp = getClientIp(c, trustProxy);
    const ip =
      resolvedIp && resolvedIp !== 'unknown' && resolvedIp !== 'direct'
        ? resolvedIp.slice(0, 64)
        : undefined;
    const userAgent = extractUserAgent(c.req.raw.headers);
    const query = sanitizeQueryParams(c.req.url);

    let bodyUsername: string | null = null;
    let changedKeys: string[] | undefined;
    let summaryFields: Record<string, string | number | boolean> | undefined;
    const contentType = c.req.header('content-type') ?? '';
    const rawLength = c.req.header('content-length');
    const parsedLength =
      rawLength !== undefined ? Number.parseInt(rawLength.trim(), 10) : Number.NaN;
    const withinAuditBodyCap =
      !Number.isFinite(parsedLength) || parsedLength <= MAX_AUDIT_JSON_BODY_BYTES;
    if (contentType.includes('application/json') && withinAuditBodyCap) {
      try {
        const clonedReq = c.req.raw.clone();
        const bytes = clonedReq.body
          ? await readStreamWithLimit(clonedReq.body, MAX_AUDIT_JSON_BODY_BYTES)
          : new Uint8Array(await clonedReq.arrayBuffer());
        if (bytes.byteLength > 0 && bytes.byteLength <= MAX_AUDIT_JSON_BODY_BYTES) {
          const body = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
          const audit = extractSafeBodyAudit(body);
          if (audit.username) bodyUsername = audit.username;
          if (!path.startsWith('/api/auth/')) {
            changedKeys = audit.changedKeys;
            summaryFields = audit.summaryFields;
          }
        }
      } catch {
        // ignore non-JSON, empty, or oversized body
      }
    }

    let targetType: string | null = null;
    let targetId: string | null = null;
    let targetLabel: string | null = null;
    const adminUserMatch = path.match(/^\/api\/admin\/users\/([^/]+)/);
    const libraryMatch = path.match(/^\/api\/libraries\/([^/]+)/);
    const bookMatch =
      path.match(/^\/api\/books\/([^/]+)/) ?? path.match(/^\/api\/hardcover\/books\/([^/]+)/);
    const collectionMatch = path.match(/^\/api\/collections\/([^/]+)/);
    if (adminUserMatch?.[1]) {
      targetType = 'user';
      targetId = safeDecodePathParam(adminUserMatch[1]);
      const targetRow = db
        .select({ username: users.username })
        .from(users)
        .where(eq(users.id, targetId))
        .get();
      targetLabel = targetRow?.username ?? null;
    } else if (path === '/api/admin/users' && bodyUsername) {
      targetType = 'user';
      targetLabel = bodyUsername;
    } else if (libraryMatch?.[1]) {
      targetType = 'library';
      targetId = safeDecodePathParam(libraryMatch[1]);
      const libRow = db
        .select({ name: libraries.name })
        .from(libraries)
        .where(eq(libraries.id, targetId))
        .get();
      targetLabel =
        libRow?.name ?? (typeof summaryFields?.name === 'string' ? summaryFields.name : null);
    } else if (path === '/api/libraries' && typeof summaryFields?.name === 'string') {
      targetType = 'library';
      targetLabel = summaryFields.name;
    } else if (bookMatch?.[1]) {
      targetType = 'book';
      targetId = safeDecodePathParam(bookMatch[1]);
      const bookRow = db
        .select({ title: books.title })
        .from(books)
        .where(eq(books.id, targetId))
        .get();
      targetLabel = bookRow?.title ?? null;
    } else if (collectionMatch?.[1]) {
      targetType = 'collection';
      targetId = safeDecodePathParam(collectionMatch[1]);
      const colRow = db
        .select({ name: collections.name })
        .from(collections)
        .where(eq(collections.id, targetId))
        .get();
      targetLabel =
        colRow?.name ?? (typeof summaryFields?.name === 'string' ? summaryFields.name : null);
    } else if (path === '/api/collections' && typeof summaryFields?.name === 'string') {
      targetType = 'collection';
      targetLabel = summaryFields.name;
    }

    await next();

    const statusCode = c.res?.status ?? 200;
    const isSuccess = statusCode >= 200 && statusCode < 400;
    const auth = c.get('auth') as { userId?: string; username?: string } | undefined;

    let actorUserId = auth?.userId ?? null;
    let actorUsername = auth?.username ?? (path.startsWith('/api/auth/') ? bodyUsername : null);

    if ((!actorUserId || !actorUsername) && path.startsWith('/api/auth/') && isSuccess && c.res) {
      try {
        const ct = c.res.headers.get('content-type') ?? '';
        if (ct.includes('application/json')) {
          const data = (await c.res.clone().json()) as {
            user?: { id?: unknown; username?: unknown };
          };
          if (!actorUserId && typeof data?.user?.id === 'string') {
            actorUserId = data.user.id;
          }
          if (!actorUsername && typeof data?.user?.username === 'string') {
            actorUsername = data.user.username;
          }
        }
      } catch {
        // ignore parse errors
      }
    }

    const baseSummary =
      classified.category === 'auth' && actorUsername
        ? `${classified.summary}: ${actorUsername}`
        : targetLabel &&
            (targetType === 'user' ||
              targetType === 'library' ||
              targetType === 'book' ||
              targetType === 'collection')
          ? `${classified.summary}: ${targetLabel}`
          : classified.summary;

    recordActivity(db, {
      category: classified.category,
      action: classified.action,
      status: isSuccess ? 'completed' : 'failed',
      summary: isSuccess ? baseSummary : `${baseSummary} (HTTP ${statusCode})`,
      actorUserId,
      actorUsername,
      targetType,
      targetId,
      targetLabel,
      details: {
        method,
        path,
        statusCode,
        durationMs: Date.now() - startMs,
        ...(ip ? { ip } : {}),
        ...(userAgent ? { userAgent } : {}),
        ...(query ? { query } : {}),
        ...(changedKeys ? { changedKeys } : {}),
        ...(summaryFields ? summaryFields : {}),
      },
    });
  };
}
