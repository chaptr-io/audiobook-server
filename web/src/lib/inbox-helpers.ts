import type {
  AudibleRegion,
  InboxRoutingRuleField,
  InboxStagedItem,
  InboxSuggestionMatchType,
} from '../types/api';
import { isValidAudibleRegion } from './external-links';
import { compareSeriesSequence, naturalCompare } from './sort';

export const ROUTING_RULE_FIELD_LABELS: Array<{ value: InboxRoutingRuleField; label: string }> = [
  { value: 'title', label: 'Title' },
  { value: 'subtitle', label: 'Subtitle' },
  { value: 'genre', label: 'Genre' },
  { value: 'tag', label: 'Tag' },
  { value: 'author', label: 'Author' },
  { value: 'narrator', label: 'Narrator' },
  { value: 'series', label: 'Series' },
  { value: 'publisher', label: 'Publisher' },
  { value: 'keyword', label: 'Any Keyword' },
];

export function getSuggestionBadgeClass(matchType: InboxSuggestionMatchType): string {
  switch (matchType) {
    case 'subfolder':
      return 'bg-violet-500/15 text-violet-300';
    case 'rule':
      return 'bg-amber-500/15 text-amber-300';
    case 'series':
      return 'bg-emerald-500/15 text-emerald-300';
    case 'author':
      return 'bg-sky-500/15 text-sky-300';
    case 'genre':
      return 'bg-teal-500/15 text-teal-300';
    case 'default':
      return 'bg-stone-800 text-stone-400';
  }
}

export const AUDIBLE_REGION_LABELS: Array<{ value: AudibleRegion; label: string }> = [
  { value: 'us', label: 'Audible US (.com)' },
  { value: 'uk', label: 'Audible UK (.co.uk)' },
  { value: 'ca', label: 'Audible CA (.ca)' },
  { value: 'au', label: 'Audible AU (.com.au)' },
  { value: 'de', label: 'Audible DE (.de)' },
  { value: 'fr', label: 'Audible FR (.fr)' },
  { value: 'es', label: 'Audible ES (.es)' },
  { value: 'it', label: 'Audible IT (.it)' },
  { value: 'in', label: 'Audible IN (.in)' },
  { value: 'jp', label: 'Audible JP (.co.jp)' },
];

export function resolveInboxAudibleRegion(
  matchedSource: string | null | undefined,
  fallbackRegion: AudibleRegion | null | undefined
): AudibleRegion {
  if (matchedSource?.startsWith('audible:')) {
    const candidate = matchedSource.slice('audible:'.length).trim().toLowerCase();
    if (isValidAudibleRegion(candidate)) return candidate;
  }
  if (fallbackRegion && isValidAudibleRegion(fallbackRegion)) {
    return fallbackRegion;
  }
  return 'us';
}

export function getSourceDisplayInfo(
  inboxPath: string | null | undefined,
  item: InboxStagedItem
): {
  pathPrefix: string;
  pathHighlight: string;
  filenames: string[];
} {
  const base = (inboxPath ?? '').replace(/\/+$/, '');
  const rel = item.sourceRelativePath.replace(/^\/+|\/+$/g, '');

  if (item.sourceKind === 'folder') {
    const folderPrefix = rel ? `${rel}/` : '';
    const filenames = item.tracks.map((tr) => {
      const trRel = tr.sourceRelativePath.replace(/^\/+/, '');
      if (folderPrefix && trRel.startsWith(folderPrefix)) {
        return trRel.slice(folderPrefix.length);
      }
      return tr.filename;
    });
    return {
      pathPrefix: base ? `${base}/` : '',
      pathHighlight: rel || '/',
      filenames,
    };
  }

  const lastSlash = rel.lastIndexOf('/');
  const parentDir = lastSlash >= 0 ? rel.slice(0, lastSlash) : '';
  const basename = lastSlash >= 0 ? rel.slice(lastSlash + 1) : rel;
  const filenames =
    item.tracks.length > 0 ? item.tracks.map((tr) => tr.filename) : basename ? [basename] : [];

  if (parentDir) {
    return {
      pathPrefix: base ? `${base}/` : '',
      pathHighlight: parentDir,
      filenames,
    };
  }

  return {
    pathPrefix: '',
    pathHighlight: base || '/',
    filenames,
  };
}

