import type { SortDropdownOption } from '../components/ui/SortDropdown';
import type { RecycledBookItem } from '../types/api';
import type { SortDirection } from './sort';

export type RecycleBinSortField = 'trashedAt' | 'title' | 'author' | 'sizeBytes' | 'expiresAt';

export const RECYCLE_BIN_SORT_OPTIONS: Array<SortDropdownOption<RecycleBinSortField>> = [
  { value: 'trashedAt', label: 'Deleted date', defaultDirection: 'desc' },
  { value: 'title', label: 'Title', defaultDirection: 'asc' },
  { value: 'author', label: 'Author', defaultDirection: 'asc' },
  { value: 'sizeBytes', label: 'File size', defaultDirection: 'desc' },
  { value: 'expiresAt', label: 'Auto-purge date', defaultDirection: 'asc' },
];

export const RECYCLE_BIN_PAGE_SIZES = [10, 25, 50, 100] as const;
export type RecycleBinPageSize = (typeof RECYCLE_BIN_PAGE_SIZES)[number];

const PAGE_SIZE_STORAGE_KEY = 'audiobook-recycle-bin-page-size';
const DEFAULT_PAGE_SIZE: RecycleBinPageSize = 25;

const SORT_FIELD_STORAGE_KEY = 'audiobook-recycle-bin-sort-field';
const SORT_DIR_STORAGE_KEY = 'audiobook-recycle-bin-sort-dir';
const DEFAULT_SORT_FIELD: RecycleBinSortField = 'trashedAt';
const DEFAULT_SORT_DIR: SortDirection = 'desc';

const VALID_SORT_FIELDS = new Set<string>(RECYCLE_BIN_SORT_OPTIONS.map((o) => o.value));

export function readStoredRecycleBinSort(): {
  sortBy: RecycleBinSortField;
  sortDir: SortDirection;
} {
  try {
    const rawField = window.localStorage.getItem(SORT_FIELD_STORAGE_KEY);
    const rawDir = window.localStorage.getItem(SORT_DIR_STORAGE_KEY);
    const sortBy: RecycleBinSortField =
      rawField && VALID_SORT_FIELDS.has(rawField)
        ? (rawField as RecycleBinSortField)
        : DEFAULT_SORT_FIELD;
    const defaultDirForField =
      RECYCLE_BIN_SORT_OPTIONS.find((o) => o.value === sortBy)?.defaultDirection ??
      DEFAULT_SORT_DIR;
    const sortDir: SortDirection =
      rawDir === 'asc' || rawDir === 'desc' ? rawDir : defaultDirForField;
    return { sortBy, sortDir };
  } catch {
    return { sortBy: DEFAULT_SORT_FIELD, sortDir: DEFAULT_SORT_DIR };
  }
}

export function writeStoredRecycleBinSort(
  sortBy: RecycleBinSortField,
  sortDir: SortDirection
): void {
  try {
    window.localStorage.setItem(SORT_FIELD_STORAGE_KEY, sortBy);
    window.localStorage.setItem(SORT_DIR_STORAGE_KEY, sortDir);
  } catch {
    // ignore storage errors
  }
}

