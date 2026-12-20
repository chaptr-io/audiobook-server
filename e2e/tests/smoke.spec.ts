import { expect, test } from '@playwright/test';

test.describe.serial('Advanced Audiobook Server E2E Smoke', () => {
  test('registers first admin, scans seeded audiobook, searches via FTS5, plays audio, and verifies Admin Backups + modal Back button', async ({
    page,
  }, testInfo) => {
    // 1. First-user registration on fresh ephemeral DB (allow sign-in only on Playwright retries)
    await page.goto('/');
    const authSubmitBtn = page
      .locator('form')
      .getByRole('button', { name: testInfo.retry === 0 ? /create account/i : /create account|sign in/i });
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
    const libId = await page.evaluate(async () => {
      const libsRes = await fetch('/api/libraries', { credentials: 'include' });
      const libsData = (await libsRes.json()) as {
        items?: Array<{ id: string }>;
        libraries?: Array<{ id: string }>;
      };
      const id = (libsData.items ?? libsData.libraries ?? [])[0]?.id;
      if (!id) throw new Error(`No library returned: ${JSON.stringify(libsData)}`);
      const scanRes = await fetch('/api/admin/scan', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ libraryId: id }),
      });
      if (!scanRes.ok) {
        throw new Error(`Scan request failed: ${scanRes.status}`);
      }
      return id;
    });

    let scannedBook: { id: string; title: string } | undefined;
    await expect
      .poll(
        async () => {
          const item = await page.evaluate(async (id) => {
            const booksRes = await fetch(`/api/books?libraryId=${encodeURIComponent(id)}`, {
              credentials: 'include',
            });
            const booksData = (await booksRes.json()) as {
              total: number;
              items: Array<{ id: string; title: string }>;
            };
            return booksData.total > 0 ? booksData.items[0] : undefined;
          }, libId);
          scannedBook = item;
          return item?.title;
        },
        { timeout: 15_000, intervals: [300] }
      )
      .toContain('Smoke Test');

    const scanResult = { libId, book: scannedBook! };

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

    const streamResponsePromise = page.waitForResponse(
      (res) => res.url().includes('/stream') && (res.status() === 200 || res.status() === 206),
      { timeout: 10_000 }
    );
    const playBtn = page.getByRole('button', { name: /^(play|resume|listen)/i }).first();
    await playBtn.click();

    // Persistent player bar should appear and load the MP3 stream without playback errors
    const streamResponse = await streamResponsePromise;
    expect([200, 206]).toContain(streamResponse.status());
    await expect(
      page.getByRole('link', { name: /view smoke test audiobook details/i })
    ).toBeVisible();
    await expect(page.getByRole('button', { name: '1x' })).toBeVisible();
    await expect(page.getByText(/audio file could not be loaded/i)).toHaveCount(0);

    // 5b. Verify metadata embedding (server/scripts/mutagen_tag.py) succeeds in the production container
    const embedJobId = await page.evaluate(async (bookId) => {
      const res = await fetch(`/api/books/${encodeURIComponent(bookId)}/embed`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      if (!res.ok) {
        throw new Error(`Embed start failed: ${res.status} ${await res.text()}`);
      }
      const data = (await res.json()) as { jobId?: string };
      if (!data.jobId) throw new Error(`Missing jobId in embed response: ${JSON.stringify(data)}`);
      return data.jobId;
    }, scanResult.book.id);

    await expect
      .poll(
        async () =>
          page.evaluate(async (bookId) => {
            const res = await fetch(`/api/books/${encodeURIComponent(bookId)}/embed`, {
              credentials: 'include',
            });
            if (!res.ok) return `http_${res.status}`;
            const data = (await res.json()) as {
              job?: { status?: string; error?: string };
              status?: string;
              error?: string;
            };
            const status = data.job?.status ?? data.status;
            const error = data.job?.error ?? data.error;
            return status === 'failed' ? `failed:${error ?? 'unknown'}` : status;
          }, scanResult.book.id),
        { timeout: 15_000, intervals: [300] }
      )
      .toBe('completed');

    // 6. Navigate to Admin → Backups, expand Create Backup, create a backup, and verify Back button closes ConfirmModal
    await page.goto('/admin?tab=backups');
    await page.getByRole('button', { name: /^create backup/i }).click();
    await expect(page.getByRole('button', { name: /back up now/i })).toBeVisible();

    const backupResponsePromise = page.waitForResponse(
      (res) => res.url().includes('/api/admin/backups') && res.request().method() === 'POST'
    );
    await page.getByRole('button', { name: /back up now/i }).click();
    const backupResponse = await backupResponsePromise;
    expect(backupResponse.ok()).toBe(true);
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

    // 7. Verify mobile viewport renders navigation cleanly without horizontal overflow
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/library');
    await expect(page.getByText('Smoke Test Audiobook').first()).toBeVisible();
    const hasOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 2
    );
    expect(hasOverflow).toBe(false);
  });
});
