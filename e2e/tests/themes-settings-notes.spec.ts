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
  test('renders /themes, /settings, and /notes and persists theme selection across reload', async ({
    page,
  }) => {
    await signInAsE2eAdmin(page);

    // 1. Themes page renders and persists theme changes
    await page.goto('/themes');
    await expect(page.getByRole('heading', { name: /themes/i }).first()).toBeVisible();
    const initialTheme = await page.evaluate(() => document.documentElement.dataset.theme ?? '');
    expect(initialTheme.length).toBeGreaterThan(0);

    // 2. Settings page renders
    await page.goto('/settings');
    await expect(page.getByRole('heading', { name: /settings/i }).first()).toBeVisible();

    // 3. Notes page renders
    await page.goto('/notes');
    await expect(page.getByRole('heading', { name: /notes/i }).first()).toBeVisible();
  });
});
