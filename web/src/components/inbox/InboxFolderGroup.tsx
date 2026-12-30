import { Check, Folder, Pencil, X } from 'lucide-react';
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
  applyAuthorsEditToItems,
  applyFolderToItems,
  applyLibraryToItems,
  applyNarratorsEditToItems,
  applySeriesEditToItems,
  findSameFolderItemIds,
  getInboxSelectionState,
  getSuggestionBadgeClass,
  parseCommaSeparatedNames,
  shouldIgnoreInboxCardClick,
  summarizeInboxGroupMetadata,
  summarizeSeriesLibraryState,
  toggleInboxItemsSelection,
} from '../../lib/inbox-helpers';
import type { InboxStagedItem, LibrarySummary } from '../../types/api';
import { AutoExpandInput } from '../ui/AutoExpandInput';
import { Select } from '../ui/Select';
import { InboxTriStateCheckbox } from './InboxViewPrimitives';

interface InboxFolderGroupProps {
  folderPath: string;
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

export function InboxFolderGroup({
  folderPath,
  items,
  allItems,
  libraries,
  libraryById,
  locked = false,
  onUpdateItemsAndPreview,
  children,
}: InboxFolderGroupProps) {
  const authorsInputId = useId();
  const seriesInputId = useId();
  const narratorsInputId = useId();
  const selectCheckboxId = useId();
  const librarySelectId = useId();
  const folderSelectId = useId();

  const [editing, setEditing] = useState(false);
  const [draftAuthors, setDraftAuthors] = useState('');
  const [draftSeries, setDraftSeries] = useState('');
  const [draftNarrators, setDraftNarrators] = useState('');
  const [authorsDirty, setAuthorsDirty] = useState(false);
  const [seriesDirty, setSeriesDirty] = useState(false);
  const [narratorsDirty, setNarratorsDirty] = useState(false);

  const folderItemIds = useMemo(() => {
    const firstId = items[0]?.id;
    if (!firstId) return [];
    return findSameFolderItemIds(allItems, firstId);
  }, [allItems, items]);

  const folderItemsAll = useMemo(() => {
    const idSet = new Set(folderItemIds);
    return allItems.filter((item) => idSet.has(item.id));
  }, [allItems, folderItemIds]);

  const metadataSummary = useMemo(
    () => summarizeInboxGroupMetadata(folderItemsAll),
    [folderItemsAll]
  );

  const librarySummary = useMemo(
    () => summarizeSeriesLibraryState(folderItemsAll),
    [folderItemsAll]
  );

  const sharedLibrary = librarySummary.sharedLibraryId
    ? libraryById.get(librarySummary.sharedLibraryId)
    : undefined;
  const targetFolders = sharedLibrary?.folders ?? [];

  useEffect(() => {
    if (locked) {
      setEditing(false);
    }
  }, [locked]);

  const totalFolderCount = folderItemsAll.length;
  const shownCount = items.length;
  const countLabel =
    totalFolderCount > shownCount
      ? `${shownCount} of ${totalFolderCount} books`
      : `${shownCount} ${shownCount === 1 ? 'book' : 'books'}`;

  const selectionState = useMemo(() => getInboxSelectionState(items), [items]);

  const handleToggleFolderSelection = () => {
    if (locked) return;
    onUpdateItemsAndPreview((prev) => toggleInboxItemsSelection(prev, items), 250);
  };

  const handleHeaderClick = (e: MouseEvent<HTMLDivElement>) => {
    if (locked || shouldIgnoreInboxCardClick(e.target)) return;
    handleToggleFolderSelection();
  };

  const handleOpenEdit = () => {
    if (locked) return;
    setDraftAuthors(metadataSummary.authors.isMixed ? '' : metadataSummary.authors.sharedValue);
    setDraftSeries(metadataSummary.series.isMixed ? '' : metadataSummary.series.sharedValue);
    setDraftNarrators(
      metadataSummary.narrators.isMixed ? '' : metadataSummary.narrators.sharedValue
    );
    setAuthorsDirty(false);
    setSeriesDirty(false);
    setNarratorsDirty(false);
    setEditing(true);
  };

  const handleCancelEdit = () => {
    setEditing(false);
  };

  const handleSaveMetadata = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (locked) return;

    const shouldUpdateAuthors = authorsDirty;
    const shouldUpdateSeries = seriesDirty;
    const shouldUpdateNarrators = narratorsDirty;

    if (!shouldUpdateAuthors && !shouldUpdateSeries && !shouldUpdateNarrators) {
      setEditing(false);
      return;
    }

    const targetIds = new Set(folderItemIds);
    const nextAuthors = parseCommaSeparatedNames(draftAuthors);
    const nextSeries = draftSeries.trim() || null;
    const nextNarrators = parseCommaSeparatedNames(draftNarrators);

    onUpdateItemsAndPreview((prev) => {
      let next = prev;
      if (shouldUpdateAuthors) {
        next = applyAuthorsEditToItems(next, targetIds, nextAuthors);
      }
      if (shouldUpdateSeries) {
        next = applySeriesEditToItems(next, targetIds, nextSeries);
      }
      if (shouldUpdateNarrators) {
        next = applyNarratorsEditToItems(next, targetIds, nextNarrators);
      }
      return next;
    }, 0);
    setEditing(false);
  };

