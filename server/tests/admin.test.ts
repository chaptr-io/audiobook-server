import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

describe('Admin Routes', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('scopes GET /api/admin/filesystem to configured media roots and hides parentPath at root', async () => {
    ctx = createTestContext({ ALLOW_REGISTRATION: 'true' });
    const admin = await registerUser(ctx.app, 'admin_fs', 'secretpass123');
    const listener = await registerUser(ctx.app, 'listener_fs', 'secretpass123');

    const subDir = join(ctx.audiobooksDir, 'Fantasy');
    mkdirSync(subDir, { recursive: true });

    // Non-admin is forbidden
    const userRes = await ctx.app.request('/api/admin/filesystem', {
      headers: { Authorization: `Bearer ${listener.body.accessToken}` },
    });
    expect(userRes.status).toBe(403);

    // Default root (AUDIOBOOKS_DIR) succeeds with parentPath = null
    const rootRes = await ctx.app.request('/api/admin/filesystem', {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(rootRes.status).toBe(200);
    const rootBody = (await rootRes.json()) as {
      currentPath: string;
      parentPath: string | null;
      directories: Array<{ name: string; fullPath: string }>;
    };
    expect(rootBody.parentPath).toBeNull();
    expect(rootBody.directories.map((d) => d.name)).toContain('Fantasy');

    // Subdirectory inside root succeeds and reports parentPath = root
    const subRes = await ctx.app.request(
      `/api/admin/filesystem?path=${encodeURIComponent(subDir)}`,
      { headers: { Authorization: `Bearer ${admin.body.accessToken}` } }
    );
    expect(subRes.status).toBe(200);
    const subBody = (await subRes.json()) as { parentPath: string | null };
    expect(subBody.parentPath).toBe(rootBody.currentPath);

    // Path outside configured media roots is rejected
    const outsideRes = await ctx.app.request('/api/admin/filesystem?path=/etc', {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(outsideRes.status).toBe(400);
  });

  it('lists and updates users (admin only)', async () => {
    ctx = createTestContext({ ALLOW_REGISTRATION: 'true' });
    const admin = await registerUser(ctx.app, 'admin_u', 'secretpass123');
    const listener = await registerUser(ctx.app, 'listener_u', 'secretpass123');

    const listRes = await ctx.app.request('/api/admin/users', {
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as { users: Array<{ id: string; username: string }> };
    expect(listBody.users.map((u) => u.username)).toContain('listener_u');

    const patchRes = await ctx.app.request(`/api/admin/users/${listener.body.user.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${admin.body.accessToken}`,
      },
      body: JSON.stringify({ canDownload: false }),
    });
    expect(patchRes.status).toBe(200);
    const patchBody = (await patchRes.json()) as {
      user: { permissions: { canDownload: boolean } };
    };
    expect(patchBody.user.permissions.canDownload).toBe(false);
  });
});
