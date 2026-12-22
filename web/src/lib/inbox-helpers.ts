import type {
  AudibleRegion,
  InboxRoutingRuleField,
  InboxStagedItem,
  InboxSuggestionMatchType,
  LibrarySummary,
} from '../types/api';
import { isValidAudibleRegion } from './external-links';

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

export function getInboxDestinationSortKey(
  item: Pick<InboxStagedItem, 'targetLibraryId' | 'targetFolderId' | 'targetRelativePath'>,
  libraryById: ReadonlyMap<string, Pick<LibrarySummary, 'folders'>>
): string {
  const targetFolders = libraryById.get(item.targetLibraryId)?.folders ?? [];
  const selectedFolder =
    targetFolders.find((f) => f.id === item.targetFolderId) ?? targetFolders[0] ?? null;
  const folderRoot = (selectedFolder?.fullPath ?? '').replace(/\/+$/, '');
  const relativePath = item.targetRelativePath.replace(/^\/+/, '');
  return folderRoot ? `${folderRoot}/${relativePath}` : relativePath;
}

export function sortInboxStagedItemsByDestination<
  T extends Pick<
    InboxStagedItem,
    'id' | 'targetLibraryId' | 'targetFolderId' | 'targetRelativePath'
  >,
>(items: ReadonlyArray<T>, libraryById: ReadonlyMap<string, Pick<LibrarySummary, 'folders'>>): T[] {
  return [...items].sort((a, b) => {
    const cmp = getInboxDestinationSortKey(a, libraryById).localeCompare(
      getInboxDestinationSortKey(b, libraryById),
      undefined,
      { numeric: true, sensitivity: 'base' }
    );
    return cmp !== 0 ? cmp : a.id.localeCompare(b.id);
  });
}

export function getDefaultInboxCardExpansion(
  item: Pick<InboxStagedItem, 'matchStatus' | 'status'>
): { metadata: boolean; files: boolean } {
  const isConflict = item.status === 'conflict';
  const needsMatchReview =
    item.matchStatus === 'unmatched' || item.matchStatus === 'low_confidence';
  return {
    metadata: isConflict || needsMatchReview,
    files: false,
  };
}

export function getInboxItemPage(
  items: ReadonlyArray<Pick<InboxStagedItem, 'id'>>,
  targetItemId: string,
  pageSize: number
): number | null {
  if (pageSize <= 0) return null;
  const idx = items.findIndex((item) => item.id === targetItemId);
  if (idx === -1) return null;
  return Math.floor(idx / pageSize) + 1;
}

export type InboxFilterTab = 'ready' | 'low_confidence' | 'conflicts';

export function getInboxItemTab(
  item: Pick<InboxStagedItem, 'status' | 'matchStatus'>
): InboxFilterTab {
  if (item.status === 'conflict') return 'conflicts';
  if (item.matchStatus === 'low_confidence' || item.matchStatus === 'unmatched') {
    return 'low_confidence';
  }
  return 'ready';
}

export function filterInboxItemsByTab<T extends Pick<InboxStagedItem, 'status' | 'matchStatus'>>(
  items: ReadonlyArray<T>,
  tab: InboxFilterTab
): T[] {
  return items.filter((item) => getInboxItemTab(item) === tab);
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