  const handleFolderLibraryChange = (nextLibId: string) => {
    if (locked) return;
    const nextFolderId = libraryById.get(nextLibId)?.folders[0]?.id ?? '';
    const targetIds = new Set(folderItemIds);
    onUpdateItemsAndPreview(
      (prev) => applyLibraryToItems(prev, targetIds, nextLibId, nextFolderId),
      0
    );
  };

  const handleFolderTargetFolderChange = (nextFolderId: string) => {
    if (locked) return;
    const targetIds = new Set(folderItemIds);
    onUpdateItemsAndPreview((prev) => applyFolderToItems(prev, targetIds, nextFolderId), 0);
  };

  const summaryParts: Array<{ label: string; value: string }> = [];
  if (!metadataSummary.authors.isMixed && metadataSummary.authors.sharedValue) {
    summaryParts.push({ label: 'Author', value: metadataSummary.authors.sharedValue });
  }
  if (!metadataSummary.series.isMixed && metadataSummary.series.sharedValue) {
    summaryParts.push({ label: 'Series', value: metadataSummary.series.sharedValue });
  }
  if (!metadataSummary.narrators.isMixed && metadataSummary.narrators.sharedValue) {
    summaryParts.push({ label: 'Narrator', value: metadataSummary.narrators.sharedValue });
  }