export function normalizeInboxSeriesKey(series: string | null | undefined): string {
  return (series ?? '').trim().toLowerCase();
}

export function findSameSeriesItemIds(
  items: ReadonlyArray<Pick<InboxStagedItem, 'id' | 'series'>>,
  targetItemId: string
): string[] {
  const target = items.find((item) => item.id === targetItemId);
  if (!target) return [];
  const key = normalizeInboxSeriesKey(target.series);
  if (!key) return [target.id];
  return items
    .filter((item) => normalizeInboxSeriesKey(item.series) === key)
    .map((item) => item.id);
}

export function applySeriesEditToItems(
  items: InboxStagedItem[],
  targetIds: ReadonlySet<string>,
  nextSeries: string | null
): InboxStagedItem[] {
  return items.map((item) =>
    targetIds.has(item.id)
      ? {
          ...item,
          series: nextSeries,
        }
      : item
  );
}

export function applyLibraryToItems(
  items: InboxStagedItem[],
  targetIds: ReadonlySet<string>,
  targetLibraryId: string,
  targetFolderId: string
): InboxStagedItem[] {
  return items.map((item) =>
    targetIds.has(item.id)
      ? {
          ...item,
          targetLibraryId,
          targetFolderId,
        }
      : item
  );
}

export function applyFolderToItems(
  items: InboxStagedItem[],
  targetIds: ReadonlySet<string>,
  targetFolderId: string
): InboxStagedItem[] {
  return items.map((item) =>
    targetIds.has(item.id)
      ? {
          ...item,
          targetFolderId,
        }
      : item
  );
}

export interface SeriesLibraryStateSummary {
  isMixedLibrary: boolean;
  sharedLibraryId: string | null;
  isMixedFolder: boolean;
  sharedFolderId: string | null;
  sharedSuggestion: {
    matchType: InboxSuggestionMatchType;
    reason: string;
  } | null;
}

export function summarizeSeriesLibraryState(
  items: ReadonlyArray<
    Pick<
      InboxStagedItem,
      'targetLibraryId' | 'targetFolderId' | 'suggestionMatchType' | 'suggestionReason'
    >
  >
): SeriesLibraryStateSummary {
  if (items.length === 0) {
    return {
      isMixedLibrary: false,
      sharedLibraryId: null,
      isMixedFolder: false,
      sharedFolderId: null,
      sharedSuggestion: null,
    };
  }

  const first = items[0]!;
  let isMixedLibrary = false;
  let isMixedFolder = false;
  let sameSuggestion = Boolean(first.suggestionReason.trim());

  for (let i = 1; i < items.length; i++) {
    const cur = items[i]!;
    if (cur.targetLibraryId !== first.targetLibraryId) {
      isMixedLibrary = true;
      isMixedFolder = true;
    } else if (cur.targetFolderId !== first.targetFolderId) {
      isMixedFolder = true;
    }
    if (
      sameSuggestion &&
      (cur.suggestionMatchType !== first.suggestionMatchType ||
        cur.suggestionReason !== first.suggestionReason)
    ) {
      sameSuggestion = false;
    }
  }

  return {
    isMixedLibrary,
    sharedLibraryId: isMixedLibrary ? null : first.targetLibraryId,
    isMixedFolder,
    sharedFolderId: isMixedFolder ? null : first.targetFolderId,
    sharedSuggestion:
      !isMixedLibrary && sameSuggestion
        ? { matchType: first.suggestionMatchType, reason: first.suggestionReason }
        : null,
  };
}

export function getPrimaryNarrator(narrators: ReadonlyArray<string>): string | null {
  for (const raw of narrators) {
    const trimmed = raw.trim();
    if (trimmed) return trimmed;
  }
  return null;
}

export type InboxDisplayGroup<T> =
  | {
      kind: 'series';
      key: string;
      seriesName: string;
      items: T[];
    }
  | {
      kind: 'standalone';
      key: string;
      item: T;
    };

