import { Loader2 } from 'lucide-react';
import { lazy, Suspense, useEffect } from 'react';
import { createMemoizedLoader } from '../../lib/route-preload';
import { useModalBackHandler } from '../../lib/useModalBackHandler';
import type { BatchJob, BookSummary, LibrarySummary, User } from '../../types/api';
import type { BatchManualMatchResult } from '../batch/BatchManualMatchModal';

const AddAccountModal = lazy(() =>
  import('../auth/AddAccountModal').then((m) => ({ default: m.AddAccountModal }))
);
const RemoveSavedAccountModal = lazy(() =>
  import('../auth/RemoveSavedAccountModal').then((m) => ({
    default: m.RemoveSavedAccountModal,
  }))
);
const SignOutConfirmModal = lazy(() =>
  import('../auth/SignOutConfirmModal').then((m) => ({ default: m.SignOutConfirmModal }))
);
const BatchDeleteModal = lazy(() =>
  import('../batch/BatchDeleteModal').then((m) => ({ default: m.BatchDeleteModal }))
);
const loadProgressActionConfirmModal = createMemoizedLoader(
  () => import('../batch/ProgressActionConfirmModal')
);
const ProgressActionConfirmModal = lazy(() =>
  loadProgressActionConfirmModal().then((m) => ({
    default: m.ProgressActionConfirmModal,
  }))
);

const loadBatchEditModal = createMemoizedLoader(() => import('../batch/BatchEditModal'));
const loadBatchEmbedMetadataModal = createMemoizedLoader(
  () => import('../batch/BatchEmbedMetadataModal')
);
const loadBatchImportFileMetadataModal = createMemoizedLoader(
  () => import('../batch/BatchImportFileMetadataModal')
);
const loadBatchQuickMatchModal = createMemoizedLoader(
  () => import('../batch/BatchQuickMatchModal')
);
const loadBatchManualMatchModal = createMemoizedLoader(
  () => import('../batch/BatchManualMatchModal')
);

const BatchEditModal = lazy(() =>
  loadBatchEditModal().then((m) => ({ default: m.BatchEditModal }))
);
const BatchEmbedMetadataModal = lazy(() =>
  loadBatchEmbedMetadataModal().then((m) => ({
    default: m.BatchEmbedMetadataModal,
  }))
);
const BatchImportFileMetadataModal = lazy(() =>
  loadBatchImportFileMetadataModal().then((m) => ({
    default: m.BatchImportFileMetadataModal,
  }))
);
const BatchQuickMatchModal = lazy(() =>
  loadBatchQuickMatchModal().then((m) => ({ default: m.BatchQuickMatchModal }))
);
const BatchManualMatchModal = lazy(() =>
  loadBatchManualMatchModal().then((m) => ({ default: m.BatchManualMatchModal }))
);

function ModalLoadingFallback() {
  useModalBackHandler(() => {}, { enabled: true });
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Loading dialog"
      className="modal-backdrop-safe fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
    >
      <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-stone-800 bg-stone-900 shadow-2xl">
        <Loader2 className="h-5 w-5 animate-spin text-amber-400" />
      </div>
    </div>
  );
}

export type QuickMatchTarget =
  | { mode: 'selection' }
  | { mode: 'series'; seriesId: string; seriesName: string; books: BookSummary[] }
  | { mode: 'book'; book: BookSummary };

export type ManualMatchTarget =
  | { mode: 'selection' }
  | { mode: 'series'; seriesId: string; seriesName: string; books: BookSummary[] };

export type ImportFileMetadataTarget =
  | { mode: 'selection' }
  | { mode: 'library'; library: LibrarySummary };

export interface EmbedSeriesTarget {
  seriesId: string;
  seriesName: string;
  books: BookSummary[];
}

export interface AddAccountState {
  open: boolean;
  initialUsername?: string;
  initialMessage?: string | null;
}

export interface PendingRemoveAccount {
  id: string;
  username: string;
}

