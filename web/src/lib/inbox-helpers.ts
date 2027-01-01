import type {
  AudibleRegion,
  InboxRoutingRule,
  InboxRoutingRuleField,
  InboxStagedItem,
  InboxSuggestionMatchType,
} from '../types/api';
import { isEbookFilename } from './ebook-formats';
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

export function sanitizeRoutingRules(rules: InboxRoutingRule[]): InboxRoutingRule[] {
  return rules
    .map((r) => ({ ...r, pattern: r.pattern.trim() }))
    .filter((r) => r.pattern.length > 0 && r.libraryId.length > 0);
}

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
    const trackNames = item.tracks.map((tr) => {
      const trRel = tr.sourceRelativePath.replace(/^\/+/, '');
      if (folderPrefix && trRel.startsWith(folderPrefix)) {
        return trRel.slice(folderPrefix.length);
      }
      return tr.filename;
    });
    const filenames = trackNames.length > 0 ? trackNames : item.ebook ? [item.ebook.filename] : [];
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

export type InboxGroupMode = 'author_series' | 'series_narrator' | 'folder';
export type InboxSortBy = 'author' | 'title_series' | 'match_confidence';
export type InboxSortDirection = 'asc' | 'desc';

function normalizeSourceRelativePath(sourceRelativePath: string | null | undefined): string {
  return (sourceRelativePath ?? '')
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .trim();
}

export function getInboxParentFolder(
  sourceRelativePath: string | null | undefined,
  sourceKind?: InboxStagedItem['sourceKind']
): string {
  const normalized = normalizeSourceRelativePath(sourceRelativePath);
  if (!normalized) return '';
  const lastSlash = normalized.lastIndexOf('/');
  if (lastSlash > 0) return normalized.slice(0, lastSlash);
  return sourceKind === 'folder' ? normalized : '';
}

export function normalizeInboxFolderKey(folderPath: string | null | undefined): string {
  return (folderPath ?? '').trim().toLowerCase();
}

export function normalizeInboxSeriesKey(series: string | null | undefined): string {
  return (series ?? '').trim().toLowerCase();
}

export function normalizeInboxNarratorKey(narrator: string | null | undefined): string {
  return (narrator ?? '').trim().toLowerCase();
}

export function findSameSeriesItemIds(
  items: ReadonlyArray<
    Pick<InboxStagedItem, 'id' | 'series'> & { narrators?: ReadonlyArray<string> }
  >,
  targetItemId: string,
  options?: { matchPrimaryNarrator?: boolean }
): string[] {
  const target = items.find((item) => item.id === targetItemId);
  if (!target) return [];
  const key = normalizeInboxSeriesKey(target.series);
  if (!key) return [target.id];
  const matchNarrator = options?.matchPrimaryNarrator === true;
  const targetNarratorKey = matchNarrator
    ? normalizeInboxNarratorKey(getPrimaryNarrator(target.narrators ?? []))
    : '';
  return items
    .filter((item) => {
      if (normalizeInboxSeriesKey(item.series) !== key) return false;
      if (!matchNarrator) return true;
      return (
        normalizeInboxNarratorKey(getPrimaryNarrator(item.narrators ?? [])) === targetNarratorKey
      );
    })
    .map((item) => item.id);
}

export function findSameNarratorStandaloneItemIds(
  items: ReadonlyArray<Pick<InboxStagedItem, 'id' | 'series' | 'narrators'>>,
  targetItemId: string
): string[] {
  const target = items.find((item) => item.id === targetItemId);
  if (!target) return [];
  if (normalizeInboxSeriesKey(target.series)) return [target.id];
  const key = normalizeInboxNarratorKey(getPrimaryNarrator(target.narrators));
  if (!key) return [target.id];
  return items
    .filter(
      (item) =>
        !normalizeInboxSeriesKey(item.series) &&
        normalizeInboxNarratorKey(getPrimaryNarrator(item.narrators)) === key
    )
    .map((item) => item.id);
}

type FolderGroupableInboxItem = Pick<InboxStagedItem, 'id'> & {
  series?: string | null;
  sourceRelativePath?: string | null;
  sourceKind?: InboxStagedItem['sourceKind'];
};

