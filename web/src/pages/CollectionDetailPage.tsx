import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BookOpen,
  Folders,
  Globe,
  Loader2,
  Pencil,
  Pin,
  PinOff,
  Play,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { formatSmartCondition } from '../components/collections/smart-collection-format';
import { SmartCollectionModal } from '../components/collections/SmartCollectionModal';
import { ConfirmModal } from '../components/ui/ConfirmModal';
import { PageHeader } from '../components/ui/PageHeader';
import {
  arrayMove,
  SortableDragHandle,
  SortableListContext,
  SortableRow,
} from '../components/ui/SortableList';
import { ToolbarDisplaySection } from '../components/ui/ToolbarDisplaySection';
import { ToolbarMenu, ToolbarMenuSection } from '../components/ui/ToolbarMenu';
import { useHeaderBackAction } from '../context/HeaderBackContext';
import { usePageAmbientCover } from '../context/PageAmbientContext';
import { usePlayerShallow } from '../context/PlayerContext';
import { ApiError, api } from '../lib/api';
import { useAppRefresh } from '../lib/app-refresh';
import {
  CARD_SIZE_STEPS,
  readStoredCardSize,
  stepCardSize,
  writeStoredCardSize,
} from '../lib/card-size';
import { buildCoverUrl } from '../lib/cover-url';
import { formatDuration } from '../lib/format';
import { isCollectionPinned, toggleCollectionPin } from '../lib/home-layout';
import { useAppQuery, useAppQueryClient } from '../lib/query-client';
import { queryKeys } from '../lib/query-keys';
import {
  computeGridColumnCount,
  useContainerWidth,
  useWindowVirtualizer,
} from '../lib/useWindowVirtualizer';
import type { CollectionDetail, ShelfBookItem } from '../types/api';

const COLLECTION_VIEW_MODE_KEY = 'abs_collection_detail_view_mode';
const COLLECTION_CARD_SIZE_KEY = 'abs_collection_detail_card_size';

interface CollectionDetailPageProps {
  isAdmin?: boolean;
  onPlayBookId: (bookId: string) => void;
}

