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

test.describe('Offline PWA Download & Queued Progress Sync E2E', () => {
  test('downloads book locally, reloads offline via Service Worker, queues offline progress + bookmark, and flushes on reconnect', async ({
    page,
    context,
  }) => {
    await signInAsE2eAdmin(page);

    const book = await page.evaluate(async () => {
      const libsRes = await fetch('/api/libraries', { credentials: 'include' });
      const libs = (await libsRes.json()) as { items?: Array<{ id: string }> };
      const libId = libs.items?.[0]?.id ?? '';
      const booksRes = await fetch(`/api/books?libraryId=${encodeURIComponent(libId)}`, {
        credentials: 'include',
      });
      const data = (await booksRes.json()) as { items: Array<{ id: string; title: string }> };
      return data.items.find((b) => /smoke test/i.test(b.title)) ?? data.items[0];
    });
    expect(book?.id).toBeTruthy();

    // Ensure Service Worker is active and controlling the page before going offline
    await page.goto(`/books/${book!.id}`);
    await expect(
      page.getByRole('heading', { name: new RegExp(book!.title, 'i') }).first()
    ).toBeVisible();
    const swControlled = await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) return false;
      await navigator.serviceWorker.ready;
      return true;
    });
    expect(swControlled).toBe(true);

    // Download the book via the real Book Detail Manage menu -> "Download for Offline"
    const downloadedBadge = page.getByLabel(/downloaded on this device/i).first();
    if (!(await downloadedBadge.isVisible().catch(() => false))) {
      await page.getByRole('button', { name: /manage book/i }).first().click();
      const downloadItem = page.getByRole('menuitem', { name: /download for offline/i }).first();
      await expect(downloadItem).toBeVisible({ timeout: 10_000 });
      await downloadItem.click();
    }
    await expect(downloadedBadge).toBeVisible({ timeout: 20_000 });

    // Verify book reaches <main> on /downloads as Downloaded (not just in persistent PlayerBar)
    await page.goto('/downloads');
    await expect(page.getByRole('heading', { name: /downloads/i }).first()).toBeVisible();
    await expect(page.locator('main').getByText(book!.title).first()).toBeVisible({
      timeout: 20_000,
    });

    // Go offline, verify SW-cached /downloads still renders and downloaded book persists in <main>
    await context.setOffline(true);
    try {
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect(page.locator('main').getByText(book!.title).first()).toBeVisible({
        timeout: 15_000,
      });

      // Queue an offline progress update directly into IndexedDB audiobook_offline_v1 (simulating offline seek)
      const offlineUpdatedAt = new Date().toISOString();
      const queuedBookmarkTitle = `Offline Synced Bookmark ${Date.now()}`;
      await page.evaluate(
        async ({ bookId, updatedAt, bmTitle }) => {
          const db = await new Promise<IDBDatabase>((resolve, reject) => {
            const req = indexedDB.open('audiobook_offline_v1');
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
          });
          const tx = db.transaction(['pendingProgress', 'pendingBookmarks'], 'readwrite');
          tx.objectStore('pendingProgress').put({
            bookId,
            trackId: null,
            positionSec: 2.1,
            overallPositionSec: 2.1,
            isFinished: false,
            updatedAt,
          });
          tx.objectStore('pendingBookmarks').put({
            id: `op-e2e-${Date.now()}`,
            bookId,
            op: 'create',
            bookmarkId: `local-bm-e2e-${Date.now()}`,
            timeSec: 2.0,
            title: bmTitle,
            createdAt: updatedAt,
          });
          await new Promise<void>((resolve, reject) => {
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
          });
          db.close();
        },
        { bookId: book!.id, updatedAt: offlineUpdatedAt, bmTitle: queuedBookmarkTitle }
      );

      // Reconnect and dispatch online event so DownloadsContext flushes the offline queue to the real server
      await context.setOffline(false);
      await page.evaluate(() => {
        window.dispatchEvent(new Event('online'));
      });

      await expect
        .poll(
          async () =>
            page.evaluate(
              async ({ bookId, bmTitle }) => {
                const [bookRes, bmRes] = await Promise.all([
                  fetch(`/api/books/${encodeURIComponent(bookId)}`, { credentials: 'include' }),
                  fetch(`/api/books/${encodeURIComponent(bookId)}/bookmarks`, {
                    credentials: 'include',
                  }),
                ]);
                if (!bookRes.ok || !bmRes.ok) return { pos: 0, hasBm: false };
                const detail = (await bookRes.json()) as {
                  progress?: { positionSec?: number } | null;
                };
                const bms = (await bmRes.json()) as { items?: Array<{ id: string; title: string }> };
                const found = bms.items?.find((b) => b.title === bmTitle);
                return {
                  pos: detail.progress?.positionSec ?? 0,
                  hasBm: Boolean(found),
                  bmId: found?.id ?? null,
                };
              },
              { bookId: book!.id, bmTitle: queuedBookmarkTitle }
            ),
          { timeout: 15_000, intervals: [400] }
        )
        .toEqual(expect.objectContaining({ hasBm: true }));

      const syncedProgress = await page.evaluate(
        async ({ bookId }) => {
          const bookRes = await fetch(`/api/books/${encodeURIComponent(bookId)}`, {
            credentials: 'include',
          });
          if (!bookRes.ok) return 0;
          const detail = (await bookRes.json()) as {
            progress?: { positionSec?: number } | null;
          };
          return detail.progress?.positionSec ?? 0;
        },
        { bookId: book!.id }
      );
      expect(syncedProgress).toBeGreaterThanOrEqual(2);

      // Clean up test bookmark so later specs see clean state
      await page.evaluate(
        async ({ bookId, bmTitle }) => {
          const bmRes = await fetch(`/api/books/${encodeURIComponent(bookId)}/bookmarks`, {
            credentials: 'include',
          });
          const bms = (await bmRes.json()) as { items?: Array<{ id: string; title: string }> };
          const found = bms.items?.find((b) => b.title === bmTitle);
          if (found) {
            await fetch(
              `/api/books/${encodeURIComponent(bookId)}/bookmarks/${encodeURIComponent(found.id)}`,
              { method: 'DELETE', credentials: 'include' }
            );
          }
        },
        { bookId: book!.id, bmTitle: queuedBookmarkTitle }
      );
    } finally {
      await context.setOffline(false);
    }
  });
});