function getNormalizedParentDir(sourceRelativePath: string | null | undefined): string {
  const normalized = normalizeSourceRelativePath(sourceRelativePath);
  if (!normalized) return '';
  const lastSlash = normalized.lastIndexOf('/');
  return lastSlash > 0 ? normalized.slice(0, lastSlash) : '';
}

function resolveInboxFolderPathMap<T extends FolderGroupableInboxItem>(
  items: ReadonlyArray<T>,
  contextItems: ReadonlyArray<FolderGroupableInboxItem> = items
): Map<string, string> {
  // Any directory that is a strict ancestor of another book's parent directory
  // is a higher-level container (e.g. an author/collection folder holding both
  // individual book folders and nested series folders). Keep direct book
  // folders inside such a container in their own folder rather than collapsing
  // them together under the container.
  const containerDirs = new Set<string>();
  for (const item of contextItems) {
    const parentDir = getNormalizedParentDir(item.sourceRelativePath);
    if (!parentDir) continue;
    const parts = parentDir.split('/');
    for (let i = 1; i < parts.length; i++) {
      containerDirs.add(normalizeInboxFolderKey(parts.slice(0, i).join('/')));
    }
  }

  const result = new Map<string, string>();
  for (const item of items) {
    const normalized = normalizeSourceRelativePath(item.sourceRelativePath);
    if (!normalized) {
      result.set(item.id, '');
      continue;
    }
    const parentDir = getNormalizedParentDir(normalized);
    if (item.sourceKind === 'folder') {
      if (!parentDir || containerDirs.has(normalizeInboxFolderKey(parentDir))) {
        result.set(item.id, normalized);
      } else {
        result.set(item.id, parentDir);
      }
    } else {
      result.set(item.id, parentDir);
    }
  }
  return result;
}

export function findSameFolderItemIds(
  items: ReadonlyArray<FolderGroupableInboxItem>,
  targetItemId: string
): string[] {
  const target = items.find((item) => item.id === targetItemId);
  if (!target) return [];
  const folderMap = resolveInboxFolderPathMap(items);
  const key = normalizeInboxFolderKey(folderMap.get(target.id));
  if (!key) return [target.id];
  return items
    .filter((item) => normalizeInboxFolderKey(folderMap.get(item.id)) === key)
    .map((item) => item.id);
}

export function findSeriesSyncItemIds(
  items: ReadonlyArray<
    Pick<InboxStagedItem, 'id' | 'series'> & {
      narrators?: ReadonlyArray<string>;
      sourceRelativePath?: string | null;
      sourceKind?: InboxStagedItem['sourceKind'];
    }
  >,
  targetItemId: string,
  groupMode: InboxGroupMode = 'author_series'
): string[] {
  if (groupMode === 'folder') {
    return findSameFolderItemIds(items, targetItemId);
  }
  return findSameSeriesItemIds(items, targetItemId, {
    matchPrimaryNarrator: groupMode === 'series_narrator',
  });
}

export function parseCommaSeparatedNames(raw: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}

export function applyAuthorsEditToItems(
  items: InboxStagedItem[],
  targetIds: ReadonlySet<string>,
  nextAuthors: ReadonlyArray<string>
): InboxStagedItem[] {
  const cleaned = nextAuthors.map((a) => a.trim()).filter(Boolean);
  return items.map((item) =>
    targetIds.has(item.id)
      ? {
          ...item,
          authors: cleaned,
        }
      : item
  );
}

export function applyNarratorsEditToItems(
  items: InboxStagedItem[],
  targetIds: ReadonlySet<string>,
  nextNarrators: ReadonlyArray<string>
): InboxStagedItem[] {
  const cleaned = nextNarrators.map((n) => n.trim()).filter(Boolean);
  return items.map((item) =>
    targetIds.has(item.id)
      ? {
          ...item,
          narrators: cleaned,
        }
      : item
  );
}

export interface InboxGroupFieldSummary {
  isMixed: boolean;
  sharedValue: string;
}

