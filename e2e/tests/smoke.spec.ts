import { expect, test } from '@playwright/test';

test.describe.serial('Audiobook Server E2E Smoke', () => {
  test('registers first admin, scans seeded audiobook, searches via FTS5, plays audio, and verifies Admin Backups + modal Back button', async ({
    page,
  }) => {
    // 1. First-user registration on fresh ephemeral DB (or sign-in if retrying against same container)
    await page.goto('/');
    const authSubmitBtn = page
      .locator('form')
      .getByRole('button', { name: /create account|sign in/i });
    await expect(authSubmitBtn).toBeVisible();

    await page.getByRole('textbox', { name: 'Username' }).fill('e2eadmin');
    await page.getByRole('textbox', { name: 'Password' }).fill('e2e-password-123');
    await authSubmitBtn.click();

    // Verify authenticated app shell loads
    await expect(page.getByRole('link', { name: /library/i }).first()).toBeVisible();

    // 2. Reload page and verify HttpOnly cookie session persists
    await page.reload();
    await expect(page.getByRole('link', { name: /library/i }).first()).toBeVisible();

    // 3. Trigger library scan via authenticated browser context and wait for completion
    const scanResult = await page.evaluate(async () => {
      const libsRes = await fetch('/api/libraries', { credentials: 'include' });
      const libsData = (await libsRes.json()) as {
        items?: Array<{ id: string }>;
        libraries?: Array<{ id: string }>;
      };
      const libId = (libsData.items ?? libsData.libraries ?? [])[0]?.id;
      if (!libId) throw new Error(`No library returned: ${JSON.stringify(libsData)}`);
      const scanRes = await fetch('/api/admin/scan', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ libraryId: libId }),
      });
      if (!scanRes.ok) {
        throw new Error(`Scan request failed: ${scanRes.status}`);
      }
      // Poll until the seeded book appears
      for (let i = 0; i < 40; i += 1) {
        const booksRes = await fetch(`/api/books?libraryId=${encodeURIComponent(libId)}`, {
          credentials: 'include',
        });
        const booksData = (await booksRes.json()) as {
          total: number;
          items: Array<{ id: string; title: string }>;
        };
        if (booksData.total > 0) {
          return { libId, book: booksData.items[0] };
        }
        await new Promise((r) => setTimeout(r, 300));
      }
      throw new Error('Timed out waiting for scanned audiobook');
    });

    expect(scanResult.book.title).toContain('Smoke Test');

    // 4. Verify FTS5 prefix + multi-word search via API & Library UI
    const ftsMatchCount = await page.evaluate(async (libId) => {
      const res = await fetch(
        `/api/books?libraryId=${encodeURIComponent(libId)}&search=${encodeURIComponent('smoke brandon')}&sort=relevance`,
        { credentials: 'include' }
      );
      const data = (await res.json()) as { total: number };
      return data.total;
    }, scanResult.libId);
    expect(ftsMatchCount).toBe(1);

    await page.goto('/library');
    await expect(page.getByText('Smoke Test Audiobook').first()).toBeVisible();

    // 5. Open Book Detail and start playback
    await page.getByText('Smoke Test Audiobook').first().click();
    await expect(page).toHaveURL(new RegExp(`/books/${scanResult.book.id}`));
    await expect(page.getByRole('heading', { name: /smoke test audiobook/i })).toBeVisible();

    const playBtn = page.getByRole('button', { name: /^(play|resume|listen)/i }).first();
    await playBtn.click();

    // Persistent player bar should appear and load the MP3 stream without playback errors
    await expect(
      page.getByRole('link', { name: /view smoke test audiobook details/i })
    ).toBeVisible();
    await expect(page.getByRole('button', { name: '1x' })).toBeVisible();
    await expect(page.getByText(/audio file could not be loaded/i)).toHaveCount(0);

    // 6. Navigate to Admin → Backups, expand & unlock Create Backup, create a backup, and verify Back button closes ConfirmModal
    await page.goto('/admin?tab=backups');
    await page.getByRole('button', { name: /^create backup/i }).click();
    await page.getByRole('button', { name: /unlock create backup/i }).click();
    await expect(page.getByRole('button', { name: /back up now/i })).toBeVisible();

    await page.getByRole('button', { name: /back up now/i }).click();
    await expect(page.getByRole('button', { name: /back up now/i })).toBeEnabled();

    // Clear or minimize any floating BatchJobToast stack so it doesn't overlap right-aligned panel controls
    const clearAllBtn = page.getByRole('button', { name: /clear all/i }).first();
    if (await clearAllBtn.isVisible().catch(() => false)) {
      await clearAllBtn.click();
    } else {
      const minimizeBtn = page.getByRole('button', { name: /minimize notifications/i }).first();
      if (await minimizeBtn.isVisible().catch(() => false)) {
        await minimizeBtn.click();
      }
    }

    const savedBackupsToggle = page.getByRole('button', { name: /^saved backups/i });
    await savedBackupsToggle.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await savedBackupsToggle.click();

    const unlockSavedBackupsBtn = page.getByRole('button', { name: /unlock saved backups/i });
    await unlockSavedBackupsBtn.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await unlockSavedBackupsBtn.click();
    await expect(page.getByText(/audiobook-backup-.*\.tar\.gz/).first()).toBeVisible();

    // Center the Delete backup button so the fixed bottom PlayerBar cannot intercept clicks
    const deleteBackupBtn = page.getByTitle('Delete backup').first();
    await deleteBackupBtn.evaluate((el) => el.scrollIntoView({ block: 'center' }));

    // Open Delete confirmation modal and press browser Back -> modal closes while staying on /admin?tab=backups
    await deleteBackupBtn.click();
    await expect(page.getByRole('heading', { name: /delete backup\?/i })).toBeVisible();

    await page.goBack();
    await expect(page.getByRole('heading', { name: /delete backup\?/i })).toBeHidden();
    await expect(page).toHaveURL(/\/admin\?tab=backups/);
  });
});
