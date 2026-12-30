import { Check, Mic, Pencil, X } from 'lucide-react';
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
  applyPrimaryNarratorEditToItems,
  findSameNarratorStandaloneItemIds,
  getInboxSelectionState,
  getSuggestionBadgeClass,
  shouldIgnoreInboxCardClick,
  summarizeSeriesLibraryState,
  toggleInboxItemsSelection,
} from '../../lib/inbox-helpers';
import type { InboxStagedItem, LibrarySummary } from '../../types/api';
import { AutoExpandInput } from '../ui/AutoExpandInput';
import { Select } from '../ui/Select';
import { InboxTriStateCheckbox } from './InboxViewPrimitives';

interface InboxNarratorGroupProps {
  narratorName: string;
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

export function InboxNarratorGroup({
  narratorName,
  items,
  allItems,
  libraries,
  libraryById,
  locked = false,
  onUpdateItemsAndPreview,
  children,
}: InboxNarratorGroupProps) {
  const inputId = useId();
  const selectCheckboxId = useId();
  const librarySelectId = useId();
  const folderSelectId = useId();
  const [editing, setEditing] = useState(false);
  const [draftNarrator, setDraftNarrator] = useState(narratorName);

  useEffect(() => {
    setDraftNarrator(narratorName);
  }, [narratorName]);

  useEffect(() => {
    if (locked) {
      setEditing(false);
    }
  }, [locked]);

  const narratorItemIds = useMemo(() => {
    const firstId = items[0]?.id;
    if (!firstId) return [];
    return findSameNarratorStandaloneItemIds(allItems, firstId);
  }, [allItems, items]);

  const narratorItemsAll = useMemo(() => {
    const idSet = new Set(narratorItemIds);
    return allItems.filter((item) => idSet.has(item.id));
  }, [allItems, narratorItemIds]);

  const librarySummary = useMemo(
    () => summarizeSeriesLibraryState(narratorItemsAll),
    [narratorItemsAll]
  );

  const sharedLibrary = librarySummary.sharedLibraryId
    ? libraryById.get(librarySummary.sharedLibraryId)
    : undefined;
  const targetFolders = sharedLibrary?.folders ?? [];

  const distinctPrimaryAuthors = useMemo(() => {
    const seen = new Map<string, string>();
    for (const item of narratorItemsAll) {
      const primary = item.authors[0]?.trim();
      if (!primary) continue;
      const key = primary.toLowerCase();
      if (!seen.has(key)) seen.set(key, primary);
    }
    return Array.from(seen.values());
  }, [narratorItemsAll]);

  const totalNarratorCount = narratorItemsAll.length;
  const shownCount = items.length;
  const countLabel =
    totalNarratorCount > shownCount
      ? `${shownCount} of ${totalNarratorCount} books`
      : `${shownCount} ${shownCount === 1 ? 'book' : 'books'}`;

  const selectionState = useMemo(() => getInboxSelectionState(items), [items]);

  const handleToggleNarratorSelection = () => {
    if (locked) return;
    onUpdateItemsAndPreview((prev) => toggleInboxItemsSelection(prev, items), 250);
  };

  const handleHeaderClick = (e: MouseEvent<HTMLDivElement>) => {
    if (locked || shouldIgnoreInboxCardClick(e.target)) return;
    handleToggleNarratorSelection();
  };

  const handleOpenEdit = () => {
    if (locked) return;
    setDraftNarrator(narratorName);
    setEditing(true);
  };

  const handleCancelEdit = () => {
    setDraftNarrator(narratorName);
    setEditing(false);
  };

  const handleSaveNarrator = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (locked) return;
    const trimmed = draftNarrator.trim();
    const nextNarrator = trimmed || null;
    if (nextNarrator === narratorName) {
      setEditing(false);
      return;
    }
    const targetIds = new Set(narratorItemIds);
    onUpdateItemsAndPreview(
      (prev) => applyPrimaryNarratorEditToItems(prev, targetIds, nextNarrator),
      0
    );
    setEditing(false);
  };

  const handleNarratorLibraryChange = (nextLibId: string) => {
    if (locked) return;
    const nextFolderId = libraryById.get(nextLibId)?.folders[0]?.id ?? '';
    const targetIds = new Set(narratorItemIds);
    onUpdateItemsAndPreview(
      (prev) => applyLibraryToItems(prev, targetIds, nextLibId, nextFolderId),
      0
    );
  };

  const handleNarratorFolderChange = (nextFolderId: string) => {
    if (locked) return;
    const targetIds = new Set(narratorItemIds);
    onUpdateItemsAndPreview((prev) => applyFolderToItems(prev, targetIds, nextFolderId), 0);
  };

  return (
    <section
      aria-label={`Narrator group: ${narratorName}`}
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
            name={`narrator-select-${narratorName}`}
            state={selectionState}
            disabled={locked}
            ariaLabel={`Select all standalone books narrated by ${narratorName}`}
            onChange={handleToggleNarratorSelection}
          />
        </div>

        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-start gap-1.5 pt-0.5">
              <Mic className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
              <h2 className="min-w-0 break-words text-sm font-semibold leading-snug text-stone-100">
                {narratorName}
              </h2>
            </div>
            <button
              type="button"
              onClick={editing ? handleCancelEdit : handleOpenEdit}
              disabled={locked}
              aria-expanded={editing}
              aria-label="Edit narrator"
              title="Edit narrator"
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
            {distinctPrimaryAuthors.length > 0 && (
              <p className="min-w-0 flex-1 truncate" title={distinctPrimaryAuthors.join(', ')}>
                <span className="text-stone-500">Author:</span> {distinctPrimaryAuthors.join(', ')}
              </p>
            )}
          </div>

          {libraries.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <label htmlFor={librarySelectId} className="sr-only">
                Target library for narrator {narratorName}
              </label>
              <Select
                id={librarySelectId}
                ariaLabel={`Target library for narrator ${narratorName}`}
                value={librarySummary.sharedLibraryId ?? ''}
                placeholder="Mixed libraries"
                disabled={locked}
                onChange={handleNarratorLibraryChange}
                size="sm"
                triggerClassName="font-medium"
                options={libraries.map((lib) => ({ value: lib.id, label: lib.name }))}
              />

              {!librarySummary.isMixedLibrary && targetFolders.length > 1 && (
                <Select
                  id={folderSelectId}
                  ariaLabel={`Target library folder for narrator ${narratorName}`}
                  value={librarySummary.sharedFolderId ?? ''}
                  placeholder="Mixed folders"
                  disabled={locked}
                  onChange={handleNarratorFolderChange}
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
          onSubmit={handleSaveNarrator}
          className="flex flex-col gap-2 rounded-xl border border-stone-800 bg-stone-900/70 p-2.5 sm:flex-row sm:items-end"
        >
          <div className="min-w-0 flex-1">
            <label htmlFor={inputId} className="mb-1 block text-[11px] font-medium text-stone-400">
              Primary narrator ({totalNarratorCount} {totalNarratorCount === 1 ? 'book' : 'books'})
            </label>
            <AutoExpandInput
              id={inputId}
              name="narratorGroupName"
              type="text"
              value={draftNarrator}
              onChange={(e) => setDraftNarrator(e.target.value)}
              placeholder="Primary narrator (leave blank to clear)"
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
              disabled={draftNarrator.trim() === narratorName.trim()}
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