export function summarizeInboxGroupMetadata(
  items: ReadonlyArray<Pick<InboxStagedItem, 'authors' | 'series' | 'narrators'>>
): {
  authors: InboxGroupFieldSummary;
  series: InboxGroupFieldSummary;
  narrators: InboxGroupFieldSummary;
} {
  const summarize = (
    extract: (item: Pick<InboxStagedItem, 'authors' | 'series' | 'narrators'>) => string
  ): InboxGroupFieldSummary => {
    if (items.length === 0) return { isMixed: false, sharedValue: '' };
    const first = extract(items[0]!);
    const firstKey = first.toLowerCase();
    for (let i = 1; i < items.length; i++) {
      if (extract(items[i]!).toLowerCase() !== firstKey) {
        return { isMixed: true, sharedValue: '' };
      }
    }
    return { isMixed: false, sharedValue: first };
  };

  return {
    authors: summarize((it) =>
      it.authors
        .map((a) => a.trim())
        .filter(Boolean)
        .join(', ')
    ),
    series: summarize((it) => it.series?.trim() ?? ''),
    narrators: summarize((it) =>
      it.narrators
        .map((n) => n.trim())
        .filter(Boolean)
        .join(', ')
    ),
  };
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
          existingSeriesId: null,
          existingSeriesLibraryId: null,
        }
      : item
  );
}

export function applyPrimaryNarratorEditToItems(
  items: InboxStagedItem[],
  targetIds: ReadonlySet<string>,
  nextNarrator: string | null
): InboxStagedItem[] {
  const trimmedNext = nextNarrator?.trim() ?? '';
  const nextKey = trimmedNext.toLowerCase();
  return items.map((item) => {
    if (!targetIds.has(item.id)) return item;
    const cleaned = item.narrators.map((n) => n.trim()).filter(Boolean);
    const rest = cleaned.slice(1);
    if (!trimmedNext) {
      return {
        ...item,
        narrators: rest,
      };
    }
    const dedupedRest = rest.filter((n) => n.toLowerCase() !== nextKey);
    return {
      ...item,
      narrators: [trimmedNext, ...dedupedRest],
    };
  });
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
      narratorName?: string | null;
      items: T[];
    }
  | {
      kind: 'narrator';
      key: string;
      narratorName: string;
      items: T[];
    }
  | {
      kind: 'folder';
      key: string;
      folderPath: string;
      items: T[];
    }
  | {
      kind: 'standalone';
      key: string;
      item: T;
    };

export function groupInboxItems<
  T extends Pick<InboxStagedItem, 'id' | 'series'> & {
    narrators?: ReadonlyArray<string>;
    sourceRelativePath?: string;
    sourceKind?: InboxStagedItem['sourceKind'];
  },
>(
  items: ReadonlyArray<T>,
  mode: InboxGroupMode = 'author_series',
  contextItems?: ReadonlyArray<FolderGroupableInboxItem>
): InboxDisplayGroup<T>[] {
  const rawGroups: InboxDisplayGroup<T>[] = [];
  if (mode === 'folder') {
    const folderMap = resolveInboxFolderPathMap(items, contextItems ?? items);
    for (const item of items) {
      const folderPath = folderMap.get(item.id) ?? '';
      if (folderPath) {
        const normKey = normalizeInboxFolderKey(folderPath);
        const prev = rawGroups[rawGroups.length - 1];
        if (prev && prev.kind === 'folder' && prev.key === normKey) {
          prev.items.push(item);
        } else {
          rawGroups.push({
            kind: 'folder',
            key: normKey,
            folderPath,
            items: [item],
          });
        }
        continue;
      }
      rawGroups.push({ kind: 'standalone', key: item.id, item });
    }
    return rawGroups;
  }

  for (const item of items) {
    const seriesName = item.series?.trim() ?? '';
    if (seriesName) {
      const seriesKey = seriesName.toLowerCase();
      const narratorName =
        mode === 'series_narrator' ? getPrimaryNarrator(item.narrators ?? []) : null;
      const normKey =
        mode === 'series_narrator'
          ? `${seriesKey}::${normalizeInboxNarratorKey(narratorName)}`
          : seriesKey;
      const prev = rawGroups[rawGroups.length - 1];
      if (prev && prev.kind === 'series' && prev.key === normKey) {
        prev.items.push(item);
      } else {
        rawGroups.push({
          kind: 'series',
          key: normKey,
          seriesName,
          ...(mode === 'series_narrator' ? { narratorName } : {}),
          items: [item],
        });
      }
      continue;
    }

    if (mode === 'series_narrator') {
      const narratorName = getPrimaryNarrator(item.narrators ?? []);
      if (narratorName) {
        const normKey = narratorName.toLowerCase();
        const prev = rawGroups[rawGroups.length - 1];
        if (prev && prev.kind === 'narrator' && prev.key === normKey) {
          prev.items.push(item);
        } else {
          rawGroups.push({
            kind: 'narrator',
            key: normKey,
            narratorName,
            items: [item],
          });
        }
        continue;
      }
    }

    rawGroups.push({ kind: 'standalone', key: item.id, item });
  }

  if (mode !== 'series_narrator') return rawGroups;

  return rawGroups.map((group) => {
    if (group.kind === 'narrator' && group.items.length < 2) {
      const onlyItem = group.items[0]!;
      return { kind: 'standalone', key: onlyItem.id, item: onlyItem };
    }
    return group;
  });
}

