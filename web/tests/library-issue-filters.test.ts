import { describe, expect, it } from 'bun:test';
import { matchesBookIssue } from '../src/lib/library-display';
import {
  isValidLibraryIssueFilter,
  isValidLibraryStatusFilter,
  isValidLibraryTypeFilter,
  LIBRARY_ISSUE_LABELS,
  LIBRARY_TYPE_LABELS,
} from '../src/lib/library-filters';
import type { BookSummary } from '../src/types/api';

function makeBook(overrides: Partial<BookSummary> = {}): BookSummary {
  return {
    id: 'book-1',
    libraryId: 'lib-1',
    title: 'Sample Book',
    subtitle: null,
    author: 'Author Name',
    narrator: 'Narrator Name',
    series: null,
    seriesIndex: null,
    authors: [{ id: 'a-1', name: 'Author Name' }],
    narrators: [{ id: 'n-1', name: 'Narrator Name' }],
    seriesList: [],
    publisher: null,
    description: null,
    publishedYear: 2024,
    publishedDate: null,
    genres: ['Sci-Fi'],
    tags: [],
    language: 'en',
    asin: 'B001234567',
    isbn: null,
    explicit: false,
    abridged: false,
    durationSec: 3600,
    sizeBytes: 123456,
    chapterCount: 10,
    isSingleFile: true,
    isOrganized: true,
    organizedAt: null,
    fileMetadataSynced: true,
    fileMetadataDiffCount: 0,
    hasCover: true,
    coverUrl: '/api/books/book-1/cover?v=1',
    isMatched: true,
    matchedSource: 'audible',
    matchedMethod: 'manual',
    matchedAt: '2025-01-01T00:00:00.000Z',
    missingAt: null,
    loudness: null,
    rating: null,
    ratingCount: null,
    ratingSource: null,
    createdAt: '2025-01-01T00:00:00.000Z',
    updatedAt: '2025-01-01T00:00:00.000Z',
    progress: null,
    ...overrides,
  };
}

describe('no_chapters issue filter', () => {
  it('validates no_chapters as a LibraryIssueFilter with label', () => {
    expect(isValidLibraryIssueFilter('no_chapters')).toBe(true);
    expect(LIBRARY_ISSUE_LABELS.no_chapters).toBe('No Chapters');
  });

  it('matches books with 0 or undefined chapterCount and excludes books with chapters', () => {
    expect(matchesBookIssue(makeBook({ chapterCount: 0 }), 'no_chapters')).toBe(true);
    expect(matchesBookIssue(makeBook({ chapterCount: undefined }), 'no_chapters')).toBe(true);
    expect(matchesBookIssue(makeBook({ chapterCount: 1 }), 'no_chapters')).toBe(false);
    expect(matchesBookIssue(makeBook({ chapterCount: 12 }), 'no_chapters')).toBe(false);
  });
});

describe('series hygiene and type filters', () => {
  it('validates ported series hygiene issues and type filters', () => {
    expect(isValidLibraryIssueFilter('split_folders')).toBe(true);
    expect(isValidLibraryIssueFilter('sequence_gaps')).toBe(true);
    expect(isValidLibraryIssueFilter('missing_sequence')).toBe(true);
    expect(LIBRARY_ISSUE_LABELS.split_folders).toBe('Split Folders');
    expect(LIBRARY_ISSUE_LABELS.sequence_gaps).toBe('Sequence Gaps');
    expect(LIBRARY_ISSUE_LABELS.missing_sequence).toBe('Missing Sequence #');

    expect(isValidLibraryTypeFilter('series')).toBe(true);
    expect(isValidLibraryTypeFilter('standalone')).toBe(true);
    expect(isValidLibraryTypeFilter('all')).toBe(false);
    expect(LIBRARY_TYPE_LABELS.series).toBe('Series');
    expect(LIBRARY_TYPE_LABELS.standalone).toBe('Standalones');
  });

  it('matches split_folders, sequence_gaps, and missing_sequence issues on books', () => {
    const seriesBook = makeBook({
      series: 'Mistborn',
      seriesIndex: '1',
      seriesList: [{ id: 's-1', name: 'Mistborn', sequence: '1' }],
    });
    const missingSeqBook = makeBook({
      series: 'Mistborn',
      seriesIndex: null,
      seriesList: [{ id: 's-1', name: 'Mistborn', sequence: null }],
    });
    const standaloneBook = makeBook({ series: null, seriesIndex: null, seriesList: [] });

    const sets = {
      splitFolders: new Set(['s-1']),
      sequenceGaps: new Set(['s-1']),
    };

    expect(matchesBookIssue(seriesBook, 'split_folders', undefined, sets)).toBe(true);
    expect(matchesBookIssue(standaloneBook, 'split_folders', undefined, sets)).toBe(false);

    expect(matchesBookIssue(seriesBook, 'sequence_gaps', undefined, sets)).toBe(true);
    expect(matchesBookIssue(standaloneBook, 'sequence_gaps', undefined, sets)).toBe(false);

    expect(matchesBookIssue(missingSeqBook, 'missing_sequence')).toBe(true);
    expect(matchesBookIssue(seriesBook, 'missing_sequence')).toBe(false);
    expect(matchesBookIssue(standaloneBook, 'missing_sequence')).toBe(false);
  });

  it('validates library status filter values (in_progress, unread, finished)', () => {
    expect(isValidLibraryStatusFilter('in_progress')).toBe(true);
    expect(isValidLibraryStatusFilter('unread')).toBe(true);
    expect(isValidLibraryStatusFilter('finished')).toBe(true);
    expect(isValidLibraryStatusFilter('unstarted')).toBe(false);
    expect(isValidLibraryStatusFilter('complete')).toBe(false);
  });
});
