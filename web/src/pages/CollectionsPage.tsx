import {
  Folders,
  Globe,
  Loader2,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { formatSmartRulesSummary } from '../components/collections/smart-collection-format';
import { SmartCollectionModal } from '../components/collections/SmartCollectionModal';
import { ClearableInput } from '../components/ui/ClearableInput';
import { ConfirmModal } from '../components/ui/ConfirmModal';
import { Modal } from '../components/ui/Modal';
import { PageHeader } from '../components/ui/PageHeader';
import { usePlayerShallow } from '../context/PlayerContext';
import { ApiError, api } from '../lib/api';
import { useAppRefresh } from '../lib/app-refresh';
import { isCollectionPinned, toggleCollectionPin } from '../lib/home-layout';
import { useAppQuery, useAppQueryClient } from '../lib/query-client';
import { queryKeys } from '../lib/query-keys';
import type { CollectionSummary } from '../types/api';

interface CollectionsPageProps {
  isAdmin: boolean;
}

export function CollectionsPage({ isAdmin }: CollectionsPageProps) {
  const { t } = useTranslation('collections');
  const queryClient = useAppQueryClient();
  const { homeLayout, updatePreferences } = usePlayerShallow((s) => ({
    homeLayout: s.homeLayout,
    updatePreferences: s.updatePreferences,
  }));
  const [actionError, setActionError] = useState<string | null>(null);

  const collectionsQuery = useAppQuery({
    queryKey: queryKeys.collections.list(),
    queryFn: async () => (await api.getCollections()).items,
  });

  const collections = collectionsQuery.data ?? [];
  const loading = collectionsQuery.isLoading && !collectionsQuery.data;
  const error =
    actionError ??
    (collectionsQuery.isError
      ? collectionsQuery.error instanceof ApiError
        ? collectionsQuery.error.message
        : 'Failed to load collections'
      : null);

  const [modalOpen, setModalOpen] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [editing, setEditing] = useState<CollectionSummary | null>(null);
  const [smartModalOpen, setSmartModalOpen] = useState(false);
  const [editingSmart, setEditingSmart] = useState<CollectionSummary | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [isShared, setIsShared] = useState(false);
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<CollectionSummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [unpinTarget, setUnpinTarget] = useState<CollectionSummary | null>(null);

  useAppRefresh(async () => {
    setActionError(null);
    await collectionsQuery.refetch();
  });

  const openCreateModal = () => {
    setEditing(null);
    setName('');
    setDescription('');
    setIsShared(false);
    setModalError(null);
    setModalOpen(true);
  };

  const openEditModal = (col: CollectionSummary) => {
    if (col.isSmart) {
      setEditingSmart(col);
      setSmartModalOpen(true);
      return;
    }
    setEditing(col);
    setName(col.name);
    setDescription(col.description ?? '');
    setIsShared(col.isShared);
    setModalError(null);
    setModalOpen(true);
  };

  const openCreateSmartModal = () => {
    setEditingSmart(null);
    setSmartModalOpen(true);
  };

  const isEditUnchanged =
    editing !== null &&
    name.trim() === editing.name.trim() &&
    (description.trim() || null) === (editing.description?.trim() || null) &&
    (!isAdmin || isShared === editing.isShared);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || saving || isEditUnchanged) return;
    setSaving(true);
    setModalError(null);
    try {
      if (editing) {
        await api.updateCollection(editing.id, {
          name: trimmed,
          description: description.trim() || null,
          ...(isAdmin ? { isShared } : {}),
        });
      } else {
        await api.createCollection({
          name: trimmed,
          description: description.trim() || null,
          isShared: isAdmin ? isShared : false,
        });
      }
      setModalOpen(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.collections.all }),
        queryClient.invalidateQueries({ queryKey: queryKeys.home.collections() }),
      ]);
    } catch (err) {
      setModalError(err instanceof ApiError ? err.message : 'Failed to save collection');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setActionError(null);
    try {
      await api.deleteCollection(deleteTarget.id);
      setDeleteTarget(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.collections.all }),
        queryClient.invalidateQueries({ queryKey: queryKeys.home.collections() }),
      ]);
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Failed to delete collection');
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6 pb-8">
      <PageHeader
        singleRow
        left={
          <h1 className="truncate text-lg font-bold text-stone-100">{t('collections.title')}</h1>
        }
        controls={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={openCreateSmartModal}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 text-xs font-semibold text-amber-300 transition hover:border-amber-500/70 hover:bg-amber-500/20"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Smart Collection</span>
              <span className="sm:hidden">Smart</span>
            </button>
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-amber-500 px-3 text-xs font-semibold text-stone-950 transition hover:bg-amber-400"
            >
              <Plus className="h-3.5 w-3.5" />
              {t('collections.create')}
            </button>
          </div>
        }
      />

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
          {error}
        </div>
      )}

      {loading ? (
        <div className="flex h-48 items-center justify-center">
          <Loader2 className="h-7 w-7 animate-spin text-amber-400" />
        </div>
      ) : collections.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-stone-800 bg-stone-900/30 px-6 py-16 text-center">
          <Folders className="mb-3 h-10 w-10 text-stone-600" />
          <h2 className="text-base font-semibold text-stone-200">No collections yet</h2>
          <p className="mt-1 max-w-md text-xs text-stone-400">
            Create shelves like &ldquo;Want to Read&rdquo;, &ldquo;Favorites&rdquo;, or &ldquo;Road
            Trip&rdquo; to group audiobooks across your libraries.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={openCreateSmartModal}
              className="inline-flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-xs font-semibold text-amber-300 transition hover:bg-amber-500/20"
            >
              <Sparkles className="h-4 w-4" />
              Create Smart Collection
            </button>
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400"
            >
              <Plus className="h-4 w-4" />
              Create Your First Collection
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {collections.map((col, colIdx) => (
            <div
              key={col.id}
              className="group relative flex flex-col overflow-hidden rounded-2xl border border-stone-800/90 bg-stone-900/50 transition hover:border-stone-700 hover:bg-stone-900/80"
            >
              <Link to={`/collections/${col.id}`} className="block">
                <div className="aspect-[16/10] w-full overflow-hidden bg-stone-950">
                  {col.previewCoverUrls.length === 0 ? (
                    <div className="flex h-full w-full items-center justify-center">
                      <Folders className="h-10 w-10 text-stone-700" />
                    </div>
                  ) : col.previewCoverUrls.length === 1 ? (
                    <img
                      src={col.previewCoverUrls[0]}
                      alt={col.name}
                      className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                      loading={colIdx < 4 ? 'eager' : 'lazy'}
                      fetchPriority={colIdx === 0 ? 'high' : undefined}
                      decoding="async"
                    />
                  ) : (
                    <div className="grid h-full w-full grid-cols-2 grid-rows-2 gap-0.5 bg-stone-900">
                      {[0, 1, 2, 3].map((idx) =>
                        col.previewCoverUrls[idx] ? (
                          <img
                            key={idx}
                            src={col.previewCoverUrls[idx]}
                            alt=""
                            className="h-full w-full object-cover"
                            loading={colIdx < 4 ? 'eager' : 'lazy'}
                            fetchPriority={colIdx === 0 && idx === 0 ? 'high' : undefined}
                            decoding="async"
                          />
                        ) : (
                          <div key={idx} className="bg-stone-950" />
                        )
                      )}
                    </div>
                  )}
                </div>

                <div className="p-4">
                  <div className="flex items-center gap-1.5">
                    <h2 className="truncate text-sm font-semibold text-stone-100">{col.name}</h2>
                    {col.isSmart && (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                        <Sparkles className="h-2.5 w-2.5" />
                        Smart
                      </span>
                    )}
                    {col.isShared && (
                      <span className="theme-accent-2-pill inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium">
                        <Globe className="h-2.5 w-2.5" />
                        Shared
                      </span>
                    )}
                  </div>
                  {col.isSmart && col.smartRules && (
                    <p className="mt-1 line-clamp-1 text-[11px] text-amber-300/80">
                      {formatSmartRulesSummary(col.smartRules)}
                    </p>
                  )}
                  {col.description && (
                    <p className="mt-1 line-clamp-2 text-xs text-stone-400">{col.description}</p>
                  )}
                  <p className="mt-2 text-[11px] font-medium text-stone-400">
                    {col.bookCount} {col.bookCount === 1 ? 'book' : 'books'}
                    {col.isShared && col.ownerUsername ? ` • by ${col.ownerUsername}` : ''}
                  </p>
                </div>
              </Link>

              <div className="mt-auto flex items-center justify-between gap-1.5 border-t border-stone-800/70 px-3 py-2">
                {(() => {
                  const pinned = isCollectionPinned(homeLayout, col.id);
                  return (
                    <button
                      type="button"
                      onClick={() => {
                        if (pinned) {
                          setUnpinTarget(col);
                        } else {
                          updatePreferences({
                            homeLayout: toggleCollectionPin(homeLayout, col.id, collections),
                          });
                        }
                      }}
                      className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs transition ${
                        pinned
                          ? 'bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
                          : 'text-stone-400 hover:bg-stone-800 hover:text-stone-100'
                      }`}
                      title={pinned ? 'Unpin from Home' : 'Pin to Home'}
                    >
                      {pinned ? <PinOff className="h-3 w-3" /> : <Pin className="h-3 w-3" />}
                      {pinned ? 'Pinned' : 'Pin to Home'}
                    </button>
                  );
                })()}
                {col.canEdit && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openEditModal(col)}
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-stone-400 transition hover:bg-stone-800 hover:text-stone-100"
                    >
                      <Pencil className="h-3 w-3" />
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(col)}
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-stone-400 transition hover:bg-red-500/10 hover:text-red-300"
                    >
                      <Trash2 className="h-3 w-3" />
                      Delete
                    </button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {modalOpen && (
        <Modal
          onClose={() => setModalOpen(false)}
          disableClose={saving}
          ariaLabel={editing ? 'Edit Collection' : 'New Collection'}
          panelClassName="max-w-md rounded-2xl border border-stone-800 bg-stone-900 shadow-2xl"
        >
          <div className="flex shrink-0 items-center justify-between border-b border-stone-800 px-5 py-4">
            <h2 className="text-base font-semibold text-stone-100">
              {editing ? 'Edit Collection' : 'New Collection'}
            </h2>
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              disabled={saving}
              aria-label="Close"
              className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-800 hover:text-stone-200"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <form onSubmit={handleSave} className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
            {modalError && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
                {modalError}
              </div>
            )}
            <div className="space-y-1.5">
              <label htmlFor="collection-name" className="block text-xs font-medium text-stone-300">
                Name
              </label>
              <ClearableInput
                id="collection-name"
                name="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                onClear={() => setName('')}
                placeholder="e.g. Want to Read"
                maxLength={120}
                required
                className="w-full rounded-xl border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 placeholder:text-stone-500 focus:border-amber-500 focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="collection-description"
                className="block text-xs font-medium text-stone-300"
              >
                Description (optional)
              </label>
              <textarea
                id="collection-description"
                name="description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={3}
                maxLength={1000}
                placeholder="Optional notes about this shelf…"
                className="w-full rounded-xl border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 placeholder:text-stone-500 focus:border-amber-500 focus:outline-none"
              />
            </div>

            {isAdmin && (
              <label
                htmlFor="collection-shared"
                className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-stone-800 bg-stone-950/60 px-3 py-2.5 text-xs text-stone-300"
              >
                <input
                  id="collection-shared"
                  name="isShared"
                  type="checkbox"
                  checked={isShared}
                  onChange={(e) => setIsShared(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-stone-600 bg-stone-900 text-amber-500 focus:ring-amber-500"
                />
                <span>
                  <span className="font-medium text-stone-200">Share with all users</span>
                  <span className="block text-stone-400">
                    Visible to every user (filtered to libraries they have access to).
                  </span>
                </span>
              </label>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                disabled={saving}
                className="rounded-xl border border-stone-700 px-4 py-2 text-xs font-medium text-stone-300 hover:bg-stone-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!name.trim() || saving || isEditUnchanged}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {editing ? 'Save Changes' : 'Create Collection'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {smartModalOpen && (
        <SmartCollectionModal
          isAdmin={isAdmin}
          editing={editingSmart}
          onClose={() => {
            setSmartModalOpen(false);
            setEditingSmart(null);
          }}
        />
      )}

      {deleteTarget && (
        <ConfirmModal
          title="Delete Collection?"
          message={
            <>
              Delete <span className="font-semibold text-stone-100">{deleteTarget.name}</span>? Your
              audiobooks will not be affected.
            </>
          }
          confirmLabel="Delete"
          confirmingLabel="Deleting…"
          tone="danger"
          busy={deleting}
          onConfirm={handleConfirmDelete}
          onClose={() => setDeleteTarget(null)}
        />
      )}

      {unpinTarget && (
        <ConfirmModal
          title="Unpin Collection from Home?"
          message={
            <>
              Unpin <span className="font-semibold text-stone-100">{unpinTarget.name}</span> from
              Home? Its current position in your Home layout will be lost if you pin it again later.
            </>
          }
          confirmLabel="Unpin"
          tone="warning"
          onConfirm={() => {
            updatePreferences({
              homeLayout: toggleCollectionPin(homeLayout, unpinTarget.id, collections),
            });
            setUnpinTarget(null);
          }}
          onClose={() => setUnpinTarget(null)}
        />
      )}
    </div>
  );
}