export function groupInboxItemsBySeries<T extends Pick<InboxStagedItem, 'id' | 'series'>>(
  items: ReadonlyArray<T>
): InboxDisplayGroup<T>[] {
  return groupInboxItems(items, 'author_series');
}

type SortableInboxGroupItem = Pick<InboxStagedItem, 'id' | 'authors' | 'series' | 'title'> & {
  matchConfidence?: number | null;
  matchStatus?: InboxStagedItem['matchStatus'];
};

function getInboxGroupItems<T>(group: InboxDisplayGroup<T>): ReadonlyArray<T> {
  return group.kind === 'standalone' ? [group.item] : group.items;
}

function getInboxItemMatchConfidenceScore(item: SortableInboxGroupItem): number {
  if (item.matchStatus === 'unmatched') return -1;
  if (item.matchStatus === 'manual') return 101;
  if (typeof item.matchConfidence === 'number' && Number.isFinite(item.matchConfidence)) {
    return item.matchConfidence;
  }
  return item.matchStatus === 'low_confidence' ? 0 : 100;
}

function getInboxGroupPrimaryAuthor<T extends SortableInboxGroupItem>(
  group: InboxDisplayGroup<T>
): string {
  for (const item of getInboxGroupItems(group)) {
    const author = item.authors[0]?.trim();
    if (author) return author;
  }
  return '';
}

function getInboxGroupPrimaryTitle<T extends SortableInboxGroupItem>(
  group: InboxDisplayGroup<T>
): string {
  const first = getInboxGroupItems(group)[0];
  return first?.title?.trim() ?? '';
}

function getInboxGroupSeriesName<T extends SortableInboxGroupItem>(
  group: InboxDisplayGroup<T>
): string {
  if (group.kind === 'series') return group.seriesName.trim();
  for (const item of getInboxGroupItems(group)) {
    const series = item.series?.trim();
    if (series) return series;
  }
  return '';
}

function getInboxGroupMinMatchConfidence<T extends SortableInboxGroupItem>(
  group: InboxDisplayGroup<T>
): number {
  let minScore = Number.POSITIVE_INFINITY;
  for (const item of getInboxGroupItems(group)) {
    const score = getInboxItemMatchConfidenceScore(item);
    if (score < minScore) minScore = score;
  }
  return Number.isFinite(minScore) ? minScore : 100;
}

function compareOptionalText(a: string, b: string): number {
  if (a && !b) return -1;
  if (!a && b) return 1;
  if (a && b) return naturalCompare(a, b);
  return 0;
}

