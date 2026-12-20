export type BookAdminStatusInfoKey = 'matched' | 'organized' | 'loudness' | 'fileMetadata';
export type SeriesAdminStatusInfoKey = BookAdminStatusInfoKey | 'audibleCheck';
export type AdminStatusInfoScope = 'book' | 'series';

export interface AdminStatusInfoEntry {
  title: string;
  ariaLabel: string;
  purpose: string;
  whyShown: string;
}

const BOOK_ADMIN_STATUS_INFO: Record<BookAdminStatusInfoKey, AdminStatusInfoEntry> = {
  matched: {
    title: 'Matched',
    ariaLabel: 'About Matched status',
    purpose:
      "Tracks whether this book's metadata (title, author, narrator, series, description, and cover) has been matched to an external catalog provider such as Audible or Open Library.",
    whyShown:
      'Shown to admins so you can quickly tell which books have verified catalog metadata versus still need matching.',
  },
  organized: {
    title: 'Organized',
    ariaLabel: 'About Organized status',
    purpose:
      "Tracks whether this book's folder and audio filenames on disk match your library's configured organization template.",
    whyShown:
      "Shown to admins to flag books whose files don't match your library naming rules. Click the status to view path and filename history.",
  },
  loudness: {
    title: 'Loudness',
    ariaLabel: 'About Loudness status',
    purpose:
      "Tracks whether EBU R128 loudness analysis (integrated LUFS and true peak) has been run on this book's audio. The player uses these measurements for Auto-normalize so books play at a consistent volume.",
    whyShown:
      'Shown to admins so you can see the measured loudness level or tell when a book still needs analysis.',
  },
  fileMetadata: {
    title: 'File Metadata',
    ariaLabel: 'About File Metadata status',
    purpose:
      "Tracks whether the metadata tags and cover art embedded inside the audio files on disk match this book's current metadata in Advanced Audiobook Server, keeping your files self-contained and portable.",
    whyShown:
      'Shown to admins to flag when embedded file tags are synced, out of sync with edits made here, or not checked yet.',
  },
};

const SERIES_ADMIN_STATUS_INFO: Record<SeriesAdminStatusInfoKey, AdminStatusInfoEntry> = {
  matched: {
    title: 'Matched',
    ariaLabel: 'About series Matched status',
    purpose:
      'Shows whether every book in this series has been matched to an external catalog provider (such as Audible or Open Library) for verified metadata and cover art.',
    whyShown: 'Shown to admins to surface any unmatched books in the series at a glance.',
  },
  organized: {
    title: 'Organized',
    ariaLabel: 'About series Organized status',
    purpose:
      "Shows whether all books in this series have folders and audio filenames on disk matching your library's configured organization template.",
    whyShown: 'Shown to admins to quickly spot any books in the series that still need organizing.',
  },
  loudness: {
    title: 'Loudness',
    ariaLabel: 'About series Loudness status',
    purpose:
      'Shows whether every book in this series has EBU R128 loudness measurements (LUFS and true peak), which the player uses for Auto-normalize to keep volume consistent across books.',
    whyShown: 'Shown to admins to spot any books in the series that still need loudness analysis.',
  },
  fileMetadata: {
    title: 'File Metadata',
    ariaLabel: 'About series File Metadata status',
    purpose:
      'Shows whether the metadata tags and cover art embedded inside the audio files on disk match the current server metadata for every book in this series, keeping your files self-contained and portable.',
    whyShown:
      'Shown to admins to quickly spot any books in the series whose embedded file tags are out of sync.',
  },
  audibleCheck: {
    title: 'Audible Check',
    ariaLabel: 'About series Audible Check status',
    purpose:
      "Tracks when this series was last checked against Audible's catalog (and which storefront region was used) to discover missing releases and upcoming books.",
    whyShown:
      "Shown to admins so you can tell whether missing and upcoming release data for this series is up to date or hasn't been checked yet.",
  },
};

export function getAdminStatusInfo(
  scope: 'book',
  key: BookAdminStatusInfoKey
): AdminStatusInfoEntry;
export function getAdminStatusInfo(
  scope: 'series',
  key: SeriesAdminStatusInfoKey
): AdminStatusInfoEntry;
export function getAdminStatusInfo(
  scope: AdminStatusInfoScope,
  key: BookAdminStatusInfoKey | SeriesAdminStatusInfoKey
): AdminStatusInfoEntry {
  if (scope === 'series') {
    return SERIES_ADMIN_STATUS_INFO[key];
  }
  return BOOK_ADMIN_STATUS_INFO[key as BookAdminStatusInfoKey];
}
