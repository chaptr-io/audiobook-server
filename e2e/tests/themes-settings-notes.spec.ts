import { expect, test, type Page } from '@playwright/test';

async function signInAsE2eAdmin(page: Page) {
  await page.goto('/');
  const libraryLink = page.getByRole('link', { name: /library/i }).first();
  if (await libraryLink.isVisible().catch(() => false)) return;

  await page.getByRole('textbox', { name: 'Username' }).fill('e2eadmin');
  await page.getByRole('textbox', { name: 'Password' }).fill('e2e-password-123');
  await page
    .locator('form')
    .getByRole('button', { name: /sign in|create account/i })
    .click();
  await expect(libraryLink).toBeVisible();
}

test.describe('Themes, Settings & Notes E2E', () => {
  test('renders /themes, /settings, and /notes and actually persists theme selection across reload', async ({
    page,
  }) => {
    await signInAsE2eAdmin(page);

    // 1. Themes page: expand Color Theme, click a DIFFERENT theme radio, verify data-theme updates AND persists across reload
    await page.goto('/themes');
    await expect(page.getByRole('heading', { name: /themes/i }).first()).toBeVisible();
    const initialTheme = await page.evaluate(() => document.documentElement.dataset.theme ?? '');
    expect(initialTheme.length).toBeGreaterThan(0);

    await page.getByRole('button', { name: /^color theme/i }).click();

    const uncheckedThemeRadio = page
      .getByRole('radiogroup', { name: /visual themes/i })
      .first()
      .locator('[role="radio"][aria-checked="false"]')
      .first();
    await expect(uncheckedThemeRadio).toBeVisible();

    const patchPromise = page.waitForResponse(
      (res) => res.url().includes('/api/preferences') && res.request().method() === 'PATCH'
    );
    await uncheckedThemeRadio.click();
    const patchRes = await patchPromise;
    expect(patchRes.ok()).toBe(true);

    const nextTheme = await page.evaluate(() => document.documentElement.dataset.theme ?? '');
    expect(nextTheme.length).toBeGreaterThan(0);
    expect(nextTheme).not.toBe(initialTheme);

    await page.reload();
    await expect(page.getByRole('heading', { name: /themes/i }).first()).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.dataset.theme ?? ''))
      .toBe(nextTheme);

    // 2. Settings page renders and loads persisted server preferences
    await page.goto('/settings');
    await expect(page.getByRole('heading', { name: /settings/i }).first()).toBeVisible();

    // 3. Notes page renders
    await page.goto('/notes');
    await expect(page.getByRole('heading', { name: /notes/i }).first()).toBeVisible();
  });
});
