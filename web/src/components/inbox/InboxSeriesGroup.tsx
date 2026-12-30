import { Check, Layers, Pencil, X } from 'lucide-react';
import {
  type FormEvent,
  type MouseEvent,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useState,
} from 'react';
import {
  applyFolderToItems,
  applyLibraryToItems,
  applySeriesEditToItems,
  findSameSeriesItemIds,
  getInboxSelectionState,
  getPrimaryNarrator,
  getSuggestionBadgeClass,
  shouldIgnoreInboxCardClick,
  summarizeSeriesLibraryState,
  toggleInboxItemsSelection,
} from '../../lib/inbox-helpers';
import type { InboxStagedItem, LibrarySummary } from '../../types/api';
import { AutoExpandInput } from '../ui/AutoExpandInput';
import { Select } from '../ui/Select';
import { InboxTriStateCheckbox } from './InboxViewPrimitives';

interface InboxSeriesGroupProps {
  seriesName: string;
  matchPrimaryNarrator?: boolean;
  items: InboxStagedItem[];
  allItems: InboxStagedItem[];
  libraries: LibrarySummary[];
  libraryById: Map<string, LibrarySummary>;
  locked?: boolean;
  onUpdateItemsAndPreview: (
    updater: (prevItems: InboxStagedItem[]) => InboxStagedItem[],
    debounceMs?: number
  ) => void;
  children: ReactNode;
}

