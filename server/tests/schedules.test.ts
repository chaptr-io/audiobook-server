import { afterEach, describe, expect, test } from 'bun:test';
import { TaskScheduler } from '../src/services/scheduler';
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
});
