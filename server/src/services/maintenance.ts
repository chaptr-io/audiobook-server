import type { Database } from 'bun:sqlite';
import { lt, or } from 'drizzle-orm';
import type { AppDatabase } from '../db';
import { sessions } from '../db/schema';
import { pruneStaleSeriesCollageThumbnails } from '../lib/series-cover-thumbs';

const DEFAULT_SESSION_GRACE_MS = 14 * 24 * 60 * 60 * 1000; // 14 days

export function pruneExpiredSessions(
  db: AppDatabase,
  options?: { nowMs?: number; graceMs?: number }
): number {
  const nowMs = options?.nowMs ?? Date.now();
  const graceMs = options?.graceMs ?? DEFAULT_SESSION_GRACE_MS;
  const cutoffIso = new Date(nowMs - graceMs).toISOString();
  const deleted = db
    .delete(sessions)
    .where(or(lt(sessions.expiresAt, cutoffIso), lt(sessions.revokedAt, cutoffIso)))
    .returning({ id: sessions.id })
    .all();
  return deleted.length;
}

export async function runDailyMaintenance(params: {
  db: AppDatabase;
  sqlite: Database;
  coversDir: string;
}): Promise<{ prunedSessions: number; prunedCollages: number }> {
  const prunedSessions = pruneExpiredSessions(params.db);
  const prunedCollages = await pruneStaleSeriesCollageThumbnails(params.coversDir);
  try {
    params.sqlite.exec('PRAGMA optimize;');
  } catch {
    // Non-fatal
  }
  return { prunedSessions, prunedCollages };
}