export function readStoredRecycleBinPageSize(): RecycleBinPageSize {
  try {
    const raw = window.localStorage.getItem(PAGE_SIZE_STORAGE_KEY);
    const parsed = raw ? Number(raw) : NaN;
    if ((RECYCLE_BIN_PAGE_SIZES as readonly number[]).includes(parsed)) {
      return parsed as RecycleBinPageSize;
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_PAGE_SIZE;
}

export function writeStoredRecycleBinPageSize(size: RecycleBinPageSize): void {
  try {
    window.localStorage.setItem(PAGE_SIZE_STORAGE_KEY, String(size));
  } catch {
    // ignore storage errors
  }
}

function compareNullableNumber(
  a: number | null,
  b: number | null,
  direction: SortDirection
): number {
  const aValid = a !== null && Number.isFinite(a);
  const bValid = b !== null && Number.isFinite(b);
  if (!aValid && !bValid) return 0;
  if (!aValid) return 1;
  if (!bValid) return -1;
  return direction === 'asc' ? a - b : b - a;
}

function compareNullableString(
  a: string | null,
  b: string | null,
  direction: SortDirection
): number {
  const aText = a?.trim() ?? '';
  const bText = b?.trim() ?? '';
  if (!aText && !bText) return 0;
  if (!aText) return 1;
  if (!bText) return -1;
  const cmp = aText.localeCompare(bText, undefined, { numeric: true, sensitivity: 'base' });
  return direction === 'asc' ? cmp : -cmp;
}

function parseTimestamp(iso: string | null): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

export function matchesRecycleBinQuery(item: RecycledBookItem, normalizedQuery: string): boolean {
  if (!normalizedQuery) return true;
  const fields = [
    item.title,
    item.author,
    item.series,
    item.originalRelativePath,
    item.libraryName,
    item.versionLabel,
    item.versionFormat,
    item.trashedByUsername,
    item.trashedBatchLabel,
  ];
  return fields.some((field) => field?.toLowerCase().includes(normalizedQuery));
}

export interface RecycleBinBatchEntry {
  kind: 'batch';
  batchId: string;
  label: string;
  items: RecycledBookItem[];
  totalSizeBytes: number | null;
  trashedAt: string;
  expiresAt: string | null;
  trashedByUsername: string | null;
  allInbox: boolean;
  libraryNames: string[];
}

export interface RecycleBinSingleEntry {
  kind: 'single';
  item: RecycledBookItem;
}

export type RecycleBinDisplayEntry = RecycleBinBatchEntry | RecycleBinSingleEntry;

export function groupRecycleBinItems(
  sortedItems: RecycledBookItem[],
  sortBy: RecycleBinSortField
): RecycleBinDisplayEntry[] {
  if (sortBy !== 'trashedAt' && sortBy !== 'expiresAt') {
    return sortedItems.map((item) => ({ kind: 'single', item }));
  }

  const counts = new Map<string, number>();
  for (const item of sortedItems) {
    if (item.trashedBatchId) {
      counts.set(item.trashedBatchId, (counts.get(item.trashedBatchId) ?? 0) + 1);
    }
  }

  const batchEntries = new Map<string, RecycleBinBatchEntry>();
  const entries: RecycleBinDisplayEntry[] = [];

  for (const item of sortedItems) {
    const batchId = item.trashedBatchId;
    if (!batchId || (counts.get(batchId) ?? 0) < 2) {
      entries.push({ kind: 'single', item });
      continue;
    }

    let entry = batchEntries.get(batchId);
    if (!entry) {
      entry = {
        kind: 'batch',
        batchId,
        label: item.trashedBatchLabel?.trim() || '',
        items: [],
        totalSizeBytes: null,
        trashedAt: item.trashedAt,
        expiresAt: item.expiresAt,
        trashedByUsername: item.trashedByUsername,
        allInbox: item.source === 'inbox',
        libraryNames: [],
      };
      batchEntries.set(batchId, entry);
      entries.push(entry);
    }

    entry.items.push(item);
    if (!entry.label && item.trashedBatchLabel?.trim()) {
      entry.label = item.trashedBatchLabel.trim();
    }
    if (item.sizeBytes !== null) {
      entry.totalSizeBytes = (entry.totalSizeBytes ?? 0) + item.sizeBytes;
    }
    if (item.expiresAt && (!entry.expiresAt || item.expiresAt < entry.expiresAt)) {
      entry.expiresAt = item.expiresAt;
    }
    if (!entry.trashedByUsername && item.trashedByUsername) {
      entry.trashedByUsername = item.trashedByUsername;
    }
    if (item.source !== 'inbox') {
      entry.allInbox = false;
    }
    if (item.libraryName && !entry.libraryNames.includes(item.libraryName)) {
      entry.libraryNames.push(item.libraryName);
    }
  }

  for (const entry of batchEntries.values()) {
    if (!entry.label) {
      entry.label = entry.allInbox ? 'Inbox batch delete' : 'Batch delete';
    }
    if (entry.allInbox) {
      entry.libraryNames = [];
    }
  }

  return entries;
}

export function filterAndSortRecycleItems(
  items: RecycledBookItem[],
  query: string,
  sortBy: RecycleBinSortField,
  sortDir: SortDirection
): RecycledBookItem[] {
  const normalizedQuery = query.trim().toLowerCase();
  const filtered = normalizedQuery
    ? items.filter((item) => matchesRecycleBinQuery(item, normalizedQuery))
    : items.slice();

  filtered.sort((a, b) => {
    let cmp = 0;
    switch (sortBy) {
      case 'trashedAt':
        cmp = compareNullableNumber(
          parseTimestamp(a.trashedAt),
          parseTimestamp(b.trashedAt),
          sortDir
        );
        break;
      case 'title':
        cmp = compareNullableString(a.title, b.title, sortDir);
        break;
      case 'author':
        cmp = compareNullableString(a.author, b.author, sortDir);
        break;
      case 'sizeBytes':
        cmp = compareNullableNumber(a.sizeBytes, b.sizeBytes, sortDir);
        break;
      case 'expiresAt':
        cmp = compareNullableNumber(
          parseTimestamp(a.expiresAt),
          parseTimestamp(b.expiresAt),
          sortDir
        );
        break;
    }
    if (cmp !== 0) return cmp;
    return a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' });
  });

  return filtered;
}

function formatCompactDuration(ms: number): string {
  const totalMinutes = Math.floor(ms / 60_000);
  if (totalMinutes < 1) return '<1m';
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) {
    return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  }
  if (hours > 0) {
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  }
  return `${minutes}m`;
}

export function formatExpiryCountdown(
  expiresAt?: string | null,
  nowMs: number = Date.now()
): string | null {
  if (!expiresAt) return null;
  const expiresMs = Date.parse(expiresAt);
  if (!Number.isFinite(expiresMs)) return null;
  const diffMs = expiresMs - nowMs;
  if (diffMs <= 0) {
    return `Expired ${formatCompactDuration(Math.abs(diffMs))} ago`;
  }
  return `Auto-purges in ${formatCompactDuration(diffMs)}`;
}
