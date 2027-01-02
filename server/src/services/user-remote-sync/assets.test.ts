import { afterEach, describe, expect, it } from 'bun:test';
import { pullRemoteAssets, pushLocalAssets, reconcileAssetStats } from './assets';
import type { UserDataImportResult } from '../user-data-sync';
import { createTestContext, type TestContext } from '../../../tests/helpers/test-app';

describe('user-remote-sync asset transfer batching', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('accounts for all remaining unstarted asset buckets when aborted mid-transfer', async () => {
    ctx = createTestContext();
    const controller = new AbortController();
    const fetchImpl: NonNullable<typeof ctx.deps.fetchFn> = async () => {
      controller.abort();
      throw new DOMException('aborted', 'AbortError');
    };

    const pullOutcome = await pullRemoteAssets(
      ctx.deps,
      fetchImpl,
      'https://peer.example',
      'token',
      [
        {
          sourceBookKey: 'k1',
          targetBookId: 'b1',
          expectedHash: 'h1',
          expectedMtimeMs: 1000,
          expectedMime: 'image/jpeg',
        },
      ],
      [
        {
          sourceAuthorId: 'a1',
          authorNameLower: 'alice',
          targetAuthorId: 'a2',
          expectedHash: 'h2',
          expectedMtimeMs: 1000,
        },
      ],
      controller.signal,
      undefined,
      [
        {
          sourceBookKey: 'k1',
          targetBookId: 'b1',
          expectedSha256: 's1',
          expectedFilename: 'book.epub',
          expectedUpdatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      [
        {
          sourceBookKey: 'k1',
          targetBookId: 'b1',
          expectedEbookSha256: 's1',
          expectedVersionId: 'v1',
          expectedWhisperModel: null,
          expectedDurationMs: null,
          expectedUpdatedAt: '2026-01-01T00:00:00.000Z',
        },
      ]
    );
    expect(pullOutcome.bookCoversFailed).toBe(1);
    expect(pullOutcome.authorImagesFailed).toBe(1);
    expect(pullOutcome.bookEbooksFailed).toBe(1);
    expect(pullOutcome.bookEbookAlignmentsFailed).toBe(1);

    const pushOutcome = await pushLocalAssets(
      ctx.deps,
      fetchImpl,
      'https://peer.example',
      'token',
      [
        {
          sourceBookKey: 'k1',
          targetBookId: 'b1',
          expectedHash: 'h1',
          expectedMtimeMs: 1000,
          expectedMime: 'image/jpeg',
        },
      ],
      [
        {
          sourceAuthorId: 'a1',
          authorNameLower: 'alice',
          targetAuthorId: 'a2',
          expectedHash: 'h2',
          expectedMtimeMs: 1000,
        },
      ],
      controller.signal,
      undefined,
      [
        {
          sourceBookKey: 'k1',
          targetBookId: 'b1',
          expectedSha256: 's1',
          expectedFilename: 'book.epub',
          expectedUpdatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      [
        {
          sourceBookKey: 'k1',
          targetBookId: 'b1',
          expectedEbookSha256: 's1',
          expectedVersionId: 'v1',
          expectedWhisperModel: null,
          expectedDurationMs: null,
          expectedUpdatedAt: '2026-01-01T00:00:00.000Z',
        },
      ]
    );
    expect(pushOutcome.bookCoversFailed).toBe(1);
    expect(pushOutcome.authorImagesFailed).toBe(1);
    expect(pushOutcome.bookEbooksFailed).toBe(1);
    expect(pushOutcome.bookEbookAlignmentsFailed).toBe(1);
  });

  it('rejects 3xx redirect responses for ebooks and alignments', async () => {
    ctx = createTestContext();
    const fetchImpl: NonNullable<typeof ctx.deps.fetchFn> = async () =>
      new Response(null, { status: 302, headers: { Location: 'https://evil.example/file' } });

    const outcome = await pullRemoteAssets(
      ctx.deps,
      fetchImpl,
      'https://peer.example',
      'token',
      [],
      [],
      undefined,
      undefined,
      [
        {
          sourceBookKey: 'k1',
          targetBookId: 'b1',
          expectedSha256: 's1',
          expectedFilename: 'book.epub',
          expectedUpdatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      [
        {
          sourceBookKey: 'k1',
          targetBookId: 'b1',
          expectedEbookSha256: 's1',
          expectedVersionId: 'v1',
          expectedWhisperModel: null,
          expectedDurationMs: null,
          expectedUpdatedAt: '2026-01-01T00:00:00.000Z',
        },
      ]
    );
    expect(outcome.bookEbooksTransferred).toBe(0);
    expect(outcome.bookEbooksFailed).toBe(1);
    expect(outcome.bookEbookAlignmentsTransferred).toBe(0);
    expect(outcome.bookEbookAlignmentsFailed).toBe(1);
  });

  it('reconcileAssetStats decrements created/updated and increments skipped across all buckets', () => {
    const result = {
      stats: {
        bookCovers: { created: 1, updated: 2, skipped: 0, unmatched: 0 },
        authorSeriesProfiles: { created: 1, updated: 0, skipped: 1, unmatched: 0 },
        bookEbooks: { created: 1, updated: 1, skipped: 0 },
        bookEbookAlignments: { created: 0, updated: 2, skipped: 0 },
      },
    } as unknown as UserDataImportResult;

    reconcileAssetStats(result, {
      bookCoversTransferred: 0,
      bookCoversFailed: 3,
      authorImagesTransferred: 0,
      authorImagesFailed: 1,
      bookEbooksTransferred: 0,
      bookEbooksFailed: 1,
      bookEbookAlignmentsTransferred: 0,
      bookEbookAlignmentsFailed: 2,
    });

    expect(result.stats.bookCovers).toEqual({ created: 0, updated: 0, skipped: 3, unmatched: 0 });
    expect(result.stats.authorSeriesProfiles).toEqual({
      created: 0,
      updated: 0,
      skipped: 2,
      unmatched: 0,
    });
    const extraStats = result.stats as unknown as Record<
      string,
      { created: number; updated: number; skipped: number }
    >;
    expect(extraStats.bookEbooks).toEqual({ created: 1, updated: 0, skipped: 1 });
    expect(extraStats.bookEbookAlignments).toEqual({
      created: 0,
      updated: 0,
      skipped: 2,
    });
  });
});
