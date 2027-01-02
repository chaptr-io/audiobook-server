import { expect, test, type Page } from '@playwright/test';

interface AudibleCandidateFixture {
  asin: string;
  externalId: string;
  sourceUrl: string;
  region: 'us';
  title: string;
  subtitle: string | null;
  authors: string[];
  narrators: string[];
  seriesList: Array<{ name: string; sequence: string | null }>;
  publisher: string | null;
  publishedYear: number | null;
  publishedDate: string | null;
  genres: string[];
  tags: string[];
  language: string | null;
  isbn: string | null;
  explicit: boolean;
  abridged: boolean;
  dramatized: boolean;
  description: string | null;
  coverUrl: null;
  durationSec: number | null;
  rating: number | null;
  ratingCount: number | null;
  source: 'audible';
}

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

function buildSearchFixtures(appliedTitle: string, appliedAuthor: string) {
  const primaryCandidate: AudibleCandidateFixture = {
    asin: 'B0E2EMTCH1',
    externalId: 'B0E2EMTCH1',
    sourceUrl: 'https://www.audible.com/pd/B0E2EMTCH1',
    region: 'us',
    title: 'Matched E2E Chronicle',
    subtitle: 'Unchecked Incoming Subtitle',
    authors: ['Ada Matcher'],
    narrators: ['Morgan Voice'],
    seriesList: [{ name: 'Mock Saga', sequence: '3' }],
    publisher: 'E2E Audio Press',
    publishedYear: 2025,
    publishedDate: '2025-04-15',
    genres: ['Science Fiction', 'Mystery'],
    tags: ['Space', 'Detective'],
    language: 'English',
    isbn: '9781234567890',
    explicit: false,
    abridged: false,
    dramatized: false,
    description: 'Matched description from deterministic E2E fixture.',
    coverUrl: null,
    durationSec: 3,
    rating: 4.7,
    ratingCount: 42,
    source: 'audible',
  };

  const secondaryCandidate: AudibleCandidateFixture = {
    asin: 'B0E2EMTCH2',
    externalId: 'B0E2EMTCH2',
    sourceUrl: 'https://www.audible.com/pd/B0E2EMTCH2',
    region: 'us',
    title: 'Secondary E2E Candidate',
    subtitle: 'Alternate Subtitle',
    authors: ['Other Writer'],
    narrators: ['Jordan Reader'],
    seriesList: [],
    publisher: 'Fallback Press',
    publishedYear: 2022,
    publishedDate: '2022-01-10',
    genres: ['Fiction'],
    tags: [],
    language: 'English',
    isbn: null,
    explicit: false,
    abridged: false,
    dramatized: false,
    description: 'Lower-confidence candidate for deterministic E2E matching.',
    coverUrl: null,
    durationSec: 300,
    rating: 3.9,
    ratingCount: 8,
    source: 'audible',
  };

  return {
    items: [primaryCandidate, secondaryCandidate],
    confidences: {
      [`${primaryCandidate.source}:${primaryCandidate.region}:${primaryCandidate.asin}`]: {
        score: 94,
        durationLabel: 'exact match' as const,
        breakdown: 'title, author, and duration match',
        sequenceStatus: 'match' as const,
      },
      [`${secondaryCandidate.source}:${secondaryCandidate.region}:${secondaryCandidate.asin}`]: {
        score: 54,
        durationLabel: null,
        breakdown: 'partial title match',
        sequenceStatus: 'neutral' as const,
      },
    },
    suggestedQueries: [],
    searchInfo: {
      appliedTitle,
      appliedAuthor,
      mode: 'title' as const,
      fallbackUsed: false,
      note: null,
      attempts: 1,
      requests: [],
    },
  };
}

