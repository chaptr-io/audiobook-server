import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  type InboxGroupMode,
  type InboxSortBy,
  type InboxSortDirection,
  filterInboxStagedItems,
  findSameFolderItemIds,
  findSameNarratorStandaloneItemIds,
  findSameSeriesItemIds,
  groupInboxItems,
  sortInboxDisplayGroups,
  sortInboxStagedItems,
  summarizeSeriesLibraryState,
} from '../../lib/inbox-helpers';
import { useVariableWindowVirtualizer } from '../../lib/useWindowVirtualizer';
import type { InboxStagedItem, LibrarySummary } from '../../types/api';

const INBOX_GROUP_MODE_STORAGE_KEY = 'audiobook_inbox_group_mode';
const INBOX_SORT_BY_STORAGE_KEY = 'audiobook_inbox_sort_by';
const INBOX_SORT_DIR_STORAGE_KEY = 'audiobook_inbox_sort_dir';

export const INBOX_GROUP_MODE_OPTIONS: ReadonlyArray<{ value: InboxGroupMode; label: string }> = [
  { value: 'author_series', label: 'Group: Series' },
  { value: 'series_narrator', label: 'Group: Series → Narrator' },
  { value: 'folder', label: 'Group: Folder' },
];

export const INBOX_SORT_BY_OPTIONS: ReadonlyArray<{ value: InboxSortBy; label: string }> = [
  { value: 'author', label: 'Sort: Author' },
  { value: 'title_series', label: 'Sort: Title / Series' },
  { value: 'match_confidence', label: 'Sort: Match confidence' },
];

function readStoredInboxGroupMode(): InboxGroupMode {
  try {
    const raw = localStorage.getItem(INBOX_GROUP_MODE_STORAGE_KEY);
    if (raw === 'author_series' || raw === 'series_narrator' || raw === 'folder') {
      return raw;
    }
  } catch {
    // Ignore storage errors
  }
  return 'author_series';
}

function readStoredInboxSortBy(): InboxSortBy {
  try {
    const raw = localStorage.getItem(INBOX_SORT_BY_STORAGE_KEY);
    if (raw === 'author' || raw === 'title_series' || raw === 'match_confidence') {
      return raw;
    }
  } catch {
    // Ignore storage errors
  }
  return 'author';
}

function readStoredInboxSortDir(): InboxSortDirection {
  try {
    const raw = localStorage.getItem(INBOX_SORT_DIR_STORAGE_KEY);
    if (raw === 'asc' || raw === 'desc') {
      return raw;
    }
  } catch {
    // Ignore storage errors
  }
  return 'asc';
}

export type InboxDisplayGroup = ReturnType<typeof sortInboxDisplayGroups<InboxStagedItem>>[number];

export type FlattenedInboxRow =
  | { kind: 'standalone'; key: string; item: InboxStagedItem }
  | {
      kind: 'group-header';
      key: string;
      groupKey: string;
      group: Exclude<InboxDisplayGroup, { kind: 'standalone' }>;
    }
  | {
      kind: 'group-item';
      key: string;
      groupKey: string;
      item: InboxStagedItem;
      isLastInGroup: boolean;
    };

export interface InboxGroupMeta {
  groupItemsAll: InboxStagedItem[];
  cardGroupOptions: { libraryManagedByGroup: boolean; hideSuggestionBadge: boolean };
}

interface UseInboxListViewOptions {
  items: InboxStagedItem[];
  libraries: LibrarySummary[];
}

