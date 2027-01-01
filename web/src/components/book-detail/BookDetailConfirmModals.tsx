import { type DownloadEntry, useDownloadsStore } from '../../context/DownloadsContext';
import type { BookDetail, LibraryFile } from '../../types/api';
import {
  ProgressActionConfirmModal,
  type ProgressConfirmAction,
} from '../batch/ProgressActionConfirmModal';
import { DownloadUpdateModal } from '../downloads/DownloadUpdateModal';
import { AddToCollectionModal } from '../library/AddToCollectionModal';
import { ConfirmModal } from '../ui/ConfirmModal';
import { BookEbookModals, type useBookEbookActions } from './BookEbookModals';

interface BookDetailConfirmModalsProps {
  displayBook: BookDetail;
  detail: BookDetail | null;
  isAdmin: boolean;
  pendingProgressAction: ProgressConfirmAction | null;
  onCloseProgressAction: () => void;
  onConfirmProgressAction: (
    nextFinished: boolean,
    action: 'toggle-finished' | 'reset'
  ) => Promise<void>;
  pendingDeleteFile: LibraryFile | null;
  deletingFilePath: string | null;
  onConfirmDeleteFile: () => Promise<void>;
  onCloseDeleteFile: () => void;
  confirmPurgeOpen: boolean;
  purgingBook: boolean;
  onConfirmPurge: () => Promise<void>;
  onClosePurge: () => void;
  collectionModalOpen: boolean;
  onCloseCollectionModal: () => void;
  downloadUpdateModalOpen: boolean;
  dl: DownloadEntry | null;
  onCloseDownloadUpdateModal: () => void;
  confirmRemoveDownloadOpen: boolean;
  onCloseRemoveDownload: () => void;
  ebookActions: ReturnType<typeof useBookEbookActions>;
}

export function BookDetailConfirmModals({
  displayBook,
  detail,
  isAdmin,
  pendingProgressAction,
  onCloseProgressAction,
  onConfirmProgressAction,
  pendingDeleteFile,
  deletingFilePath,
  onConfirmDeleteFile,
  onCloseDeleteFile,
  confirmPurgeOpen,
  purgingBook,
  onConfirmPurge,
  onClosePurge,
  collectionModalOpen,
  onCloseCollectionModal,
  downloadUpdateModalOpen,
  dl,
  onCloseDownloadUpdateModal,
  confirmRemoveDownloadOpen,
  onCloseRemoveDownload,
  ebookActions,
}: BookDetailConfirmModalsProps) {
  return (
    <>
      {pendingProgressAction && detail && (
        <ProgressActionConfirmModal
          action={pendingProgressAction}
          bookTitle={detail.title}
          onClose={onCloseProgressAction}
          onConfirm={() =>
            onConfirmProgressAction(
              pendingProgressAction === 'mark-finished',
              pendingProgressAction === 'reset-progress' ? 'reset' : 'toggle-finished'
            )
          }
        />
      )}

      {pendingDeleteFile && (
        <ConfirmModal
          title="Delete File from Disk?"
          message={
            <>
              Permanently delete{' '}
              <span className="break-all font-semibold text-stone-100">
                {pendingDeleteFile.filename}
              </span>{' '}
              from disk? This cannot be undone.
            </>
          }
          confirmLabel="Delete"
          confirmingLabel="Deleting…"
          tone="danger"
          busy={deletingFilePath === pendingDeleteFile.relativePath}
          onConfirm={onConfirmDeleteFile}
          onClose={onCloseDeleteFile}
        />
      )}

      {confirmPurgeOpen && detail && (
        <ConfirmModal
          title="Purge Missing Audiobook?"
          message={
            <>
              Permanently purge <span className="font-semibold text-stone-100">{detail.title}</span>{' '}
              from the database? Cached cover and listening progress will be removed. No files on
              disk are affected.
            </>
          }
          confirmLabel="Purge"
          confirmingLabel="Purging…"
          tone="danger"
          busy={purgingBook}
          onConfirm={onConfirmPurge}
          onClose={onClosePurge}
        />
      )}

      <AddToCollectionModal
        isOpen={collectionModalOpen}
        bookIds={[displayBook.id]}
        bookLabel={displayBook.title}
        isAdmin={isAdmin}
        onClose={onCloseCollectionModal}
      />

      {downloadUpdateModalOpen && dl?.status === 'downloaded' && (
        <DownloadUpdateModal
          entry={dl}
          serverDetail={detail}
          onConfirm={() => useDownloadsStore.getState().redownloadBook(displayBook.id)}
          onClose={onCloseDownloadUpdateModal}
        />
      )}

      {confirmRemoveDownloadOpen && (
        <ConfirmModal
          title="Remove Offline Download?"
          message={
            <>
              Remove downloaded audio for{' '}
              <span className="font-semibold text-stone-100">{displayBook.title}</span> from this
              device and switch back to streaming?
            </>
          }
          confirmLabel="Remove"
          tone="danger"
          onConfirm={() => {
            onCloseRemoveDownload();
            void useDownloadsStore.getState().deleteDownload(displayBook.id);
          }}
          onClose={onCloseRemoveDownload}
        />
      )}

      {isAdmin && (
        <BookEbookModals
          bookId={displayBook.id}
          epubInputRef={ebookActions.epubInputRef}
          ebook={ebookActions.ebook}
          ebookBusy={ebookActions.ebookBusy}
          alignModalOpen={ebookActions.alignModalOpen}
          onCloseAlignModal={() => ebookActions.setAlignModalOpen(false)}
          alignModel={ebookActions.alignModel}
          onChangeAlignModel={ebookActions.setAlignModel}
          alignEstimates={ebookActions.alignEstimates}
          onAlign={ebookActions.handleAlignEbook}
          confirmRemoveOpen={ebookActions.confirmRemoveOpen}
          onCloseConfirmRemove={() => ebookActions.setConfirmRemoveOpen(false)}
          onConfirmRemove={ebookActions.handleConfirmRemoveEbook}
          onUploadFile={ebookActions.handleUploadEbook}
        />
      )}
    </>
  );
}
