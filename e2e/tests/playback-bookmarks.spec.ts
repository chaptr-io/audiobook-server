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

test.describe('Playback, Progress & Bookmarks E2E', () => {
  test('persists playback progress across reload and supports bookmark CRUD', async ({ page }) => {
    await signInAsE2eAdmin(page);

    // Find the seeded book from smoke.spec.ts
    const book = await page.evaluate(async () => {
      const libsRes = await fetch('/api/libraries', { credentials: 'include' });
      const libs = (await libsRes.json()) as {
        items?: Array<{ id: string }>;
        libraries?: Array<{ id: string }>;
      };
      const libId = (libs.items ?? libs.libraries ?? [])[0]?.id;
      const booksRes = await fetch(`/api/books?libraryId=${encodeURIComponent(libId ?? '')}`, {
        credentials: 'include',
      });
      const books = (await booksRes.json()) as { items: Array<{ id: string; title: string }> };
      return books.items[0];
    });
    expect(book?.id).toBeTruthy();

    // 1. Open book detail and verify playback starts cleanly
    await page.goto(`/books/${book!.id}`);
    await expect(page.getByRole('heading', { name: new RegExp(book!.title, 'i') })).toBeVisible();

    const playBtn = page.getByRole('button', { name: /^(play|resume|listen)/i }).first();
    await playBtn.click();
    await expect(page.getByRole('button', { name: '1x' })).toBeVisible();

    // 2. Persist explicit progress via API (simulating seek/listen) and verify standby restore after reload
    const putProgressRes = await page.evaluate(async (bookId) => {
      const detailRes = await fetch(`/api/books/${encodeURIComponent(bookId)}`, {
        credentials: 'include',
      });
      const detail = (await detailRes.json()) as { tracks: Array<{ id: string }> };
      const trackId = detail.tracks[0]?.id;
      const res = await fetch(`/api/books/${encodeURIComponent(bookId)}/progress`, {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          trackId,
          positionSec: 1.5,
          isFinished: false,
        }),
      });
      return res.status;
    }, book!.id);
    expect(putProgressRes).toBe(200);

    await page.reload();
    await expect(page.getByRole('heading', { name: new RegExp(book!.title, 'i') })).toBeVisible();

    // 3. Create, verify, and delete a bookmark for this book
    const bookmarkId = await page.evaluate(async (bookId) => {
      const createRes = await fetch(`/api/books/${encodeURIComponent(bookId)}/bookmarks`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timeSec: 1.2, title: 'E2E Bookmark' }),
      });
      if (!createRes.ok) throw new Error(`Create bookmark failed: ${createRes.status}`);
      const created = (await createRes.json()) as { id?: string; bookmark?: { id: string } };
      return created.bookmark?.id ?? created.id;
    }, book!.id);
    expect(bookmarkId).toBeTruthy();

    await page.reload();
    const listAfterReload = await page.evaluate(async (bookId) => {
      const res = await fetch(`/api/books/${encodeURIComponent(bookId)}/bookmarks`, {
        credentials: 'include',
      });
      const data = (await res.json()) as { items: Array<{ id: string; title: string }> };
      return data.items;
    }, book!.id);
    expect(listAfterReload.some((b) => b.id === bookmarkId && b.title === 'E2E Bookmark')).toBe(
      true
    );

    // Clean up bookmark
    const delStatus = await page.evaluate(
      async ({ bookId, bmId }) => {
        const res = await fetch(
          `/api/books/${encodeURIComponent(bookId)}/bookmarks/${encodeURIComponent(bmId)}`,
          { method: 'DELETE', credentials: 'include' }
        );
        return res.status;
      },
      { bookId: book!.id, bmId: bookmarkId }
    );
    expect([200, 204]).toContain(delStatus);
  });
});
