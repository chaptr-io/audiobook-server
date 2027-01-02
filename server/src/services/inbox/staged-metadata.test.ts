import { afterEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AudibleBookMatch } from '../../lib/audible';
import { invalidateInboxPathValidationCache, validateInboxPathAsync } from './path-validation';
import { applyQuickMatchToStagedFields, type StagedBookMetadataFields } from './staged-metadata';
import { createTestContext, type TestContext } from '../../../tests/helpers/test-app';

function baseFields(overrides: Partial<StagedBookMetadataFields> = {}): StagedBookMetadataFields {
  return {
    title: 'Local Title',
    subtitle: null,
    authors: ['Local Author'],
    narrators: [],
    series: null,
    seriesIndex: null,
    publishedYear: 2020,
    publishedDate: null,
    publisher: null,
    description: null,
    genres: [],
    tags: [],
    language: 'english',
    asin: null,
    isbn: null,
    explicit: false,
    abridged: false,
    dramatized: false,
    coverUrl: null,
    matchedSource: null,
    matchedSourceUrl: null,
    matchedMethod: null,
    matchedAt: null,
    matchStatus: 'unmatched',
    ...overrides,
  };
}

function makeMatch(overrides: Partial<AudibleBookMatch> = {}): AudibleBookMatch {
  return {
    source: 'audible',
    region: 'us',
    externalId: 'B0TEST1234',
    asin: 'B0TEST1234',
    title: 'Matched Title',
    subtitle: 'Book One',
    authors: ['Primary Author', 'Jane Translator - translator'],
    narrators: ['Great Narrator'],
    seriesList: [{ name: 'Epic Series', sequence: '1' }],
    publishedYear: 2024,
    publishedDate: '2024-03-01',
    publisher: 'Audio House',
    description: 'Full description',
    genres: ['Fantasy'],
    tags: ['Epic'],
    language: 'english',
    isbn: '9780000000001',
    explicit: false,
    abridged: false,
    dramatized: false,
    durationSec: 36000,
    coverUrl: 'https://m.media-amazon.com/images/I/cover.jpg',
    sourceUrl: 'https://www.audible.com/pd/B0TEST1234',
    rating: 4.7,
    ratingCount: 1200,
    ...overrides,
  };
}

describe('inbox staged-metadata & path-validation helpers', () => {
  let ctx: TestContext;
  let tempDir: string | null = null;

  afterEach(() => {
    ctx?.cleanup();
    if (tempDir) {
      rmSync(tempDir, { recursive: true, force: true });
      tempDir = null;
    }
  });

  it('filters translator authors, preserves local cover for Google Books, and OR-merges forceDramatized', () => {
    const appliedAudible = applyQuickMatchToStagedFields(baseFields(), makeMatch(), 88, {
      excludeTranslators: true,
      hasLocalCover: true,
      confidentMatchThreshold: 75,
      forceDramatized: true,
    });
    expect(appliedAudible.authors).toEqual(['Primary Author']);
    expect(appliedAudible.dramatized).toBe(true);
    expect(appliedAudible.matchStatus).toBe('matched');
    expect(appliedAudible.matchedSource).toBe('audible:us');
    expect(appliedAudible.coverUrl).toBe('https://m.media-amazon.com/images/I/cover.jpg');

    const appliedGoogle = applyQuickMatchToStagedFields(
      baseFields(),
      makeMatch({ source: 'google_books', sourceUrl: 'https://books.google.com/id' }),
      60,
      {
        excludeTranslators: false,
        hasLocalCover: true,
        confidentMatchThreshold: 75,
      }
    );
    expect(appliedGoogle.authors).toEqual(['Primary Author', 'Jane Translator - translator']);
    expect(appliedGoogle.coverUrl).toBeNull();
    expect(appliedGoogle.matchStatus).toBe('low_confidence');
    expect(appliedGoogle.matchedSource).toBe('google_books');
  });

  it('returns timeout error when fs stat hangs and clears cache cleanly', async () => {
    ctx = createTestContext();
    tempDir = mkdtempSync(join(tmpdir(), 'inbox-path-val-'));
    const result = await validateInboxPathAsync(ctx.deps.db, tempDir, [ctx.config.DATA_DIR], {
      timeoutMs: 25,
      fsOps: {
        stat: () => new Promise(() => {}),
        realpath: async (p) => p,
      },
    });
    expect(result.valid).toBe(false);
    expect(result.error).toContain('timed out');

    const ok = await validateInboxPathAsync(ctx.deps.db, tempDir, [ctx.config.DATA_DIR]);
    expect(ok.valid).toBe(true);
    invalidateInboxPathValidationCache(ctx.deps.db);
  });
});
