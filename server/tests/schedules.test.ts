import { afterEach, describe, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import { scheduledTasks } from '../src/db/schema';
import { MISSED_RUN_GRACE_MS, TaskScheduler } from '../src/services/scheduler';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

let ctx: TestContext | null = null;

afterEach(() => {
  ctx?.cleanup();
  ctx = null;
});

describe('admin scheduled tasks API & service', () => {
  test('seeds default schedules, enforces admin auth, supports CRUD and manual run', async () => {
    const testCtx = createTestContext();
    ctx = testCtx;
    const scheduler = new TaskScheduler(testCtx.deps);
    testCtx.deps.scheduler = scheduler;
    scheduler.ensureDefaultSchedules();

    const admin = await registerUser(testCtx.app, 'admin', 'adminpass123');
    const user = await registerUser(testCtx.app, 'listener', 'userpass1234');
    const adminToken = admin.body.accessToken;
    const userToken = user.body.accessToken;

    // Non-admin is rejected
    const forbiddenRes = await testCtx.app.request('/api/admin/schedules', {
      headers: { Authorization: `Bearer ${userToken}` },
    });
    expect(forbiddenRes.status).toBe(403);

    // Admin sees 5 seeded defaults
    const listRes = await testCtx.app.request('/api/admin/schedules', {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(listRes.status).toBe(200);
    const listData = (await listRes.json()) as {
      tasks: Array<{ id: string; taskType: string; enabled: boolean }>;
    };
    expect(listData.tasks.length).toBe(5);
    const recycleTask = listData.tasks.find((t) => t.taskType === 'recycle_bin_purge');
    expect(recycleTask?.enabled).toBe(true);
    const backupTask = listData.tasks.find((t) => t.taskType === 'database_backup');
    expect(backupTask?.enabled).toBe(true);

    // Preview cron
    const previewRes = await testCtx.app.request('/api/admin/schedules/preview-cron', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ cronExpression: '0 3 * * *' }),
    });
    expect(previewRes.status).toBe(200);
    const previewData = (await previewRes.json()) as { valid: boolean; nextRunAt: string | null };
    expect(previewData.valid).toBe(true);
    expect(previewData.nextRunAt).toBeTruthy();

    // Create custom schedule
    const createRes = await testCtx.app.request('/api/admin/schedules', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'Custom Purge',
        taskType: 'recycle_bin_purge',
        enabled: true,
        scheduleConfig: { mode: 'daily', hour: 2, minute: 30 },
        options: {},
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { task: { id: string; cronExpression: string } };
    expect(created.task.cronExpression).toBe('30 2 * * *');

    // Trigger manual run on recycle_bin_purge
    const runRes = await testCtx.app.request(`/api/admin/schedules/${created.task.id}/run`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(runRes.status).toBe(202);

    // Wait briefly for async recycle_bin_purge to finish
    await new Promise((r) => setTimeout(r, 80));

    const runsRes = await testCtx.app.request(`/api/admin/schedules/${created.task.id}/runs`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(runsRes.status).toBe(200);
    const runsData = (await runsRes.json()) as { runs: Array<{ status: string; trigger: string }> };
    expect(runsData.runs.length).toBeGreaterThanOrEqual(1);
    expect(runsData.runs[0]?.trigger).toBe('manual');
    expect(runsData.runs[0]?.status).toBe('completed');

    // Update schedule
    const patchRes = await testCtx.app.request(`/api/admin/schedules/${created.task.id}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ enabled: false, name: 'Paused Purge' }),
    });
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as {
      task: { enabled: boolean; name: string; nextRunAt: string | null };
    };
    expect(patched.task.enabled).toBe(false);
    expect(patched.task.name).toBe('Paused Purge');
    expect(patched.task.nextRunAt).toBeNull();

    // Delete schedule
    const delRes = await testCtx.app.request(`/api/admin/schedules/${created.task.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(delRes.status).toBe(200);
  });

  test('catches up missed scheduled runs within grace window on startup', async () => {
    const testCtx = createTestContext();
    ctx = testCtx;
    const scheduler = new TaskScheduler(testCtx.deps);
    testCtx.deps.scheduler = scheduler;

    const now = new Date('2026-12-07T12:02:00.000Z');
    const missedRecentIso = new Date(now.getTime() - 2 * 60 * 1000).toISOString();
    const missedStaleIso = new Date(now.getTime() - (MISSED_RUN_GRACE_MS + 60_000)).toISOString();

    // 1. Enabled task missed 2 minutes ago -> should catch up on startup
    const catchupTask = scheduler.createTask({
      name: 'Recent Missed Purge',
      taskType: 'recycle_bin_purge',
      enabled: true,
      scheduleConfig: { mode: 'daily', hour: 4, minute: 0 },
      options: {},
    });
    testCtx.deps.db
      .update(scheduledTasks)
      .set({ nextRunAt: missedRecentIso })
      .where(eq(scheduledTasks.id, catchupTask.id))
      .run();

    // 2. Enabled task missed > 15 minutes ago -> should be skipped and advanced
    const staleTask = scheduler.createTask({
      name: 'Stale Missed Purge',
      taskType: 'recycle_bin_purge',
      enabled: true,
      scheduleConfig: { mode: 'daily', hour: 4, minute: 0 },
      options: {},
    });
    testCtx.deps.db
      .update(scheduledTasks)
      .set({ nextRunAt: missedStaleIso })
      .where(eq(scheduledTasks.id, staleTask.id))
      .run();

    // 3. Disabled task with a recent nextRunAt -> should clear nextRunAt and not run
    const disabledTask = scheduler.createTask({
      name: 'Disabled Missed Purge',
      taskType: 'recycle_bin_purge',
      enabled: false,
      scheduleConfig: { mode: 'daily', hour: 4, minute: 0 },
      options: {},
    });
    testCtx.deps.db
      .update(scheduledTasks)
      .set({ nextRunAt: missedRecentIso })
      .where(eq(scheduledTasks.id, disabledTask.id))
      .run();

    // 4. Enabled task whose lastRunAt is already >= missed nextRunAt -> should not re-run
    const alreadyRanTask = scheduler.createTask({
      name: 'Already Ran Purge',
      taskType: 'recycle_bin_purge',
      enabled: true,
      scheduleConfig: { mode: 'daily', hour: 4, minute: 0 },
      options: {},
    });
    testCtx.deps.db
      .update(scheduledTasks)
      .set({ nextRunAt: missedRecentIso, lastRunAt: missedRecentIso })
      .where(eq(scheduledTasks.id, alreadyRanTask.id))
      .run();

    try {
      scheduler.start(now);
      await new Promise((r) => setTimeout(r, 80));

      const catchupRuns = scheduler.getTaskRuns(catchupTask.id);
      expect(catchupRuns.length).toBe(1);
      expect(catchupRuns[0]?.trigger).toBe('scheduled');
      expect(catchupRuns[0]?.status).toBe('completed');
      const catchupAfter = scheduler.getTask(catchupTask.id);
      expect(catchupAfter?.nextRunAt).toBeTruthy();
      expect(Date.parse(catchupAfter!.nextRunAt!)).toBeGreaterThan(now.getTime());

      const staleRuns = scheduler.getTaskRuns(staleTask.id);
      expect(staleRuns.length).toBe(0);
      const staleAfter = scheduler.getTask(staleTask.id);
      expect(staleAfter?.nextRunAt).toBeTruthy();
      expect(Date.parse(staleAfter!.nextRunAt!)).toBeGreaterThan(now.getTime());

      const disabledRuns = scheduler.getTaskRuns(disabledTask.id);
      expect(disabledRuns.length).toBe(0);
      const disabledAfter = scheduler.getTask(disabledTask.id);
      expect(disabledAfter?.nextRunAt).toBeNull();

      const alreadyRanRuns = scheduler.getTaskRuns(alreadyRanTask.id);
      expect(alreadyRanRuns.length).toBe(0);
      const alreadyRanAfter = scheduler.getTask(alreadyRanTask.id);
      expect(alreadyRanAfter?.nextRunAt).toBeTruthy();
      expect(Date.parse(alreadyRanAfter!.nextRunAt!)).toBeGreaterThan(now.getTime());
    } finally {
      scheduler.stop();
    }
  });
});