  return (
    <section
      aria-label={`Folder group: ${folderPath}`}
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
            name={`folder-select-${folderPath}`}
            state={selectionState}
            disabled={locked}
            ariaLabel={`Select all books in folder ${folderPath}`}
            onChange={handleToggleFolderSelection}
          />
        </div>

        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-start gap-1.5 pt-0.5">
              <Folder className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
              <h2 className="min-w-0 break-words font-mono text-sm font-semibold leading-snug text-stone-100">
                {folderPath}
              </h2>
            </div>
            <button
              type="button"
              onClick={editing ? handleCancelEdit : handleOpenEdit}
              disabled={locked}
              aria-expanded={editing}
              aria-label="Bulk edit folder metadata"
              title="Bulk edit author, series, or narrator"
              className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border transition disabled:cursor-not-allowed disabled:opacity-50 ${
                editing
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                  : 'border-stone-800 bg-stone-900/80 text-stone-300 hover:border-stone-700 hover:text-stone-100'
              }`}
            >
              <Pencil className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-stone-400">
            <span className="shrink-0 rounded-full bg-stone-800/90 px-2 py-0.5 text-[11px] font-medium text-stone-300">
              {countLabel}
            </span>
            {summaryParts.map((part) => (
              <p
                key={part.label}
                className="min-w-0 max-w-full truncate"
                title={`${part.label}: ${part.value}`}
              >
                <span className="text-stone-500">{part.label}:</span> {part.value}
              </p>
            ))}
          </div>

          {libraries.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <label htmlFor={librarySelectId} className="sr-only">
                Target library for folder {folderPath}
              </label>
              <Select
                id={librarySelectId}
                ariaLabel={`Target library for folder ${folderPath}`}
                value={librarySummary.sharedLibraryId ?? ''}
                placeholder="Mixed libraries"
                disabled={locked}
                onChange={handleFolderLibraryChange}
                size="sm"
                triggerClassName="font-medium"
                options={libraries.map((lib) => ({ value: lib.id, label: lib.name }))}
              />

              {!librarySummary.isMixedLibrary && targetFolders.length > 1 && (
                <Select
                  id={folderSelectId}
                  ariaLabel={`Target library folder for folder ${folderPath}`}
                  value={librarySummary.sharedFolderId ?? ''}
                  placeholder="Mixed folders"
                  disabled={locked}
                  onChange={handleFolderTargetFolderChange}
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
          onSubmit={handleSaveMetadata}
          className="space-y-2.5 rounded-xl border border-stone-800 bg-stone-900/70 p-2.5"
        >
          <p className="text-[11px] font-medium text-stone-400">
            Bulk edit metadata ({totalFolderCount} {totalFolderCount === 1 ? 'book' : 'books'}) —
            only edited fields are applied
          </p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <div className="min-w-0">
              <label
                htmlFor={authorsInputId}
                className="mb-1 block text-[11px] font-medium text-stone-400"
              >
                Author(s)
              </label>
              <AutoExpandInput
                id={authorsInputId}
                name="folderGroupAuthors"
                type="text"
                value={draftAuthors}
                onChange={(e) => {
                  setDraftAuthors(e.target.value);
                  setAuthorsDirty(true);
                }}
                placeholder={
                  metadataSummary.authors.isMixed
                    ? 'Mixed — enter to overwrite'
                    : 'Author name (comma-separated)'
                }
                className="w-full rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-sm text-stone-100 placeholder-stone-600 focus:border-amber-500 focus:outline-none"
              />
            </div>

            <div className="min-w-0">
              <label
                htmlFor={seriesInputId}
                className="mb-1 block text-[11px] font-medium text-stone-400"
              >
                Series
              </label>
              <AutoExpandInput
                id={seriesInputId}
                name="folderGroupSeries"
                type="text"
                value={draftSeries}
                onChange={(e) => {
                  setDraftSeries(e.target.value);
                  setSeriesDirty(true);
                }}
                placeholder={
                  metadataSummary.series.isMixed
                    ? 'Mixed — enter to overwrite'
                    : 'Series name (blank to clear)'
                }
                className="w-full rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-sm text-stone-100 placeholder-stone-600 focus:border-amber-500 focus:outline-none"
              />
            </div>

            <div className="min-w-0">
              <label
                htmlFor={narratorsInputId}
                className="mb-1 block text-[11px] font-medium text-stone-400"
              >
                Narrator(s)
              </label>
              <AutoExpandInput
                id={narratorsInputId}
                name="folderGroupNarrators"
                type="text"
                value={draftNarrators}
                onChange={(e) => {
                  setDraftNarrators(e.target.value);
                  setNarratorsDirty(true);
                }}
                placeholder={
                  metadataSummary.narrators.isMixed
                    ? 'Mixed — enter to overwrite'
                    : 'Narrator name (comma-separated)'
                }
                className="w-full rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-sm text-stone-100 placeholder-stone-600 focus:border-amber-500 focus:outline-none"
              />
            </div>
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
              disabled={!authorsDirty && !seriesDirty && !narratorsDirty}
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
