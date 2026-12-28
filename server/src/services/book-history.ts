import { count, countDistinct, desc, eq } from 'drizzle-orm';
import type { AppDatabase } from '../db';
import { type Book, type BookHistoryRow, bookHistory, books } from '../db/schema';
import { getBookHistoryEnabled } from '../lib/app-settings';
export { getBookHistoryEnabled };
import { generateId } from '../lib/crypto';
import { parseStringListJson } from '../lib/metadata-utils';
import { recordActivity } from './activity-log';

export type BookHistoryAction =
  | 'edit'
  | 'batch_edit'
  | 'match'
  | 'cover_update'
  | 'cover_remove'
  | 'chapter_edit'
  | 'import_file_metadata'
  | 'embed_metadata'
  | 'organize'
  | 'move_library'
  | 'inbox_import'
  | 'scan_add'
  | 'scan_update'
  | 'scan_missing'
  | 'scan_restore'
  | 'relation_rename'
  | 'trash'
  | 'restore'
  | 'file_delete'
  | 'convert'
  | 'revert';

export type BookHistorySource =
  | 'manual'
  | 'batch'
  | 'audible'
  | 'itunes'
  | 'google_books'
  | 'open_library'
  | 'hardcover'
  | 'librivox'
  | 'internet_archive'
  | 'file_import'
  | 'scanner'
  | 'inbox'
  | 'organizer'
  | 'embedder'
  | 'relation'
  | 'recycle_bin'
  | 'converter'
  | 'revert';

export interface BookHistoryChange {
  field: string;
  before: unknown;
  after: unknown;
  revertible: boolean;
}

export interface BookHistoryActor {
  userId?: string | null;
  username?: string | null;
}

export interface BookHistoryStats {
  totalEntries: number;
  booksWithHistory: number;
}

export const REVERTIBLE_BOOK_FIELDS = new Set<string>([
  'title',
  'subtitle',
  'author',
  'narrator',
  'series',
  'seriesIndex',
  'publisher',
  'description',
  'publishedYear',
  'publishedDate',
  'genres',
  'tags',
  'language',
  'asin',
  'isbn',
  'explicit',
  'abridged',
  'dramatized',
  'chapters',
  'coverHash',
]);

export interface BookChapterSnapshot {
  title: string;
  startSec: number;
  endSec: number;
}

export function snapshotBookChapters(
  bookTracks: Array<{ id: string; durationSec: number }>,
  bookChapters: Array<{
    trackId: string;
    chapterIndex: number;
    title: string;
    startSec: number;
    endSec: number;
  }>
): BookChapterSnapshot[] {
  const trackOffsetById = new Map<string, number>();
  const trackOrderById = new Map<string, number>();
  let offset = 0;
  for (let i = 0; i < bookTracks.length; i++) {
    const t = bookTracks[i]!;
    trackOffsetById.set(t.id, offset);
    trackOrderById.set(t.id, i);
    offset += Math.max(0, Number.isFinite(t.durationSec) ? t.durationSec : 0);
  }

  return [...bookChapters]
    .sort((a, b) => {
      const orderDiff = (trackOrderById.get(a.trackId) ?? 0) - (trackOrderById.get(b.trackId) ?? 0);
      if (orderDiff !== 0) return orderDiff;
      return a.chapterIndex - b.chapterIndex;
    })
    .map((ch) => {
      const base = trackOffsetById.get(ch.trackId) ?? 0;
      return {
        title: ch.title,
        startSec: Math.round((base + ch.startSec) * 1000) / 1000,
        endSec: Math.round((base + ch.endSec) * 1000) / 1000,
      };
    });
}

export function chaptersSnapshotsEqual(
  a: BookChapterSnapshot[],
  b: BookChapterSnapshot[]
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const ca = a[i]!;
    const cb = b[i]!;
    if (
      ca.title !== cb.title ||
      Math.abs(ca.startSec - cb.startSec) > 0.001 ||
      Math.abs(ca.endSec - cb.endSec) > 0.001
    ) {
      return false;
    }
  }
  return true;
}