export function groupInboxItemsBySeries<T extends Pick<InboxStagedItem, 'id' | 'series'>>(
  items: ReadonlyArray<T>
): InboxDisplayGroup<T>[] {
  const groups: InboxDisplayGroup<T>[] = [];
  for (const item of items) {
    const seriesName = item.series?.trim() ?? '';
    if (!seriesName) {
      groups.push({ kind: 'standalone', key: item.id, item });
      continue;
    }
    const normKey = seriesName.toLowerCase();
    const prev = groups[groups.length - 1];
    if (prev && prev.kind === 'series' && prev.key === normKey) {
      prev.items.push(item);
    } else {
      groups.push({
        kind: 'series',
        key: normKey,
        seriesName,
        items: [item],
      });
    }
  }
  return groups;
}

export function getInboxPreviewTrackPath(
  item: Pick<InboxStagedItem, 'sourceKind' | 'sourceRelativePath' | 'tracks'>
): string | null {
  const firstTrackPath = item.tracks[0]?.sourceRelativePath?.trim();
  if (firstTrackPath) return firstTrackPath;
  if (item.sourceKind === 'file' && item.sourceRelativePath.trim()) {
    return item.sourceRelativePath.trim();
  }
  return null;
}

export function sortInboxStagedItems<
  T extends Pick<InboxStagedItem, 'id' | 'authors' | 'series' | 'seriesIndex' | 'title'>,
>(items: ReadonlyArray<T>): T[] {
  return [...items].sort((a, b) => {
    const authorA = a.authors[0]?.trim() || '';
    const authorB = b.authors[0]?.trim() || '';
    if (authorA && !authorB) return -1;
    if (!authorA && authorB) return 1;
    if (authorA && authorB) {
      const authorCmp = naturalCompare(authorA, authorB);
      if (authorCmp !== 0) return authorCmp;
    }

    const seriesA = a.series?.trim() || '';
    const seriesB = b.series?.trim() || '';
    if (seriesA && !seriesB) return -1;
    if (!seriesA && seriesB) return 1;
    if (seriesA && seriesB) {
      const seriesCmp = naturalCompare(seriesA, seriesB);
      if (seriesCmp !== 0) return seriesCmp;

      const seqCmp = compareSeriesSequence(a.seriesIndex, b.seriesIndex, a.title, b.title);
      if (seqCmp !== 0) return seqCmp;
    } else {
      const titleCmp = naturalCompare(a.title, b.title);
      if (titleCmp !== 0) return titleCmp;
    }

    return a.id.localeCompare(b.id);
  });
}

type SearchableInboxItem = Pick<
  InboxStagedItem,
  | 'title'
  | 'subtitle'
  | 'authors'
  | 'narrators'
  | 'series'
  | 'seriesIndex'
  | 'publisher'
  | 'genres'
  | 'tags'
  | 'asin'
  | 'isbn'
  | 'sourceRelativePath'
  | 'targetRelativePath'
  | 'targetLibraryId'
  | 'tracks'
>;

export function filterInboxStagedItems<T extends SearchableInboxItem>(
  items: ReadonlyArray<T>,
  query: string,
  libraryNameById?: ReadonlyMap<string, string>
): T[] {
  const tokens = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((token) => token.length > 0);
  if (tokens.length === 0) return [...items];

  return items.filter((item) => {
    const libraryName = libraryNameById?.get(item.targetLibraryId) ?? '';
    const haystack = [
      item.title,
      item.subtitle ?? '',
      ...item.authors,
      ...item.narrators,
      item.series ?? '',
      item.seriesIndex ?? '',
      item.publisher ?? '',
      ...item.genres,
      ...item.tags,
      item.asin ?? '',
      item.isbn ?? '',
      item.sourceRelativePath,
      item.targetRelativePath,
      libraryName,
      ...item.tracks.map((tr) => tr.filename),
    ]
      .join(' ')
      .toLowerCase();

    return tokens.every((token) => haystack.includes(token));
  });
}

export function getDefaultInboxCardExpansion(
  _item?: Pick<InboxStagedItem, 'matchStatus' | 'status'>
): { metadata: boolean; files: boolean } {
  return {
    metadata: false,
    files: false,
  };
}

export interface InboxPageSlice<T> {
  items: T[];
  startIndex: number;
  endIndex: number;
}

export function paginateInboxItems<
  T extends Pick<InboxStagedItem, 'id'> & { series?: string | null },