export function useInboxListView({ items, libraries }: UseInboxListViewOptions) {
  const [searchQuery, setSearchQuery] = useState('');
  const [groupMode, setGroupModeState] = useState<InboxGroupMode>(readStoredInboxGroupMode);
  const [sortBy, setSortByState] = useState<InboxSortBy>(readStoredInboxSortBy);
  const [sortDir, setSortDirState] = useState<InboxSortDirection>(readStoredInboxSortDir);
  const [highlightedItemId, setHighlightedItemId] = useState<string | null>(null);
  const [pendingJumpItemId, setPendingJumpItemId] = useState<string | null>(null);

  const inboxListRef = useRef<HTMLDivElement | null>(null);
  const highlightTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  const highlightItem = useCallback((targetItemId: string) => {
    setHighlightedItemId(targetItemId);
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedItemId((cur) => (cur === targetItemId ? null : cur));
      highlightTimerRef.current = null;
    }, 2000);
  }, []);

  const handleSearchChange = useCallback((nextQuery: string) => {
    setSearchQuery(nextQuery);
  }, []);

  const handleGroupModeChange = useCallback((nextMode: InboxGroupMode) => {
    setGroupModeState(nextMode);
    try {
      localStorage.setItem(INBOX_GROUP_MODE_STORAGE_KEY, nextMode);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const handleSortByChange = useCallback((nextSort: InboxSortBy) => {
    setSortByState(nextSort);
    try {
      localStorage.setItem(INBOX_SORT_BY_STORAGE_KEY, nextSort);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const handleToggleSortDir = useCallback(() => {
    setSortDirState((prev) => {
      const nextDir: InboxSortDirection = prev === 'asc' ? 'desc' : 'asc';
      try {
        localStorage.setItem(INBOX_SORT_DIR_STORAGE_KEY, nextDir);
      } catch {
        // Ignore storage errors
      }
      return nextDir;
    });
  }, []);

  const libraryNameById = useMemo(
    () => new Map(libraries.map((lib) => [lib.id, lib.name])),
    [libraries]
  );
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const trimmedSearchQuery = deferredSearchQuery.trim();
  const sortedItems = useMemo(() => sortInboxStagedItems(items, groupMode), [items, groupMode]);
  const filteredItems = useMemo(
    () => filterInboxStagedItems(sortedItems, deferredSearchQuery, libraryNameById),
    [sortedItems, deferredSearchQuery, libraryNameById]
  );
  const groupedItems = useMemo(
    () => sortInboxDisplayGroups(groupInboxItems(filteredItems, groupMode, items), sortBy, sortDir),
    [filteredItems, groupMode, items, sortBy, sortDir]
  );

  // Precompute group membership & library summaries once per items/groupedItems change (O(N))
  const groupMetaByKey = useMemo(() => {
    const map = new Map<string, InboxGroupMeta>();
    const itemById = new Map(items.map((it) => [it.id, it]));
    const matchPrimaryNarrator = groupMode === 'series_narrator';
    for (const group of groupedItems) {
      if (group.kind === 'standalone') continue;
      const firstId = group.items[0]?.id;
      let ids: string[] = [];
      if (firstId) {
        if (group.kind === 'folder') {
          ids = findSameFolderItemIds(items, firstId);
        } else if (group.kind === 'narrator') {
          ids = findSameNarratorStandaloneItemIds(items, firstId);
        } else {
          ids = findSameSeriesItemIds(items, firstId, { matchPrimaryNarrator });
        }
      }
      const groupItemsAll = ids
        .map((id) => itemById.get(id))
        .filter((it): it is InboxStagedItem => Boolean(it));
      const librarySummary = summarizeSeriesLibraryState(groupItemsAll);
      map.set(`${group.kind}-${group.key}`, {
        groupItemsAll,
        cardGroupOptions: {
          libraryManagedByGroup: !librarySummary.isMixedLibrary,
          hideSuggestionBadge: librarySummary.sharedSuggestion !== null,
        },
      });
    }
    return map;
  }, [groupedItems, groupMode, items]);

  const virtualRows = useMemo<FlattenedInboxRow[]>(() => {
    const rows: FlattenedInboxRow[] = [];
    for (const group of groupedItems) {
      if (group.kind === 'standalone') {
        rows.push({ kind: 'standalone', key: group.item.id, item: group.item });
      } else {
        const groupKey = `${group.kind}-${group.key}`;
        rows.push({
          kind: 'group-header',
          key: `hdr:${groupKey}`,
          groupKey,
          group,
        });
        for (let i = 0; i < group.items.length; i++) {
          const item = group.items[i]!;
          rows.push({
            kind: 'group-item',
            key: `itm:${groupKey}:${item.id}`,
            groupKey,
            item,
            isLastInGroup: i === group.items.length - 1,
          });
        }
      }
    }
    return rows;
  }, [groupedItems]);

  const inboxVirtual = useVariableWindowVirtualizer({
    count: virtualRows.length,
    estimateSize: (index) => {
      const row = virtualRows[index];
      if (!row) return 260;
      return row.kind === 'group-header' ? 96 : 260;
    },
    containerRef: inboxListRef,
    overscan: 6,
    gap: 0,
    getItemKey: (index) => virtualRows[index]?.key ?? index,
    resetKey: `${groupMode}:${sortBy}:${sortDir}:${trimmedSearchQuery}`,
  });

  const findVirtualRowIndexForItem = useCallback(
    (targetItemId: string): number =>
      virtualRows.findIndex(
        (row) =>
          (row.kind === 'standalone' || row.kind === 'group-item') && row.item.id === targetItemId
      ),
    [virtualRows]
  );

  const handleJumpToItem = useCallback(
    (targetItemId: string) => {
      const rowIdx = findVirtualRowIndexForItem(targetItemId);
      if (rowIdx !== -1) {
        inboxVirtual.scrollToIndex(rowIdx, { align: 'center', behavior: 'smooth' });
        window.requestAnimationFrame(() => {
          const el = document.getElementById(`inbox-item-${targetItemId}`);
          if (el) {
            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }
        });
        highlightItem(targetItemId);
        return;
      }

      if (!sortedItems.some((item) => item.id === targetItemId)) return;
      setSearchQuery('');
      setPendingJumpItemId(targetItemId);
    },
    [findVirtualRowIndexForItem, highlightItem, inboxVirtual, sortedItems]
  );

  useEffect(() => {
    if (!pendingJumpItemId) return;
    const rowIdx = findVirtualRowIndexForItem(pendingJumpItemId);
    if (rowIdx === -1) return;
    inboxVirtual.scrollToIndex(rowIdx, { align: 'center', behavior: 'smooth' });
    window.requestAnimationFrame(() => {
      const el = document.getElementById(`inbox-item-${pendingJumpItemId}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    });
    highlightItem(pendingJumpItemId);
    setPendingJumpItemId(null);
  }, [pendingJumpItemId, findVirtualRowIndexForItem, highlightItem, inboxVirtual]);

  const selectedItems = useMemo(() => filteredItems.filter((it) => it.selected), [filteredItems]);
  const selectedReadyItems = useMemo(
    () => selectedItems.filter((it) => it.status === 'ready'),
    [selectedItems]
  );
  const allFilteredSelected = filteredItems.length > 0 && filteredItems.every((it) => it.selected);

  return {
    searchQuery,
    setSearchQuery,
    trimmedSearchQuery,
    groupMode,
    sortBy,
    sortDir,
    filteredItems,
    groupedItems,
    groupMetaByKey,
    virtualRows,
    inboxVirtual,
    inboxListRef,
    highlightedItemId,
    selectedItems,
    selectedReadyItems,
    allFilteredSelected,
    handleSearchChange,
    handleGroupModeChange,
    handleSortByChange,
    handleToggleSortDir,
    handleJumpToItem,
  };
}
