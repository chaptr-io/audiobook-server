import { describe, expect, it } from 'bun:test';
import {
  bookSupportsEmbeddedFileMetadata,
  isValidLibraryFileMetadataFilter,
  LIBRARY_FILE_METADATA_LABELS,
  matchesBookFileMetadataFilter,
} from '../src/lib/file-metadata-status';

describe('file-metadata-status filter helpers', () => {
  it('validates allowed filter values', () => {
    expect(isValidLibraryFileMetadataFilter('out_of_sync')).toBe(true);
    expect(isValidLibraryFileMetadataFilter('in_sync')).toBe(true);
    expect(isValidLibraryFileMetadataFilter('unchecked')).toBe(true);
    expect(isValidLibraryFileMetadataFilter('')).toBe(false);
    expect(isValidLibraryFileMetadataFilter('synced')).toBe(false);
    expect(isValidLibraryFileMetadataFilter(null)).toBe(false);
    expect(isValidLibraryFileMetadataFilter(undefined)).toBe(false);
  });

  it('matches books according to fileMetadataSynced state', () => {
    const outOfSyncBook = { fileMetadataSynced: false };
    const inSyncBook = { fileMetadataSynced: true };
    const uncheckedBook = { fileMetadataSynced: null };

    expect(matchesBookFileMetadataFilter(outOfSyncBook, 'out_of_sync')).toBe(true);
    expect(matchesBookFileMetadataFilter(inSyncBook, 'out_of_sync')).toBe(false);
    expect(matchesBookFileMetadataFilter(uncheckedBook, 'out_of_sync')).toBe(false);

    expect(matchesBookFileMetadataFilter(inSyncBook, 'in_sync')).toBe(true);
    expect(matchesBookFileMetadataFilter(outOfSyncBook, 'in_sync')).toBe(false);
    expect(matchesBookFileMetadataFilter(uncheckedBook, 'in_sync')).toBe(false);

    expect(matchesBookFileMetadataFilter(uncheckedBook, 'unchecked')).toBe(true);
    expect(matchesBookFileMetadataFilter(outOfSyncBook, 'unchecked')).toBe(false);
    expect(matchesBookFileMetadataFilter(inSyncBook, 'unchecked')).toBe(false);

    expect(matchesBookFileMetadataFilter(outOfSyncBook, '')).toBe(true);
    expect(matchesBookFileMetadataFilter(inSyncBook, '')).toBe(true);
    expect(matchesBookFileMetadataFilter(uncheckedBook, '')).toBe(true);
  });

  it('excludes ebook-only books (hasAudio: false) from all active file metadata filters', () => {
    const ebookOnlyUnchecked = { fileMetadataSynced: null, hasAudio: false };
    const ebookOnlySynced = { fileMetadataSynced: true, hasAudio: false };
    const audioUnchecked = { fileMetadataSynced: null, hasAudio: true };

    expect(bookSupportsEmbeddedFileMetadata(ebookOnlyUnchecked)).toBe(false);
    expect(bookSupportsEmbeddedFileMetadata(audioUnchecked)).toBe(true);
    expect(bookSupportsEmbeddedFileMetadata({})).toBe(true);

    expect(matchesBookFileMetadataFilter(ebookOnlyUnchecked, 'unchecked')).toBe(false);
    expect(matchesBookFileMetadataFilter(ebookOnlyUnchecked, 'out_of_sync')).toBe(false);
    expect(matchesBookFileMetadataFilter(ebookOnlySynced, 'in_sync')).toBe(false);
    expect(matchesBookFileMetadataFilter(ebookOnlyUnchecked, '')).toBe(true);
    expect(matchesBookFileMetadataFilter(audioUnchecked, 'unchecked')).toBe(true);
  });

  it('exposes user-facing labels for every status', () => {
    expect(LIBRARY_FILE_METADATA_LABELS.out_of_sync).toBe('Out of Sync');
    expect(LIBRARY_FILE_METADATA_LABELS.in_sync).toBe('In Sync');
    expect(LIBRARY_FILE_METADATA_LABELS.unchecked).toBe('Not Checked');
  });
});
