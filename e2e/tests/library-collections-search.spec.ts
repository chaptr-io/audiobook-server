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

test.describe('Library, Search & Collections E2E', () => {
  test('supports /search results and collection create/verify/delete lifecycle', async ({ page }) => {
    await signInAsE2eAdmin(page);

    // 1. Navigate to /search?q=Smoke and verify seeded book renders
    await page.goto('/search?q=Smoke');
    await expect(page.locator('main').getByText('Smoke Test Audiobook').first()).toBeVisible();

    // 2. Navigate to /collections and verify page renders
    await page.goto('/collections');
    await expect(page.getByRole('heading', { name: /collections/i }).first()).toBeVisible();

    // 3. Create collection via API, visit /collections/:id in UI, then clean up
    const collectionName = `E2E Collection ${Date.now()}`;
    const collectionId = await page.evaluate(async (name) => {
      const libsRes = await fetch('/api/libraries', { credentials: 'include' });
      const libs = (await libsRes.json()) as {
        items?: Array<{ id: string }>;
        libraries?: Array<{ id: string }>;
      };
      const libId = (libs.items ?? libs.libraries ?? [])[0]?.id;
      const booksRes = await fetch(`/api/books?libraryId=${encodeURIComponent(libId ?? '')}`, {
        credentials: 'include',
      });
      const books = (await booksRes.json()) as { items: Array<{ id: string; title?: string }> };
      const bookId = (
        books.items.find((b) => /smoke test/i.test(b.title ?? '')) ?? books.items[0]
      )?.id;

      const createRes = await fetch('/api/collections', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, description: 'Created by E2E test' }),
      });
      if (!createRes.ok) throw new Error(`Create collection failed: ${createRes.status}`);
      const created = (await createRes.json()) as { id?: string; collection?: { id: string } };
      const colId = created.collection?.id ?? created.id;
      if (!colId) throw new Error(`Missing collection id: ${JSON.stringify(created)}`);

      if (bookId) {
        const addRes = await fetch(`/api/collections/${encodeURIComponent(colId)}/books`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ bookIds: [bookId] }),
        });
        if (!addRes.ok) throw new Error(`Add book to collection failed: ${addRes.status}`);
      }
      return colId;
    }, collectionName);

    await page.goto(`/collections/${collectionId}`);
    await expect(page.getByRole('heading', { name: collectionName })).toBeVisible();
    await expect(page.locator('main').getByText('Smoke Test Audiobook').first()).toBeVisible();

    // Clean up collection
    const delStatus = await page.evaluate(async (id) => {
      const res = await fetch(`/api/collections/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        credentials: 'include',
      });
      return res.status;
    }, collectionId);
    expect([200, 204]).toContain(delStatus);
  });
});
