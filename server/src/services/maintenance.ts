import type { Database } from 'bun:sqlite';
import { eq, lt, or } from 'drizzle-orm';
import type { AppDatabase } from '../db';
import { appSettings, sessions } from '../db/schema';
import { pruneStaleSeriesCollageThumbnails } from '../lib/series-cover-thumbs';

const DEFAULT_SESSION_GRACE_MS = 14 * 24 * 60 * 60 * 1000; // 14 days
const LAST_DAILY_MAINTENANCE_KEY = 'last_daily_maintenance_at';
export const DAILY_MAINTENANCE_INTERVAL_MS = 24 * 60 * 60 * 1000;

export function shouldRunDailyMaintenanceCatchUp(db: AppDatabase, nowMs = Date.now()): boolean {
  const row = db
    .select({ valueJson: appSettings.valueJson })
    .from(appSettings)
    .where(eq(appSettings.key, LAST_DAILY_MAINTENANCE_KEY))
    .get();
  if (!row?.valueJson) return true;
  try {
    const parsed = JSON.parse(row.valueJson) as unknown;
    const lastMs = typeof parsed === 'string' ? Date.parse(parsed) : Number.NaN;
    return !Number.isFinite(lastMs) || nowMs - lastMs >= DAILY_MAINTENANCE_INTERVAL_MS;
  } catch {
    return true;
  }
}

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
    params.sqlite.exec('PRAGMA wal_checkpoint(PASSIVE);');
  } catch {
    // Non-fatal
  }
  const nowIso = new Date().toISOString();
  params.db
    .insert(appSettings)
    .values({
      key: LAST_DAILY_MAINTENANCE_KEY,
      valueJson: JSON.stringify(nowIso),
      updatedAt: nowIso,
    })
    .onConflictDoUpdate({
      target: appSettings.key,
      set: { valueJson: JSON.stringify(nowIso), updatedAt: nowIso },
    })
    .run();
  return { prunedSessions, prunedCollages };
}
