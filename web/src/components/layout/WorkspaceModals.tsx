import { Loader2 } from 'lucide-react';
import { lazy, Suspense, useEffect } from 'react';
import { createMemoizedLoader } from '../../lib/route-preload';
import type {
  BatchDeleteResult,
  BatchJob,
  BookSummary,
  LibrarySummary,
  User,
} from '../../types/api';
import type { OrganizeTarget } from '../batch/OrganizeFilesModal';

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
const ProgressActionConfirmModal = lazy(() =>
  import('../batch/ProgressActionConfirmModal').then((m) => ({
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
const loadLibraryFormModal = createMemoizedLoader(() => import('../admin/LibraryFormModal'));
const loadOrganizeFilesModal = createMemoizedLoader(() => import('../batch/OrganizeFilesModal'));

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
const LibraryFormModal = lazy(() =>
  loadLibraryFormModal().then((m) => ({ default: m.LibraryFormModal }))
);
const OrganizeFilesModal = lazy(() =>
  loadOrganizeFilesModal().then((m) => ({ default: m.OrganizeFilesModal }))
);

function ModalLoadingFallback() {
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

export type ImportFileMetadataTarget =
  | { mode: 'selection' }
  | { mode: 'library'; library: LibrarySummary };

export interface EmbedSeriesTarget {
  seriesId: string;
  seriesName: string;
  books: BookSummary[];
}

export interface LibraryFormState {
  open: boolean;
  library: LibrarySummary | null;
  expandOrganization?: boolean;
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
  libraries: LibrarySummary[];
  selectedBooks: BookSummary[];
  batchJobs: BatchJob[];

  showBatchEdit: boolean;
  onCloseBatchEdit: () => void;
  onBatchEditSaved: (updatedItems: BookSummary[], sidecarsWritten: number) => void;

  showBatchDelete: boolean;
  singleDeleteBook: BookSummary | null;
  onCloseBatchDelete: () => void;
  onBatchDeleted: (result: BatchDeleteResult) => void;

  quickMatchTarget: QuickMatchTarget | null;
  onCloseQuickMatch: () => void;
  onQuickMatchStarted: (job: BatchJob) => void;

  importFileMetadataTarget: ImportFileMetadataTarget | null;
  onCloseImportFileMetadata: () => void;
  onImportFileMetadataStarted: (job: BatchJob) => void;

  embedSeriesTarget: EmbedSeriesTarget | null;
  onCloseEmbedSeries: () => void;
  onEmbedSeriesStarted: (job: BatchJob) => void;
  onEmbedCheckStarted: (job: BatchJob) => void;

  organizeTarget: OrganizeTarget | null;
  onCloseOrganize: () => void;
  onEditLibrarySchema: (library: LibrarySummary) => void;
  onOrganizeLibraryUpdated: (saved: LibrarySummary) => void;
  onOrganizeBooksChanged: () => void;
  onOrganizeStarted: (job: BatchJob) => void;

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

  libraryFormState: LibraryFormState;
  onCloseLibraryForm: () => void;
  onLibraryFormSaved: (saved: LibrarySummary, isNew: boolean) => void;
}

export function WorkspaceModals({
  isAdmin,
  isNative,
  user,
  activeLibraryId,
  libraries,
  selectedBooks,
  batchJobs,
  showBatchEdit,
  onCloseBatchEdit,
  onBatchEditSaved,
  showBatchDelete,
  singleDeleteBook,
  onCloseBatchDelete,
  onBatchDeleted,
  quickMatchTarget,
  onCloseQuickMatch,
  onQuickMatchStarted,
  importFileMetadataTarget,
  onCloseImportFileMetadata,
  onImportFileMetadataStarted,
  embedSeriesTarget,
  onCloseEmbedSeries,
  onEmbedSeriesStarted,
  onEmbedCheckStarted,
  organizeTarget,
  onCloseOrganize,
  onEditLibrarySchema,
  onOrganizeLibraryUpdated,
  onOrganizeBooksChanged,
  onOrganizeStarted,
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
  libraryFormState,
  onCloseLibraryForm,
  onLibraryFormSaved,
}: WorkspaceModalsProps) {
  const hasSelection = selectedBooks.length > 0;

  useEffect(() => {
    if (!hasSelection) return;
    void loadBatchEditModal().catch(() => {});
    void loadBatchQuickMatchModal().catch(() => {});
    void loadBatchImportFileMetadataModal().catch(() => {});
    void loadOrganizeFilesModal().catch(() => {});
  }, [hasSelection]);

  return (
    <>
      <Suspense fallback={null}>
        {((showBatchDelete && selectedBooks.length > 0) || singleDeleteBook !== null) && (
          <BatchDeleteModal
            books={singleDeleteBook ? [singleDeleteBook] : selectedBooks}
            onClose={onCloseBatchDelete}
            onDeleted={onBatchDeleted}
          />
        )}

        {showSignOutConfirm && user && (
          <SignOutConfirmModal
            username={user.username}
            onClose={onCloseSignOutConfirm}
            onConfirm={onConfirmSignOut}
          />
        )}

        {pendingBatchProgressAction && (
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

        {organizeTarget &&
          (organizeTarget.mode !== 'selection' || organizeTarget.books.length > 0) && (
            <OrganizeFilesModal
              target={organizeTarget}
              libraries={libraries}
              disableEscapeClose={libraryFormState.open}
              onClose={onCloseOrganize}
              onEditLibrarySchema={onEditLibrarySchema}
              onLibraryUpdated={onOrganizeLibraryUpdated}
              onBooksChanged={onOrganizeBooksChanged}
              onStarted={onOrganizeStarted}
            />
          )}

        {libraryFormState.open && (
          <LibraryFormModal
            library={libraryFormState.library}
            initialExpandOrganization={libraryFormState.expandOrganization}
            onClose={onCloseLibraryForm}
            onSaved={onLibraryFormSaved}
          />
        )}
      </Suspense>
    </>
  );
}
