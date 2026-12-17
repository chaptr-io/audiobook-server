import type { BookHistoryChange, BookHistoryEntry } from '../types/api';
import { formatDuration } from './format';
import { formatMatchSourceLabel } from './match-sources';

export const ACTION_LABELS: Record<string, string> = {
  edit: 'Edited',
  batch_edit: 'Batch Edit',
  match: 'Matched',
  cover_update: 'Cover Updated',
  cover_remove: 'Cover Removed',
  chapter_edit: 'Chapters',
  import_file_metadata: 'File Import',
  embed_metadata: 'Embedded',
  organize: 'Organized',
  move_library: 'Moved Library',
  inbox_import: 'Inbox Import',
  scan_add: 'Scan Added',
  scan_update: 'Scan Updated',
  scan_missing: 'Marked Missing',
  scan_restore: 'Restored',
  relation_rename: 'Renamed',
  trash: 'Trashed',
  restore: 'Restored',
  file_delete: 'File Deleted',
  revert: 'Reverted',
};

export const FIELD_LABELS: Record<string, string> = {
  title: 'Title',
  subtitle: 'Subtitle',
  author: 'Author',
  narrator: 'Narrator',
  series: 'Series',
  seriesIndex: 'Series #',
  publisher: 'Publisher',
  description: 'Description',
  publishedYear: 'Year',
  publishedDate: 'Published Date',
  genres: 'Genres',
  tags: 'Tags',
  language: 'Language',
  asin: 'ASIN',
  isbn: 'ISBN',
  explicit: 'Explicit',
  abridged: 'Abridged',
  organizePathPinned: 'Path Pinned',
  libraryId: 'Library',
  relativePath: 'Path',
  coverHash: 'Cover',
  matchedSource: 'Match Source',
  matchedMethod: 'Match Method',
  missingAt: 'Status',
  durationSec: 'Duration',
  trackCount: 'Tracks',
  chapters: 'Chapters',
  deletedFile: 'Deleted File',
  scanReasons: 'What Changed',
  embeddedFiles: 'Audio Files',
  embeddedItems: 'Embedded Content',
  renamedTracks: 'Renamed Files',
};

const INFORMATIONAL_FIELDS = new Set<string>([
  'scanReasons',
  'embeddedFiles',
  'embeddedItems',
  'renamedTracks',
]);

const SINGLE_SIDED_ADD_FIELDS = new Set<string>([
  'relativePath',
  'trackCount',
  'durationSec',
  'libraryId',
]);

export function getHistoryFieldLabel(field: string): string {
  return FIELD_LABELS[field] ?? field;
}

export function getHistorySourceBadge(
  entry: Pick<BookHistoryEntry, 'action' | 'source' | 'scanRunId'>
): string | null {
  if (entry.scanRunId) return 'Library Scan';
  switch (entry.source) {
    case 'scanner':
      return 'Single-Book Rescan';
    case 'audible':
      return 'Audible';
    case 'itunes':
      return 'iTunes';
    case 'google_books':
      return 'Google Books';
    case 'open_library':
      return 'Open Library';
    case 'hardcover':
      return 'Hardcover';
    case 'librivox':
      return 'LibriVox';
    case 'internet_archive':
      return 'Internet Archive';
    case 'batch':
      return entry.action === 'batch_edit' ? null : 'Batch';
    case 'file_import':
      return entry.action === 'import_file_metadata' ? null : 'File Import';
    default:
      return null;
  }
}

function formatShortDate(iso: unknown): string | null {
  if (typeof iso !== 'string' || !iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function formatHistoryFieldValue(field: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';

  if (field === 'durationSec' && typeof value === 'number' && Number.isFinite(value)) {
    return formatDuration(value);
  }

  if (field === 'trackCount' && typeof value === 'number' && Number.isFinite(value)) {
    return `${value} ${value === 1 ? 'track' : 'tracks'}`;
  }

  if (field === 'matchedSource' && typeof value === 'string') {
    return formatMatchSourceLabel(value);
  }

  if (field === 'organizePathPinned' && typeof value === 'boolean') {
    return value ? 'Pinned' : 'Unpinned';
  }

  if (field === 'missingAt') {
    const formatted = formatShortDate(value);
    return formatted ? `Missing (${formatted})` : 'Missing';
  }

  if (field === 'coverHash') {
    return 'Cover set';
  }

  if (typeof value === 'boolean') return value ? 'Yes' : 'No';

  if (Array.isArray(value)) {
    if (value.length === 0) return '—';
    const first = value[0];
    if (first && typeof first === 'object' && 'title' in first && 'startSec' in first) {
      const titles = value.slice(0, 3).map((ch) => {
        const title = (ch as { title?: unknown }).title;
        return typeof title === 'string' && title ? title : 'Untitled';
      });
      const suffix = value.length > 3 ? '…' : '';
      return `${value.length} chapter${value.length === 1 ? '' : 's'} (${titles.join(', ')}${suffix})`;
    }
    return value.join(', ');
  }

  const str =
    typeof value === 'string' || typeof value === 'number' ? String(value) : JSON.stringify(value);
  return str.length > 220 ? `${str.slice(0, 220)}…` : str;
}

export type FormattedHistoryChange =
  | { kind: 'diff'; before: string; after: string }
  | { kind: 'detail'; value: string; tone: 'neutral' | 'added' | 'removed' };

export function formatHistoryChangeDisplay(change: BookHistoryChange): FormattedHistoryChange {
  if (INFORMATIONAL_FIELDS.has(change.field)) {
    return {
      kind: 'detail',
      value: formatHistoryFieldValue(change.field, change.after),
      tone: 'neutral',
    };
  }

  if (change.field === 'deletedFile') {
    return {
      kind: 'detail',
      value: formatHistoryFieldValue('deletedFile', change.before),
      tone: 'removed',
    };
  }

  if (change.field === 'coverHash') {
    const hadCover = typeof change.before === 'string' && change.before.length > 0;
    const hasCover = typeof change.after === 'string' && change.after.length > 0;
    if (hadCover && hasCover) {
      return { kind: 'diff', before: 'Previous cover', after: 'New cover' };
    }
    if (!hadCover && hasCover) {
      return { kind: 'diff', before: 'No cover', after: 'Cover added' };
    }
    if (hadCover && !hasCover) {
      return { kind: 'diff', before: 'Has cover', after: 'Removed' };
    }
    return { kind: 'diff', before: '—', after: '—' };
  }

  if (change.field === 'missingAt') {
    const wasMissing = typeof change.before === 'string' && change.before.length > 0;
    const isMissing = typeof change.after === 'string' && change.after.length > 0;
    if (!wasMissing && isMissing) {
      return {
        kind: 'diff',
        before: 'Available',
        after: formatHistoryFieldValue('missingAt', change.after),
      };
    }
    if (wasMissing && !isMissing) {
      return {
        kind: 'diff',
        before: formatHistoryFieldValue('missingAt', change.before),
        after: 'Available',
      };
    }
  }

  if (
    SINGLE_SIDED_ADD_FIELDS.has(change.field) &&
    (change.before === null || change.before === undefined || change.before === '') &&
    change.after !== null &&
    change.after !== undefined &&
    change.after !== ''
  ) {
    return {
      kind: 'detail',
      value: formatHistoryFieldValue(change.field, change.after),
      tone: 'added',
    };
  }

  return {
    kind: 'diff',
    before: formatHistoryFieldValue(change.field, change.before),
    after: formatHistoryFieldValue(change.field, change.after),
  };
}
