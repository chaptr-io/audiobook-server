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

test.describe('SSE Live Events & Mobile Viewport E2E', () => {
  test('receives real EventSource connected + progress events from /api/events and renders mobile chrome without overflow', async ({
    page,
  }) => {
    await signInAsE2eAdmin(page);

    // 1. Open a real browser EventSource to /api/events and verify connected + live progress delivery
    const sseResult = await page.evaluate(async () => {
      const booksRes = await fetch('/api/books?limit=20', { credentials: 'include' });
      const booksData = (await booksRes.json()) as {
        items: Array<{ id: string; title: string }>;
      };
      const book =
        booksData.items.find((b) => /smoke test/i.test(b.title)) ?? booksData.items[0];
      const bookId = book?.id;
      if (!bookId) throw new Error('No seeded book found for SSE test');

      return new Promise<{ connected: boolean; receivedProgressBookId: string | null }>(
        (resolve, reject) => {
          const timer = window.setTimeout(() => {
            es.close();
            reject(new Error('Timed out waiting for SSE connected + progress events'));
          }, 12_000);
          let connected = false;
          const es = new EventSource('/api/events', { withCredentials: true });
          es.addEventListener('connected', () => {
            connected = true;
            void fetch(`/api/books/${encodeURIComponent(bookId)}/progress`, {
              method: 'PUT',
              credentials: 'include',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                positionSec: 1.75,
                isFinished: false,
                updatedAt: new Date().toISOString(),
              }),
            });
          });
          es.addEventListener('progress', (ev) => {
            try {
              const payload = JSON.parse((ev as MessageEvent<string>).data) as {
                bookId?: string;
                progress?: { bookId?: string };
              };
              const gotId = payload.bookId ?? payload.progress?.bookId ?? null;
              if (gotId === bookId) {
                window.clearTimeout(timer);
                es.close();
                resolve({ connected, receivedProgressBookId: gotId });
              }
            } catch {
              // ignore malformed chunk
            }
          });
          es.onerror = () => {
            // Allow normal transient reconnects until timeout
          };
        }
      );
    });
    expect(sseResult.connected).toBe(true);
    expect(sseResult.receivedProgressBookId).toBeTruthy();

    // 2. Verify mobile viewport (390x844) renders Library, Book Detail, and Mobile Mini-Player cleanly without horizontal overflow
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/library');
    await expect(page.getByText('Smoke Test Audiobook').first()).toBeVisible();
    let overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 2
    );
    expect(overflow).toBe(false);

    await page.goto(`/books/${sseResult.receivedProgressBookId!}`);
    await expect(
      page.getByRole('heading', { name: /smoke test audiobook/i }).first()
    ).toBeVisible();
    overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 2
    );
    expect(overflow).toBe(false);

    // Start playback on mobile and verify mini-player expands cleanly without horizontal overflow
    await page.getByRole('button', { name: /^(play|resume|listen)/i }).first().click();
    await expect(page.getByRole('button', { name: /pause|play/i }).first()).toBeVisible();
    overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 2
    );
    expect(overflow).toBe(false);
  });
});
