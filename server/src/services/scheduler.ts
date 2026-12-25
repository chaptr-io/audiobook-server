import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  appSettings,
  authors,
  bookAuthors,
  bookSeries,
  books,
  type ScheduledTaskRow,
  type ScheduledTaskRunRow,
  scheduledTaskRuns,
  scheduledTasks,
  series,
} from '../db/schema';
import type { AudibleRegion } from '../lib/audible';
import {
  buildCronFromConfig,
  describeCronExpression,
  getNextCronDate,
  type ScheduleBuilderConfig,
  validateCronExpression,
} from '../lib/cron';
import { generateId } from '../lib/crypto';
import { UserFacingError } from '../lib/error-response';
import type { AppDependencies } from '../types';
import { recordActivity } from './activity-log';
import { BackupAlreadyRunningError, isRestoreStagingInFlight } from './backup';
import type { BatchJobState } from './events';
import { purgeExpiredRecycledBooks } from './recycle-bin';

export type ScheduledTaskType =
  | 'library_scan'
  | 'audible_series_check'
  | 'audible_authors_check'
  | 'audible_series_and_ratings'
  | 'loudness_analysis'
  | 'refresh_ratings'
  | 'recycle_bin_purge'
  | 'database_backup';

export type ScheduledTaskRunStatus = 'running' | 'completed' | 'failed' | 'skipped';
export type ScheduledTaskTrigger = 'scheduled' | 'manual';

export interface ScheduledTaskOptions {
  libraryId?: string | null;
  force?: boolean;
  onlyMissing?: boolean;
  region?: AudibleRegion;
  skipCheckedWithinDays?: number;
  skipRatingsCheckedWithinDays?: number;
  includeCovers?: boolean;
  keepCount?: number;
}

