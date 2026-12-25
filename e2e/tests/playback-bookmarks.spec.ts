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

test.describe('Playback & Bookmarks E2E', () => {
  test('starts playback, persists progress across reload, and creates/verifies/deletes bookmarks through UI', async ({
    page,
  }) => {
    await signInAsE2eAdmin(page);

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
      const data = (await booksRes.json()) as { items: Array<{ id: string; title: string }> };
      return data.items[0];
    });
    expect(book?.id).toBeTruthy();

    // 1. Open book detail and start playback via UI
    await page.goto(`/books/${book!.id}`);
    await expect(page.getByRole('heading', { name: new RegExp(book!.title, 'i') })).toBeVisible();

    const playBtn = page.getByRole('button', { name: /^(play|resume|listen)/i }).first();
    await playBtn.click();
    await expect(page.getByRole('button', { name: '1x' })).toBeVisible();

    // 2. Persist explicit progress + keyboard-shortcut pause event (BUG-1 check) and verify restored after reload
    const { putStatus, eventStatus } = await page.evaluate(async (bookId) => {
      const detailRes = await fetch(`/api/books/${encodeURIComponent(bookId)}`, {
        credentials: 'include',
      });
      const detail = (await detailRes.json()) as {
        title: string;
        tracks: Array<{ id: string }>;
      };
      const trackId = detail.tracks[0]?.id;
      const res = await fetch(`/api/books/${encodeURIComponent(bookId)}/progress`, {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          trackId,
          positionSec: 1.5,
          isFinished: false,
          playbackRate: 1.25,
          updatedAt: new Date(Date.now() + 2_000).toISOString(),
        }),
      });
      const evRes = await fetch('/api/activity/playback-event', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          event: 'play_paused',
          bookId,
          bookTitle: detail.title,
          trackId,
          positionSec: 1.5,
          overallPositionSec: 1.5,
          pauseReason: 'pause_keyboard',
          device: 'web',
        }),
      });
      return { putStatus: res.status, eventStatus: evRes.status };
    }, book!.id);
    expect(putStatus).toBe(200);
    expect(eventStatus).toBe(201);

    await page.reload();
    await expect(page.getByRole('heading', { name: new RegExp(book!.title, 'i') })).toBeVisible();

    // Assert restored progress & per-book audio override survive reload in Book Detail API AND UI shows Resume
    const restoredProgress = await page.evaluate(async (bookId) => {
      const res = await fetch(`/api/books/${encodeURIComponent(bookId)}`, {
        credentials: 'include',
      });
      const detail = (await res.json()) as {
        progress: { positionSec: number; playbackRate?: number | null } | null;
      };
      return detail.progress;
    }, book!.id);
    expect(restoredProgress?.positionSec).toBeCloseTo(1.5, 1);
    expect(restoredProgress?.playbackRate).toBe(1.25);
    await expect(page.getByRole('button', { name: /resume/i }).first()).toBeVisible();

    // 3. Create, verify across reload, and delete a bookmark through the real PlayerBar BookmarksModal UI
    const resumeBtn = page.getByRole('button', { name: /resume/i }).first();
    await resumeBtn.click();
    const openBookmarksBtn = page.getByRole('button', { name: /open bookmarks/i });
    await expect(openBookmarksBtn).toBeVisible();
    await openBookmarksBtn.click();

    await expect(page.getByRole('heading', { name: /^bookmarks$/i })).toBeVisible();
    const bookmarkTitle = `E2E UI Bookmark ${Date.now()}`;
    await page.locator('#bookmarks-modal-new-title').fill(bookmarkTitle);
    const createBmPromise = page.waitForResponse(
      (res) => res.url().includes('/bookmarks') && res.request().method() === 'POST'
    );
    await page.getByRole('button', { name: /^add$/i }).click();
    expect((await createBmPromise).status()).toBe(201);
    await expect(page.getByText(bookmarkTitle)).toBeVisible();

    // Reload and verify bookmark renders in the Bookmarks modal from persisted server state
    await page.reload();
    await page.getByRole('button', { name: /^(play|resume|listen)/i }).first().click();
    await page.getByRole('button', { name: /open bookmarks/i }).click();
    await expect(page.getByText(bookmarkTitle)).toBeVisible();

    // Delete the bookmark through the UI delete button
    const delBmPromise = page.waitForResponse(
      (res) => res.url().includes('/bookmarks/') && res.request().method() === 'DELETE'
    );
    await page.getByRole('button', { name: `Delete bookmark "${bookmarkTitle}"` }).click();
    expect([200, 204]).toContain((await delBmPromise).status());
    await expect(page.getByText(bookmarkTitle)).toHaveCount(0);
  });
});