export function sortInboxDisplayGroups<T extends SortableInboxGroupItem>(
  groups: ReadonlyArray<InboxDisplayGroup<T>>,
  sortBy: InboxSortBy,
  sortDir: InboxSortDirection = 'asc'
): InboxDisplayGroup<T>[] {
  if (groups.length <= 1) return [...groups];
  const dir = sortDir === 'desc' ? -1 : 1;
  const decorated = groups.map((group) => {
    const author = getInboxGroupPrimaryAuthor(group);
    const series = getInboxGroupSeriesName(group);
    const title = getInboxGroupPrimaryTitle(group);
    const displayName = series || title;
    const minConfidence =
      sortBy === 'match_confidence' ? getInboxGroupMinMatchConfidence(group) : 0;
    return { group, author, displayName, minConfidence };
  });

  decorated.sort((a, b) => {
    if (sortBy === 'match_confidence') {
      const scoreDiff = a.minConfidence - b.minConfidence;
      if (scoreDiff !== 0) return scoreDiff * dir;
    } else if (sortBy === 'title_series') {
      const nameCmp = compareOptionalText(a.displayName, b.displayName);
      if (nameCmp !== 0) return nameCmp * dir;
    } else {
      const authorCmp = compareOptionalText(a.author, b.author);
      if (authorCmp !== 0) return authorCmp * dir;
      const nameCmp = compareOptionalText(a.displayName, b.displayName);
      if (nameCmp !== 0) return nameCmp * dir;
    }

    const authorFallback = compareOptionalText(a.author, b.author);
    if (authorFallback !== 0) return authorFallback;
    const nameFallback = compareOptionalText(a.displayName, b.displayName);
    if (nameFallback !== 0) return nameFallback;
    return a.group.key.localeCompare(b.group.key);
  });

  return decorated.map((entry) => entry.group);
}

/**
 * Reconciles fresh preview results against existing staged items so unchanged items
 * keep their exact object reference and React.memo skips re-rendering unaffected cards.
 */
export function reconcileInboxPreviewItems(
  prevItems: ReadonlyArray<InboxStagedItem>,
  nextItems: ReadonlyArray<InboxStagedItem>
): InboxStagedItem[] {
  if (prevItems.length === 0) return [...nextItems];
  const prevById = new Map<string, InboxStagedItem>();
  for (const item of prevItems) {
    prevById.set(item.id, item);
  }
  let anyChanged = prevItems.length !== nextItems.length;
  const reconciled = nextItems.map((next, idx) => {
    const prev = prevById.get(next.id);
    if (prev && JSON.stringify(prev) === JSON.stringify(next)) {
      if (prevItems[idx] !== prev) anyChanged = true;
      return prev;
    }
    anyChanged = true;
    return next;
  });
  return anyChanged ? reconciled : (prevItems as InboxStagedItem[]);
}

export function getInboxPreviewTrackPath(
  item: Pick<InboxStagedItem, 'sourceKind' | 'sourceRelativePath' | 'tracks' | 'mediaKind'>
): string | null {
  if (item.mediaKind === 'ebook') return null;
  const firstTrackPath = item.tracks?.[0]?.sourceRelativePath?.trim();
  if (firstTrackPath) return firstTrackPath;
  if (
    item.sourceKind === 'file' &&
    item.sourceRelativePath.trim() &&
    !isEbookFilename(item.sourceRelativePath)
  ) {
    return item.sourceRelativePath.trim();
  }
  return null;
}

export function getInboxPreviewEbookPath(
  item: Pick<InboxStagedItem, 'sourceKind' | 'sourceRelativePath' | 'ebook' | 'mediaKind'>
): string | null {
  const ebookPath = item.ebook?.sourceRelativePath?.trim();
  if (ebookPath) return ebookPath;
  if (item.sourceKind === 'file' && isEbookFilename(item.sourceRelativePath)) {
    return item.sourceRelativePath.trim();
  }
  return null;
}

export function sortInboxStagedItems<
  T extends Pick<InboxStagedItem, 'id' | 'authors' | 'series' | 'seriesIndex' | 'title'> & {
    narrators?: ReadonlyArray<string>;
    sourceRelativePath?: string;
    sourceKind?: InboxStagedItem['sourceKind'];
  },