export function InboxSeriesGroup({
  seriesName,
  matchPrimaryNarrator = false,
  items,
  allItems,
  libraries,
  libraryById,
  locked = false,
  onUpdateItemsAndPreview,
  children,
}: InboxSeriesGroupProps) {
  const inputId = useId();
  const selectCheckboxId = useId();
  const librarySelectId = useId();
  const folderSelectId = useId();
  const [editing, setEditing] = useState(false);
  const [draftSeries, setDraftSeries] = useState(seriesName);

  useEffect(() => {
    setDraftSeries(seriesName);
  }, [seriesName]);

  useEffect(() => {
    if (locked) {
      setEditing(false);
    }
  }, [locked]);

  const seriesItemIds = useMemo(() => {
    const firstId = items[0]?.id;
    if (!firstId) return [];
    return findSameSeriesItemIds(allItems, firstId, { matchPrimaryNarrator });
  }, [allItems, items, matchPrimaryNarrator]);

  const seriesItemsAll = useMemo(() => {
    const idSet = new Set(seriesItemIds);
    return allItems.filter((item) => idSet.has(item.id));
  }, [allItems, seriesItemIds]);

  const librarySummary = useMemo(
    () => summarizeSeriesLibraryState(seriesItemsAll),
    [seriesItemsAll]
  );

  const sharedLibrary = librarySummary.sharedLibraryId
    ? libraryById.get(librarySummary.sharedLibraryId)
    : undefined;
  const targetFolders = sharedLibrary?.folders ?? [];

  const distinctPrimaryNarrators = useMemo(() => {
    const seen = new Map<string, string>();
    for (const item of seriesItemsAll) {
      const primary = getPrimaryNarrator(item.narrators);
      if (!primary) continue;
      const key = primary.toLowerCase();
      if (!seen.has(key)) seen.set(key, primary);
    }
    return Array.from(seen.values());
  }, [seriesItemsAll]);

  const totalSeriesCount = seriesItemsAll.length;
  const shownCount = items.length;
  const countLabel =
    totalSeriesCount > shownCount
      ? `${shownCount} of ${totalSeriesCount} books`
      : `${shownCount} ${shownCount === 1 ? 'book' : 'books'}`;

  const selectionState = useMemo(() => getInboxSelectionState(items), [items]);

  const handleToggleSeriesSelection = () => {
    if (locked) return;
    onUpdateItemsAndPreview((prev) => toggleInboxItemsSelection(prev, items), 250);
  };

  const handleHeaderClick = (e: MouseEvent<HTMLDivElement>) => {
    if (locked || shouldIgnoreInboxCardClick(e.target)) return;
    handleToggleSeriesSelection();
  };

  const handleOpenEdit = () => {
    if (locked) return;
    setDraftSeries(seriesName);
    setEditing(true);
  };

  const handleCancelEdit = () => {
    setDraftSeries(seriesName);
    setEditing(false);
  };

  const handleSaveSeries = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (locked) return;
    const trimmed = draftSeries.trim();
    const nextSeries = trimmed || null;
    if (nextSeries === seriesName) {
      setEditing(false);
      return;
    }
    const targetIds = new Set(seriesItemIds);
    onUpdateItemsAndPreview((prev) => applySeriesEditToItems(prev, targetIds, nextSeries), 0);
    setEditing(false);
  };

  const handleSeriesLibraryChange = (nextLibId: string) => {
    if (locked) return;
    const nextFolderId = libraryById.get(nextLibId)?.folders[0]?.id ?? '';
    const targetIds = new Set(seriesItemIds);
    onUpdateItemsAndPreview(
      (prev) => applyLibraryToItems(prev, targetIds, nextLibId, nextFolderId),
      0
    );
  };

  const handleSeriesFolderChange = (nextFolderId: string) => {
    if (locked) return;
    const targetIds = new Set(seriesItemIds);
    onUpdateItemsAndPreview((prev) => applyFolderToItems(prev, targetIds, nextFolderId), 0);
  };

  return (
    <section
      aria-label={`Series group: ${seriesName}`}
      className="space-y-3 rounded-2xl border border-stone-800/80 bg-stone-950/35 p-2.5 sm:p-3.5"
    >
      <div
        onClick={handleHeaderClick}
        className={`-mx-1 -mt-1 flex items-start gap-2.5 rounded-xl px-2 py-1.5 transition ${
          locked ? 'cursor-default' : 'cursor-pointer hover:bg-stone-800/35'
        }`}
      >
        <div className="pt-1">
          <InboxTriStateCheckbox
            id={selectCheckboxId}
            name={`series-select-${seriesName}`}
            state={selectionState}
            disabled={locked}
            ariaLabel={`Select all books in series ${seriesName}`}
            onChange={handleToggleSeriesSelection}
          />
        </div>

        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-start gap-1.5 pt-0.5">
              <Layers className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
              <h2 className="min-w-0 break-words text-sm font-semibold leading-snug text-stone-100">
                {seriesName}
              </h2>
            </div>
            <button
              type="button"
              onClick={editing ? handleCancelEdit : handleOpenEdit}
              disabled={locked}
              aria-expanded={editing}
              aria-label="Edit series"
              title="Edit series"
              className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border transition disabled:cursor-not-allowed disabled:opacity-50 ${
                editing
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                  : 'border-stone-800 bg-stone-900/80 text-stone-300 hover:border-stone-700 hover:text-stone-100'
              }`}
            >
              <Pencil className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            </button>
          </div>

          <div className="flex items-center gap-2 text-xs text-stone-400">
            <span className="shrink-0 rounded-full bg-stone-800/90 px-2 py-0.5 text-[11px] font-medium text-stone-300">
              {countLabel}
            </span>
            {distinctPrimaryNarrators.length > 0 && (
              <p className="min-w-0 flex-1 truncate" title={distinctPrimaryNarrators.join(', ')}>
                <span className="text-stone-400">Narrator:</span>{' '}
                {distinctPrimaryNarrators.join(', ')}
              </p>
            )}
          </div>

          {libraries.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <label htmlFor={librarySelectId} className="sr-only">
                Target library for series {seriesName}
              </label>
              <Select
                id={librarySelectId}
                ariaLabel={`Target library for series ${seriesName}`}
                value={librarySummary.sharedLibraryId ?? ''}
                placeholder="Mixed libraries"
                disabled={locked}
                onChange={handleSeriesLibraryChange}
                size="sm"
                triggerClassName="font-medium"
                options={libraries.map((lib) => ({ value: lib.id, label: lib.name }))}
              />

              {!librarySummary.isMixedLibrary && targetFolders.length > 1 && (
                <Select
                  id={folderSelectId}
                  ariaLabel={`Target library folder for series ${seriesName}`}
                  value={librarySummary.sharedFolderId ?? ''}
                  placeholder="Mixed folders"
                  disabled={locked}
                  onChange={handleSeriesFolderChange}
                  size="xs"
                  className="max-w-full"
                  triggerClassName="rounded-lg font-mono text-stone-300"
                  options={targetFolders.map((f) => ({ value: f.id, label: f.fullPath }))}
                />
              )}

              {librarySummary.sharedSuggestion && (
                <span
                  className={`inline-flex max-w-full items-center rounded-lg px-2 py-1 text-[11px] font-medium leading-snug ${getSuggestionBadgeClass(
                    librarySummary.sharedSuggestion.matchType
                  )}`}
                  title={librarySummary.sharedSuggestion.reason}
                >
                  {librarySummary.sharedSuggestion.reason}
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      {editing && (
        <form
          onSubmit={handleSaveSeries}
          className="flex flex-col gap-2 rounded-xl border border-stone-800 bg-stone-900/70 p-2.5 sm:flex-row sm:items-end"
        >
          <div className="min-w-0 flex-1">
            <label htmlFor={inputId} className="mb-1 block text-[11px] font-medium text-stone-400">
              Series name ({totalSeriesCount} {totalSeriesCount === 1 ? 'book' : 'books'})
            </label>
            <AutoExpandInput
              id={inputId}
              name="seriesGroupName"
              type="text"
              value={draftSeries}
              onChange={(e) => setDraftSeries(e.target.value)}
              placeholder="Series name (leave blank to clear)"
              className="w-full rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-sm text-stone-100 placeholder-stone-600 focus:border-amber-500 focus:outline-none"
            />
          </div>
          <div className="flex items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={handleCancelEdit}
              className="inline-flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1.5 text-xs font-medium text-stone-300 transition hover:bg-stone-800 hover:text-stone-100"
            >
              <X className="h-3.5 w-3.5" />
              <span>Cancel</span>
            </button>
            <button
              type="submit"
              disabled={draftSeries.trim() === seriesName.trim()}
              className="inline-flex items-center gap-1 rounded-lg bg-amber-500 px-2.5 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Check className="h-3.5 w-3.5" />
              <span>Apply</span>
            </button>
          </div>
        </form>
      )}

      <div className="space-y-3">{children}</div>
    </section>
  );
}
