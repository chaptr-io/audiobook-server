import { count, desc, eq } from 'drizzle-orm';
import type { AppDatabase } from '../db';
import { type InboxHistoryRow, inboxHistory, libraries } from '../db/schema';
import { generateId } from '../lib/crypto';
import { recordActivity } from './activity-log';

export type InboxHistoryAction = 'imported' | 'failed' | 'uploaded';

export interface RecordInboxHistoryParams {
  action: InboxHistoryAction;
  sourcePath: string;
  title: string;
  author?: string | null;
  bookId?: string | null;
  libraryId?: string | null;
  libraryName?: string | null;
  audibleMatched?: boolean;
  actorUserId?: string | null;
  actorUsername?: string | null;
  error?: string | null;
  createdAt?: string;
  skipActivityLog?: boolean;
}

export function recordInboxHistory(
  db: AppDatabase,
  params: RecordInboxHistoryParams
): InboxHistoryRow {
  let resolvedLibraryName = params.libraryName ?? null;
  if (!resolvedLibraryName && params.libraryId) {
    const lib = db
      .select({ name: libraries.name })
      .from(libraries)
      .where(eq(libraries.id, params.libraryId))
      .get();
    resolvedLibraryName = lib?.name ?? null;
  }

  const row: InboxHistoryRow = {
    id: generateId(),
    action: params.action,
    sourcePath: params.sourcePath,
    title: params.title,
    author: params.author ?? null,
    bookId: params.bookId ?? null,
    libraryId: params.libraryId ?? null,
    libraryName: resolvedLibraryName,
    audibleMatched: Boolean(params.audibleMatched),
    actorUserId: params.actorUserId ?? null,
    actorUsername: params.actorUsername ?? null,
    error: params.error ?? null,
    createdAt: params.createdAt ?? new Date().toISOString(),
  };

  const isUpload = params.action === 'uploaded';
  db.transaction((tx) => {
    tx.insert(inboxHistory).values(row).run();

    if (!params.skipActivityLog) {
      recordActivity(tx as unknown as AppDatabase, {
        category: isUpload ? 'transfer' : 'inbox',
        action: `inbox_${params.action}`,
        status: params.action === 'failed' ? 'failed' : 'completed',
        summary:
          params.action === 'uploaded'
            ? `Uploaded to inbox: ${params.title}`
            : params.action === 'imported'
              ? `Imported from inbox: ${params.title}${resolvedLibraryName ? ` → ${resolvedLibraryName}` : ''}`
              : `Inbox import failed: ${params.title}${params.error ? ` (${params.error})` : ''}`,
        actorUserId: row.actorUserId,
        actorUsername: row.actorUsername,
        targetType: row.bookId ? 'book' : 'inbox',
        targetId: row.bookId ?? row.id,
        targetLabel: params.title,
        details: {
          sourcePath: params.sourcePath,
          author: params.author ?? undefined,
          libraryId: row.libraryId ?? undefined,
          libraryName: resolvedLibraryName ?? undefined,
          audibleMatched: row.audibleMatched,
          error: params.error ?? undefined,
        },
        createdAt: row.createdAt,
      });
    }
  });

  return row;
}

export function getInboxHistoryPage(
  db: AppDatabase,
  options: { action?: InboxHistoryAction; limit?: number; offset?: number } = {}
): { entries: InboxHistoryRow[]; total: number } {
  const limit = Math.min(Math.max(1, options.limit ?? 30), 200);
  const offset = Math.max(0, options.offset ?? 0);

  const condition = options.action ? eq(inboxHistory.action, options.action) : undefined;

  const totalRow = condition
    ? db.select({ value: count() }).from(inboxHistory).where(condition).get()
    : db.select({ value: count() }).from(inboxHistory).get();

  const rows = condition
    ? db
        .select({
          entry: inboxHistory,
          joinedLibraryName: libraries.name,
        })
        .from(inboxHistory)
        .leftJoin(libraries, eq(inboxHistory.libraryId, libraries.id))
        .where(condition)
        .orderBy(desc(inboxHistory.createdAt), desc(inboxHistory.id))
        .limit(limit)
        .offset(offset)
        .all()
    : db
        .select({
          entry: inboxHistory,
          joinedLibraryName: libraries.name,
        })
        .from(inboxHistory)
        .leftJoin(libraries, eq(inboxHistory.libraryId, libraries.id))
        .orderBy(desc(inboxHistory.createdAt), desc(inboxHistory.id))
        .limit(limit)
        .offset(offset)
        .all();

  const entries: InboxHistoryRow[] = rows.map(({ entry, joinedLibraryName }) => ({
    ...entry,
    libraryName: entry.libraryName ?? joinedLibraryName ?? null,
  }));

  return {
    entries,
    total: totalRow?.value ?? 0,
  };
}

export function clearInboxHistory(db: AppDatabase): number {
  const existingCount = db.select({ value: count() }).from(inboxHistory).get()?.value ?? 0;
  db.delete(inboxHistory).run();
  return existingCount;
}
