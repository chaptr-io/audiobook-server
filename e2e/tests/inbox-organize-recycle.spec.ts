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

test.describe('Inbox, Organize & Recycle Bin E2E', () => {
  test('scans seeded inbox audiobook, imports it into library, opens organize preview, and soft-deletes + restores via Recycle Bin', async ({
    page,
  }) => {
    await signInAsE2eAdmin(page);

    // 1. Navigate to /inbox and scan the seeded /inbox mount
    await page.goto('/inbox');
    await expect(page.getByRole('heading', { name: /inbox/i }).first()).toBeVisible();

    const scanBtn = page.getByRole('button', { name: /scan inbox/i }).first();
    await expect(scanBtn).toBeVisible();
    await scanBtn.click();

    // Confirm scan modal if shown
    const confirmScanBtn = page
      .getByRole('dialog')
      .getByRole('button', { name: /scan|start/i })
      .first();
    if (await confirmScanBtn.isVisible({ timeout: 2_000 }).catch(() => false)) {
      await confirmScanBtn.click();
    }

    await expect(page.getByText(/Inbox E2E Book/i).first()).toBeVisible({ timeout: 20_000 });

    // 2. Select and import the scanned inbox item through the real Inbox UI
    await page.getByRole('checkbox', { name: /select inbox e2e book/i }).check();
    const importBtn = page.getByRole('button', { name: /import selected \(1\)/i });
    await expect(importBtn).toBeEnabled();
    await importBtn.click();

    const confirmImportBtn = page
      .getByRole('dialog')
      .getByRole('button', { name: /^import \d+ book/i })
      .first();
    if (await confirmImportBtn.isVisible({ timeout: 2_000 }).catch(() => false)) {
      await confirmImportBtn.click();
    }

    // Wait for async import job to add the book to the library
    let finalBookId: string | null = null;
    await expect
      .poll(
        async () => {
          finalBookId = await page.evaluate(async () => {
            const booksRes = await fetch('/api/books?limit=50', { credentials: 'include' });
            const data = (await booksRes.json()) as { items: Array<{ id: string; title: string }> };
            return data.items.find((b) => /Inbox E2E Book/i.test(b.title))?.id ?? null;
          });
          return finalBookId;
        },
        { timeout: 20_000, intervals: [400] }
      )
      .toBeTruthy();

    // 3. Verify Organize page renders plan for the imported book
    await page.goto(`/organize?scope=book&bookId=${encodeURIComponent(finalBookId!)}`);
    await expect(page.getByRole('heading', { name: /organize/i }).first()).toBeVisible();
    const allFilterBtn = page.getByRole('button', { name: /^all\b/i }).first();
    if (await allFilterBtn.isVisible({ timeout: 2_000 }).catch(() => false)) {
      await allFilterBtn.click();
    }
    await expect(page.locator('main').getByText(/Inbox E2E Book/i).first()).toBeVisible({
      timeout: 15_000,
    });

    // 4. Soft-delete imported book to Recycle Bin, verify it appears in Admin → Recycle Bin, and restore it
    const trashRes = await page.evaluate(async (bookId) => {
      const res = await fetch('/api/books/batch/delete/start', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookIds: [bookId], mode: 'recycle_bin' }),
      });
      return res.status;
    }, finalBookId!);
    expect([200, 202]).toContain(trashRes);

    await expect
      .poll(
        async () =>
          page.evaluate(async () => {
            const res = await fetch('/api/admin/recycle-bin', { credentials: 'include' });
            if (!res.ok) return false;
            const data = (await res.json()) as { items?: Array<{ title?: string }> };
            return (data.items ?? []).some((i) => /Inbox E2E Book/i.test(i.title ?? ''));
          }),
        { timeout: 15_000, intervals: [400] }
      )
      .toBe(true);

    await page.goto('/admin?tab=recycle-bin');
    await expect(page.getByText(/Inbox E2E Book/i).first()).toBeVisible({ timeout: 15_000 });

    // Restore from Recycle Bin (confirm dialog) and verify the book returns to Library
    const restoreBtn = page.getByRole('button', { name: /^restore$/i }).first();
    await restoreBtn.click();
    const confirmRestoreBtn = page
      .getByRole('dialog', { name: /restore audiobook/i })
      .getByRole('button', { name: /^restore$/i });
    await expect(confirmRestoreBtn).toBeVisible();
    await confirmRestoreBtn.click();
    await expect
      .poll(
        async () =>
          page.evaluate(async () => {
            const res = await fetch('/api/books?limit=50', { credentials: 'include' });
            const data = (await res.json()) as { items?: Array<{ title: string }> };
            return (data.items ?? []).some((b) => /Inbox E2E Book/i.test(b.title));
          }),
        { timeout: 15_000, intervals: [400] }
      )
      .toBe(true);
  });
});
