import {
  ArrowDown,
  ArrowUp,
  Eye,
  EyeOff,
  FolderHeart,
  Globe,
  GripVertical,
  Pin,
  PinOff,
  RotateCcw,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { type PointerEvent, useMemo, useRef, useState } from 'react';
import {
  getDefaultHomeLayout,
  HOME_ALL_LIBRARIES_SECTION_IDS,
  HOME_BUILTIN_SECTIONS,
  makeCollectionSectionId,
  moveHomeSection,
  parseCollectionSectionId,
  resolveHomeLayout,
} from '../../lib/home-layout';
import type { CollectionSummary, HomeSectionItem } from '../../types/api';
import { ConfirmModal } from '../ui/ConfirmModal';
import { Modal } from '../ui/Modal';

interface CustomizeHomeModalProps {
  isOpen: boolean;
  onClose: () => void;
  savedLayout: HomeSectionItem[] | null | undefined;
  collections: CollectionSummary[];
  onSaveLayout: (nextLayout: HomeSectionItem[] | null) => void;
}

const BUILTIN_META_MAP = new Map(HOME_BUILTIN_SECTIONS.map((section) => [section.id, section]));
const DEFAULT_HOME_LAYOUT = getDefaultHomeLayout();
const ALL_LIBRARIES_TOOLTIPS: Record<string, string> = {
  more_in_progress:
    'Show in-progress audiobooks from all libraries instead of only the current library',
  up_next_series:
    'Show up next series books from all libraries instead of only the current library',
  recently_added:
    'Show recently added audiobooks from all libraries instead of only the current library',
  recently_released:
    'Show recently released books from all libraries instead of only the current library',
  upcoming_releases:
    'Show upcoming releases from all libraries instead of only the current library',
};

export function CustomizeHomeModal({
  isOpen,
  onClose,
  savedLayout,
  collections,
  onSaveLayout,
}: CustomizeHomeModalProps) {
  const [unpinTarget, setUnpinTarget] = useState<{ id: string; label: string } | null>(null);

  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  const items = useMemo(
    () => resolveHomeLayout(savedLayout, collections),
    [savedLayout, collections]
  );

  const collectionMap = useMemo(() => new Map(collections.map((c) => [c.id, c])), [collections]);

  const pinnedCollectionIds = useMemo(() => {
    const set = new Set<string>();
    for (const item of items) {
      const colId = parseCollectionSectionId(item.id);
      if (colId) set.add(colId);
    }
    return set;
  }, [items]);

  const unpinnedCollections = useMemo(
    () => collections.filter((c) => !pinnedCollectionIds.has(c.id)),
    [collections, pinnedCollectionIds]
  );

  if (!isOpen) return null;

  const handleToggleVisible = (index: number) => {
    const next = items.map((item, i) => (i === index ? { ...item, visible: !item.visible } : item));
    onSaveLayout(next);
  };

  const handleToggleAllLibraries = (index: number) => {
    const next = items.map((item, i) => {
      if (i !== index) return item;
      const nextAllLibraries = !item.allLibraries;
      if (nextAllLibraries) {
        return { ...item, allLibraries: true };
      }
      const { allLibraries: _removed, ...rest } = item;
      return rest;
    });
    onSaveLayout(next);
  };

  const handleMove = (fromIndex: number, toIndex: number) => {
    const next = moveHomeSection(items, fromIndex, toIndex);
    onSaveLayout(next);
  };

  const handleUnpinCollection = (sectionId: string) => {
    const next = items.filter((item) => item.id !== sectionId);
    onSaveLayout(next);
  };

  const handlePinCollection = (collectionId: string) => {
    const sectionId = makeCollectionSectionId(collectionId);
    if (items.some((item) => item.id === sectionId)) return;
    onSaveLayout([...items, { id: sectionId, visible: true }]);
  };

  const handleReset = () => {
    onSaveLayout(null);
  };

  const isDefault =
    !savedLayout ||
    (items.length === DEFAULT_HOME_LAYOUT.length &&
      items.every(
        (item, idx) =>
          item.id === DEFAULT_HOME_LAYOUT[idx]?.id && item.visible && !item.allLibraries
      ));

  const handlePointerDown = (e: PointerEvent<HTMLButtonElement>, index: number) => {
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture is unavailable
    }
    setDragIndex(index);
    setDragOverIndex(index);
  };

  const handlePointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    if (dragIndex === null || !listRef.current) return;
    e.preventDefault();

    // Auto-scroll modal body when dragging near top/bottom edge
    const scroller = scrollContainerRef.current;
    if (scroller) {
      const scrollRect = scroller.getBoundingClientRect();
      const edgeThreshold = 48;
      if (e.clientY < scrollRect.top + edgeThreshold) {
        scroller.scrollTop -= 12;
      } else if (e.clientY > scrollRect.bottom - edgeThreshold) {
        scroller.scrollTop += 12;
      }
    }

    const rowEls = Array.from(listRef.current.children) as HTMLElement[];
    let targetIndex = dragIndex;
    for (let i = 0; i < rowEls.length; i += 1) {
      const rect = rowEls[i]!.getBoundingClientRect();
      const midY = rect.top + rect.height / 2;
      if (e.clientY < midY) {
        targetIndex = i;
        break;
      }
      targetIndex = i;
    }
    if (targetIndex !== dragOverIndex) {
      setDragOverIndex(targetIndex);
    }
  };

  const finishPointerDrag = (e: PointerEvent<HTMLButtonElement>) => {
    if (dragIndex === null) return;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }
    if (dragOverIndex !== null && dragIndex !== dragOverIndex) {
      handleMove(dragIndex, dragOverIndex);
    }
    setDragIndex(null);
    setDragOverIndex(null);
  };

  return (
    <>
      <Modal
        onClose={onClose}
        disableClose={Boolean(unpinTarget)}
        ariaLabelledBy="customize-home-title"
        panelClassName="max-h-[min(100%,40rem)] max-w-lg rounded-2xl border border-stone-800 bg-stone-900 shadow-2xl"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-stone-800 px-5 py-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <SlidersHorizontal className="h-5 w-5 shrink-0 text-amber-400" />
            <div className="min-w-0">
              <h2
                id="customize-home-title"
                className="truncate text-base font-semibold text-stone-100"
              >
                Customize Home
              </h2>
              <p className="text-xs text-stone-400">
                Reorder sections, hide categories, or pin collections.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div
          ref={scrollContainerRef}
          className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4"
        >
          {/* Active Sections List */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-stone-400">
                Home Sections
              </h3>
              <span className="text-[11px] text-stone-500">Drag or use arrows to reorder</span>
            </div>
            <div ref={listRef} className="space-y-1.5">
              {items.map((item, index) => {
                const colId = parseCollectionSectionId(item.id);
                const collection = colId ? collectionMap.get(colId) : null;
                const builtin = !colId ? BUILTIN_META_MAP.get(item.id as never) : null;
                const label = collection ? collection.name : (builtin?.label ?? item.id);
                const subtitle = collection
                  ? `Pinned collection · ${collection.bookCount} ${collection.bookCount === 1 ? 'book' : 'books'}`
                  : builtin?.description;
                const isDragging = dragIndex === index;
                const isDragOver = dragOverIndex === index && dragIndex !== index;

                return (
                  <div
                    key={item.id}
                    className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 transition ${
                      isDragging
                        ? 'border-amber-500/60 bg-stone-800/80 opacity-60'
                        : isDragOver
                          ? 'border-amber-400 bg-amber-500/10'
                          : item.visible
                            ? 'border-stone-800 bg-stone-950/60'
                            : 'border-stone-800/60 bg-stone-950/30 opacity-60'
                    }`}
                  >
                    <button
                      type="button"
                      onPointerDown={(e) => handlePointerDown(e, index)}
                      onPointerMove={handlePointerMove}
                      onPointerUp={finishPointerDrag}
                      onPointerCancel={finishPointerDrag}
                      className="cursor-grab touch-none select-none rounded p-1 -ml-1 text-stone-500 hover:text-stone-300 active:cursor-grabbing"
                      title="Drag to reorder"
                      aria-label={`Drag to reorder ${label}`}
                    >
                      <GripVertical className="h-4 w-4" />
                    </button>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        {colId && <FolderHeart className="h-3.5 w-3.5 shrink-0 text-amber-400" />}
                        <p className="truncate text-sm font-medium text-stone-100">{label}</p>
                      </div>
                      {subtitle && (
                        <p className="truncate text-[11px] text-stone-500">{subtitle}</p>
                      )}
                      {HOME_ALL_LIBRARIES_SECTION_IDS.has(item.id) && (
                        <button
                          type="button"
                          onClick={() => handleToggleAllLibraries(index)}
                          aria-pressed={Boolean(item.allLibraries)}
                          title={
                            ALL_LIBRARIES_TOOLTIPS[item.id] ??
                            'Show items from all libraries instead of only the current library'
                          }
                          className={`mt-1.5 inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition ${
                            item.allLibraries
                              ? 'border-amber-500/50 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
                              : 'border-stone-700/80 bg-stone-900/80 text-stone-400 hover:border-stone-600 hover:text-stone-200'
                          }`}
                        >
                          <Globe className="h-3 w-3 shrink-0" />
                          <span>All libraries</span>
                        </button>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleMove(index, index - 1)}
                        disabled={index === 0}
                        className="rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100 disabled:opacity-30 disabled:hover:bg-transparent"
                        aria-label={`Move ${label} up`}
                        title="Move up"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleMove(index, index + 1)}
                        disabled={index === items.length - 1}
                        className="rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100 disabled:opacity-30 disabled:hover:bg-transparent"
                        aria-label={`Move ${label} down`}
                        title="Move down"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>

                      {colId ? (
                        <button
                          type="button"
                          onClick={() => setUnpinTarget({ id: item.id, label })}
                          className="rounded-lg p-1.5 text-amber-400 transition hover:bg-stone-800 hover:text-red-400"
                          aria-label={`Unpin ${label}`}
                          title="Unpin from Home"
                        >
                          <PinOff className="h-3.5 w-3.5" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleToggleVisible(index)}
                          className={`rounded-lg p-1.5 transition hover:bg-stone-800 ${
                            item.visible
                              ? 'text-stone-300 hover:text-stone-100'
                              : 'text-stone-500 hover:text-stone-300'
                          }`}
                          aria-label={item.visible ? `Hide ${label}` : `Show ${label}`}
                          title={item.visible ? 'Hide section' : 'Show section'}
                        >
                          {item.visible ? (
                            <Eye className="h-3.5 w-3.5" />
                          ) : (
                            <EyeOff className="h-3.5 w-3.5" />
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Pin a Collection */}
          <div>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-stone-400">
              Pin a Collection
            </h3>
            {unpinnedCollections.length === 0 ? (
              <p className="rounded-xl border border-dashed border-stone-800 px-3 py-3 text-center text-xs text-stone-500">
                {collections.length === 0
                  ? 'No collections yet. Create a collection to pin it to Home.'
                  : 'All your collections are already pinned to Home.'}
              </p>
            ) : (
              <div className="space-y-1.5">
                {unpinnedCollections.map((col) => (
                  <div
                    key={col.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-stone-800/80 bg-stone-950/40 px-3 py-2"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-stone-200">{col.name}</p>
                      <p className="text-[11px] text-stone-500">
                        {col.bookCount} {col.bookCount === 1 ? 'book' : 'books'}
                        {col.isShared && col.ownerUsername
                          ? ` · Shared by ${col.ownerUsername}`
                          : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handlePinCollection(col.id)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-xs font-medium text-amber-300 transition hover:bg-amber-500/20"
                    >
                      <Pin className="h-3.5 w-3.5" />
                      Pin
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-t border-stone-800 px-5 py-3.5">
          <button
            type="button"
            onClick={handleReset}
            disabled={isDefault}
            className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-stone-400 transition hover:bg-stone-800 hover:text-stone-200 disabled:opacity-40 disabled:hover:bg-transparent"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset to Default
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-amber-500 px-4 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400"
          >
            Done
          </button>
        </div>
      </Modal>

      {unpinTarget && (
        <ConfirmModal
          title="Unpin Collection from Home?"
          message={
            <>
              Unpin <span className="font-semibold text-stone-100">{unpinTarget.label}</span> from
              Home? Its current position in your Home layout will be lost if you pin it again later.
            </>
          }
          confirmLabel="Unpin"
          tone="warning"
          onConfirm={() => {
            handleUnpinCollection(unpinTarget.id);
            setUnpinTarget(null);
          }}
          onClose={() => setUnpinTarget(null)}
        />
      )}
    </>
  );
}