test.describe('Book Match Metadata E2E', () => {
  test('auto-searches, runs manual search, toggles comparison fields, navigates back to results, applies metadata, and persists changes', async ({
    page,
  }) => {
    await signInAsE2eAdmin(page);

    const uniqueTag = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const inboxFolder = `e2e-book-match-${uniqueTag}`;
    const initialTitle = `Disposable Match Seed ${uniqueTag}`;
    const initialSubtitle = 'Original Seed Subtitle';
    const initialDescription = 'Original seed description before matching.';
    let uploadedToInbox = false;
    let imported = false;
    let disposableBookId: string | null = null;

    try {
      // 1. Seed a disposable audiobook via inbox upload/scan/import using real MP3 bytes
      const setup = await page.evaluate(
        async ({ folder, title, subtitle, description }) => {
          const booksRes = await fetch('/api/books?limit=100', { credentials: 'include' });
          if (!booksRes.ok) {
            throw new Error(`Failed to list books: ${booksRes.status}`);
          }
          const booksData = (await booksRes.json()) as {
            items: Array<{ id: string; title: string; hasAudio?: boolean }>;
          };
          const smokeBook = booksData.items.find((b) => /smoke test audiobook/i.test(b.title));
          if (!smokeBook) {
            throw new Error('Smoke Test Audiobook not found in library');
          }

          const detailRes = await fetch(`/api/books/${encodeURIComponent(smokeBook.id)}`, {
            credentials: 'include',
          });
          if (!detailRes.ok) {
            throw new Error(`Failed to fetch Smoke Test detail: ${detailRes.status}`);
          }
          const detail = (await detailRes.json()) as {
            tracks: Array<{ id: string }>;
          };
          const trackId = detail.tracks[0]?.id;
          if (!trackId) {
            throw new Error('Smoke Test Audiobook has no tracks');
          }

          const streamRes = await fetch(`/api/tracks/${encodeURIComponent(trackId)}/stream`, {
            credentials: 'include',
          });
          if (!streamRes.ok) {
            throw new Error(`Failed to fetch sample audio bytes: ${streamRes.status}`);
          }
          const audioBytes = await streamRes.arrayBuffer();

          const uploadRes = await fetch(
            `/api/inbox/upload?relativePath=${encodeURIComponent(`${folder}/01-chapter.mp3`)}&skipActivityLog=true`,
            {
              method: 'POST',
              credentials: 'include',
              headers: { 'Content-Type': 'application/octet-stream' },
              body: audioBytes,
            }
          );
          if (uploadRes.status !== 201) {
            throw new Error(`Inbox upload failed: ${uploadRes.status} ${await uploadRes.text()}`);
          }

          const scanRes = await fetch('/api/inbox/scan', {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ autoQuickMatch: false, force: true }),
          });
          if (!scanRes.ok) {
            throw new Error(`Inbox scan failed: ${scanRes.status} ${await scanRes.text()}`);
          }
          const scanData = (await scanRes.json()) as {
            items: Array<{
              id: string;
              sourceRelativePath: string;
              [key: string]: unknown;
            }>;
          };
          const stagedItem = scanData.items.find(
            (item) =>
              item.sourceRelativePath === folder || item.sourceRelativePath.startsWith(`${folder}/`)
          );
          if (!stagedItem) {
            throw new Error(
              `Uploaded folder "${folder}" not found in scan items: ${scanData.items.map((i) => i.sourceRelativePath).join(', ')}`
            );
          }

          const importRes = await fetch('/api/inbox/import', {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              items: [
                {
                  ...stagedItem,
                  selected: true,
                  title,
                  subtitle,
                  description,
                  authors: ['Original Seed Author'],
                  narrators: [],
                  series: null,
                  seriesIndex: null,
                  publisher: null,
                  asin: null,
                },
              ],
              analyzeLoudness: false,
            }),
          });
          if (![200, 202].includes(importRes.status)) {
            throw new Error(`Inbox import failed: ${importRes.status} ${await importRes.text()}`);
          }
          return { uploaded: true };
        },
        {
          folder: inboxFolder,
          title: initialTitle,
          subtitle: initialSubtitle,
          description: initialDescription,
        }
      );
      uploadedToInbox = setup.uploaded;

      await expect
        .poll(
          async () => {
            disposableBookId = await page.evaluate(async (expectedTitle) => {
              const res = await fetch('/api/books?limit=100', { credentials: 'include' });
              if (!res.ok) return null;
              const data = (await res.json()) as {
                items: Array<{ id: string; title: string }>;
              };
              return data.items.find((b) => b.title === expectedTitle)?.id ?? null;
            }, initialTitle);
            return disposableBookId;
          },
          { timeout: 20_000, intervals: [400] }
        )
        .toBeTruthy();
      imported = true;

      const bookId = disposableBookId!;

      // 2. Deterministically mock ONLY the metadata search endpoint (apply hits the real server)
      const searchRequests: URL[] = [];
      await page.route('**/api/books/*/audible/search*', async (route) => {
        const reqUrl = new URL(route.request().url());
        searchRequests.push(reqUrl);
        const appliedTitle = reqUrl.searchParams.get('title') ?? initialTitle;
        const appliedAuthor = reqUrl.searchParams.get('author') ?? 'Original Seed Author';
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(buildSearchFixtures(appliedTitle, appliedAuthor)),
        });
      });

      // 3. Navigate to /books/:id/match and verify auto-search renders candidate list + confidence badges
      const autoSearchResPromise = page.waitForResponse(
        (res) =>
          res.url().includes(`/api/books/${bookId}/audible/search`) &&
          res.request().method() === 'GET'
      );
      await page.goto(`/books/${bookId}/match`);
      expect((await autoSearchResPromise).status()).toBe(200);
      expect(searchRequests.length).toBeGreaterThanOrEqual(1);
      expect(searchRequests[0]!.searchParams.get('mode')).toBe('auto');

      await expect(page.getByText('Matched E2E Chronicle')).toBeVisible();
      await expect(page.getByText('Confidence: 94%')).toBeVisible();
      await expect(page.getByText('Secondary E2E Candidate')).toBeVisible();
      await expect(page.getByText('Confidence: 54%')).toBeVisible();

      // 4. Submit a manual search via BookMatchSearchForm and verify mode=manual + updated params
      const manualTitle = 'Manual Match Query';
      const manualAuthor = 'Ada Matcher';
      await page.locator('#audible-match-title').fill(manualTitle);
      await page.locator('#audible-match-author').fill(manualAuthor);

      const manualSearchResPromise = page.waitForResponse((res) => {
        if (
          !res.url().includes(`/api/books/${bookId}/audible/search`) ||
          res.request().method() !== 'GET'
        ) {
          return false;
        }
        const url = new URL(res.url());
        return url.searchParams.get('mode') === 'manual';
      });
      await page.getByRole('button', { name: /^search$/i }).click();
      const manualSearchRes = await manualSearchResPromise;
      expect(manualSearchRes.status()).toBe(200);

      const manualUrl = new URL(manualSearchRes.url());
      expect(manualUrl.searchParams.get('mode')).toBe('manual');
      expect(manualUrl.searchParams.get('title')).toBe(manualTitle);
      expect(manualUrl.searchParams.get('author')).toBe(manualAuthor);

      // 5. Select candidate -> opens BookMatchComparisonPanel diff view
      await page.getByRole('button', { name: /Matched E2E Chronicle/i }).click();
      await expect(page.getByRole('columnheader', { name: /^Current$/i })).toBeVisible();
      await expect(page.getByText(initialSubtitle)).toBeVisible();
      await expect(page.getByText('Unchecked Incoming Subtitle')).toBeVisible();

      // 6. Uncheck Subtitle and verify Apply Selected Metadata (N) decrements
      const applyBtn = page.getByRole('button', { name: /Apply Selected Metadata \(\d+\)/i });
      await expect(applyBtn).toBeVisible();
      const initialBtnText = (await applyBtn.textContent()) ?? '';
      const initialCountMatch = initialBtnText.match(/\((\d+)\)/);
      expect(initialCountMatch).not.toBeNull();
      const initialCount = Number(initialCountMatch![1]);

      const subtitleCheckbox = page.getByRole('checkbox', { name: 'Apply Subtitle' });
      await expect(subtitleCheckbox).toBeChecked();
      await subtitleCheckbox.uncheck();
      await expect(subtitleCheckbox).not.toBeChecked();
      await expect(
        page.getByRole('button', { name: `Apply Selected Metadata (${initialCount - 1})` })
      ).toBeVisible();

      // 7. Return via Back to results, re-select candidate, uncheck Subtitle again, and apply
      await page.locator('main').getByRole('button', { name: 'Back to results' }).click();
      await expect(page.getByText('Confidence: 94%')).toBeVisible();

      await page.getByRole('button', { name: /Matched E2E Chronicle/i }).click();
      await expect(page.getByRole('checkbox', { name: 'Apply Subtitle' })).toBeChecked();
      await page.getByRole('checkbox', { name: 'Apply Subtitle' }).uncheck();
      const finalApplyBtn = page.getByRole('button', {
        name: `Apply Selected Metadata (${initialCount - 1})`,
      });
      await expect(finalApplyBtn).toBeVisible();

      // 8. Click Apply -> wait for real POST /api/books/:id/audible/apply (200) -> verify redirect, UI & persistence
      const applyResPromise = page.waitForResponse(
        (res) =>
          res.url().includes(`/api/books/${bookId}/audible/apply`) &&
          res.request().method() === 'POST'
      );
      await finalApplyBtn.click();
      const applyRes = await applyResPromise;
      expect(applyRes.status()).toBe(200);
      const applyPayload = applyRes.request().postDataJSON() as Record<string, unknown>;
      expect(applyPayload).not.toHaveProperty('subtitle');

      await expect(page).toHaveURL(new RegExp(`/books/${bookId}$`));
      await expect(page.getByRole('heading', { name: 'Matched E2E Chronicle' })).toBeVisible();
      await expect(page.getByText('Ada Matcher').first()).toBeVisible();
      await expect(page.getByText('Morgan Voice').first()).toBeVisible();
      await expect(page.getByText('Mock Saga #3').first()).toBeVisible();
      await expect(page.getByText('E2E Audio Press').first()).toBeVisible();
      await expect(page.getByText('B0E2EMTCH1').first()).toBeVisible();
      await expect(page.getByText(initialSubtitle).first()).toBeVisible();
      await expect(page.getByText('Unchecked Incoming Subtitle')).toHaveCount(0);

      const persisted = await page.evaluate(async (id) => {
        const res = await fetch(`/api/books/${encodeURIComponent(id)}`, {
          credentials: 'include',
        });
        if (!res.ok) {
          throw new Error(`Failed to fetch updated book: ${res.status}`);
        }
        return (await res.json()) as {
          title: string;
          subtitle: string | null;
          author: string | null;
          narrator: string | null;
          series: string | null;
          seriesIndex: string | null;
          publisher: string | null;
          asin: string | null;
          description: string | null;
          matchedSource: string | null;
          matchedMethod: string | null;
        };
      }, bookId);

      expect(persisted.title).toBe('Matched E2E Chronicle');
      expect(persisted.author).toBe('Ada Matcher');
      expect(persisted.narrator).toBe('Morgan Voice');
      expect(persisted.series).toBe('Mock Saga');
      expect(persisted.seriesIndex).toBe('3');
      expect(persisted.publisher).toBe('E2E Audio Press');
      expect(persisted.asin).toBe('B0E2EMTCH1');
      expect(persisted.subtitle).toBe(initialSubtitle);
      expect(persisted.description).toBe('Matched description from deterministic E2E fixture.');
      expect(persisted.matchedSource).toBe('audible');
      expect(persisted.matchedMethod).toBe('manual');
    } finally {
      // 9. Clean up disposable book (or leftover inbox folder if import did not complete)
      if (disposableBookId) {
        await page.evaluate(async (id) => {
          const res = await fetch('/api/books/batch/delete/start', {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ bookIds: [id], mode: 'permanent' }),
          });
          if (![200, 202].includes(res.status)) {
            throw new Error(`Permanent delete failed: ${res.status} ${await res.text()}`);
          }
        }, disposableBookId);

        await expect
          .poll(
            async () =>
              page.evaluate(async (id) => {
                const res = await fetch(`/api/books/${encodeURIComponent(id)}`, {
                  credentials: 'include',
                });
                return res.status;
              }, disposableBookId),
            { timeout: 20_000, intervals: [400] }
          )
          .toBe(404);
      } else if (uploadedToInbox && !imported) {
        await page
          .evaluate(async (folder) => {
            await fetch('/api/inbox/delete', {
              method: 'POST',
              credentials: 'include',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                items: [{ sourceRelativePath: folder, sourceKind: 'folder' }],
                mode: 'permanent',
              }),
            });
          }, inboxFolder)
          .catch(() => {});
      }
    }
  });
});
