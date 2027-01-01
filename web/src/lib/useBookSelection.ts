import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { BookSummary } from '../types/api';
import { getSelectionProgressState } from './progress';

export interface BookSelectionProps {
  selectedIds: Set<string>;
  selectionMode: boolean;
  onToggleSelect: (book: BookSummary, orderedBooks: BookSummary[], shiftKey: boolean) => void;
  onToggleSelectionMode?: () => void;
  onVisibleBooksChange: (books: BookSummary[]) => void;
}

export interface UseBookSelectionOptions {
  books: BookSummary[];
  pathname: string;
  activeLibraryId: string | null;
  hasBlockingModalOpen: boolean;
}

export function useBookSelection({
  books,
  pathname,
  activeLibraryId,
  hasBlockingModalOpen,
}: UseBookSelectionOptions) {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [selectionModeActive, setSelectionModeActive] = useState(false);
  const lastSelectedIdRef = useRef<string | null>(null);
  const [detailVisibleBooks, setDetailVisibleBooks] = useState<BookSummary[]>([]);
  const detailVisibleBooksRef = useRef<BookSummary[]>([]);

  const selectionMode = selectionModeActive || selectedIds.size > 0;
  const selectionModeRef = useRef(selectionMode);
  selectionModeRef.current = selectionMode;

  const handleVisibleBooksChange = useCallback((nextBooks: BookSummary[]) => {
    detailVisibleBooksRef.current = nextBooks;
    if (selectionModeRef.current) {
      setDetailVisibleBooks(nextBooks);
    }
  }, []);

  useEffect(() => {
    if (selectionMode) {
      setDetailVisibleBooks(detailVisibleBooksRef.current);
    } else {
      setDetailVisibleBooks((prev) => (prev.length === 0 ? prev : []));
    }
  }, [selectionMode]);

  // Clear selection when navigating across views or switching libraries
  useEffect(() => {
    setSelectedIds((prev) => (prev.size === 0 ? prev : new Set()));
    setSelectionModeActive(false);
    lastSelectedIdRef.current = null;
  }, [pathname, activeLibraryId]);

  // Esc exits selection mode when no modal is open
  useEffect(() => {
    if (!selectionMode || hasBlockingModalOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedIds(new Set());
        setSelectionModeActive(false);
        lastSelectedIdRef.current = null;
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [selectionMode, hasBlockingModalOpen]);

  const clearSelection = useCallback(() => {
    setSelectedIds(new Set());
    setSelectionModeActive(false);
    lastSelectedIdRef.current = null;
  }, []);

  const handleToggleSelectionMode = useCallback(() => {
    if (selectionMode) {
      clearSelection();
    } else {
      setSelectionModeActive(true);
    }
  }, [clearSelection, selectionMode]);

  const handleToggleSelectBooks = useCallback((groupBooks: BookSummary[]) => {
    if (groupBooks.length === 0) return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      const allSelected = groupBooks.every((b) => prev.has(b.id));
      for (const b of groupBooks) {
        if (allSelected) next.delete(b.id);
        else next.add(b.id);
      }
      return next;
    });
    lastSelectedIdRef.current = groupBooks[groupBooks.length - 1]!.id;
  }, []);

  const handleToggleSelect = useCallback(
    (book: BookSummary, orderedBooks: BookSummary[], shiftKey: boolean) => {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        if (shiftKey && lastSelectedIdRef.current) {
          const anchorIdx = orderedBooks.findIndex((b) => b.id === lastSelectedIdRef.current);
          const targetIdx = orderedBooks.findIndex((b) => b.id === book.id);
          if (anchorIdx !== -1 && targetIdx !== -1) {
            const [start, end] =
              anchorIdx < targetIdx ? [anchorIdx, targetIdx] : [targetIdx, anchorIdx];
            const shouldSelect = !prev.has(book.id);
            for (let i = start; i <= end; i++) {
              const id = orderedBooks[i]!.id;
              if (shouldSelect) next.add(id);
              else next.delete(id);
            }
            return next;
          }
        }
        if (next.has(book.id)) {
          next.delete(book.id);
        } else {
          next.add(book.id);
        }
        return next;
      });
      lastSelectedIdRef.current = book.id;
    },
    []
  );

  const currentVisibleBooks = detailVisibleBooks;

  const handleSelectAllVisible = useCallback(() => {
    setSelectedIds(new Set(currentVisibleBooks.map((b) => b.id)));
  }, [currentVisibleBooks]);

  const booksById = useMemo(() => {
    const map = new Map<string, BookSummary>();
    for (const b of books) map.set(b.id, b);
    for (const b of detailVisibleBooks) map.set(b.id, b);
    return map;
  }, [books, detailVisibleBooks]);

  // Prune ghost selectedIds when books are removed or scope narrows (e.g. toggling All Libraries off)
  useEffect(() => {
    if (selectedIds.size === 0 || booksById.size === 0) return;
    let hasGhost = false;
    for (const id of selectedIds) {
      if (!booksById.has(id)) {
        hasGhost = true;
        break;
      }
    }
    if (!hasGhost) return;
    setSelectedIds((prev) => {
      const next = new Set<string>();
      for (const id of prev) {
        if (booksById.has(id)) next.add(id);
      }
      if (next.size === 0) {
        setSelectionModeActive(false);
        lastSelectedIdRef.current = null;
      }
      return next;
    });
  }, [booksById, selectedIds]);

  const lookupBookSummary = useCallback((id: string) => booksById.get(id) ?? null, [booksById]);

  const selectedBooks = useMemo(() => {
    if (selectedIds.size === 0) return [];
    const out: BookSummary[] = [];
    for (const id of selectedIds) {
      const b = booksById.get(id);
      if (b) out.push(b);
    }
    return out;
  }, [booksById, selectedIds]);

  const allVisibleSelected =
    currentVisibleBooks.length > 0 && currentVisibleBooks.every((b) => selectedIds.has(b.id));

  const selectionProgress = useMemo(
    () => getSelectionProgressState(selectedBooks),
    [selectedBooks]
  );

  const bookSelection: BookSelectionProps = useMemo(
    () => ({
      selectedIds,
      selectionMode,
      onToggleSelect: handleToggleSelect,
      onToggleSelectionMode: handleToggleSelectionMode,
      onVisibleBooksChange: handleVisibleBooksChange,
    }),
    [
      handleToggleSelect,
      handleToggleSelectionMode,
      handleVisibleBooksChange,
      selectedIds,
      selectionMode,
    ]
  );

  return {
    selectedIds,
    selectionMode,
    currentVisibleBooks,
    clearSelection,
    handleToggleSelectionMode,
    handleToggleSelectBooks,
    handleToggleSelect,
    handleSelectAllVisible,
    handleVisibleBooksChange,
    lookupBookSummary,
    selectedBooks,
    allVisibleSelected,
    selectionProgress,
    bookSelection,
  };
}
