import { Check, Globe, LibraryBig, Loader2, Plus, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, api } from '../../lib/api';
import { useModalBackHandler } from '../../lib/useModalBackHandler';
import type { CollectionSummary } from '../../types/api';
import { ClearableInput } from '../ui/ClearableInput';

export interface AddToCollectionModalProps {
  isOpen: boolean;
  bookIds: string[];
  bookLabel?: string;
  isAdmin?: boolean;
  onClose: () => void;
  onChanged?: () => void;
}

export function AddToCollectionModal({
  isOpen,
  bookIds,
  bookLabel,
  isAdmin = false,
  onClose,
  onChanged,
}: AddToCollectionModalProps) {
  const [collections, setCollections] = useState<CollectionSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [newShared, setNewShared] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isBusy = creating || busyId !== null;
  useModalBackHandler(onClose, { enabled: isOpen, canClose: () => !isBusy });

  const loadCollections = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getCollections();
      setCollections(res.items.filter((c) => c.canEdit));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load collections');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setNewName('');
    setNewShared(false);
    void loadCollections();
  }, [isOpen, loadCollections]);

  if (!isOpen) return null;

  const isSingleBook = bookIds.length === 1;
  const singleBookId = isSingleBook ? bookIds[0]! : null;

  const handleToggle = async (col: CollectionSummary) => {
    if (busyId) return;
    setBusyId(col.id);
    setError(null);
    try {
      const hasAll = bookIds.every((id) => col.bookIds.includes(id));
      if (isSingleBook && singleBookId && hasAll) {
        await api.removeBookFromCollection(col.id, singleBookId);
        setCollections((prev) =>
          prev.map((c) =>
            c.id === col.id
              ? {
                  ...c,
                  bookIds: c.bookIds.filter((id) => id !== singleBookId),
                  bookCount: Math.max(0, c.bookCount - 1),
                }
              : c
          )
        );
      } else {
        await api.addBooksToCollection(col.id, bookIds);
        setCollections((prev) =>
          prev.map((c) => {
            if (c.id !== col.id) return c;
            const merged = Array.from(new Set([...c.bookIds, ...bookIds]));
            return { ...c, bookIds: merged, bookCount: merged.length };
          })
        );
      }
      onChanged?.();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update collection');
    } finally {
      setBusyId(null);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed || creating) return;
    setCreating(true);
    setError(null);
    try {
      const { collection } = await api.createCollection({
        name: trimmed,
        isShared: isAdmin ? newShared : false,
      });
      if (bookIds.length > 0) {
        await api.addBooksToCollection(collection.id, bookIds);
      }
      setNewName('');
      setNewShared(false);
      await loadCollections();
      onChanged?.();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to create collection');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onClick={() => {
        if (!isBusy) onClose();
      }}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-stone-800 bg-stone-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-stone-800 px-5 py-4">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-base font-semibold text-stone-100">
              <LibraryBig className="h-4 w-4 text-amber-400" />
              Add to Collection
            </h2>
            {bookLabel && <p className="mt-0.5 truncate text-xs text-stone-400">{bookLabel}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            aria-label="Close"
            className="rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-200 disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          {error && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}

          {loading ? (
            <div className="flex h-24 items-center justify-center">
              <Loader2 className="h-5 w-5 animate-spin text-amber-400" />
            </div>
          ) : collections.length === 0 ? (
            <p className="rounded-xl border border-dashed border-stone-800 px-4 py-6 text-center text-xs text-stone-400">
              No collections yet. Create your first shelf below.
            </p>
          ) : (
            <div className="max-h-60 space-y-1.5 overflow-y-auto pr-1">
              {collections.map((col) => {
                const hasAll =
                  bookIds.length > 0 && bookIds.every((id) => col.bookIds.includes(id));
                const busy = busyId === col.id;
                return (
                  <button
                    key={col.id}
                    type="button"
                    disabled={busy}
                    onClick={() => void handleToggle(col)}
                    className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition ${
                      hasAll
                        ? 'border-amber-500/50 bg-amber-500/10 text-amber-100'
                        : 'border-stone-800 bg-stone-950/60 text-stone-200 hover:border-stone-700 hover:bg-stone-800/60'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-sm font-medium">{col.name}</span>
                        {col.isShared && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-medium text-sky-300">
                            <Globe className="h-2.5 w-2.5" />
                            Shared
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-stone-400">
                        {col.bookCount} {col.bookCount === 1 ? 'book' : 'books'}
                      </p>
                    </div>
                    <div className="shrink-0">
                      {busy ? (
                        <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
                      ) : hasAll ? (
                        <Check className="h-4 w-4 text-amber-400" />
                      ) : (
                        <Plus className="h-4 w-4 text-stone-500" />
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          <form onSubmit={handleCreate} className="space-y-2.5 border-t border-stone-800 pt-4">
            <label
              htmlFor="new-collection-inline"
              className="block text-xs font-medium text-stone-300"
            >
              Create new collection
            </label>
            <div className="flex gap-2">
              <ClearableInput
                id="new-collection-inline"
                name="collectionName"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                onClear={() => setNewName('')}
                placeholder="e.g. Want to Read, Road Trip…"
                maxLength={120}
                className="w-full rounded-xl border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 placeholder:text-stone-500 focus:border-amber-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={!newName.trim() || creating}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-50"
              >
                {creating ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Plus className="h-3.5 w-3.5" />
                )}
                Create
              </button>
            </div>
            {isAdmin && (
              <label
                htmlFor="new-collection-inline-shared"
                className="flex cursor-pointer items-center gap-2 text-xs text-stone-400"
              >
                <input
                  id="new-collection-inline-shared"
                  name="isShared"
                  type="checkbox"
                  checked={newShared}
                  onChange={(e) => setNewShared(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-stone-600 bg-stone-900 text-amber-500 focus:ring-amber-500"
                />
                Share with all users
              </label>
            )}
          </form>
        </div>
      </div>
    </div>
  );
}