export const BOOK_HISTORY_FIELD_LABELS: Record<string, string> = {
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
  dramatized: 'Dramatized',
  libraryId: 'Library',
  relativePath: 'Path',
  coverHash: 'Cover',
  matchedSource: 'Match Source',
  matchedMethod: 'Match Method',
  missingAt: 'Missing Status',
  durationSec: 'Duration',
  trackCount: 'Tracks',
  chapters: 'Chapters',
  deletedFile: 'Deleted File',
  scanReasons: 'Scan Details',
  embeddedFiles: 'Audio Files',
  embeddedItems: 'Embedded Content',
  renamedTracks: 'Renamed Files',
};

export function getBookHistoryFieldLabel(field: string): string {
  return BOOK_HISTORY_FIELD_LABELS[field] ?? field;
}

export interface BookSnapshot {
  title: string;
  subtitle: string | null;
  author: string | null;
  narrator: string | null;
  series: string | null;
  seriesIndex: string | null;
  publisher: string | null;
  description: string | null;
  publishedYear: number | null;
  publishedDate: string | null;
  genres: string[];
  tags: string[];
  language: string | null;
  asin: string | null;
  isbn: string | null;
  explicit: boolean;
  abridged: boolean;
  dramatized: boolean;
  libraryId: string | null;
  relativePath: string;
  coverHash: string | null;
  matchedSource: string | null;
  matchedMethod: string | null;
  missingAt: string | null;
  durationSec: number;
}

const SNAPSHOT_FIELD_ORDER: (keyof BookSnapshot)[] = [
  'title',
  'subtitle',
  'author',
  'narrator',
  'series',
  'seriesIndex',
  'publisher',
  'description',
  'publishedYear',
  'publishedDate',
  'genres',
  'tags',
  'language',
  'asin',
  'isbn',
  'explicit',
  'abridged',
  'dramatized',
  'libraryId',
  'relativePath',
  'coverHash',
  'matchedSource',
  'matchedMethod',
  'missingAt',
  'durationSec',
];

export function snapshotBook(book: Book): BookSnapshot {
  return {
    title: book.title,
    subtitle: book.subtitle ?? null,
    author: book.author ?? null,
    narrator: book.narrator ?? null,
    series: book.series ?? null,
    seriesIndex: book.seriesIndex ?? null,
    publisher: book.publisher ?? null,
    description: book.description ?? null,
    publishedYear: book.publishedYear ?? null,
    publishedDate: book.publishedDate ?? null,
    genres: parseStringListJson(book.genresJson),
    tags: parseStringListJson(book.tagsJson),
    language: book.language ?? null,
    asin: book.asin ?? null,
    isbn: book.isbn ?? null,
    explicit: Boolean(book.explicit),
    abridged: Boolean(book.abridged),
    dramatized: Boolean(book.dramatized),
    libraryId: book.libraryId ?? null,
    relativePath: book.relativePath,
    coverHash: book.coverHash ?? null,
    matchedSource: book.matchedSource ?? null,
    matchedMethod: book.matchedMethod ?? null,
    missingAt: book.missingAt ?? null,
    durationSec: Math.round(Number.isFinite(book.durationSec) ? book.durationSec : 0),
  };
}

function valuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return false;
    }
    return true;
  }
  return false;
}

export function diffBookSnapshots(before: BookSnapshot, after: BookSnapshot): BookHistoryChange[] {
  const changes: BookHistoryChange[] = [];
  for (const field of SNAPSHOT_FIELD_ORDER) {
    const prev = before[field];
    const next = after[field];
    if (!valuesEqual(prev, next)) {
      changes.push({
        field,
        before: prev,
        after: next,
        revertible: REVERTIBLE_BOOK_FIELDS.has(field),
      });
    }
  }
  return changes;
}

function formatFieldPreview(changes: BookHistoryChange[]): string {
  const labels = changes.map((c) => getBookHistoryFieldLabel(c.field));
  return labels.length <= 3
    ? labels.join(', ')
    : `${labels.slice(0, 3).join(', ')} +${labels.length - 3} more`;
}