export interface WorkspaceModalsProps {
  isAdmin: boolean;
  isNative: boolean;
  user: User | null;
  activeLibraryId: string | null;
  selectedBooks: BookSummary[];
  batchJobs: BatchJob[];

  showBatchEdit: boolean;
  onCloseBatchEdit: () => void;
  onBatchEditSaved: (updatedItems: BookSummary[], sidecarsWritten: number) => void;

  showBatchDelete: boolean;
  singleDeleteBook: BookSummary | null;
  onCloseBatchDelete: () => void;
  onBatchDeleteStarted: (job: BatchJob) => void;

  quickMatchTarget: QuickMatchTarget | null;
  onCloseQuickMatch: () => void;
  onQuickMatchStarted: (job: BatchJob) => void;

  manualMatchTarget: ManualMatchTarget | null;
  onCloseManualMatch: () => void;
  onManualMatchSaved: (result: BatchManualMatchResult) => void;

  importFileMetadataTarget: ImportFileMetadataTarget | null;
  onCloseImportFileMetadata: () => void;
  onImportFileMetadataStarted: (job: BatchJob) => void;

  embedSeriesTarget: EmbedSeriesTarget | null;
  onCloseEmbedSeries: () => void;
  onEmbedSeriesStarted: (job: BatchJob) => void;
  onEmbedCheckStarted: (job: BatchJob) => void;

  showSignOutConfirm: boolean;
  onCloseSignOutConfirm: () => void;
  onConfirmSignOut: () => Promise<void>;

  pendingBatchProgressAction: 'mark-finished' | 'reset-progress' | null;
  batchProgressBookCount: number;
  onCloseBatchProgressAction: () => void;
  onConfirmBatchProgressAction: () => Promise<void>;

  addAccountState: AddAccountState;
  onBeforeAddAccountSwitch: () => void;
  onCloseAddAccount: () => void;

  pendingRemoveAccount: PendingRemoveAccount | null;
  onCloseRemoveAccount: () => void;
  onConfirmRemoveAccount: () => void;
}

