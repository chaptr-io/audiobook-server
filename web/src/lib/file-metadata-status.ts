export type LibraryFileMetadataFilter = '' | 'out_of_sync' | 'in_sync' | 'unchecked';

export const LIBRARY_FILE_METADATA_LABELS: Record<
  Exclude<LibraryFileMetadataFilter, ''>,
  string
> = {
  out_of_sync: 'Out of Sync',
  in_sync: 'In Sync',
  unchecked: 'Not Checked',
};

export function isValidLibraryFileMetadataFilter(
  val: string | null | undefined
): val is Exclude<LibraryFileMetadataFilter, ''> {
  return val === 'out_of_sync' || val === 'in_sync' || val === 'unchecked';
}

export function bookSupportsEmbeddedFileMetadata(book: { hasAudio?: boolean }): boolean {
  return book.hasAudio !== false;
}

export function matchesBookFileMetadataFilter(
  book: { fileMetadataSynced: boolean | null; hasAudio?: boolean },
  filter: LibraryFileMetadataFilter
): boolean {
  if (!filter) return true;
  if (!bookSupportsEmbeddedFileMetadata(book)) return false;
  if (filter === 'out_of_sync') return book.fileMetadataSynced === false;
  if (filter === 'in_sync') return book.fileMetadataSynced === true;
  if (filter === 'unchecked') return book.fileMetadataSynced === null;
  return true;
}