export interface SerializedScheduledTask {
  id: string;
  name: string;
  taskType: ScheduledTaskType;
  enabled: boolean;
  cronExpression: string;
  scheduleConfig: ScheduleBuilderConfig | null;
  scheduleDescription: string;
  options: ScheduledTaskOptions;
  isRunning: boolean;
  lastRunAt: string | null;
  lastStatus: ScheduledTaskRunStatus | null;
  lastSummary: string | null;
  nextRunAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateScheduledTaskInput {
  name: string;
  taskType: ScheduledTaskType;
  enabled?: boolean;
  cronExpression?: string;
  scheduleConfig?: ScheduleBuilderConfig | null;
  options?: ScheduledTaskOptions;
}

export interface UpdateScheduledTaskInput {
  name?: string;
  enabled?: boolean;
  cronExpression?: string;
  scheduleConfig?: ScheduleBuilderConfig | null;
  options?: ScheduledTaskOptions;
}

export interface TriggerTaskResult {
  started: boolean;
  skipped: boolean;
  run: ScheduledTaskRunRow;
  message: string;
}

const MAX_RUNS_PER_TASK = 50;
const TICK_INTERVAL_MS = 30_000;
export const MISSED_RUN_GRACE_MS = 15 * 60 * 1000;
const DEFAULT_SCHEDULES_SEEDED_KEY = 'default_schedules_seeded';
const DEFAULT_BACKUP_SCHEDULE_SEEDED_KEY = 'default_backup_schedule_seeded';

function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export class TaskScheduler {
  private readonly activeTaskIds = new Set<string>();
  private readonly waitCleanups = new Set<() => void>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private stopped = false;

  constructor(private readonly deps: AppDependencies) {}

  private hasSeedMarker(key: string): boolean {
    const row = this.deps.db
      .select({ valueJson: appSettings.valueJson })
      .from(appSettings)
      .where(eq(appSettings.key, key))
      .get();
    return Boolean(row?.valueJson);
  }

  private setSeedMarker(key: string, nowIso: string): void {
    this.deps.db
      .insert(appSettings)
      .values({ key, valueJson: JSON.stringify(true), updatedAt: nowIso })
      .onConflictDoUpdate({
        target: appSettings.key,
        set: { valueJson: JSON.stringify(true), updatedAt: nowIso },
      })
      .run();
  }

  ensureDefaultSchedules(): void {
    const existing = this.deps.db
      .select({ count: sql<number>`count(*)` })
      .from(scheduledTasks)
      .get();
    const now = new Date();
    const nowIso = now.toISOString();

    if ((existing?.count ?? 0) > 0 || this.hasSeedMarker(DEFAULT_SCHEDULES_SEEDED_KEY)) {
      if (!this.hasSeedMarker(DEFAULT_SCHEDULES_SEEDED_KEY)) {
        this.setSeedMarker(DEFAULT_SCHEDULES_SEEDED_KEY, nowIso);
      }
      // Seed the default Database Backup schedule once for existing installations that predate it
      if (!this.hasSeedMarker(DEFAULT_BACKUP_SCHEDULE_SEEDED_KEY)) {
        const existingBackup = this.deps.db
          .select({ id: scheduledTasks.id })
          .from(scheduledTasks)
          .where(eq(scheduledTasks.taskType, 'database_backup'))
          .get();
        if (!existingBackup) {
          const config: ScheduleBuilderConfig = { mode: 'daily', hour: 2, minute: 30 };
          const cronExpression = buildCronFromConfig(config);
          const nextRunAt = getNextCronDate(cronExpression, now)?.toISOString() ?? null;
          this.deps.db
            .insert(scheduledTasks)
            .values({
              id: generateId(),
              name: 'Database Backup',
              taskType: 'database_backup',
              enabled: true,
              cronExpression,
              scheduleConfigJson: JSON.stringify(config),
              optionsJson: JSON.stringify({ includeCovers: true, keepCount: 7 }),
              nextRunAt,
              createdAt: nowIso,
              updatedAt: nowIso,
            })
            .run();
        }
        this.setSeedMarker(DEFAULT_BACKUP_SCHEDULE_SEEDED_KEY, nowIso);
      }
      return;
    }

    const defaults: Array<{
      name: string;
      taskType: ScheduledTaskType;
      enabled: boolean;
      config: ScheduleBuilderConfig;
      options: ScheduledTaskOptions;
    }> = [
      {
        name: 'Database Backup',
        taskType: 'database_backup',
        enabled: true,
        config: { mode: 'daily', hour: 2, minute: 30 },
        options: { includeCovers: true, keepCount: 7 },
      },
      {
        name: 'Recycle Bin Purge',
        taskType: 'recycle_bin_purge',
        enabled: true,
        config: { mode: 'interval', intervalHours: 6, minute: 0 },
        options: {},
      },
      {
        name: 'Library Scan (All Libraries)',
        taskType: 'library_scan',
        enabled: false,
        config: { mode: 'daily', hour: 3, minute: 0 },
        options: { libraryId: null, force: false },
      },
      {
        name: 'Audible Series & Ratings',
        taskType: 'audible_series_and_ratings',
        enabled: false,
        config: { mode: 'weekly', daysOfWeek: [0], hour: 4, minute: 0 },
        options: {
          libraryId: null,
          region: 'us',
          skipCheckedWithinDays: 7,
          skipRatingsCheckedWithinDays: 7,
        },
      },
      {
        name: 'Audible Authors Check',
        taskType: 'audible_authors_check',
        enabled: false,
        config: { mode: 'weekly', daysOfWeek: [0], hour: 4, minute: 30 },
        options: {
          libraryId: null,
          region: 'us',
          skipCheckedWithinDays: 7,
        },
      },
      {
        name: 'Loudness Analysis',
        taskType: 'loudness_analysis',
        enabled: false,
        config: { mode: 'daily', hour: 5, minute: 0 },
        options: { libraryId: null },
      },
    ];

    this.deps.db.transaction((tx) => {
      for (const def of defaults) {
        const cronExpression = buildCronFromConfig(def.config);
        const nextRunAt = def.enabled
          ? (getNextCronDate(cronExpression, now)?.toISOString() ?? null)
          : null;
        tx.insert(scheduledTasks)
          .values({
            id: generateId(),
            name: def.name,
            taskType: def.taskType,
            enabled: def.enabled,
            cronExpression,
            scheduleConfigJson: JSON.stringify(def.config),
            optionsJson: JSON.stringify(def.options),
            lastRunAt: null,
            lastStatus: null,
            lastSummary: null,
            nextRunAt,
            createdAt: nowIso,
            updatedAt: nowIso,
          })
          .run();
      }
      tx.insert(appSettings)
        .values({
          key: DEFAULT_SCHEDULES_SEEDED_KEY,
          valueJson: JSON.stringify(true),
          updatedAt: nowIso,
        })
        .onConflictDoUpdate({
          target: appSettings.key,
          set: { valueJson: JSON.stringify(true), updatedAt: nowIso },
        })
        .run();
      tx.insert(appSettings)
        .values({
          key: DEFAULT_BACKUP_SCHEDULE_SEEDED_KEY,
          valueJson: JSON.stringify(true),
          updatedAt: nowIso,
        })
        .onConflictDoUpdate({
          target: appSettings.key,
          set: { valueJson: JSON.stringify(true), updatedAt: nowIso },
        })
        .run();
    });
  }

  private isStopping(): boolean {
    return this.stopped || Boolean(this.deps.isShuttingDown?.());
  }

  start(now: Date = new Date()): void {
    if (this.timer) return;
    this.stopped = false;
    this.recoverStaleRuns();
    this.recomputeAllNextRuns(now);
    this.tick(now);
    this.timer = setInterval(() => {
      try {
        this.tick();
      } catch (err) {
        console.error('[scheduler] Tick error:', err);
      }
    }, TICK_INTERVAL_MS);
    this.timer.unref?.();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    for (const cleanup of Array.from(this.waitCleanups)) {
      cleanup();
    }
    this.waitCleanups.clear();
  }

  private recoverStaleRuns(): void {
    const nowIso = new Date().toISOString();
    this.deps.db.transaction((tx) => {
      const recoveredRuns = tx
        .update(scheduledTaskRuns)
        .set({
          status: 'failed',
          error: 'Interrupted by server restart',
          summary: 'Interrupted by server restart',
          finishedAt: nowIso,
        })
        .where(eq(scheduledTaskRuns.status, 'running'))
        .returning({ taskId: scheduledTaskRuns.taskId })
        .all();

      const recoveredTaskIds = Array.from(new Set(recoveredRuns.map((r) => r.taskId)));
      tx.update(scheduledTasks)
        .set({
          lastStatus: 'failed',
          lastSummary: 'Interrupted by server restart',
          updatedAt: nowIso,
        })
        .where(eq(scheduledTasks.lastStatus, 'running'))
        .run();

      if (recoveredTaskIds.length > 0) {
        tx.update(scheduledTasks)
          .set({
            lastStatus: 'failed',
            lastSummary: 'Interrupted by server restart',
            updatedAt: nowIso,
          })
          .where(inArray(scheduledTasks.id, recoveredTaskIds))
          .run();
      }
    });
  }

  private recomputeAllNextRuns(now: Date = new Date()): void {
    const nowMs = now.getTime();
    const rows = this.deps.db.select().from(scheduledTasks).all();
    for (const row of rows) {
      if (!row.enabled) {
        if (row.nextRunAt !== null) {
          this.deps.db
            .update(scheduledTasks)
            .set({ nextRunAt: null })
            .where(eq(scheduledTasks.id, row.id))
            .run();
        }
        continue;
      }

      if (row.nextRunAt) {
        const dueMs = Date.parse(row.nextRunAt);
        const lastRunMs = row.lastRunAt ? Date.parse(row.lastRunAt) : Number.NaN;
        const withinGrace =
          Number.isFinite(dueMs) && dueMs <= nowMs && nowMs - dueMs <= MISSED_RUN_GRACE_MS;
        const alreadyRanForOccurrence = Number.isFinite(lastRunMs) && lastRunMs >= dueMs;
        if (withinGrace && !alreadyRanForOccurrence) {
          // Preserve due nextRunAt so tick(now) immediately catches up this missed occurrence
          continue;
        }
      }

      const nextRunAt = getNextCronDate(row.cronExpression, now)?.toISOString() ?? null;
      if (row.nextRunAt !== nextRunAt) {
        this.deps.db
          .update(scheduledTasks)
          .set({ nextRunAt })
          .where(eq(scheduledTasks.id, row.id))
          .run();
      }
    }
  }

  tick(now: Date = new Date()): void {
    if (this.isStopping()) return;
    const enabledTasks = this.deps.db
      .select()
      .from(scheduledTasks)
      .where(eq(scheduledTasks.enabled, true))
      .all();

    const nowMs = now.getTime();
    for (const task of enabledTasks) {
      if (this.isStopping()) return;
      try {
        if (!task.nextRunAt) {
          const computed = getNextCronDate(task.cronExpression, now);
          const nextIso = computed && computed.getTime() > nowMs ? computed.toISOString() : null;
          if (nextIso !== null) {
            this.deps.db
              .update(scheduledTasks)
              .set({ nextRunAt: nextIso })
              .where(eq(scheduledTasks.id, task.id))
              .run();
          }
          continue;
        }

        const dueMs = Date.parse(task.nextRunAt);
        if (!Number.isFinite(dueMs) || dueMs > nowMs) continue;

        const computed = getNextCronDate(task.cronExpression, now);
        const nextRunAt = computed && computed.getTime() > nowMs ? computed.toISOString() : null;

        // Advance nextRunAt immediately so the next tick won't re-trigger this occurrence
        this.deps.db
          .update(scheduledTasks)
          .set({ nextRunAt })
          .where(eq(scheduledTasks.id, task.id))
          .run();

        // Skip stale overdue occurrences outside the missed-run grace window
        if (nowMs - dueMs > MISSED_RUN_GRACE_MS) {
          continue;
        }

        void this.triggerTask(task.id, 'scheduled').catch((err) => {
          console.error(`Scheduled task ${task.id} (${task.name}) trigger error:`, err);
        });
      } catch (err) {
        console.error(`[scheduler] Error processing task ${task.id} (${task.name}):`, err);
      }
    }
  }

  serializeTask(row: ScheduledTaskRow): SerializedScheduledTask {
    const scheduleConfig = parseJsonSafe<ScheduleBuilderConfig | null>(
      row.scheduleConfigJson,
      null
    );
    const options = parseJsonSafe<ScheduledTaskOptions>(row.optionsJson, {});
    return {
      id: row.id,
      name: row.name,
      taskType: row.taskType as ScheduledTaskType,
      enabled: Boolean(row.enabled),
      cronExpression: row.cronExpression,
      scheduleConfig,
      scheduleDescription: describeCronExpression(row.cronExpression, scheduleConfig),
      options,
      isRunning: this.activeTaskIds.has(row.id) || row.lastStatus === 'running',
      lastRunAt: row.lastRunAt ?? null,
      lastStatus: (row.lastStatus as ScheduledTaskRunStatus | null) ?? null,
      lastSummary: row.lastSummary ?? null,
      nextRunAt: row.enabled ? (row.nextRunAt ?? null) : null,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  listTasks(): SerializedScheduledTask[] {
    const rows = this.deps.db.select().from(scheduledTasks).orderBy(scheduledTasks.createdAt).all();
    return rows.map((row) => this.serializeTask(row));
  }

  getTask(id: string): SerializedScheduledTask | null {
    const row = this.deps.db.select().from(scheduledTasks).where(eq(scheduledTasks.id, id)).get();
    return row ? this.serializeTask(row) : null;
  }

  createTask(input: CreateScheduledTaskInput): SerializedScheduledTask {
    const cronExpression = input.scheduleConfig
      ? buildCronFromConfig(input.scheduleConfig, input.cronExpression)
      : (input.cronExpression ?? '').trim();

    const validation = validateCronExpression(cronExpression);
    if (!validation.valid) {
      throw new UserFacingError(validation.error);
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const enabled = input.enabled ?? false;
    const nextRunAt = enabled
      ? (getNextCronDate(cronExpression, now)?.toISOString() ?? null)
      : null;

    const id = generateId();
    const row: ScheduledTaskRow = {
      id,
      name: input.name.trim(),
      taskType: input.taskType,
      enabled,
      cronExpression,
      scheduleConfigJson: input.scheduleConfig ? JSON.stringify(input.scheduleConfig) : null,
      optionsJson: JSON.stringify(input.options ?? {}),
      lastRunAt: null,
      lastStatus: null,
      lastSummary: null,
      nextRunAt,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    this.deps.db.insert(scheduledTasks).values(row).run();
    this.deps.events.emitScheduledTaskUpdated(id);
    return this.serializeTask(row);
  }

  updateTask(id: string, input: UpdateScheduledTaskInput): SerializedScheduledTask | null {
    const existing = this.deps.db
      .select()
      .from(scheduledTasks)
      .where(eq(scheduledTasks.id, id))
      .get();
    if (!existing) return null;

    const nextScheduleConfig =
      input.scheduleConfig !== undefined
        ? input.scheduleConfig
        : input.cronExpression !== undefined
          ? ({ mode: 'cron' } satisfies ScheduleBuilderConfig)
          : parseJsonSafe<ScheduleBuilderConfig | null>(existing.scheduleConfigJson, null);

    let nextCron = existing.cronExpression;
    if (input.scheduleConfig !== undefined && input.scheduleConfig !== null) {
      nextCron = buildCronFromConfig(
        input.scheduleConfig,
        input.cronExpression ?? existing.cronExpression
      );
    } else if (input.cronExpression !== undefined) {
      nextCron = input.cronExpression.trim();
    }

    const validation = validateCronExpression(nextCron);
    if (!validation.valid) {
      throw new UserFacingError(validation.error);
    }

    const nextEnabled = input.enabled !== undefined ? input.enabled : Boolean(existing.enabled);
    const scheduleChanged =
      nextEnabled !== Boolean(existing.enabled) ||
      nextCron !== existing.cronExpression ||
      input.scheduleConfig !== undefined;
    const now = new Date();
    const nextRunAt = !nextEnabled
      ? null
      : scheduleChanged
        ? (getNextCronDate(nextCron, now)?.toISOString() ?? null)
        : existing.nextRunAt;

    const nextOptions =
      input.options !== undefined
        ? input.options
        : parseJsonSafe<ScheduledTaskOptions>(existing.optionsJson, {});

    const updatedAt = now.toISOString();
    this.deps.db
      .update(scheduledTasks)
      .set({
        name: input.name !== undefined ? input.name.trim() : existing.name,
        enabled: nextEnabled,
        cronExpression: nextCron,
        scheduleConfigJson: nextScheduleConfig ? JSON.stringify(nextScheduleConfig) : null,
        optionsJson: JSON.stringify(nextOptions),
        nextRunAt,
        updatedAt,
      })
      .where(eq(scheduledTasks.id, id))
      .run();

    this.deps.events.emitScheduledTaskUpdated(id);
    return this.getTask(id);
  }

  deleteTask(id: string): boolean {
    const existing = this.deps.db
      .select({ id: scheduledTasks.id })
      .from(scheduledTasks)
      .where(eq(scheduledTasks.id, id))
      .get();
    if (!existing) return false;

    this.deps.db.delete(scheduledTasks).where(eq(scheduledTasks.id, id)).run();
    this.deps.events.emitScheduledTaskUpdated(id);
    return true;
  }

  getTaskRuns(taskId: string, limit = 20): ScheduledTaskRunRow[] {
    const clamped = Math.max(1, Math.min(100, Math.floor(limit)));
    return this.deps.db
      .select()
      .from(scheduledTaskRuns)
      .where(eq(scheduledTaskRuns.taskId, taskId))
      .orderBy(desc(scheduledTaskRuns.startedAt))
      .limit(clamped)
      .all();
  }

  async triggerTask(
    taskId: string,
    trigger: ScheduledTaskTrigger,
    actor?: { userId?: string | null; username?: string | null }
  ): Promise<TriggerTaskResult | null> {
    const task = this.deps.db
      .select()
      .from(scheduledTasks)
      .where(eq(scheduledTasks.id, taskId))
      .get();
    if (!task) return null;

    const nowIso = new Date().toISOString();

    if (this.isStopping()) {
      const skipMsg = 'Skipped because server is shutting down';
      const run = this.recordSkippedRun(task, trigger, skipMsg, nowIso, actor);
      return { started: false, skipped: true, run, message: skipMsg };
    }

    if (this.activeTaskIds.has(taskId)) {
      const skipMsg = 'Skipped because a previous run is still in progress';
      const run = this.recordSkippedRun(task, trigger, skipMsg, nowIso, actor);
      return { started: false, skipped: true, run, message: skipMsg };
    }

    this.activeTaskIds.add(taskId);
    const runId = generateId();
    const runRow: ScheduledTaskRunRow = {
      id: runId,
      taskId,
      trigger,
      status: 'running',
      summary: null,
      error: null,
      startedAt: nowIso,
      finishedAt: null,
    };

    this.deps.db.transaction((tx) => {
      tx.insert(scheduledTaskRuns).values(runRow).run();
      tx.update(scheduledTasks)
        .set({
          lastRunAt: nowIso,
          lastStatus: 'running',
          lastSummary: null,
          updatedAt: nowIso,
        })
        .where(eq(scheduledTasks.id, taskId))
        .run();
    });
    this.deps.events.emitScheduledTaskUpdated(taskId);

    // Run asynchronously so HTTP /run returns immediately while the task executes
    void this.executeTaskRun(task, runId, trigger, Date.now(), actor).catch((err) => {
      console.error(`[scheduler] Unhandled error executing task ${task.id} (run ${runId}):`, err);
    });

    return { started: true, skipped: false, run: runRow, message: 'Scheduled task started' };
  }

  private recordSkippedRun(
    task: ScheduledTaskRow,
    trigger: ScheduledTaskTrigger,
    reason: string,
    nowIso: string,
    actor?: { userId?: string | null; username?: string | null }
  ): ScheduledTaskRunRow {
    const runRow: ScheduledTaskRunRow = {
      id: generateId(),
      taskId: task.id,
      trigger,
      status: 'skipped',
      summary: reason,
      error: null,
      startedAt: nowIso,
      finishedAt: nowIso,
    };
    this.deps.db.transaction((tx) => {
      tx.insert(scheduledTaskRuns).values(runRow).run();
      if (!this.activeTaskIds.has(task.id)) {
        tx.update(scheduledTasks)
          .set({
            lastRunAt: nowIso,
            lastStatus: 'skipped',
            lastSummary: reason,
            updatedAt: nowIso,
          })
          .where(eq(scheduledTasks.id, task.id))
          .run();
      }
    });
    this.pruneOldRuns(task.id);

    recordActivity(this.deps.db, {
      category: 'job',
      action: `scheduled.${task.taskType}`,
      status: 'info',
      summary: `Scheduled task "${task.name}" skipped: ${reason}`,
      actorUserId: actor?.userId ?? null,
      actorUsername: actor?.username ?? (trigger === 'scheduled' ? 'Scheduler' : null),
      targetType: 'scheduled_task',
      targetId: task.id,
      targetLabel: task.name,
      details: {
        runId: runRow.id,
        trigger,
        taskType: task.taskType,
        taskName: task.name,
        cronExpression: task.cronExpression,
        reason,
      },
    });

    this.deps.events.emitScheduledTaskUpdated(task.id);
    return runRow;
  }

  private async executeTaskRun(
    task: ScheduledTaskRow,
    runId: string,
    trigger: ScheduledTaskTrigger,
    startedAtMs: number,
    actor?: { userId?: string | null; username?: string | null }
  ): Promise<void> {
    const options = parseJsonSafe<ScheduledTaskOptions>(task.optionsJson, {});
    const taskType = task.taskType as ScheduledTaskType;

    try {
      const outcome = await this.runTaskHandler(taskType, options, actor?.userId ?? null);
      const finishedAt = new Date().toISOString();
      const durationMs = Math.max(0, Date.now() - startedAtMs);

      this.deps.db.transaction((tx) => {
        tx.update(scheduledTaskRuns)
          .set({
            status: outcome.status,
            summary: outcome.summary,
            error: outcome.error ?? null,
            finishedAt,
          })
          .where(eq(scheduledTaskRuns.id, runId))
          .run();

        tx.update(scheduledTasks)
          .set({
            lastStatus: outcome.status,
            lastSummary: outcome.summary,
            updatedAt: finishedAt,
          })
          .where(eq(scheduledTasks.id, task.id))
          .run();
      });

      this.pruneOldRuns(task.id);

      recordActivity(this.deps.db, {
        category: 'job',
        action: `scheduled.${taskType}`,
        status:
          outcome.status === 'completed'
            ? 'completed'
            : outcome.status === 'skipped'
              ? 'info'
              : 'failed',
        summary: `Scheduled task "${task.name}" ${outcome.status}: ${outcome.summary}`,
        actorUserId: actor?.userId ?? null,
        actorUsername: actor?.username ?? (trigger === 'scheduled' ? 'Scheduler' : null),
        targetType: 'scheduled_task',
        targetId: task.id,
        targetLabel: task.name,
        details: {
          runId,
          trigger,
          taskType,
          taskName: task.name,
          cronExpression: task.cronExpression,
          startedAt: new Date(startedAtMs).toISOString(),
          finishedAt,
          durationMs,
          summary: outcome.summary,
          ...(Object.keys(options).length > 0 ? { options } : {}),
          ...(outcome.error ? { error: outcome.error } : {}),
        },
      });
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      const finishedAt = new Date().toISOString();
      const durationMs = Math.max(0, Date.now() - startedAtMs);

      this.deps.db.transaction((tx) => {
        tx.update(scheduledTaskRuns)
          .set({
            status: 'failed',
            summary: errorMsg,
            error: errorMsg,
            finishedAt,
          })
          .where(eq(scheduledTaskRuns.id, runId))
          .run();

        tx.update(scheduledTasks)
          .set({
            lastStatus: 'failed',
            lastSummary: errorMsg,
            updatedAt: finishedAt,
          })
          .where(eq(scheduledTasks.id, task.id))
          .run();
      });

      this.pruneOldRuns(task.id);

      recordActivity(this.deps.db, {
        category: 'job',
        action: `scheduled.${taskType}`,
        status: 'failed',
        summary: `Scheduled task "${task.name}" failed: ${errorMsg}`,
        actorUserId: actor?.userId ?? null,
        actorUsername: actor?.username ?? (trigger === 'scheduled' ? 'Scheduler' : null),
        targetType: 'scheduled_task',
        targetId: task.id,
        targetLabel: task.name,
        details: {
          runId,
          trigger,
          taskType,
          taskName: task.name,
          cronExpression: task.cronExpression,
          startedAt: new Date(startedAtMs).toISOString(),
          finishedAt,
          durationMs,
          ...(Object.keys(options).length > 0 ? { options } : {}),
          error: errorMsg,
        },
      });
    } finally {
      this.activeTaskIds.delete(task.id);
      this.deps.events.emitScheduledTaskUpdated(task.id);
    }
  }

  private async runTaskHandler(
    taskType: ScheduledTaskType,
    options: ScheduledTaskOptions,
    triggeredBy: string | null
  ): Promise<{ status: 'completed' | 'failed' | 'skipped'; summary: string; error?: string }> {
    switch (taskType) {
      case 'library_scan': {
        const targetLibraryId = options.libraryId || undefined;
        if (this.deps.batchJobs.hasScanConflictingJob(targetLibraryId)) {
          return {
            status: 'skipped',
            summary: 'Skipped because a conflicting batch job is currently running',
          };
        }
        const outcome = await this.deps.scanner.scan({
          libraryId: targetLibraryId,
          force: options.force ?? false,
          triggeredBy,
          triggerSource: 'scheduled',
        });
        if (outcome.alreadyRunning) {
          return {
            status: 'skipped',
            summary: 'Skipped because a library scan is already running',
          };
        }
        const run = outcome.run;
        if (run.status === 'failed') {
          return {
            status: 'failed',
            summary: run.error || 'Library scan failed',
            error: run.error || 'Library scan failed',
          };
        }
        if (run.status === 'aborted') {
          return {
            status: 'skipped',
            summary: 'Library scan aborted',
          };
        }
        return {
          status: 'completed',
          summary: `Scanned ${run.booksAdded} added, ${run.booksUpdated} updated, ${run.booksMissing} missing`,
        };
      }

      case 'audible_series_and_ratings': {
        const region = options.region ?? 'us';
        const seriesIds = this.collectSeriesIdsForAudibleCheck(options);
        const updatedRatingBookIds = new Set<string>();

        let seriesSummary = '0 series to check';
        let seriesFailed = false;
        if (seriesIds.length > 0) {
          const seriesJob = this.deps.batchJobs.startBatchCheckSeriesAudible(seriesIds, {
            region,
            updateOwnedRatings: true,
            onlyMissingRatings: false,
            updatedRatingBookIds,
          });
          const finalSeriesJob = await this.waitForBatchJob(seriesJob.jobId);
          if (!finalSeriesJob) {
            return {
              status: 'skipped',
              summary: 'Skipped because server is shutting down or job was removed',
            };
          }
          if (finalSeriesJob.status === 'paused') {
            return {
              status: 'skipped',
              summary: 'Paused by user',
            };
          }
          if (finalSeriesJob.status === 'cancelled') {
            return {
              status: 'skipped',
              summary: 'Audible series check cancelled',
            };
          }
          seriesSummary = `Checked ${finalSeriesJob.completedBooks}/${finalSeriesJob.totalBooks} series (${finalSeriesJob.succeededCount} ok, ${finalSeriesJob.failedCount} failed)`;
          if (finalSeriesJob.status === 'failed') {
            seriesFailed = true;
            return {
              status: 'failed',
              summary: seriesSummary,
              error: 'Batch job failed',
            };
          }
        }

        if (this.isStopping()) {
          return {
            status: 'skipped',
            summary: `${seriesSummary}; skipped rating refresh due to shutdown`,
          };
        }

        const remainingBookIds = this.collectBookIdsForRatingRefresh(options).filter(
          (id) => !updatedRatingBookIds.has(id)
        );

        const viaSeriesCount = updatedRatingBookIds.size;
        let lookupUpdated = 0;
        let lookupSkipped = 0;
        let lookupFailed = 0;
        let ratingsFailed = false;

        if (remainingBookIds.length > 0) {
          const ratingJob = this.deps.batchJobs.startBatchRefreshRatings(remainingBookIds, {
            region,
            onlyMissing: false,
          });
          const finalRatingJob = await this.waitForBatchJob(ratingJob.jobId);
          if (!finalRatingJob) {
            return {
              status: 'skipped',
              summary: `${seriesSummary}; ratings refresh interrupted`,
            };
          }
          if (finalRatingJob.status === 'paused') {
            return {
              status: 'skipped',
              summary: 'Paused by user',
            };
          }
          if (finalRatingJob.status === 'cancelled') {
            return {
              status: 'skipped',
              summary: `${seriesSummary}; ratings refresh cancelled`,
            };
          }
          lookupUpdated = finalRatingJob.succeededCount;
          lookupSkipped = finalRatingJob.skippedCount;
          lookupFailed = finalRatingJob.failedCount;
          if (finalRatingJob.status === 'failed') {
            ratingsFailed = true;
          }
        }

        const totalUpdated = viaSeriesCount + lookupUpdated;
        const ratingsSummary = `ratings: ${totalUpdated} updated (${viaSeriesCount} via series, ${lookupUpdated} via lookup), ${lookupSkipped} skipped, ${lookupFailed} failed`;
        const summary = `${seriesSummary}; ${ratingsSummary}`;

        if (seriesFailed || ratingsFailed) {
          return {
            status: 'failed',
            summary,
            error: 'Batch job failed',
          };
        }
        return {
          status: 'completed',
          summary,
        };
      }

      case 'audible_series_check': {
        const seriesIds = this.collectSeriesIdsForAudibleCheck(options);
        if (seriesIds.length === 0) {
          return {
            status: 'completed',
            summary: 'No eligible series to check',
          };
        }
        const job = this.deps.batchJobs.startBatchCheckSeriesAudible(seriesIds, {
          region: options.region ?? 'us',
        });
        const finalJob = await this.waitForBatchJob(job.jobId);
        if (!finalJob) {
          return {
            status: 'skipped',
            summary: 'Audible series check interrupted',
          };
        }
        if (finalJob.status === 'paused') {
          return {
            status: 'skipped',
            summary: 'Paused by user',
          };
        }
        if (finalJob.status === 'cancelled') {
          return {
            status: 'skipped',
            summary: 'Audible series check cancelled',
          };
        }
        if (finalJob.status === 'failed') {
          return {
            status: 'failed',
            summary: `Audible series check failed (${finalJob.succeededCount} ok, ${finalJob.failedCount} failed)`,
            error: 'Batch job failed',
          };
        }
        return {
          status: 'completed',
          summary: `Checked ${finalJob.completedBooks}/${finalJob.totalBooks} series (${finalJob.succeededCount} ok, ${finalJob.failedCount} failed, ${finalJob.skippedCount} skipped)`,
        };
      }

      case 'audible_authors_check': {
        const authorIds = this.collectAuthorIdsForAudibleCheck(options);
        if (authorIds.length === 0) {
          return {
            status: 'completed',
            summary: 'No eligible authors to check',
          };
        }
        const job = this.deps.batchJobs.startBatchCheckAuthorsAudible(authorIds, {
          region: options.region ?? 'us',
        });
        const finalJob = await this.waitForBatchJob(job.jobId);
        if (!finalJob) {
          return {
            status: 'skipped',
            summary: 'Audible authors check interrupted',
          };
        }
        if (finalJob.status === 'paused') {
          return {
            status: 'skipped',
            summary: 'Paused by user',
          };
        }
        if (finalJob.status === 'cancelled') {
          return {
            status: 'skipped',
            summary: 'Audible authors check cancelled',
          };
        }
        if (finalJob.status === 'failed') {
          return {
            status: 'failed',
            summary: `Audible authors check failed (${finalJob.succeededCount} ok, ${finalJob.failedCount} failed)`,
            error: 'Batch job failed',
          };
        }
        return {
          status: 'completed',
          summary: `Checked ${finalJob.completedBooks}/${finalJob.totalBooks} authors (${finalJob.succeededCount} ok, ${finalJob.failedCount} failed, ${finalJob.skippedCount} skipped)`,
        };
      }

      case 'refresh_ratings': {
        const skipDays = Math.max(0, Math.floor(options.skipRatingsCheckedWithinDays ?? 0));
        const bookIds = this.collectBookIdsForRatingRefresh(options);
        if (bookIds.length === 0) {
          return {
            status: 'completed',
            summary:
              skipDays > 0
                ? `All active audiobooks had ratings checked within the last ${skipDays} ${skipDays === 1 ? 'day' : 'days'}`
                : 'No active audiobooks to refresh ratings for',
          };
        }
        const job = this.deps.batchJobs.startBatchRefreshRatings(bookIds, {
          region: options.region ?? 'us',
          onlyMissing: false,
        });
        const finalJob = await this.waitForBatchJob(job.jobId);
        if (!finalJob) {
          return {
            status: 'skipped',
            summary: 'Refresh ratings interrupted',
          };
        }
        if (finalJob.status === 'paused') {
          return {
            status: 'skipped',
            summary: 'Paused by user',
          };
        }
        if (finalJob.status === 'cancelled') {
          return {
            status: 'skipped',
            summary: 'Refresh ratings cancelled',
          };
        }
        if (finalJob.status === 'failed') {
          return {
            status: 'failed',
            summary: `Refresh ratings failed (${finalJob.succeededCount} ok, ${finalJob.failedCount} failed)`,
            error: 'Batch job failed',
          };
        }
        return {
          status: 'completed',
          summary: `Refreshed ratings for ${finalJob.completedBooks}/${finalJob.totalBooks} books (${finalJob.succeededCount} updated, ${finalJob.skippedCount} skipped, ${finalJob.failedCount} failed)`,
        };
      }

      case 'loudness_analysis': {
        const bookIds = this.collectBookIdsMissingLoudness(options.libraryId ?? null);
        if (bookIds.length === 0) {
          return {
            status: 'completed',
            summary: 'All books already have loudness data',
          };
        }
        const job = this.deps.batchJobs.startBatchAnalyzeLoudness(bookIds);
        const finalJob = await this.waitForBatchJob(job.jobId);
        if (!finalJob) {
          return {
            status: 'skipped',
            summary: 'Loudness analysis interrupted',
          };
        }
        if (finalJob.status === 'paused') {
          return {
            status: 'skipped',
            summary: 'Paused by user',
          };
        }
        if (finalJob.status === 'cancelled') {
          return {
            status: 'skipped',
            summary: 'Loudness analysis cancelled',
          };
        }
        if (finalJob.status === 'failed') {
          return {
            status: 'failed',
            summary: `Loudness analysis failed (${finalJob.succeededCount} ok, ${finalJob.failedCount} failed)`,
            error: 'Batch job failed',
          };
        }
        return {
          status: 'completed',
          summary: `Analyzed ${finalJob.succeededCount}/${finalJob.totalBooks} books (${finalJob.skippedCount} skipped, ${finalJob.failedCount} failed)`,
        };
      }

      case 'recycle_bin_purge': {
        if (
          isRestoreStagingInFlight() ||
          this.deps.scanner.isRunning() ||
          this.deps.batchJobs.hasActiveJobKind([
            'recycle_restore',
            'recycle_delete',
            'backup',
            'backup_restore',
            'organize',
            'move_library',
            'import',
            'batch_delete',
          ])
        ) {
          return {
            status: 'skipped',
            summary: 'Skipped because a conflicting scan or batch job is currently running',
          };
        }
        const res = purgeExpiredRecycledBooks(this.deps);
        if (res.deletedCount === 0 && res.warnings.length > 0) {
          const warnMsg = res.warnings.slice(0, 3).join('; ');
          return {
            status: 'failed',
            summary: `Recycle bin purge failed with ${res.warnings.length} warning(s): ${warnMsg}`,
            error: warnMsg,
          };
        }
        const warnNote =
          res.warnings.length > 0
            ? ` (${res.warnings.length} ${res.warnings.length === 1 ? 'warning' : 'warnings'})`
            : '';
        return {
          status: 'completed',
          summary:
            res.deletedCount > 0
              ? `Permanently deleted ${res.deletedCount} expired ${res.deletedCount === 1 ? 'item' : 'items'}${warnNote}`
              : 'No expired items in Recycle Bin',
        };
      }

      case 'database_backup': {
        if (this.deps.batchJobs.hasActiveJobKind(['backup', 'backup_restore'])) {
          return {
            status: 'skipped',
            summary: 'Skipped because a backup or restore is already running',
          };
        }
        const includeCovers = options.includeCovers ?? true;
        const keepCount = Math.max(1, Math.min(100, Math.floor(options.keepCount ?? 7)));
        let job: BatchJobState;
        try {
          job = this.deps.batchJobs.startBackupJob({
            trigger: 'scheduled',
            includeCovers,
            keepCount,
            actorUserId: triggeredBy,
            actorUsername: triggeredBy ? null : 'Scheduler',
          });
        } catch (err) {
          if (err instanceof BackupAlreadyRunningError) {
            return {
              status: 'skipped',
              summary: 'Skipped because a backup is already running',
            };
          }
          throw err;
        }
        const finalJob = await this.waitForBatchJob(job.jobId);
        if (!finalJob) {
          return {
            status: 'skipped',
            summary: 'Backup interrupted',
          };
        }
        if (finalJob.status === 'paused') {
          return {
            status: 'skipped',
            summary: 'Paused by user',
          };
        }
        if (finalJob.status === 'cancelled') {
          return {
            status: 'skipped',
            summary: 'Backup cancelled',
          };
        }
        if (finalJob.status === 'failed') {
          return {
            status: 'failed',
            summary: finalJob.error || 'Database backup failed',
            error: finalJob.error || 'Database backup failed',
          };
        }
        const res = this.deps.batchJobs.getBackupResult(job.jobId);
        if (res) {
          const sizeMb = (res.backup.sizeBytes / (1024 * 1024)).toFixed(2);
          const prunedNote = res.prunedCount > 0 ? `, pruned ${res.prunedCount} old` : '';
          return {
            status: 'completed',
            summary: `Created ${res.backup.filename} (${sizeMb} MB${prunedNote})`,
          };
        }
        return {
          status: 'completed',
          summary: finalJob.results[0]?.title
            ? `Created ${finalJob.results[0].title}`
            : 'Database backup completed',
        };
      }
    }
  }

  private collectSeriesIdsForAudibleCheck(options: ScheduledTaskOptions): string[] {
    const libraryId = options.libraryId || null;
    const skipDays = Math.max(0, Math.floor(options.skipCheckedWithinDays ?? 0));
    const cutoffMs = skipDays > 0 ? Date.now() - skipDays * 24 * 60 * 60 * 1000 : null;

    const bookJoinCond = libraryId
      ? and(
          eq(bookSeries.bookId, books.id),
          eq(books.libraryId, libraryId),
          isNull(books.missingAt),
          isNull(books.trashedAt)
        )
      : and(eq(bookSeries.bookId, books.id), isNull(books.missingAt), isNull(books.trashedAt));

    const rows = this.deps.db
      .selectDistinct({ id: series.id, audibleCheckedAt: series.audibleCheckedAt })
      .from(series)
      .innerJoin(bookSeries, eq(bookSeries.seriesId, series.id))
      .innerJoin(books, bookJoinCond)
      .all();

    const trackedCond = libraryId
      ? and(eq(series.tracked, true), eq(series.trackedLibraryId, libraryId))
      : eq(series.tracked, true);
    const trackedRows = this.deps.db
      .select({ id: series.id, audibleCheckedAt: series.audibleCheckedAt })
      .from(series)
      .where(trackedCond)
      .all();

    const byId = new Map<string, { id: string; audibleCheckedAt: string | null }>();
    for (const r of rows) byId.set(r.id, r);
    for (const r of trackedRows) {
      if (!byId.has(r.id)) byId.set(r.id, r);
    }
    const mergedRows = Array.from(byId.values());

    if (cutoffMs === null) {
      return mergedRows.map((r) => r.id);
    }

    return mergedRows
      .filter((r) => {
        if (!r.audibleCheckedAt) return true;
        const checkedMs = Date.parse(r.audibleCheckedAt);
        return !Number.isFinite(checkedMs) || checkedMs < cutoffMs;
      })
      .map((r) => r.id);
  }

  private collectAuthorIdsForAudibleCheck(options: ScheduledTaskOptions): string[] {
    const libraryId = options.libraryId || null;
    const skipDays = Math.max(0, Math.floor(options.skipCheckedWithinDays ?? 0));
    const cutoffMs = skipDays > 0 ? Date.now() - skipDays * 24 * 60 * 60 * 1000 : null;

    const bookJoinCond = libraryId
      ? and(
          eq(bookAuthors.bookId, books.id),
          eq(books.libraryId, libraryId),
          isNull(books.missingAt),
          isNull(books.trashedAt)
        )
      : and(eq(bookAuthors.bookId, books.id), isNull(books.missingAt), isNull(books.trashedAt));

    const rows = this.deps.db
      .selectDistinct({ id: authors.id, audibleCheckedAt: authors.audibleCheckedAt })
      .from(authors)
      .innerJoin(bookAuthors, eq(bookAuthors.authorId, authors.id))
      .innerJoin(books, bookJoinCond)
      .all();

    if (cutoffMs === null) {
      return rows.map((r) => r.id);
    }

    return rows
      .filter((r) => {
        if (!r.audibleCheckedAt) return true;
        const checkedMs = Date.parse(r.audibleCheckedAt);
        return !Number.isFinite(checkedMs) || checkedMs < cutoffMs;
      })
      .map((r) => r.id);
  }

  private collectBookIdsForRatingRefresh(options: ScheduledTaskOptions): string[] {
    const libraryId = options.libraryId || null;
    const skipDays = Math.max(0, Math.floor(options.skipRatingsCheckedWithinDays ?? 0));
    const cutoffMs = skipDays > 0 ? Date.now() - skipDays * 24 * 60 * 60 * 1000 : null;

    const rows = this.deps.db
      .select({ id: books.id, ratingCheckedAt: books.ratingCheckedAt })
      .from(books)
      .where(
        and(
          libraryId ? eq(books.libraryId, libraryId) : undefined,
          isNull(books.missingAt),
          isNull(books.trashedAt)
        )
      )
      .all();

    if (cutoffMs === null) {
      return rows.map((r) => r.id);
    }

    return rows
      .filter((r) => {
        if (!r.ratingCheckedAt) return true;
        const checkedMs = Date.parse(r.ratingCheckedAt);
        return !Number.isFinite(checkedMs) || checkedMs < cutoffMs;
      })
      .map((r) => r.id);
  }

  private collectBookIdsMissingLoudness(libraryId: string | null): string[] {
    const conditions = [isNull(books.missingAt), isNull(books.trashedAt), isNull(books.loudnessI)];
    if (libraryId) {
      conditions.push(eq(books.libraryId, libraryId));
    }
    return this.deps.db
      .select({ id: books.id })
      .from(books)
      .where(and(...conditions))
      .all()
      .map((r) => r.id);
  }

  private waitForBatchJob(jobId: string): Promise<BatchJobState | null> {
    const isSettled = (status: BatchJobState['status']): boolean =>
      status === 'completed' ||
      status === 'failed' ||
      status === 'cancelled' ||
      status === 'paused';

    if (this.isStopping()) {
      return Promise.resolve(null);
    }

    const current = this.deps.batchJobs.getJob(jobId);
    if (!current) {
      return Promise.resolve(null);
    }
    if (isSettled(current.status)) {
      return Promise.resolve(current);
    }

    return new Promise((resolve) => {
      let settled = false;
      const finish = (job: BatchJobState | null) => {
        if (settled) return;
        settled = true;
        unsubscribe();
        this.waitCleanups.delete(onStop);
        resolve(job);
      };
      const onStop = () => finish(null);

      const unsubscribe = this.deps.events.subscribe((event) => {
        if (event.type === 'batch_progress' && event.job.jobId === jobId) {
          if (isSettled(event.job.status)) {
            finish(event.job);
          }
        }
      });
      this.waitCleanups.add(onStop);

      // Re-check immediately in case it finished/disappeared before subscribe
      if (this.isStopping()) {
        finish(null);
        return;
      }
      const afterSub = this.deps.batchJobs.getJob(jobId);
      if (!afterSub) {
        finish(null);
      } else if (isSettled(afterSub.status)) {
        finish(afterSub);
      }
    });
  }

  private pruneOldRuns(taskId: string): void {
    const runs = this.deps.db
      .select({ id: scheduledTaskRuns.id })
      .from(scheduledTaskRuns)
      .where(eq(scheduledTaskRuns.taskId, taskId))
      .orderBy(desc(scheduledTaskRuns.startedAt))
      .all();

    if (runs.length <= MAX_RUNS_PER_TASK) return;
    const toDelete = runs.slice(MAX_RUNS_PER_TASK).map((r) => r.id);
    this.deps.db.delete(scheduledTaskRuns).where(inArray(scheduledTaskRuns.id, toDelete)).run();
  }
}