export function WorkspaceModals({
  isAdmin,
  isNative,
  user,
  activeLibraryId,
  selectedBooks,
  batchJobs,
  showBatchEdit,
  onCloseBatchEdit,
  onBatchEditSaved,
  showBatchDelete,
  singleDeleteBook,
  onCloseBatchDelete,
  onBatchDeleteStarted,
  quickMatchTarget,
  onCloseQuickMatch,
  onQuickMatchStarted,
  manualMatchTarget,
  onCloseManualMatch,
  onManualMatchSaved,
  importFileMetadataTarget,
  onCloseImportFileMetadata,
  onImportFileMetadataStarted,
  embedSeriesTarget,
  onCloseEmbedSeries,
  onEmbedSeriesStarted,
  onEmbedCheckStarted,
  showSignOutConfirm,
  onCloseSignOutConfirm,
  onConfirmSignOut,
  pendingBatchProgressAction,
  batchProgressBookCount,
  onCloseBatchProgressAction,
  onConfirmBatchProgressAction,
  addAccountState,
  onBeforeAddAccountSwitch,
  onCloseAddAccount,
  pendingRemoveAccount,
  onCloseRemoveAccount,
  onConfirmRemoveAccount,
}: WorkspaceModalsProps) {
  const hasSelection = selectedBooks.length > 0;

  useEffect(() => {
    if (!hasSelection) return;
    void loadProgressActionConfirmModal().catch(() => {});
    void loadBatchEditModal().catch(() => {});
    void loadBatchQuickMatchModal().catch(() => {});
    void loadBatchManualMatchModal().catch(() => {});
    void loadBatchImportFileMetadataModal().catch(() => {});
  }, [hasSelection]);

  return (
    <>
      <Suspense fallback={null}>
        {((showBatchDelete && selectedBooks.length > 0) || singleDeleteBook !== null) && (
          <BatchDeleteModal
            books={singleDeleteBook ? [singleDeleteBook] : selectedBooks}
            batchLabel={singleDeleteBook ? undefined : 'Selected audiobooks'}
            onClose={onCloseBatchDelete}
            onJobStarted={onBatchDeleteStarted}
          />
        )}

        {showSignOutConfirm && user && (
          <SignOutConfirmModal
            username={user.username}
            onClose={onCloseSignOutConfirm}
            onConfirm={onConfirmSignOut}
          />
        )}

        {pendingBatchProgressAction && selectedBooks.length > 0 && (
          <ProgressActionConfirmModal
            action={pendingBatchProgressAction}
            bookCount={batchProgressBookCount}
            onClose={onCloseBatchProgressAction}
            onConfirm={onConfirmBatchProgressAction}
          />
        )}

        {!isNative && addAccountState.open && (
          <AddAccountModal
            initialUsername={addAccountState.initialUsername}
            initialMessage={addAccountState.initialMessage}
            onBeforeSwitch={onBeforeAddAccountSwitch}
            onClose={onCloseAddAccount}
          />
        )}

        {pendingRemoveAccount && (
          <RemoveSavedAccountModal
            username={pendingRemoveAccount.username}
            isNative={isNative}
            onClose={onCloseRemoveAccount}
            onConfirm={onConfirmRemoveAccount}
          />
        )}
      </Suspense>

      <Suspense fallback={<ModalLoadingFallback />}>
        {showBatchEdit && selectedBooks.length > 0 && (
          <BatchEditModal
            books={selectedBooks}
            onClose={onCloseBatchEdit}
            onSaved={onBatchEditSaved}
          />
        )}

        {quickMatchTarget &&
          (quickMatchTarget.mode === 'series'
            ? quickMatchTarget.books.length > 0
            : quickMatchTarget.mode === 'book'
              ? true
              : selectedBooks.length > 0) && (
            <BatchQuickMatchModal
              books={
                quickMatchTarget.mode === 'series'
                  ? quickMatchTarget.books
                  : quickMatchTarget.mode === 'book'
                    ? [quickMatchTarget.book]
                    : selectedBooks
              }
              scopeLabel={
                quickMatchTarget.mode === 'series'
                  ? quickMatchTarget.seriesName
                  : quickMatchTarget.mode === 'book'
                    ? quickMatchTarget.book.title
                    : undefined
              }
              onClose={onCloseQuickMatch}
              onStarted={onQuickMatchStarted}
            />
          )}

        {manualMatchTarget &&
          (manualMatchTarget.mode === 'series'
            ? manualMatchTarget.books.length > 0
            : selectedBooks.length > 0) && (
            <BatchManualMatchModal
              books={manualMatchTarget.mode === 'series' ? manualMatchTarget.books : selectedBooks}
              scopeLabel={
                manualMatchTarget.mode === 'series' ? manualMatchTarget.seriesName : undefined
              }
              onClose={onCloseManualMatch}
              onSaved={onManualMatchSaved}
            />
          )}

        {importFileMetadataTarget &&
          (importFileMetadataTarget.mode === 'library' || selectedBooks.length > 0) && (
            <BatchImportFileMetadataModal
              books={importFileMetadataTarget.mode === 'selection' ? selectedBooks : undefined}
              library={
                importFileMetadataTarget.mode === 'library'
                  ? importFileMetadataTarget.library
                  : undefined
              }
              onClose={onCloseImportFileMetadata}
              onStarted={onImportFileMetadataStarted}
            />
          )}

        {isAdmin && embedSeriesTarget && (
          <BatchEmbedMetadataModal
            seriesId={embedSeriesTarget.seriesId}
            libraryId={activeLibraryId ?? undefined}
            seriesName={embedSeriesTarget.seriesName}
            books={embedSeriesTarget.books}
            batchJobs={batchJobs}
            onClose={onCloseEmbedSeries}
            onStarted={onEmbedSeriesStarted}
            onCheckStarted={onEmbedCheckStarted}
          />
        )}
      </Suspense>
    </>
  );
}
