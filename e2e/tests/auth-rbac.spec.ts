import { expect, test } from '@playwright/test';

test.describe('Auth & RBAC E2E', () => {
  test('rejects invalid login credentials and enforces admin-only batch delete for standard users', async ({
    page,
    request,
  }) => {
    // Ensure the admin account exists (either registered in smoke.spec.ts or fresh container)
    const statusRes = await request.get('/api/auth/status');
    expect(statusRes.ok()).toBe(true);
    const status = (await statusRes.json()) as { isInitialSetup?: boolean };

    let adminToken: string;
    if (status.isInitialSetup) {
      const regRes = await request.post('/api/auth/register', {
        data: {
          username: 'e2eadmin',
          password: 'e2e-password-123',
          deviceName: 'E2E Admin',
          setCookies: false,
        },
      });
      expect(regRes.ok()).toBe(true);
      adminToken = ((await regRes.json()) as { accessToken: string }).accessToken;
      expect(adminToken).toBeTruthy();
    } else {
      const loginRes = await request.post('/api/auth/login', {
        data: {
          username: 'e2eadmin',
          password: 'e2e-password-123',
          deviceName: 'E2E Admin',
          setCookies: false,
        },
      });
      expect(loginRes.ok()).toBe(true);
      adminToken = ((await loginRes.json()) as { accessToken: string }).accessToken;
      expect(adminToken).toBeTruthy();
    }

    // 1. UI rejects wrong password cleanly
    await page.goto('/');
    await page.getByRole('textbox', { name: 'Username' }).fill('e2eadmin');
    await page.getByRole('textbox', { name: 'Password' }).fill('definitely-wrong-password');
    await page
      .locator('form')
      .getByRole('button', { name: /sign in|create account/i })
      .click();
    await expect(page.getByText(/invalid username or password/i)).toBeVisible();

    // 2. Create a non-admin user via admin API (or reuse if retrying)
    const regularUsername = `e2euser_${Date.now()}`;
    const createUserRes = await request.post('/api/admin/users', {
      headers: { Authorization: `Bearer ${adminToken}` },
      data: {
        username: regularUsername,
        password: 'user-password-123',
        role: 'user',
      },
    });
    expect(createUserRes.ok()).toBe(true);

    // 3. Log in as non-admin user and verify admin-only endpoints return 403
    const userLoginRes = await request.post('/api/auth/login', {
      data: {
        username: regularUsername,
        password: 'user-password-123',
        deviceName: 'E2E User',
        setCookies: false,
      },
    });
    expect(userLoginRes.ok()).toBe(true);
    const userToken = ((await userLoginRes.json()) as { accessToken: string }).accessToken;
    expect(userToken).toBeTruthy();

    const batchDeleteRes = await request.post('/api/books/batch/delete/start', {
      headers: { Authorization: `Bearer ${userToken}` },
      data: {
        bookIds: ['00000000-0000-0000-0000-000000000000'],
        mode: 'recycle_bin',
      },
    });
    expect(batchDeleteRes.status()).toBe(403);

    // 4. Sign in as the non-admin user in the UI, verify Admin nav is hidden & /admin redirects away
    await page.goto('/');
    await page.getByRole('textbox', { name: 'Username' }).fill(regularUsername);
    await page.getByRole('textbox', { name: 'Password' }).fill('user-password-123');
    await page
      .locator('form')
      .getByRole('button', { name: /sign in|create account/i })
      .click();
    await expect(page.getByRole('link', { name: /library/i }).first()).toBeVisible();
    await expect(page.getByRole('link', { name: /^admin$/i })).toHaveCount(0);

    await page.goto('/admin');
    await expect(page).not.toHaveURL(/\/admin/);

    // 5. Sign out via API/UI and verify session is revoked and login screen returns
    const logoutStatus = await page.evaluate(async () => {
      const res = await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
      return res.status;
    });
    expect(logoutStatus).toBe(200);
    await page.reload();
    await expect(page.getByRole('textbox', { name: 'Username' })).toBeVisible();
  });
});
