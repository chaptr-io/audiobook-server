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

test.describe('Tracked & Missing Series E2E', () => {
  test('discovers candidates, tracks series & standalone book, adds manual upcoming book, verifies detail views, and cleans up', async ({
    page,
  }) => {
    // Allow headroom for real POST /api/series/track (server waits up to 20s on Audible lookup offline).
    test.setTimeout(90_000);

    await signInAsE2eAdmin(page);

    const runId = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const searchQuery = `E2E Discover ${runId}`;
    const authorName = `E2E Author ${runId}`;
    const seriesName = `E2E Tracked Saga ${runId}`;
    const releasedSeriesBookTitle = `E2E Saga Released Book ${runId}`;
    const upcomingSeriesBookTitle = `E2E Saga Upcoming Book ${runId}`;
    const standaloneBookTitle = `E2E Standalone Candidate ${runId}`;
    const manualBookTitle = `E2E Manual Upcoming ${runId}`;
    const futureReleaseDate = '2029-06-15';
    const upcomingSeriesReleaseDate = '2029-09-20';

    const trackedBookIdsToClean = new Set<string>();
    let trackedSeriesId: string | null = null;

    const libId = await page.evaluate(async () => {
      const res = await fetch('/api/libraries', { credentials: 'include' });
      if (!res.ok) throw new Error(`Failed to load libraries: ${res.status}`);
      const data = (await res.json()) as {
        items?: Array<{ id: string }>;
        libraries?: Array<{ id: string }>;
      };
      return (data.items ?? data.libraries ?? [])[0]?.id ?? null;
    });
    expect(libId).toBeTruthy();

    // 1. Intercept ONLY external discovery GET endpoints with deterministic schema-accurate payloads.
    await page.route('**/api/series/discover*', async (route) => {
      if (route.request().method() !== 'GET') {
        await route.fallback();
        return;
      }
      const reqUrl = new URL(route.request().url());
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          query: reqUrl.searchParams.get('q') ?? searchQuery,
          region: reqUrl.searchParams.get('region') ?? 'us',
          hasHardcover: true,
          providerErrors: [],
          candidates: [
            {
              key: `e2e-series-${runId}`,
              name: seriesName,
              primaryAuthor: authorName,
              authors: [authorName],
              narrators: ['E2E Narrator'],
              description: 'Deterministic E2E tracked series candidate.',
              providers: ['hardcover'],
              audibleUrl: null,
              hardcoverUrl: null,
              bookCount: 2,
              releasedCount: 1,
              upcomingCount: 1,
              coverUrls: [],
              books: [
                {
                  title: releasedSeriesBookTitle,
                  sequence: '1',
                  publishedDate: '2024-03-15',
                  coverUrl: null,
                  asin: null,
                  audibleUrl: null,
                  hardcoverUrl: null,
                  isUpcoming: false,
                  authors: [authorName],
                  narrators: ['E2E Narrator'],
                  source: 'hardcover',
                },
                {
                  title: upcomingSeriesBookTitle,
                  sequence: '2',
                  publishedDate: upcomingSeriesReleaseDate,
                  coverUrl: null,
                  asin: null,
                  audibleUrl: null,
                  hardcoverUrl: null,
                  isUpcoming: true,
                  authors: [authorName],
                  narrators: ['E2E Narrator'],
                  source: 'hardcover',
                },
              ],
              genres: ['Science Fiction'],
              tags: ['E2E'],
              existingSeriesId: null,
              existingBookCount: 0,
              existingTracked: false,
              existingTrackedLibraryId: null,
              suggestedLibraryId: null,
              suggestionReason: null,
              suggestionMatchType: null,
            },
          ],
        }),
      });
    });

    await page.route('**/api/tracked-books/discover*', async (route) => {
      if (route.request().method() !== 'GET') {
        await route.fallback();
        return;
      }
      const reqUrl = new URL(route.request().url());
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          query: reqUrl.searchParams.get('q') ?? searchQuery,
          region: reqUrl.searchParams.get('region') ?? 'us',
          hasHardcover: true,
          providerErrors: [],
          candidates: [
            {
              key: `e2e-book-${runId}`,
              title: standaloneBookTitle,
              subtitle: 'Standalone E2E Subtitle',
              authors: [authorName],
              narrators: ['E2E Narrator'],
              seriesName: null,
              seriesSequence: null,
              description: 'Deterministic E2E standalone book candidate.',
              publishedDate: '2024-06-01',
              publishedYear: 2024,
              durationSec: 36000,
              coverUrl: null,
              asin: null,
              isbn: null,
              audibleUrl: null,
              hardcoverUrl: null,
              region: 'us',
              source: 'hardcover',
              providers: ['hardcover'],
              externalId: `e2e-ext-${runId}`,
              rating: 4.5,
              ratingCount: 120,
              isUpcoming: false,
              genres: ['Fantasy'],
              tags: ['E2E'],
              alreadyOwnedBookId: null,
              alreadyTrackedBookId: null,
              alreadyTrackedBookLibraryId: null,
              existingSeriesId: null,
              suggestedLibraryId: null,
              suggestionReason: null,
              suggestionMatchType: null,
            },
          ],
        }),
      });
    });

    try {
      // 2. Navigate to /add, verify initial prompt, search, and exercise All / Series / Books filter tabs.
      await page.goto('/add');
      await expect(
        page.getByRole('heading', { name: /discover & track new books and series/i })
      ).toBeVisible();

      const seriesDiscoverPromise = page.waitForResponse(
        (res) => res.url().includes('/api/series/discover') && res.request().method() === 'GET'
      );
      const booksDiscoverPromise = page.waitForResponse(
        (res) =>
          res.url().includes('/api/tracked-books/discover') && res.request().method() === 'GET'
      );

      await page.locator('#add-new-search').fill(searchQuery);
      await page.getByRole('button', { name: /^search$/i }).click();

      expect((await seriesDiscoverPromise).status()).toBe(200);
      expect((await booksDiscoverPromise).status()).toBe(200);

      const booksSection = page.getByRole('region', { name: 'Book results' });
      const seriesSection = page.getByRole('region', { name: 'Series results' });
      await expect(booksSection.getByText(standaloneBookTitle)).toBeVisible();
      await expect(seriesSection.getByText(seriesName)).toBeVisible();

      const filterTabs = page.getByRole('tablist', { name: 'Filter search results' });
      await filterTabs.getByRole('tab', { name: /^series\b/i }).click();
      await expect(seriesSection).toBeVisible();
      await expect(booksSection).toHaveCount(0);

      await filterTabs.getByRole('tab', { name: /^books\b/i }).click();
      await expect(booksSection).toBeVisible();
      await expect(seriesSection).toHaveCount(0);

      await filterTabs.getByRole('tab', { name: /^all\b/i }).click();
      await expect(booksSection).toBeVisible();
      await expect(seriesSection).toBeVisible();

      // 3. Expand candidate series book list and click Track Series (real POST /api/series/track).
      await seriesSection.getByRole('button', { name: /show books/i }).click();
      await expect(seriesSection.getByText(releasedSeriesBookTitle)).toBeVisible();
      await expect(seriesSection.getByText(upcomingSeriesBookTitle)).toBeVisible();
      await expect(seriesSection.getByText(/^upcoming$/i).first()).toBeVisible();

      const trackSeriesPromise = page.waitForResponse(
        (res) => res.url().includes('/api/series/track') && res.request().method() === 'POST',
        { timeout: 30_000 }
      );
      await seriesSection.getByRole('button', { name: /^track series$/i }).click();
      const trackSeriesRes = await trackSeriesPromise;
      expect([200, 201]).toContain(trackSeriesRes.status());
      const trackSeriesBody = (await trackSeriesRes.json()) as {
        series: { id: string; name: string; tracked: boolean; trackedLibraryId: string | null };
      };
      trackedSeriesId = trackSeriesBody.series.id;
      expect(trackedSeriesId).toBeTruthy();
      expect(trackSeriesBody.series.tracked).toBe(true);

      const viewSeriesLink = seriesSection.getByRole('link', { name: /view series/i });
      await expect(viewSeriesLink).toBeVisible();
      const seriesHref = await viewSeriesLink.getAttribute('href');
      expect(seriesHref).toMatch(new RegExp(`/library/[^/]+/series/${trackedSeriesId}$`));

      // 4. Track standalone candidate book (real POST /api/tracked-books), then remove via UI (real DELETE).
      const trackBookPromise = page.waitForResponse(
        (res) => res.url().endsWith('/api/tracked-books') && res.request().method() === 'POST'
      );
      await booksSection.getByRole('button', { name: /^track book$/i }).click();
      const trackBookRes = await trackBookPromise;
      expect(trackBookRes.status()).toBe(201);
      const trackBookBody = (await trackBookRes.json()) as {
        book: { id: string; title: string };
        alreadyTracked: boolean;
      };
      const standaloneTrackedId = trackBookBody.book.id;
      expect(standaloneTrackedId).toBeTruthy();
      expect(trackBookBody.alreadyTracked).toBe(false);
      trackedBookIdsToClean.add(standaloneTrackedId);

      const removeBookBtn = booksSection.getByRole('button', {
        name: `Remove tracked book ${standaloneBookTitle}`,
      });
      await expect(removeBookBtn).toBeVisible();

      const deleteBookPromise = page.waitForResponse(
        (res) =>
          res.url().includes(`/api/tracked-books/${standaloneTrackedId}`) &&
          res.request().method() === 'DELETE'
      );
      await removeBookBtn.click();
      expect((await deleteBookPromise).status()).toBe(200);
      trackedBookIdsToClean.delete(standaloneTrackedId);

      await expect(removeBookBtn).toHaveCount(0);
      await expect(booksSection.getByRole('button', { name: /^track book$/i })).toBeVisible();

      const standaloneStillPresent = await page.evaluate(async (id) => {
        const res = await fetch('/api/tracked-books', { credentials: 'include' });
        if (!res.ok) throw new Error(`GET /api/tracked-books failed: ${res.status}`);
        const data = (await res.json()) as { items: Array<{ id: string }> };
        return data.items.some((item) => item.id === id);
      }, standaloneTrackedId);
      expect(standaloneStillPresent).toBe(false);

      // 5. Open Add manually, submit a manual upcoming tracked book, and follow its detail link.
      await page.getByRole('button', { name: /add manually/i }).click();
      const manualTitleInput = page.locator('#manual-book-title');
      await expect(manualTitleInput).toBeVisible();
      const manualBookForm = manualTitleInput.locator('xpath=ancestor::form[1]');

      await manualTitleInput.fill(manualBookTitle);
      await page.locator('#manual-book-author').fill(authorName);
      await page.locator('#manual-book-date').fill(futureReleaseDate);

      const manualCreatePromise = page.waitForResponse(
        (res) => res.url().endsWith('/api/tracked-books') && res.request().method() === 'POST'
      );
      await manualBookForm.getByRole('button', { name: /^track book$/i }).click();
      const manualCreateRes = await manualCreatePromise;
      expect(manualCreateRes.status()).toBe(201);
      const manualCreateBody = (await manualCreateRes.json()) as {
        book: { id: string; title: string; isUpcoming: boolean; libraryId: string | null };
      };
      const manualBookId = manualCreateBody.book.id;
      expect(manualBookId).toBeTruthy();
      expect(manualCreateBody.book.isUpcoming).toBe(true);
      trackedBookIdsToClean.add(manualBookId);

      const manualSuccessLink = manualBookForm.getByRole('link', { name: /view book/i });
      await expect(manualSuccessLink).toBeVisible();
      await expect(manualSuccessLink).toHaveAttribute(
        'href',
        `/library/${libId}/tracked-books/${manualBookId}`
      );
      await manualSuccessLink.click();

      await expect(page).toHaveURL(new RegExp(`/library/[^/]+/tracked-books/${manualBookId}$`));
      await expect(page.getByRole('heading', { name: manualBookTitle })).toBeVisible();
      await expect(page.getByText(/^upcoming$/i).first()).toBeVisible();

      // 6. Navigate to the tracked series detail page and verify persisted missing/upcoming books render.
      await page.goto(seriesHref ?? `/library/${libId}/series/${trackedSeriesId}`);
      await expect(page).toHaveURL(new RegExp(`/library/[^/]+/series/${trackedSeriesId}$`));
      await expect(page.getByRole('heading', { name: seriesName })).toBeVisible();
      await expect(page.getByText(/^tracked$/i).first()).toBeVisible();
      await expect(page.getByRole('link', { name: releasedSeriesBookTitle }).first()).toBeVisible();
      await expect(page.getByRole('link', { name: upcomingSeriesBookTitle }).first()).toBeVisible();
      await expect(page.getByText(/^upcoming$/i).first()).toBeVisible();
    } finally {
      // 7. Clean up all tracked books and the tracked series created by this test run.
      const cleanupErrors = await page.evaluate(
        async ({ bookIds, seriesId, token }) => {
          const errors: string[] = [];

          for (const id of bookIds) {
            const res = await fetch(`/api/tracked-books/${encodeURIComponent(id)}`, {
              method: 'DELETE',
              credentials: 'include',
            });
            if (![200, 204, 404].includes(res.status)) {
              errors.push(`DELETE /api/tracked-books/${id} -> ${res.status}`);
            }
          }

          if (seriesId) {
            const res = await fetch(`/api/series/${encodeURIComponent(seriesId)}`, {
              method: 'DELETE',
              credentials: 'include',
            });
            if (![200, 204, 404].includes(res.status)) {
              errors.push(`DELETE /api/series/${seriesId} -> ${res.status}`);
            }
          }

          const listRes = await fetch('/api/tracked-books', { credentials: 'include' });
          if (listRes.ok) {
            const data = (await listRes.json()) as {
              items: Array<{ id: string; title: string; seriesName: string | null }>;
            };
            for (const item of data.items) {
              if (item.title.includes(token) || (item.seriesName ?? '').includes(token)) {
                const delRes = await fetch(`/api/tracked-books/${encodeURIComponent(item.id)}`, {
                  method: 'DELETE',
                  credentials: 'include',
                });
                if (![200, 204, 404].includes(delRes.status)) {
                  errors.push(`DELETE leftover tracked book ${item.id} -> ${delRes.status}`);
                }
              }
            }
          } else {
            errors.push(`GET /api/tracked-books during cleanup -> ${listRes.status}`);
          }

          return errors;
        },
        {
          bookIds: Array.from(trackedBookIdsToClean),
          seriesId: trackedSeriesId,
          token: runId,
        }
      );

      expect(cleanupErrors).toEqual([]);
    }
  });
});