function formatScanReasonsValue(value: unknown): string | null {
  if (Array.isArray(value)) {
    const items = value
      .map((item) => (typeof item === 'string' ? item.trim() : ''))
      .filter((item) => item.length > 0);
    return items.length > 0 ? items.join(', ') : null;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    return value.trim();
  }
  return null;
}

export function summarizeChanges(action: BookHistoryAction, changes: BookHistoryChange[]): string {
  if (changes.length === 0) {
    switch (action) {
      case 'cover_update':
        return 'Updated cover image';
      case 'cover_remove':
        return 'Removed cover image';
      case 'chapter_edit':
        return 'Updated chapters';
      case 'embed_metadata':
        return 'Embedded metadata into audio files';
      case 'organize':
        return 'Organized book files';
      case 'move_library':
        return 'Moved book to another library';
      case 'inbox_import':
        return 'Imported book from inbox';
      case 'scan_add':
        return 'Discovered book during library scan';
      case 'scan_update':
        return 'Scanner refreshed book files (no metadata changes)';
      case 'scan_missing':
        return 'Marked book as missing during library scan (files not found on disk)';
      case 'scan_restore':
        return 'Restored previously missing book during library scan';
      case 'trash':
        return 'Moved book to Recycle Bin';
      case 'restore':
        return 'Restored book from Recycle Bin';
      case 'file_delete':
        return 'Deleted file from book directory';
      default:
        return 'Updated book';
    }
  }

  const preview = formatFieldPreview(changes);

  switch (action) {
    case 'edit':
      return `Edited ${preview}`;
    case 'batch_edit':
      return `Batch edited ${preview}`;
    case 'match':
      return `Matched metadata (${preview})`;
    case 'cover_update':
      return 'Updated cover image';
    case 'cover_remove':
      return 'Removed cover image';
    case 'chapter_edit': {
      const chChange = changes.find((c) => c.field === 'chapters');
      if (chChange && Array.isArray(chChange.before) && Array.isArray(chChange.after)) {
        const beforeCount = chChange.before.length;
        const afterCount = chChange.after.length;
        if (afterCount === 0 && beforeCount > 0) {
          return `Cleared chapters (${beforeCount} → 0)`;
        }
        return `Updated chapters (${beforeCount} → ${afterCount})`;
      }
      return 'Updated chapters';
    }
    case 'import_file_metadata':
      return `Imported file metadata (${preview})`;
    case 'embed_metadata': {
      const items = changes.find((c) => c.field === 'embeddedItems')?.after;
      const files = changes.find((c) => c.field === 'embeddedFiles')?.after;
      if (typeof items === 'string' && typeof files === 'string') {
        return `Embedded ${items.toLowerCase()} into ${files}`;
      }
      if (typeof files === 'string') {
        return `Embedded metadata into ${files}`;
      }
      return 'Embedded metadata into audio files';
    }
    case 'organize': {
      const renamedTracks = changes.find((c) => c.field === 'renamedTracks')?.after;
      const pathChanged = changes.some((c) => c.field === 'relativePath');
      if (!pathChanged && typeof renamedTracks === 'string' && renamedTracks.length > 0) {
        return `Organized book files (${renamedTracks})`;
      }
      return 'Organized book files';
    }
    case 'move_library':
      return 'Moved book to another library';
    case 'inbox_import': {
      const relPath = changes.find((c) => c.field === 'relativePath')?.after;
      if (typeof relPath === 'string' && relPath.length > 0) {
        return `Imported book from inbox to ${relPath}`;
      }
      return 'Imported book from inbox';
    }
    case 'scan_add': {
      const trackCount = changes.find((c) => c.field === 'trackCount')?.after;
      if (typeof trackCount === 'number' && trackCount > 0) {
        return `Discovered book during library scan (${trackCount} ${trackCount === 1 ? 'track' : 'tracks'})`;
      }
      return 'Discovered book during library scan';
    }
    case 'scan_missing':
      return 'Marked book as missing during library scan (files not found on disk)';
    case 'scan_restore': {
      const nonMissingChanges = changes.filter(
        (c) => c.field !== 'missingAt' && c.field !== 'scanReasons'
      );
      const reasonsText = formatScanReasonsValue(
        changes.find((c) => c.field === 'scanReasons')?.after
      );
      if (nonMissingChanges.length > 0) {
        return `Restored book during library scan (updated ${formatFieldPreview(nonMissingChanges)})`;
      }
      if (reasonsText) {
        return `Restored book during library scan (${reasonsText})`;
      }
      return 'Restored previously missing book during library scan';
    }
    case 'scan_update': {
      const reasonsText = formatScanReasonsValue(
        changes.find((c) => c.field === 'scanReasons')?.after
      );
      const fieldChanges = changes.filter((c) => c.field !== 'scanReasons');
      if (fieldChanges.length > 0 && reasonsText) {
        return `Scanner updated ${formatFieldPreview(fieldChanges)} (${reasonsText})`;
      }
      if (fieldChanges.length > 0) {
        return `Scanner updated ${formatFieldPreview(fieldChanges)}`;
      }
      if (reasonsText) {
        return `Scanner updated book: ${reasonsText}`;
      }
      return 'Scanner refreshed book files (no metadata changes)';
    }
    case 'relation_rename':
      return `Renamed relation (${preview})`;
    case 'trash':
      return 'Moved book to Recycle Bin';
    case 'restore':
      return 'Restored book from Recycle Bin';
    case 'file_delete': {
      const deletedFile = changes.find((c) => c.field === 'deletedFile');
      if (deletedFile && typeof deletedFile.before === 'string') {
        return `Deleted file (${deletedFile.before})`;
      }
      return 'Deleted file from book directory';
    }
    case 'revert':
      return `Reverted ${preview}`;
    default:
      return `Updated ${preview}`;
  }
}

