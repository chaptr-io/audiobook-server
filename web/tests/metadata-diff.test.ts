import { describe, expect, test } from 'bun:test';
import {
  countDiffs,
  getDiffFields,
  isCoverDifferent,
  isPublishedDateEquivalentForFile,
} from '../src/lib/metadata-diff';
import type { CoverImageInfo, MetadataSnapshot } from '../src/types/api';

function makeSnapshot(overrides: Partial<MetadataSnapshot> = {}): MetadataSnapshot {
  return {
    title: 'Project Hail Mary',
    subtitle: null,
    authors: ['Andy Weir'],
    narrators: ['Ray Porter'],
    series: [],
    publisher: 'Audible Studios',
    publishedYear: 2021,
    publishedDate: '2021-05-04',
    genres: ['Sci-Fi', 'Thriller'],
    tags: ['space', 'survival'],
    language: 'English',
    asin: 'B08G9PRS1K',
    isbn: null,
    explicit: false,
    abridged: false,
    description: 'A lone astronaut must save Earth.',
    hasCover: true,
    ...overrides,
  };
}

function makeCover(overrides: Partial<CoverImageInfo> = {}): CoverImageInfo {
  return {
    exists: true,
    format: 'jpeg',
    filename: 'cover.jpg',
    url: '/api/books/1/cover',
    width: 1000,
    height: 1000,
    mimeType: 'image/jpeg',
    sizeBytes: 123456,
    sha256: 'abc123',
    ...overrides,
  };
}

describe('metadata-diff helpers', () => {
  test('returns no diffs when snapshots and covers match', () => {
    const db = makeSnapshot();
    const file = makeSnapshot({
      description: '  A lone astronaut must save Earth.\r\n',
      genres: ['thriller', 'sci-fi'],
      tags: ['SURVIVAL', 'Space'],
    });
    const dbCover = makeCover();
    const fileCover = makeCover();

    expect(getDiffFields(db, file, dbCover, fileCover, true)).toEqual([]);
    expect(countDiffs(db, file, dbCover, fileCover, true)).toBe(0);
  });

  test('detects differing scalar, ordered list, boolean, and cover fields', () => {
    const db = makeSnapshot({
      title: 'Updated Title',
      authors: ['Author A', 'Author B'],
      explicit: true,
    });
    const file = makeSnapshot({
      title: 'Old Title',
      authors: ['Author B', 'Author A'],
      explicit: false,
    });
    const dbCover = makeCover({ width: 1200, height: 1200 });
    const fileCover = makeCover({ width: 500, height: 500 });

    const diffs = getDiffFields(db, file, dbCover, fileCover, true);
    expect(diffs.map((f) => f.key)).toEqual(['title', 'authors', 'explicit', 'hasCover']);
    expect(countDiffs(db, file, dbCover, fileCover, true)).toBe(4);
  });

  test('treats tone-padded dates as equivalent only for file source', () => {
    expect(isPublishedDateEquivalentForFile(null, 2020, '2020-01-01')).toBe(true);
    expect(isPublishedDateEquivalentForFile('2020-05', 2020, '2020-05-01')).toBe(true);
    expect(isPublishedDateEquivalentForFile('2020-05-02', 2020, '2020-05-01')).toBe(false);

    const db = makeSnapshot({ publishedYear: 2020, publishedDate: null });
    const file = makeSnapshot({ publishedYear: 2020, publishedDate: '2020-01-01' });

    expect(getDiffFields(db, file, null, null, true)).toEqual([]);
    expect(getDiffFields(db, file, null, null, false).map((f) => f.key)).toEqual(['publishedDate']);
  });

  test('compares cover presence, dimensions, and SHA-256 bytes', () => {
    expect(isCoverDifferent(null, null)).toEqual({ different: false, reason: null });
    expect(isCoverDifferent(makeCover(), null).different).toBe(true);
    expect(isCoverDifferent(null, makeCover()).different).toBe(true);
    expect(
      isCoverDifferent(makeCover({ sha256: 'aaa' }), makeCover({ sha256: 'bbb' })).different
    ).toBe(true);
    expect(
      isCoverDifferent(makeCover({ sha256: 'aaa' }), makeCover({ sha256: 'aaa' })).different
    ).toBe(false);
  });
});
