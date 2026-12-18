import { afterEach, describe, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import { books, libraries, scheduledTasks } from '../src/db/schema';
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

    // Admin sees 6 seeded defaults
    const listRes = await testCtx.app.request('/api/admin/schedules', {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(listRes.status).toBe(200);
    const listData = (await listRes.json()) as {
      tasks: Array<{ id: string; taskType: string; enabled: boolean }>;
    };
    expect(listData.tasks.length).toBe(6);
    const recycleTask = listData.tasks.find((t) => t.taskType === 'recycle_bin_purge');
    expect(recycleTask?.enabled).toBe(true);
    const backupTask = listData.tasks.find((t) => t.taskType === 'database_backup');
    expect(backupTask?.enabled).toBe(true);
    const authorsTask = listData.tasks.find((t) => t.taskType === 'audible_authors_check');
    expect(authorsTask?.enabled).toBe(false);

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

  test('refresh_ratings respects skipRatingsCheckedWithinDays and stamps ratingCheckedAt', async () => {
    const testCtx = createTestContext();
    ctx = testCtx;
    const scheduler = new TaskScheduler(testCtx.deps);
    testCtx.deps.scheduler = scheduler;

    const admin = await registerUser(testCtx.app, 'admin', 'adminpass123');
    const adminToken = admin.body.accessToken;

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const tenDaysAgoIso = new Date(nowMs - 10 * 24 * 60 * 60 * 1000).toISOString();
    const twoDaysAgoIso = new Date(nowMs - 2 * 24 * 60 * 60 * 1000).toISOString();

    const libId = '00000000-0000-4000-8000-000000000099';
    testCtx.deps.db
      .insert(libraries)
      .values({ id: libId, name: 'Main', createdAt: nowIso, updatedAt: nowIso })
      .run();

    const bookNeverCheckedId = '00000000-0000-4000-8000-000000000201';
    const bookStaleId = '00000000-0000-4000-8000-000000000202';
    const bookRecentId = '00000000-0000-4000-8000-000000000203';

    testCtx.deps.db
      .insert(books)
      .values([
        {
          id: bookNeverCheckedId,
          libraryId: libId,
          relativePath: 'book-never',
          title: 'Never Checked',
          asin: 'B000NEVER01',
          rating: 4.2,
          ratingCount: 50,
          ratingSource: 'audible',
          ratingCheckedAt: null,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        {
          id: bookStaleId,
          libraryId: libId,
          relativePath: 'book-stale',
          title: 'Stale Check',
          asin: 'B000STALE01',
          rating: 4.5,
          ratingCount: 100,
          ratingSource: 'audible',
          ratingCheckedAt: tenDaysAgoIso,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        {
          id: bookRecentId,
          libraryId: libId,
          relativePath: 'book-recent',
          title: 'Recent Check',
          asin: 'B000RECENT1',
          rating: 4.9,
          ratingCount: 500,
          ratingSource: 'audible',
          ratingCheckedAt: twoDaysAgoIso,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
      ])
      .run();

    const fetchedAsins: string[] = [];
    testCtx.deps.fetchFn = (async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('B000NEVER01')) {
        fetchedAsins.push('B000NEVER01');
        return new Response(
          JSON.stringify({
            product: {
              asin: 'B000NEVER01',
              title: 'Never Checked',
              rating: {
                overall_distribution: { display_average_rating: 4.7, num_ratings: 120 },
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('B000STALE01')) {
        fetchedAsins.push('B000STALE01');
        return new Response(
          JSON.stringify({
            product: {
              asin: 'B000STALE01',
              title: 'Stale Check',
              rating: {
                overall_distribution: { display_average_rating: 4.5, num_ratings: 100 },
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('B000RECENT1')) {
        fetchedAsins.push('B000RECENT1');
      }
      return new Response(JSON.stringify({}), { status: 404 });
    }) as typeof fetch;

    const createRes = await testCtx.app.request('/api/admin/schedules', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'Refresh Ratings Weekly',
        taskType: 'refresh_ratings',
        enabled: true,
        scheduleConfig: { mode: 'daily', hour: 3, minute: 0 },
        options: { libraryId: libId, region: 'us', skipRatingsCheckedWithinDays: 7 },
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      task: { id: string; options: { skipRatingsCheckedWithinDays?: number } };
    };
    expect(created.task.options.skipRatingsCheckedWithinDays).toBe(7);

    // First run: checks never-checked (even though it already has a rating) and stale, skips recent
    await scheduler.triggerTask(created.task.id, 'manual');
    for (let i = 0; i < 40; i++) {
      const runs = scheduler.getTaskRuns(created.task.id);
      if (runs[0]?.status !== 'running') break;
      await new Promise((r) => setTimeout(r, 30));
    }

    expect(fetchedAsins.sort()).toEqual(['B000NEVER01', 'B000STALE01']);

    const neverAfter = testCtx.deps.db
      .select()
      .from(books)
      .where(eq(books.id, bookNeverCheckedId))
      .get()!;
    expect(neverAfter.rating).toBe(4.7);
    expect(neverAfter.ratingCount).toBe(120);
    expect(neverAfter.ratingCheckedAt).toBeTruthy();

    const staleAfter = testCtx.deps.db.select().from(books).where(eq(books.id, bookStaleId)).get()!;
    expect(staleAfter.rating).toBe(4.5);
    expect(Date.parse(staleAfter.ratingCheckedAt!)).toBeGreaterThan(Date.parse(tenDaysAgoIso));

    const recentAfter = testCtx.deps.db
      .select()
      .from(books)
      .where(eq(books.id, bookRecentId))
      .get()!;
    expect(recentAfter.ratingCheckedAt).toBe(twoDaysAgoIso);

    // Second run immediately: all 3 books were checked within 7 days -> 0 lookups
    fetchedAsins.length = 0;
    await scheduler.triggerTask(created.task.id, 'manual');
    for (let i = 0; i < 40; i++) {
      const runs = scheduler.getTaskRuns(created.task.id);
      if (runs[0]?.status !== 'running') break;
      await new Promise((r) => setTimeout(r, 30));
    }

    expect(fetchedAsins).toEqual([]);
    const latestRun = scheduler.getTaskRuns(created.task.id)[0];
    expect(latestRun?.status).toBe('completed');
    expect(latestRun?.summary).toContain('checked within the last 7 days');
  });
});
