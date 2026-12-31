import { Check, Mic, Pencil, X } from 'lucide-react';
import {
  type FormEvent,
  type MouseEvent,
  type ReactNode,
  memo,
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
  shouldIgnoreInboxCardClick,
  summarizeSeriesLibraryState,
  toggleInboxItemsSelection,
} from '../../lib/inbox-helpers';
import type { InboxStagedItem, LibrarySummary } from '../../types/api';
import { AutoExpandInput } from '../ui/AutoExpandInput';
import { InboxGroupDetails, InboxTriStateCheckbox } from './InboxViewPrimitives';

interface InboxNarratorGroupProps {
  narratorName: string;
  items: InboxStagedItem[];
  allItems?: InboxStagedItem[];
  groupItemsAll?: InboxStagedItem[];
  headerOnly?: boolean;
  libraries: LibrarySummary[];
  libraryById: Map<string, LibrarySummary>;
  locked?: boolean;
  onUpdateItemsAndPreview: (
    updater: (prevItems: InboxStagedItem[]) => InboxStagedItem[],
    debounceMs?: number
  ) => void;
  children?: ReactNode;
}

function areItemArraysShallowEqual(a?: InboxStagedItem[], b?: InboxStagedItem[]): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export const InboxNarratorGroup = memo(
  function InboxNarratorGroup({
    narratorName,
    items,
    allItems = [],
    groupItemsAll,
    headerOnly = false,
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

    const narratorItemsAll = useMemo(() => {
      if (groupItemsAll) return groupItemsAll;
      const firstId = items[0]?.id;
      if (!firstId) return [];
      const idSet = new Set(findSameNarratorStandaloneItemIds(allItems, firstId));
      return allItems.filter((item) => idSet.has(item.id));
    }, [allItems, groupItemsAll, items]);

    const narratorItemIds = useMemo(
      () => narratorItemsAll.map((item) => item.id),
      [narratorItemsAll]
    );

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
        className={
          headerOnly
            ? 'space-y-3 rounded-t-2xl border-x border-t border-stone-800/80 bg-stone-950/35 px-2.5 pt-2.5 pb-1.5 sm:px-3.5 sm:pt-3.5 sm:pb-2'
            : 'space-y-3 rounded-2xl border border-stone-800/80 bg-stone-950/35 p-2.5 sm:p-3.5'
        }
      >
        <div
          onClick={handleHeaderClick}
          className={`-mx-1 -mt-1 space-y-2 rounded-xl px-2 py-1.5 transition ${
            locked ? 'cursor-default' : 'cursor-pointer hover:bg-stone-800/35'
          }`}
        >
          <div className="flex items-start gap-2.5">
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

            <div className="flex min-w-0 flex-1 items-start justify-between gap-2">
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
          </div>

          <InboxGroupDetails
            countLabel={countLabel}
            metadataRows={
              distinctPrimaryAuthors.length > 0
                ? [{ label: 'Author', value: distinctPrimaryAuthors.join(', ') }]
                : []
            }
            libraries={libraries}
            librarySummary={librarySummary}
            targetFolders={targetFolders}
            librarySelectId={librarySelectId}
            folderSelectId={folderSelectId}
            libraryAriaLabel={`Target library for narrator ${narratorName}`}
            folderAriaLabel={`Target library folder for narrator ${narratorName}`}
            locked={locked}
            onLibraryChange={handleNarratorLibraryChange}
            onFolderChange={handleNarratorFolderChange}
          />
        </div>

        {editing && (
          <form
            onSubmit={handleSaveNarrator}
            className="flex flex-col gap-2 rounded-xl border border-stone-800 bg-stone-900/70 p-2.5 sm:flex-row sm:items-end"
          >
            <div className="min-w-0 flex-1">
              <label
                htmlFor={inputId}
                className="mb-1 block text-[11px] font-medium text-stone-400"
              >
                Primary narrator ({totalNarratorCount} {totalNarratorCount === 1 ? 'book' : 'books'}
                )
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

        {!headerOnly && <div className="space-y-3">{children}</div>}
      </section>
    );
  },
  (prev, next) =>
    prev.narratorName === next.narratorName &&
    prev.headerOnly === next.headerOnly &&
    prev.locked === next.locked &&
    prev.libraries === next.libraries &&
    prev.libraryById === next.libraryById &&
    prev.onUpdateItemsAndPreview === next.onUpdateItemsAndPreview &&
    prev.children === next.children &&
    areItemArraysShallowEqual(prev.items, next.items) &&
    areItemArraysShallowEqual(prev.groupItemsAll, next.groupItemsAll) &&
    (prev.groupItemsAll !== undefined || prev.allItems === next.allItems)
);
