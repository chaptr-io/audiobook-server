import { expect, test, type Page } from '@playwright/test';

interface BatchJobResponse {
  jobId: string;
  status: string;
  error?: string | null;
  succeededCount?: number;
  failedCount?: number;
  results?: Array<{ bookId?: string; status?: string; message?: string }>;
}

interface InboxStagedItem {
  id: string;
  sourceRelativePath: string;
  sourceKind: 'folder' | 'file';
  title: string;
  authors: string[];
  narrators: string[];
  targetLibraryId: string;
  tracks: Array<{
    filename: string;
    sourceRelativePath: string;
    targetFilename?: string;
    title?: string | null;
    discNumber?: number | null;
    trackNumber?: number | null;
    durationSec: number;
    sizeBytes: number;
  }>;
  [key: string]: unknown;
}

interface BookVersion {
  id: string;
  format: string;
  codec: string | null;
  isPrimary: boolean;
  createdFrom: string;
  trashedAt: string | null;
  trackCount: number;
}

interface BookDetailResponse {
  id: string;
  title: string;
  tracks: Array<{ id: string; filename: string; codec: string | null; streamUrl: string }>;
  versions?: BookVersion[];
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

async function pollBatchJobCompletion(page: Page, jobId: string, timeoutMs = 60_000) {
  let lastJob: BatchJobResponse | null = null;
  await expect
    .poll(
      async () => {
        const res = await page.request.get(
          `/api/books/batch/jobs/${encodeURIComponent(jobId)}`
        );
        lastJob = res.ok()
          ? ((await res.json()) as BatchJobResponse)
          : ({ jobId, status: `http_${res.status()}` } as BatchJobResponse);
        return ['completed', 'failed', 'cancelled'].includes(lastJob.status)
          ? lastJob.status
          : 'running';
      },
      { timeout: timeoutMs, intervals: [400] }
    )
    .not.toBe('running');
  return lastJob!;
}

test.describe('Audio Conversion E2E', () => {
  test('previews options, converts disposable MP3 audiobook to M4B (AAC) keeping original as alternate version, and cleans up', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await signInAsE2eAdmin(page);

    const uniqueSuffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const uniqueFolder = `E2E Convert ${uniqueSuffix}`;
    const uniqueTitle = `E2E Convert Book ${uniqueSuffix}`;

    let disposableBookId: string | null = null;
    let uploadedItem: { sourceRelativePath: string; sourceKind: 'folder' | 'file' } | null = null;
    let importMovedInboxItem = false;
    let activeConvertJobId: string | null = null;

    try {
      // 1. Setup: clone real 3s MP3 bytes from "Smoke Test Audiobook" into a disposable inbox item and import only that item
      const smokeBook = await page.evaluate(async () => {
        const res = await fetch('/api/books?limit=100', { credentials: 'include' });
        if (!res.ok) throw new Error(`Failed to list books: ${res.status}`);
        const data = (await res.json()) as { items: Array<{ id: string; title: string }> };
        return data.items.find((b) => /smoke test audiobook/i.test(b.title)) ?? null;
      });
      expect(smokeBook?.id).toBeTruthy();

      const uploadResult = await page.evaluate(
        async ({ sourceBookId, relPath }) => {
          const detailRes = await fetch(`/api/books/${encodeURIComponent(sourceBookId)}`, {
            credentials: 'include',
          });
          if (!detailRes.ok) throw new Error(`Failed to fetch smoke book: ${detailRes.status}`);
          const detail = (await detailRes.json()) as BookDetailResponse;
          const trackId = detail.tracks[0]?.id;
          if (!trackId) throw new Error('Smoke Test Audiobook has no tracks');

          const audioRes = await fetch(`/api/tracks/${encodeURIComponent(trackId)}/stream`, {
            credentials: 'include',
          });
          if (!audioRes.ok) throw new Error(`Failed to fetch MP3 stream: ${audioRes.status}`);
          const audioBytes = await audioRes.arrayBuffer();

          const upRes = await fetch(`/api/inbox/upload?relativePath=${encodeURIComponent(relPath)}`, {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'audio/mpeg' },
            body: audioBytes,
          });
          if (!upRes.ok) {
            throw new Error(`Inbox upload failed: ${upRes.status} ${await upRes.text()}`);
          }
          return {
            status: upRes.status,
            payload: (await upRes.json()) as { relativePath: string; sizeBytes: number },
          };
        },
        { sourceBookId: smokeBook!.id, relPath: `${uniqueFolder}/01-chapter.mp3` }
      );
      expect(uploadResult.status).toBe(201);
      uploadedItem = { sourceRelativePath: uniqueFolder, sourceKind: 'folder' };

      const stagedItem = await page.evaluate(
        async ({ folder }) => {
          const scanRes = await fetch('/api/inbox/scan', {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ autoQuickMatch: false, force: true }),
          });
          if (!scanRes.ok) {
            throw new Error(`Inbox scan failed: ${scanRes.status} ${await scanRes.text()}`);
          }
          const scanData = (await scanRes.json()) as { items: InboxStagedItem[] };
          return (
            scanData.items.find((it) => it.sourceRelativePath.startsWith(folder)) ?? null
          );
        },
        { folder: uniqueFolder }
      );
      expect(stagedItem).toBeTruthy();
      uploadedItem = {
        sourceRelativePath: stagedItem!.sourceRelativePath,
        sourceKind: stagedItem!.sourceKind,
      };

      const importStart = await page.evaluate(
        async ({ item, title, folder }) => {
          const importPayload = {
            items: [
              {
                ...item,
                selected: true,
                title,
                authors: ['E2E Convert Author'],
                forceCreateNew: true,
                manualTargetRelativePath: folder,
              },
            ],
            analyzeLoudness: false,
          };
          const res = await fetch('/api/inbox/import', {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(importPayload),
          });
          if (!res.ok) {
            throw new Error(`Inbox import failed: ${res.status} ${await res.text()}`);
          }
          return {
            status: res.status,
            job: (await res.json()) as BatchJobResponse,
          };
        },
        { item: stagedItem!, title: uniqueTitle, folder: uniqueFolder }
      );
      expect(importStart.status).toBe(202);
      const importJob = await pollBatchJobCompletion(page, importStart.job.jobId, 30_000);
      expect(
        importJob.status,
        `Import job failed: ${JSON.stringify(importJob)}`
      ).toBe('completed');
      expect(importJob.failedCount ?? 0).toBe(0);
      importMovedInboxItem = true;

      await expect
        .poll(
          async () => {
            disposableBookId = await page.evaluate(async (title) => {
              const res = await fetch('/api/books?limit=100', { credentials: 'include' });
              if (!res.ok) return null;
              const data = (await res.json()) as { items: Array<{ id: string; title: string }> };
              return data.items.find((b) => b.title === title)?.id ?? null;
            }, uniqueTitle);
            return disposableBookId;
          },
          { timeout: 20_000, intervals: [400] }
        )
        .toBeTruthy();

      // 2. Navigate to /convert?scope=book&bookId=:disposableId
      await page.goto(`/convert?scope=book&bookId=${encodeURIComponent(disposableBookId!)}`);
      await expect(page.getByRole('heading', { name: /merge \/ convert audio/i })).toBeVisible();

      const bookRow = page.locator(`[data-book-row="${disposableBookId!}"]`);
      await expect(bookRow).toBeVisible();

      // 3. Verify source audio info loads (1 file, MP3, duration, size) and Proposed summary + aggregate estimate appear
      const currentLine = bookRow.locator('div', { hasText: /^Current:/ }).last();
      await expect(currentLine).toBeVisible();
      await expect(currentLine.getByText('1 file', { exact: true })).toBeVisible();
      await expect(currentLine.getByText(/^mp3$/i).first()).toBeVisible();
      await expect(
        currentLine.getByText(/^(?:\d+h\s*)?(?:\d+m\s*)?\d+s$|^\d+:\d{2}$/)
      ).toBeVisible();
      await expect(currentLine.getByText(/^\d+(?:\.\d+)?\s*(?:B|KB|MB|GB)$/)).toBeVisible();

      const proposedLine = bookRow.locator('div', { hasText: /^Proposed:/ }).last();
      await expect(proposedLine).toBeVisible();
      await expect(proposedLine.getByText('1 file', { exact: true })).toBeVisible();
      await expect(proposedLine.getByText('M4B', { exact: true })).toBeVisible();
      await expect(proposedLine.getByText('OPUS', { exact: true })).toBeVisible();

      const estimateSection = page.locator('section', { hasText: /estimated output/i });
      await expect(estimateSection).toBeVisible();
      await expect(estimateSection).toContainText(/→/);

      // 4. Toggle format option (M4B AAC -> Opus -> M4B AAC) and confirm Proposed summary updates
      const m4bButton = page.getByRole('button', { name: /M4B \(AAC\)/i });
      const opusButton = page.getByRole('button', { name: /Opus \(M4B\)/i });

      await m4bButton.click();
      await expect(proposedLine.getByText('1 file', { exact: true })).toBeVisible();
      await expect(proposedLine.getByText('M4B', { exact: true })).toBeVisible();
      await expect(proposedLine.getByText('AAC', { exact: true })).toBeVisible();
      await expect(estimateSection).toContainText(/→/);

      await opusButton.click();
      await expect(proposedLine.getByText('OPUS', { exact: true })).toBeVisible();

      await m4bButton.click();
      await expect(proposedLine.getByText('AAC', { exact: true })).toBeVisible();

      // 5. Select "Keep originals as alternate version" radio option
      const keepOriginalsRadio = page.getByRole('radio', {
        name: /keep originals as alternate version/i,
      });
      await expect(keepOriginalsRadio).toBeVisible();
      await keepOriginalsRadio.click();
      await expect(keepOriginalsRadio).toBeChecked();

      // 6. Trigger real conversion via Start Conversion -> POST /api/books/batch/convert returns 202
      // Capture status & body via route.fetch() before fulfill() so ConvertAudioPage's immediate handleBack()
      // navigation cannot evict the response body from Chromium's network buffer.
      let capturedConvert: {
        status: number;
        body: { bookIds: string[]; format: string; originalHandling: string };
        json: BatchJobResponse;
      } | null = null;
      await page.route('**/api/books/batch/convert', async (route) => {
        const req = route.request();
        if (req.method() !== 'POST') {
          await route.continue();
          return;
        }
        const realRes = await route.fetch();
        const json = (await realRes.json()) as BatchJobResponse;
        capturedConvert = {
          status: realRes.status(),
          body: req.postDataJSON() as {
            bookIds: string[];
            format: string;
            originalHandling: string;
          },
          json,
        };
        if (json.jobId) activeConvertJobId = json.jobId;
        await route.fulfill({ response: realRes });
      });

      const convertResPromise = page.waitForResponse(
        (res) =>
          new URL(res.url()).pathname === '/api/books/batch/convert' &&
          res.request().method() === 'POST'
      );
      await page.getByRole('button', { name: /^start conversion$/i }).click();
      await convertResPromise;
      await page.unroute('**/api/books/batch/convert');

      expect(capturedConvert).not.toBeNull();
      expect(capturedConvert!.status).toBe(202);
      expect(capturedConvert!.body.bookIds).toEqual([disposableBookId]);
      expect(capturedConvert!.body.format).toBe('m4b');
      expect(capturedConvert!.body.originalHandling).toBe('keep');

      const startedJob = capturedConvert!.json;
      expect(startedJob.jobId).toBeTruthy();

      // 7. Poll batch job endpoint until conversion completes
      const finishedJob = await pollBatchJobCompletion(page, startedJob.jobId, 60_000);
      activeConvertJobId = null;
      expect(
        finishedJob.status,
        `Convert job did not complete: ${JSON.stringify(finishedJob)}`
      ).toBe('completed');
      expect(finishedJob.succeededCount).toBe(1);
      expect(finishedJob.failedCount ?? 0).toBe(0);

      // 8. Visit /books/:disposableId and verify converted .m4b primary track, preserved .mp3 alternate version, and streaming
      await page.goto(`/books/${encodeURIComponent(disposableBookId!)}`);
      await expect(page.getByRole('heading', { name: uniqueTitle })).toBeVisible();

      const versionsToggle = page.getByRole('button', { name: /audio versions/i });
      await expect(versionsToggle).toBeVisible();
      await versionsToggle.click();
      await expect(page.getByText(/primary/i).first()).toBeVisible();
      await expect(page.getByText(/\bm4b\b/i).first()).toBeVisible();
      await expect(page.getByText(/\bmp3\b/i).first()).toBeVisible();

      const verification = await page.evaluate(async (bookId) => {
        const detailRes = await fetch(`/api/books/${encodeURIComponent(bookId)}`, {
          credentials: 'include',
        });
        if (!detailRes.ok) throw new Error(`Book detail fetch failed: ${detailRes.status}`);
        const detail = (await detailRes.json()) as BookDetailResponse;
        const primaryTrack = detail.tracks[0];
        if (!primaryTrack) throw new Error('Converted book has no tracks');

        const streamRes = await fetch(`/api/tracks/${encodeURIComponent(primaryTrack.id)}/stream`, {
          credentials: 'include',
          headers: { Range: 'bytes=0-1023' },
        });
        return {
          trackFilename: primaryTrack.filename,
          trackCodec: primaryTrack.codec,
          streamStatus: streamRes.status,
          versions: detail.versions ?? [],
        };
      }, disposableBookId!);

      expect(verification.trackFilename.toLowerCase()).toMatch(/\.m4b$/);
      expect([200, 206]).toContain(verification.streamStatus);

      const activeVersions = verification.versions.filter((v) => !v.trashedAt);
      expect(activeVersions.length).toBeGreaterThanOrEqual(2);
      const primaryVersion = activeVersions.find((v) => v.isPrimary);
      const mp3Alternate = activeVersions.find(
        (v) => !v.isPrimary && v.format.toLowerCase().includes('mp3')
      );
      expect(primaryVersion?.format.toLowerCase()).toContain('m4b');
      expect(primaryVersion?.createdFrom).toBe('convert');
      expect(mp3Alternate).toBeTruthy();
    } finally {
      // 9. Cleanup: wait for any in-flight conversion, then permanently delete disposable book (and inbox upload if import failed)
      if (activeConvertJobId) {
        await pollBatchJobCompletion(page, activeConvertJobId, 60_000).catch(() => {});
      }

      if (disposableBookId) {
        const deleteJobId = await page.evaluate(async (bookId) => {
          const res = await fetch('/api/books/batch/delete/start', {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ bookIds: [bookId], mode: 'permanent' }),
          });
          if (!res.ok) return null;
          const job = (await res.json()) as BatchJobResponse;
          return job.jobId;
        }, disposableBookId);

        if (deleteJobId) {
          await pollBatchJobCompletion(page, deleteJobId, 30_000).catch(() => {});
        }

        await expect
          .poll(
            async () =>
              page.evaluate(async (bookId) => {
                const res = await fetch(`/api/books/${encodeURIComponent(bookId)}`, {
                  credentials: 'include',
                });
                return res.status;
              }, disposableBookId),
            { timeout: 15_000, intervals: [300] }
          )
          .toBe(404);
      }

      if (uploadedItem && !importMovedInboxItem) {
        await page
          .evaluate(async (item) => {
            await fetch('/api/inbox/delete', {
              method: 'POST',
              credentials: 'include',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ items: [item], mode: 'permanent' }),
            });
          }, uploadedItem)
          .catch(() => {});
      }
    }
  });
});