export interface RecordBookHistoryParams {
  bookId: string;
  action: BookHistoryAction;
  source: BookHistorySource;
  summary?: string;
  changes?: BookHistoryChange[];
  actor?: BookHistoryActor | null;
  scanRunId?: string | null;
  recordIfEmpty?: boolean;
  createdAt?: string;
  historyEnabled?: boolean;
  emitEvent?: boolean;
  bookMeta?: { title: string; author: string | null; libraryId: string | null };
}

export function recordBookHistory(
  db: AppDatabase,
  params: RecordBookHistoryParams
): BookHistoryRow | null {
  if (!(params.historyEnabled ?? getBookHistoryEnabled(db))) {
    return null;
  }

  const changes = params.changes ?? [];
  if (changes.length === 0 && !params.recordIfEmpty) {
    return null;
  }

  const row: BookHistoryRow = {
    id: generateId(),
    bookId: params.bookId,
    action: params.action,
    source: params.source,
    summary: params.summary ?? summarizeChanges(params.action, changes),
    changesJson: JSON.stringify(changes),
    actorUserId: params.actor?.userId ?? null,
    actorUsername: params.actor?.username ?? null,
    scanRunId: params.scanRunId ?? null,
    createdAt: params.createdAt ?? new Date().toISOString(),
  };

  db.insert(bookHistory).values(row).run();

  const bookRow =
    params.bookMeta ??
    db
      .select({ title: books.title, author: books.author, libraryId: books.libraryId })
      .from(books)
      .where(eq(books.id, params.bookId))
      .get();
  const bookTitle = bookRow?.title ?? null;
  recordActivity(db, {
    category: params.action === 'convert' ? 'convert' : 'book',
    action: params.action,
    status: 'completed',
    summary: bookTitle ? `${bookTitle}: ${row.summary}` : row.summary,
    actorUserId: row.actorUserId,
    actorUsername: row.actorUsername,
    targetType: 'book',
    targetId: params.bookId,
    targetLabel: bookTitle,
    details: {
      bookHistoryId: row.id,
      source: params.source,
      author: bookRow?.author ?? undefined,
      libraryId: bookRow?.libraryId ?? undefined,
      scanRunId: row.scanRunId ?? undefined,
      changes,
    },
    createdAt: row.createdAt,
    emitEvent: params.emitEvent,
  });

  return row;
}