export function CollectionDetailPage({ isAdmin = false, onPlayBookId }: CollectionDetailPageProps) {
  const { collectionId } = useParams<{ collectionId: string }>();
  const navigate = useNavigate();
  const queryClient = useAppQueryClient();
  const { homeLayout, updatePreferences } = usePlayerShallow((s) => ({
    homeLayout: s.homeLayout,
    updatePreferences: s.updatePreferences,
  }));

  const collectionQuery = useAppQuery<CollectionDetail>({
    queryKey: queryKeys.collections.detail(collectionId ?? ''),
    queryFn: async () => (await api.getCollection(collectionId!)).collection,
    enabled: Boolean(collectionId),
  });

  const collection = collectionQuery.data ?? null;
  const loading = Boolean(collectionId) && collectionQuery.isLoading && !collection;
  const [actionError, setActionError] = useState<string | null>(null);
  const deletedCollectionIdRef = useRef<string | null>(null);
  useEffect(() => {
    setActionError(null);
  }, [collectionId]);
  useEffect(() => {
    return () => {
      if (deletedCollectionIdRef.current) {
        queryClient.removeQueries({
          queryKey: queryKeys.collections.detail(deletedCollectionIdRef.current),
        });
      }
    };
  }, [queryClient]);
  const error =
    actionError ??
    (collectionQuery.isError && !collection
      ? collectionQuery.error instanceof ApiError
        ? collectionQuery.error.message
        : 'Failed to load collection'
      : null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [editSmartOpen, setEditSmartOpen] = useState(false);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>(() => {
    try {
      return localStorage.getItem(COLLECTION_VIEW_MODE_KEY) === 'grid' ? 'grid' : 'list';
    } catch {
      return 'list';
    }
  });
  const [cardSizePx, setCardSizePx] = useState<number>(() =>
    readStoredCardSize(COLLECTION_CARD_SIZE_KEY)
  );
  const canShrink = cardSizePx > CARD_SIZE_STEPS[0]!;
  const canGrow = cardSizePx < CARD_SIZE_STEPS[CARD_SIZE_STEPS.length - 1]!;

  const handleViewModeChange = (mode: 'grid' | 'list') => {
    setViewMode(mode);
    try {
      localStorage.setItem(COLLECTION_VIEW_MODE_KEY, mode);
    } catch {
      // ignore
    }
  };

  const handleCardSizeChange = (nextSize: number) => {
    setCardSizePx(nextSize);
    writeStoredCardSize(COLLECTION_CARD_SIZE_KEY, nextSize);
  };
  const [deleting, setDeleting] = useState(false);
  const [bookToRemove, setBookToRemove] = useState<ShelfBookItem | null>(null);
  const [removingBook, setRemovingBook] = useState(false);
  const [unpinOpen, setUnpinOpen] = useState(false);
  const [manageMenuOpen, setManageMenuOpen] = useState(false);
  const [activeDragId, setActiveDragId] = useState<string | null>(null);
  const gridContainerRef = useRef<HTMLDivElement | null>(null);
  const listContainerRef = useRef<HTMLDivElement | null>(null);

  const books = collection?.books ?? [];
  const booksOrderSig = useMemo(() => books.map((b) => b.id).join(','), [books]);
  const { width: gridWidth, windowWidth } = useContainerWidth(gridContainerRef);
  const columnCount = useMemo(
    () => computeGridColumnCount(gridWidth, cardSizePx, 16, 640, windowWidth),
    [gridWidth, cardSizePx, windowWidth]
  );
  const effectiveColWidth =
    gridWidth > 0 ? (gridWidth - (columnCount - 1) * 16) / columnCount : cardSizePx;
  const gridRowHeight = Math.round(effectiveColWidth + 72 + 16);
  const gridRowCount = Math.ceil(books.length / columnCount);

  const gridVirtual = useWindowVirtualizer({
    count: viewMode === 'grid' && books.length > 0 ? gridRowCount : 0,
    rowHeight: gridRowHeight,
    containerRef: gridContainerRef,
    overscan: 4,
    resetKey: `${collectionId ?? ''}:${cardSizePx}:${columnCount}:${booksOrderSig}`,
    rowGapPx: 16,
  });

  const listVirtual = useWindowVirtualizer({
    count: viewMode === 'list' && books.length > 0 ? books.length : 0,
    rowHeight: 73,
    containerRef: listContainerRef,
    overscan: activeDragId ? Math.max(8, books.length) : 8,
    resetKey: `${collectionId ?? ''}:${booksOrderSig}`,
    rowGapPx: 0,
  });

  useAppRefresh(async () => {
    setActionError(null);
    await collectionQuery.refetch();
  }, Boolean(collectionId));

  const handleReorder = async (fromIndex: number, toIndex: number) => {
    if (!collection || !collection.canEdit) return;
    if (
      fromIndex === toIndex ||
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= collection.books.length ||
      toIndex >= collection.books.length
    ) {
      return;
    }
    const nextBooks = arrayMove(collection.books, fromIndex, toIndex);
    queryClient.setQueryData<CollectionDetail>(queryKeys.collections.detail(collection.id), {
      ...collection,
      books: nextBooks,
      bookIds: nextBooks.map((b) => b.id),
    });
    try {
      await api.reorderCollectionBooks(
        collection.id,
        nextBooks.map((b) => b.id)
      );
      void queryClient.invalidateQueries({ queryKey: queryKeys.collections.list() });
      void queryClient.invalidateQueries({ queryKey: queryKeys.home.collections() });
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Failed to reorder collection');
      await collectionQuery.refetch();
    }
  };

  const handleMove = (index: number, delta: -1 | 1) => {
    void handleReorder(index, index + delta);
  };

  const handleConfirmRemoveBook = async () => {
    if (!collection || !bookToRemove) return;
    const target = bookToRemove;
    setRemovingBook(true);
    try {
      await api.removeBookFromCollection(collection.id, target.id);
      const nextBooks = collection.books.filter((b) => b.id !== target.id);
      queryClient.setQueryData<CollectionDetail>(queryKeys.collections.detail(collection.id), {
        ...collection,
        books: nextBooks,
        bookIds: nextBooks.map((b) => b.id),
        bookCount: nextBooks.length,
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.collections.list() });
      void queryClient.invalidateQueries({ queryKey: queryKeys.home.collections() });
      setBookToRemove(null);
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Failed to remove book');
      setBookToRemove(null);
      await collectionQuery.refetch();
    } finally {
      setRemovingBook(false);
    }
  };

  const handleDeleteCollection = async () => {
    if (!collection) return;
    setDeleting(true);
    try {
      const deletedId = collection.id;
      await api.deleteCollection(deletedId);
      deletedCollectionIdRef.current = deletedId;
      void queryClient.invalidateQueries({ queryKey: queryKeys.collections.list() });
      void queryClient.invalidateQueries({ queryKey: queryKeys.home.collections() });
      void navigate('/collections');
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Failed to delete collection');
      setDeleteOpen(false);
    } finally {
      setDeleting(false);
    }
  };

  const ambientCover = useMemo(() => {
    const firstWithCover = collection?.books.find((b) => Boolean(b.coverUrl)) ?? null;
    if (!firstWithCover?.coverUrl) return { src: null, palette: null };
    return {
      src: buildCoverUrl(firstWithCover.coverUrl, { size: 'thumb' }),
      palette: firstWithCover.coverPalette ?? null,
    };
  }, [collection?.books]);
  usePageAmbientCover(ambientCover.src, ambientCover.palette);
  useHeaderBackAction({ to: '/collections', label: 'Back to Collections' });

  if (loading) {
    return (
      <div className="flex h-48 items-center justify-center">
        <Loader2 className="h-7 w-7 animate-spin text-amber-400" />
      </div>
    );
  }

  if (!collection) {
    return (
      <div className="space-y-4">
        <Link
          to="/collections"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-stone-400 hover:text-stone-200"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Collections
        </Link>
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-300">
          {error ?? 'Collection not found.'}
        </div>
      </div>
    );
  }

  const pinned = isCollectionPinned(homeLayout, collection.id);
  const canManuallyEditBooks = collection.canEdit && !collection.isSmart;
  const bookCountLabel = `${collection.books.length} ${collection.books.length === 1 ? 'book' : 'books'}`;

  return (
    <div className="space-y-5 pb-8">
      <PageHeader
        singleRow
        left={
          <>
            <h1 className="truncate text-lg font-bold text-stone-100">{collection.name}</h1>
            {collection.isSmart && (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-300">
                <Sparkles className="h-3 w-3" />
                Smart
              </span>
            )}
            {collection.isShared && (
              <span className="theme-accent-2-pill inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium">
                <Globe className="h-3 w-3" />
                Shared
              </span>
            )}
            <span className="hidden shrink-0 text-xs font-medium text-stone-400 sm:inline">
              {bookCountLabel}
            </span>
          </>
        }
        controls={
          <div className="flex items-center gap-2">
            {collection.isSmart && collection.canEdit && (
              <button
                type="button"
                onClick={() => setEditSmartOpen(true)}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 text-xs font-semibold text-amber-300 transition hover:bg-amber-500/20"
              >
                <Pencil className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Edit Rules</span>
              </button>
            )}
            <ToolbarMenu
              open={manageMenuOpen}
              onOpenChange={setManageMenuOpen}
              ariaLabel="Manage collection"
              title="Manage & View Options"
            >
              {collection.books.length > 0 && (
                <ToolbarDisplaySection
                  viewMode={viewMode}
                  onViewModeChange={handleViewModeChange}
                  cardSizePx={cardSizePx}
                  canShrink={canShrink}
                  canGrow={canGrow}
                  onShrink={() => handleCardSizeChange(stepCardSize(cardSizePx, -1))}
                  onGrow={() => handleCardSizeChange(stepCardSize(cardSizePx, 1))}
                  itemLabel="book"
                />
              )}
              <ToolbarMenuSection label="Home" first={collection.books.length === 0} />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setManageMenuOpen(false);
                  if (pinned) {
                    setUnpinOpen(true);
                  } else {
                    updatePreferences({
                      homeLayout: toggleCollectionPin(homeLayout, collection.id),
                    });
                  }
                }}
                className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none"
              >
                <span
                  aria-hidden="true"
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ring-1 ${
                    pinned
                      ? 'bg-amber-500/15 text-amber-400 ring-amber-500/25'
                      : 'bg-stone-800/80 text-stone-300 ring-stone-700/80'
                  }`}
                >
                  {pinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200">
                    {pinned ? 'Unpin from Home' : 'Pin to Home'}
                  </span>
                  <span className="block truncate text-[11px] text-stone-400">
                    {pinned
                      ? 'Remove this shelf from your Home page'
                      : 'Show this collection on your Home page'}
                  </span>
                </span>
              </button>

              {collection.canEdit && (
                <>
                  <ToolbarMenuSection label="Danger Zone" danger />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setManageMenuOpen(false);
                      setDeleteOpen(true);
                    }}
                    className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-rose-500/10 focus:bg-rose-500/10 focus:outline-none"
                  >
                    <span
                      aria-hidden="true"
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-rose-500/15 text-rose-400 ring-1 ring-rose-500/25"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-medium text-rose-300 transition group-hover:text-rose-200">
                        Delete Collection
                      </span>
                      <span className="block truncate text-[11px] text-stone-400">
                        Remove this collection without deleting books
                      </span>
                    </span>
                  </button>
                </>
              )}
            </ToolbarMenu>
          </div>
        }
      />

      {collection.isSmart && collection.smartRules && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-stone-500">
            Auto-updates ({collection.smartRules.match === 'any' ? 'Match ANY' : 'Match ALL'}):
          </span>
          {collection.smartRules.conditions.map((cond, idx) => (
            <span
              key={idx}
              className="inline-flex items-center rounded-full border border-amber-500/25 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-medium text-amber-200"
            >
              {formatSmartCondition(cond)}
            </span>
          ))}
          {collection.smartRules.seriesMode === 'next_in_series' && (
            <span className="inline-flex items-center rounded-full border border-stone-700 bg-stone-800/80 px-2.5 py-0.5 text-[11px] font-medium text-stone-300">
              Next in series
            </span>
          )}
          {collection.smartRules.limit && (
            <span className="inline-flex items-center rounded-full border border-stone-700 bg-stone-800/80 px-2.5 py-0.5 text-[11px] font-medium text-stone-300">
              Top {collection.smartRules.limit}
            </span>
          )}
        </div>
      )}

      {collection.description && (
        <p className="max-w-2xl text-xs text-stone-400">{collection.description}</p>
      )}

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs text-rose-300">
          {error}
        </div>
      )}

      {collection.books.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-stone-800 bg-stone-900/30 px-6 py-14 text-center">
          {collection.isSmart ? (
            <>
              <Sparkles className="mx-auto mb-2.5 h-8 w-8 text-amber-500/60" />
              <p className="text-sm font-medium text-stone-300">
                No books currently match these rules
              </p>
              <p className="mt-1 text-xs text-stone-500">
                Books will appear here automatically as your library or listening progress changes.
              </p>
              {collection.canEdit && (
                <button
                  type="button"
                  onClick={() => setEditSmartOpen(true)}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-1.5 text-xs font-semibold text-amber-300 hover:bg-amber-500/20"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  Adjust Rules
                </button>
              )}
            </>
          ) : (
            <>
              <Folders className="mx-auto mb-2.5 h-8 w-8 text-stone-600" />
              <p className="text-sm font-medium text-stone-300">This collection is empty</p>
              <p className="mt-1 text-xs text-stone-500">
                Open any book and click &ldquo;Collection&rdquo; to add it here.
              </p>
            </>
          )}
        </div>
      ) : viewMode === 'grid' ? (
        <div ref={gridContainerRef}>
          {gridVirtual.topPadding > 0 && (
            <div aria-hidden="true" style={{ height: gridVirtual.topPadding }} />
          )}
          {Array.from(
            {
              length: Math.max(0, gridVirtual.endIndex - gridVirtual.startIndex + 1),
            },
            (_, offset) => {
              const rowIdx = gridVirtual.startIndex + offset;
              const startIdx = rowIdx * columnCount;
              const rowBooks = collection.books.slice(startIdx, startIdx + columnCount);
              return (
                <div
                  key={rowIdx}
                  className="mb-4 grid gap-4 last:mb-0"
                  style={{
                    gridTemplateColumns: `repeat(${columnCount}, minmax(0, 1fr))`,
                  }}
                >
                  {rowBooks.map((book, colOffset) => {
                    const idx = startIdx + colOffset;
                    return (
                      <div
                        key={book.id}
                        onClick={() => navigate(`/books/${book.id}`)}
                        className="group flex cursor-pointer flex-col overflow-hidden rounded-2xl border border-stone-800/80 bg-stone-900/50 transition hover:border-amber-500/40"
                      >
                        <div className="relative aspect-square w-full overflow-hidden bg-stone-950">
                          {book.coverUrl ? (
                            <img
                              src={book.coverUrl}
                              alt={book.title}
                              className="h-full w-full object-cover"
                              loading={idx < 4 ? 'eager' : 'lazy'}
                              fetchPriority={idx === 0 ? 'high' : undefined}
                              decoding="async"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center text-stone-600">
                              <Folders className="h-8 w-8" />
                            </div>
                          )}
                          <span className="absolute left-2 top-2 rounded-full bg-stone-950/80 px-2 py-0.5 font-mono text-[11px] font-semibold text-stone-200 ring-1 ring-stone-700/70">
                            #{idx + 1}
                          </span>
                        </div>
                        <div className="flex min-w-0 flex-1 flex-col gap-1 p-3">
                          <Link
                            to={`/books/${book.id}`}
                            onClick={(e) => e.stopPropagation()}
                            className="truncate text-sm font-semibold text-stone-100 hover:text-amber-300"
                          >
                            {book.title}
                          </Link>
                          <p className="truncate text-xs text-stone-400">
                            {book.author ?? 'Unknown Author'}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            }
          )}
          {gridVirtual.bottomPadding > 0 && (
            <div aria-hidden="true" style={{ height: gridVirtual.bottomPadding }} />
          )}
        </div>
      ) : (
        <SortableListContext
          items={collection.books.map((b) => b.id)}
          disabled={!canManuallyEditBooks || collection.books.length <= 1}
          onReorder={(fromIndex, toIndex) => void handleReorder(fromIndex, toIndex)}
          onDragActiveChange={(_active, id) => setActiveDragId(id)}
          renderDragOverlay={(activeId) => {
            const draggedIdx = collection.books.findIndex((b) => b.id === activeId);
            const dragged = draggedIdx >= 0 ? collection.books[draggedIdx] : null;
            if (!dragged) return null;
            return (
              <div className="flex items-center gap-3 rounded-xl border border-amber-500/60 bg-stone-900/95 px-4 py-3 theme-popover-shadow backdrop-blur">
                <span className="w-5 shrink-0 text-center font-mono text-xs text-amber-300">
                  {draggedIdx + 1}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-stone-100">{dragged.title}</p>
                  <p className="truncate text-xs text-stone-400">
                    {dragged.author ?? 'Unknown Author'}
                  </p>
                </div>
              </div>
            );
          }}
        >
          <div
            ref={listContainerRef}
            className="overflow-hidden rounded-2xl border border-stone-800/90 bg-stone-900/50"
          >
            {listVirtual.topPadding > 0 && (
              <div aria-hidden="true" style={{ height: listVirtual.topPadding }} />
            )}
            {Array.from(
              {
                length: Math.max(0, listVirtual.endIndex - listVirtual.startIndex + 1),
              },
              (_, offset) => {
                const idx = listVirtual.startIndex + offset;
                const book = collection.books[idx];
                if (!book) return null;
                const canDrag = canManuallyEditBooks && collection.books.length > 1;
                return (
                  <SortableRow key={book.id} id={book.id} disabled={!canDrag}>
                    {(sortable) => (
                      <div
                        ref={sortable.setNodeRef}
                        style={sortable.style}
                        className={`flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-stone-800/40 ${
                          idx > 0 ? 'border-t border-stone-800/80' : ''
                        } ${
                          sortable.isDragging
                            ? 'bg-stone-900/40 opacity-25 ring-1 ring-amber-500/40'
                            : ''
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          {canDrag && (
                            <SortableDragHandle
                              label={`Drag to reorder ${book.title}`}
                              activatorRef={sortable.setActivatorNodeRef}
                              handleProps={sortable.handleProps}
                              className="-ml-1"
                            />
                          )}
                          <span className="w-5 shrink-0 text-center font-mono text-xs text-stone-500">
                            {idx + 1}
                          </span>
                          <Link
                            to={`/books/${book.id}`}
                            className="h-12 w-12 shrink-0 overflow-hidden rounded-lg bg-stone-950"
                          >
                            {book.coverUrl ? (
                              <img
                                src={book.coverUrl}
                                alt={book.title}
                                className="h-full w-full object-cover"
                                loading={idx < 4 ? 'eager' : 'lazy'}
                                fetchPriority={idx === 0 ? 'high' : undefined}
                                decoding="async"
                              />
                            ) : (
                              <div className="flex h-full w-full items-center justify-center text-stone-600">
                                <Folders className="h-5 w-5" />
                              </div>
                            )}
                          </Link>
                          <div className="min-w-0">
                            <Link
                              to={`/books/${book.id}`}
                              className="block truncate text-sm font-semibold text-stone-100 hover:text-amber-300"
                            >
                              {book.title}
                            </Link>
                            <p className="truncate text-xs text-stone-400">
                              {book.author ?? 'Unknown Author'}
                              {book.durationSec > 0 ? ` • ${formatDuration(book.durationSec)}` : ''}
                            </p>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          {book.trackCount > 0 ? (
                            <button
                              type="button"
                              onClick={() => onPlayBookId(book.id)}
                              aria-label={`Play ${book.title}`}
                              title="Play"
                              className="rounded-lg p-1.5 text-amber-400 transition hover:bg-amber-500/15"
                            >
                              <Play className="h-4 w-4 fill-current" />
                            </button>
                          ) : (
                            <Link
                              to={`/books/${book.id}/read`}
                              aria-label={`Read ${book.title}`}
                              title="Read"
                              className="rounded-lg p-1.5 text-amber-400 transition hover:bg-amber-500/15"
                            >
                              <BookOpen className="h-4 w-4" />
                            </Link>
                          )}
                          {canManuallyEditBooks && (
                            <>
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => handleMove(idx, -1)}
                                aria-label={`Move ${book.title} up`}
                                title="Move up"
                                className="rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100 disabled:opacity-30"
                              >
                                <ArrowUp className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === collection.books.length - 1}
                                onClick={() => handleMove(idx, 1)}
                                aria-label={`Move ${book.title} down`}
                                title="Move down"
                                className="rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100 disabled:opacity-30"
                              >
                                <ArrowDown className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setBookToRemove(book)}
                                title="Remove from collection"
                                aria-label={`Remove ${book.title} from collection`}
                                className="rounded-lg p-1.5 text-stone-400 transition hover:bg-red-500/10 hover:text-red-300"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    )}
                  </SortableRow>
                );
              }
            )}
            {listVirtual.bottomPadding > 0 && (
              <div aria-hidden="true" style={{ height: listVirtual.bottomPadding }} />
            )}
          </div>
        </SortableListContext>
      )}

      {editSmartOpen && collection.isSmart && (
        <SmartCollectionModal
          isAdmin={isAdmin}
          editing={collection}
          onClose={() => setEditSmartOpen(false)}
        />
      )}

      {bookToRemove && (
        <ConfirmModal
          title="Remove Book from Collection?"
          message={
            <>
              Remove <span className="font-semibold text-stone-100">{bookToRemove.title}</span> from{' '}
              <span className="font-semibold text-stone-100">{collection.name}</span>? The audiobook
              will remain in your library.
            </>
          }
          confirmLabel="Remove"
          confirmingLabel="Removing…"
          tone="danger"
          busy={removingBook}
          onConfirm={handleConfirmRemoveBook}
          onClose={() => setBookToRemove(null)}
        />
      )}

      {deleteOpen && (
        <ConfirmModal
          title="Delete Collection?"
          message={
            <>
              Delete <span className="font-semibold text-stone-100">{collection.name}</span>? Your
              audiobooks will not be affected.
            </>
          }
          confirmLabel="Delete"
          confirmingLabel="Deleting…"
          tone="danger"
          busy={deleting}
          onConfirm={handleDeleteCollection}
          onClose={() => setDeleteOpen(false)}
        />
      )}

      {unpinOpen && (
        <ConfirmModal
          title="Unpin Collection from Home?"
          message={
            <>
              Unpin <span className="font-semibold text-stone-100">{collection.name}</span> from
              Home? Its current position in your Home layout will be lost if you pin it again later.
            </>
          }
          confirmLabel="Unpin"
          tone="warning"
          onConfirm={() => {
            updatePreferences({
              homeLayout: toggleCollectionPin(homeLayout, collection.id),
            });
            setUnpinOpen(false);
          }}
          onClose={() => setUnpinOpen(false)}
        />
      )}
    </div>
  );
}