>(items: ReadonlyArray<T>, pageSize: number): InboxPageSlice<T>[] {
  if (items.length === 0 || pageSize <= 0) return [];

  const groups = groupInboxItemsBySeries(
    items as ReadonlyArray<T & Pick<InboxStagedItem, 'series'>>
  );
  const pages: InboxPageSlice<T>[] = [];
  let currentItems: T[] = [];
  let offset = 0;

  const flushPage = () => {
    if (currentItems.length === 0) return;
    const startIndex = offset + 1;
    const endIndex = offset + currentItems.length;
    pages.push({ items: currentItems, startIndex, endIndex });
    offset = endIndex;
    currentItems = [];
  };

  for (const group of groups) {
    const groupItems = group.kind === 'series' ? group.items : [group.item];
    if (currentItems.length > 0 && currentItems.length + groupItems.length > pageSize) {
      flushPage();
    }
    currentItems.push(...groupItems);
    if (currentItems.length >= pageSize) {
      flushPage();
    }
  }

  flushPage();
  return pages;
}

export function getInboxItemPage(
  items: ReadonlyArray<Pick<InboxStagedItem, 'id'> & { series?: string | null }>,
  targetItemId: string,
  pageSize: number
): number | null {
  if (pageSize <= 0) return null;
  const pages = paginateInboxItems(items, pageSize);
  for (let i = 0; i < pages.length; i++) {
    if (pages[i]!.items.some((item) => item.id === targetItemId)) {
      return i + 1;
    }
  }
  return null;
}

export function getInboxItemFormatLabel(
  tracks: ReadonlyArray<{ filename: string }>
): string | null {
  const exts = new Set<string>();
  for (const track of tracks) {
    const name = track.filename.trim();
    const dotIdx = name.lastIndexOf('.');
    if (dotIdx > 0 && dotIdx < name.length - 1) {
      exts.add(name.slice(dotIdx).toLowerCase());
    }
  }
  if (exts.size === 0) return null;
  return Array.from(exts).sort().join(', ');
}

export function toggleInboxItemsSelection<T extends Pick<InboxStagedItem, 'id' | 'selected'>>(
  items: ReadonlyArray<T>,
  targetItems: ReadonlyArray<Pick<InboxStagedItem, 'id' | 'selected'>>
): T[] {
  if (targetItems.length === 0) return [...items];
  const allTargetsSelected = targetItems.every((item) => item.selected);
  const targetIds = new Set(targetItems.map((item) => item.id));
  return items.map((item) =>
    targetIds.has(item.id) ? { ...item, selected: !allTargetsSelected } : item
  );
}

export function assignInboxLibraryToItems<
  T extends Pick<InboxStagedItem, 'id' | 'targetLibraryId' | 'targetFolderId'>,
>(items: ReadonlyArray<T>, targetIds: ReadonlySet<string>, libId: string, folderId: string): T[] {
  if (targetIds.size === 0 || !libId) return [...items];
  return items.map((item) =>
    targetIds.has(item.id)
      ? {
          ...item,
          targetLibraryId: libId,
          targetFolderId: folderId,
        }
      : item
  );
}

export type InboxSelectionState = 'none' | 'some' | 'all';

export function getInboxSelectionState(
  items: ReadonlyArray<Pick<InboxStagedItem, 'selected'>>
): InboxSelectionState {
  let selectedCount = 0;
  for (const item of items) {
    if (item.selected) selectedCount += 1;
  }
  if (selectedCount === 0) return 'none';
  if (selectedCount === items.length) return 'all';
  return 'some';
}

const INBOX_CARD_INTERACTIVE_SELECTOR =
  'button, a, input, select, textarea, label, form, [role="button"], [role="listbox"], [role="option"], [role="menu"], [role="menuitem"], [role="dialog"], [contenteditable="true"]';

export function shouldIgnoreInboxCardClick(target: EventTarget | null): boolean {
  const maybeEl = target as {
    closest?: (selector: string) => Element | null;
    parentElement?: Element | null;
  } | null;
  const element =
    typeof maybeEl?.closest === 'function' ? maybeEl : (maybeEl?.parentElement ?? null);
  if (
    !element ||
    typeof element.closest !== 'function' ||
    element.closest(INBOX_CARD_INTERACTIVE_SELECTOR)
  ) {
    return true;
  }
  const selection = typeof window !== 'undefined' ? window.getSelection() : null;
  if (selection && !selection.isCollapsed && selection.toString().trim().length > 0) {
    return true;
  }
  return false;
}