export function recordBookDiff(
  db: AppDatabase,
  params: {
    before: Book;
    after: Book;
    action: BookHistoryAction;
    source: BookHistorySource;
    summary?: string;
    actor?: BookHistoryActor | null;
    scanRunId?: string | null;
    recordIfEmpty?: boolean;
    extraChanges?: BookHistoryChange[];
    historyEnabled?: boolean;
    emitEvent?: boolean;
  }
): BookHistoryRow | null {
  if (!(params.historyEnabled ?? getBookHistoryEnabled(db))) {
    return null;
  }

  const changes = diffBookSnapshots(snapshotBook(params.before), snapshotBook(params.after));
  if (params.extraChanges && params.extraChanges.length > 0) {
    changes.push(...params.extraChanges);
  }
  return recordBookHistory(db, {
    bookId: params.after.id,
    action: params.action,
    source: params.source,
    summary: params.summary,
    changes,
    actor: params.actor,
    scanRunId: params.scanRunId,
    recordIfEmpty: params.recordIfEmpty,
    historyEnabled: true,
    emitEvent: params.emitEvent,
    bookMeta: {
      title: params.after.title,
      author: params.after.author,
      libraryId: params.after.libraryId,
    },
  });
}

export function parseBookHistoryChanges(changesJson: string): BookHistoryChange[] {
  try {
    const parsed: unknown = JSON.parse(changesJson);
    if (!Array.isArray(parsed)) return [];
    const out: BookHistoryChange[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const obj = item as Record<string, unknown>;
      if (typeof obj.field !== 'string') continue;
      out.push({
        field: obj.field,
        before: obj.before ?? null,
        after: obj.after ?? null,
        revertible:
          typeof obj.revertible === 'boolean'
            ? obj.revertible
            : REVERTIBLE_BOOK_FIELDS.has(obj.field),
      });
    }
    return out;
  } catch {
    return [];
  }
}

export function getBookHistoryPage(
  db: AppDatabase,
  bookId: string,
  limit = 50,
  offset = 0
): { entries: BookHistoryRow[]; total: number } {
  const totalRow = db
    .select({ value: count() })
    .from(bookHistory)
    .where(eq(bookHistory.bookId, bookId))
    .get();
  const entries = db
    .select()
    .from(bookHistory)
    .where(eq(bookHistory.bookId, bookId))
    .orderBy(desc(bookHistory.createdAt), desc(bookHistory.id))
    .limit(limit)
    .offset(offset)
    .all();

  return {
    entries,
    total: totalRow?.value ?? 0,
  };
}

export function getBookHistoryStats(db: AppDatabase): BookHistoryStats {
  const row = db
    .select({
      totalEntries: count(),
      booksWithHistory: countDistinct(bookHistory.bookId),
    })
    .from(bookHistory)
    .get();

  return {
    totalEntries: row?.totalEntries ?? 0,
    booksWithHistory: row?.booksWithHistory ?? 0,
  };
}

export function getBookHistoryChangesByScanRun(
  db: AppDatabase,
  scanRunId: string
): Map<string, BookHistoryChange[]> {
  const rows = db
    .select({ bookId: bookHistory.bookId, changesJson: bookHistory.changesJson })
    .from(bookHistory)
    .where(eq(bookHistory.scanRunId, scanRunId))
    .all();

  const map = new Map<string, BookHistoryChange[]>();
  for (const row of rows) {
    const parsed = parseBookHistoryChanges(row.changesJson);
    if (parsed.length === 0) continue;
    const existing = map.get(row.bookId);
    if (existing) {
      existing.push(...parsed);
    } else {
      map.set(row.bookId, parsed);
    }
  }
  return map;
}

export function clearBookHistory(db: AppDatabase, bookId: string): number {
  const existingCount =
    db.select({ value: count() }).from(bookHistory).where(eq(bookHistory.bookId, bookId)).get()
      ?.value ?? 0;
  db.delete(bookHistory).where(eq(bookHistory.bookId, bookId)).run();
  return existingCount;
}

export function clearAllBookHistory(db: AppDatabase): number {
  const existingCount = db.select({ value: count() }).from(bookHistory).get()?.value ?? 0;
  db.delete(bookHistory).run();
  return existingCount;
}
