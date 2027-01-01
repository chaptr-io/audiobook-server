import { describe, expect, it } from 'bun:test';
import {
  findDuplicateAuthorGroups,
  normalizeAuthorDuplicateKey,
} from '../src/components/library/MergeDuplicateAuthorsModal';
import { hasOfflineDownloadAction } from '../src/components/library/OfflineDownloadMenuItem';
import { buildMissingBookExternalLinks } from '../src/lib/external-links';
import type { SeriesDownloadSummary } from '../src/lib/series-downloads';
import type { AuthorSummary } from '../src/types/api';

describe('Library Audit Regressions (Web)', () => {
  it('preserves non-Latin scripts in normalizeAuthorDuplicateKey and prevents false translator merges', () => {
    expect(normalizeAuthorDuplicateKey('村上 春樹')).toBe('村上春樹');
    expect(normalizeAuthorDuplicateKey('村上春樹 - translator')).not.toBe(
      normalizeAuthorDuplicateKey('刘慈欣 - translator')
    );
    expect(normalizeAuthorDuplicateKey('Weiß, Søren')).toBe('sorenweiss');

    const authors: AuthorSummary[] = [
      {
        id: 'a1',
        name: '村上春樹 - translator',
        bookCount: 2,
        completedCount: 0,
        totalDurationSec: 100,
        imageUrl: null,
        bio: null,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
        previewBooks: [],
      },
      {
        id: 'a2',
        name: '刘慈欣 - translator',
        bookCount: 2,
        completedCount: 0,
        totalDurationSec: 100,
        imageUrl: null,
        bio: null,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
        previewBooks: [],
      },
    ];
    expect(findDuplicateAuthorGroups(authors)).toHaveLength(0);
  });

  it('keeps OfflineDownloadMenuItem visible for partially downloaded collections even without download permission', () => {
    const partialSummary = {
      availableBooks: [{ id: 'b1' }, { id: 'b2' }],
      downloadedBooks: [{ id: 'b1' }],
      allDownloaded: false,
      isDownloading: false,
    } as unknown as SeriesDownloadSummary;

    expect(hasOfflineDownloadAction(partialSummary, 2, false)).toBe(true);
  });

  it('sanitizes javascript: audibleUrl in buildMissingBookExternalLinks', () => {
    const links = buildMissingBookExternalLinks(
      {
        title: 'Test Book',
        sequence: '1',
        authorLabel: 'Author',
        audibleUrl: 'javascript:alert(1)',
        audibleTld: 'com',
        customSearchLinks: [],
        source: 'audible',
        asin: 'B012345678',
      },
      { region: 'us' }
    );
    const audibleLink = links.find((l) => l.id === 'audible');
    expect(audibleLink?.href).toMatch(/^https:\/\//);
  });
});