>(items: ReadonlyArray<T>, mode: InboxGroupMode = 'author_series'): T[] {
  const folderMap = mode === 'folder' ? resolveInboxFolderPathMap(items) : null;
  return [...items].sort((a, b) => {
    if (mode === 'folder') {
      const folderA = folderMap?.get(a.id) ?? '';
      const folderB = folderMap?.get(b.id) ?? '';
      if (folderA && !folderB) return -1;
      if (!folderA && folderB) return 1;
      if (folderA && folderB) {
        const folderCmp = naturalCompare(folderA, folderB);
        if (folderCmp !== 0) return folderCmp;
      }

      const pathA = a.sourceRelativePath?.trim() || '';
      const pathB = b.sourceRelativePath?.trim() || '';
      if (pathA && pathB) {
        const pathCmp = naturalCompare(pathA, pathB);
        if (pathCmp !== 0) return pathCmp;
      }

      const titleCmp = naturalCompare(a.title, b.title);
      if (titleCmp !== 0) return titleCmp;

      return a.id.localeCompare(b.id);
    }

    if (mode === 'series_narrator') {
      const seriesA = a.series?.trim() || '';
      const seriesB = b.series?.trim() || '';
      if (seriesA && !seriesB) return -1;
      if (!seriesA && seriesB) return 1;
      if (seriesA && seriesB) {
        const seriesCmp = naturalCompare(seriesA, seriesB);
        if (seriesCmp !== 0) return seriesCmp;

        const narratorA = getPrimaryNarrator(a.narrators ?? []) || '';
        const narratorB = getPrimaryNarrator(b.narrators ?? []) || '';
        if (narratorA && !narratorB) return -1;
        if (!narratorA && narratorB) return 1;
        if (narratorA && narratorB) {
          const narratorCmp = naturalCompare(narratorA, narratorB);
          if (narratorCmp !== 0) return narratorCmp;
        }

        const seqCmp = compareSeriesSequence(a.seriesIndex, b.seriesIndex, a.title, b.title);
        if (seqCmp !== 0) return seqCmp;

        return a.id.localeCompare(b.id);
      }

      const narratorA = getPrimaryNarrator(a.narrators ?? []) || '';
      const narratorB = getPrimaryNarrator(b.narrators ?? []) || '';
      if (narratorA && !narratorB) return -1;
      if (!narratorA && narratorB) return 1;
      if (narratorA && narratorB) {
        const narratorCmp = naturalCompare(narratorA, narratorB);
        if (narratorCmp !== 0) return narratorCmp;
      }

      const authorA = a.authors[0]?.trim() || '';
      const authorB = b.authors[0]?.trim() || '';
      if (authorA && !authorB) return -1;
      if (!authorA && authorB) return 1;
      if (authorA && authorB) {
        const authorCmp = naturalCompare(authorA, authorB);
        if (authorCmp !== 0) return authorCmp;
      }

      const titleCmp = naturalCompare(a.title, b.title);
      if (titleCmp !== 0) return titleCmp;

      return a.id.localeCompare(b.id);
    }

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

const searchHaystackCache = new WeakMap<
  SearchableInboxItem,
  { libraryName: string; haystack: string }
>();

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
    let cached = searchHaystackCache.get(item);
    if (!cached || cached.libraryName !== libraryName) {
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
      cached = { libraryName, haystack };
      searchHaystackCache.set(item, cached);
    }

    return tokens.every((token) => cached.haystack.includes(token));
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
  T extends Pick<InboxStagedItem, 'id'> & {
    series?: string | null;
    narrators?: ReadonlyArray<string>;
    sourceRelativePath?: string;
    sourceKind?: InboxStagedItem['sourceKind'];
  },
>(
  items: ReadonlyArray<T>,
  pageSize: number,
  mode: InboxGroupMode = 'author_series'
): InboxPageSlice<T>[] {
  if (items.length === 0 || pageSize <= 0) return [];

  const groups = groupInboxItems(items as ReadonlyArray<T & Pick<InboxStagedItem, 'series'>>, mode);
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
    const groupItems = group.kind === 'standalone' ? [group.item] : group.items;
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
  items: ReadonlyArray<
    Pick<InboxStagedItem, 'id'> & {
      series?: string | null;
      narrators?: ReadonlyArray<string>;
      sourceRelativePath?: string;
      sourceKind?: InboxStagedItem['sourceKind'];
    }
  >,
  targetItemId: string,
  pageSize: number,
  mode: InboxGroupMode = 'author_series'
): number | null {
  if (pageSize <= 0) return null;
  const pages = paginateInboxItems(items, pageSize, mode);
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
