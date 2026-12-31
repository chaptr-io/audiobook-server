import { AlertTriangle, FolderInput, Loader2, X } from 'lucide-react';
import type { InboxStagedItem, LibrarySummary } from '../../types/api';
import { Modal } from '../ui/Modal';

export interface InboxImportConfirmModalProps {
  items: InboxStagedItem[];
  skippedSelectedCount: number;
  libraryById: Map<string, LibrarySummary>;
  analyzeLoudness: boolean;
  importing: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

export function InboxImportConfirmModal({
  items,
  skippedSelectedCount,
  libraryById,
  analyzeLoudness,
  importing,
  onConfirm,
  onClose,
}: InboxImportConfirmModalProps) {
  const duplicateCount = items.filter((it) => Boolean(it.duplicate)).length;
  const hasAudioImport = items.some(
    (it) => it.mediaKind !== 'ebook' && it.importAction !== 'attach_ebook'
  );
  const hasEbookOnly = items.some(
    (it) => it.mediaKind === 'ebook' || it.importAction === 'attach_ebook'
  );
  const allAttachEbook =
    items.length > 0 && items.every((it) => it.importAction === 'attach_ebook');
  const subtitleText = allAttachEbook
    ? 'Selected ebooks will be attached to their target books.'
    : !hasAudioImport
      ? 'Selected ebooks will be moved and organized into their target libraries.'
      : hasEbookOnly
        ? 'Selected books will be moved and organized into their target libraries.'
        : 'Selected audiobooks will be moved and organized into their target libraries.';

  return (
    <Modal
      onClose={onClose}
      disableClose={importing}
      ariaLabelledBy="inbox-import-modal-title"
      backdropClassName="animate-backdrop-in"
      panelClassName="animate-modal-in max-w-lg rounded-2xl border border-stone-800 bg-stone-900 theme-modal-shadow"
    >
      <div className="flex shrink-0 items-start justify-between gap-3 border-b border-stone-800 px-5 py-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="theme-accent-2-pill flex h-9 w-9 shrink-0 items-center justify-center rounded-xl">
            <FolderInput className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h3 id="inbox-import-modal-title" className="text-base font-semibold text-stone-100">
              Import {items.length} {items.length === 1 ? 'Book' : 'Books'}?
            </h3>
            <p className="text-xs text-stone-400">{subtitleText}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            if (!importing) onClose();
          }}
          disabled={importing}
          aria-label="Close import confirmation"
          className="shrink-0 rounded-lg p-1.5 text-stone-400 hover:bg-stone-800 hover:text-stone-200 disabled:opacity-50"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
        <div className="max-h-56 space-y-1.5 overflow-y-auto rounded-xl border border-stone-800 bg-stone-950/60 p-2.5">
          {items.map((item) => {
            const targetLib = item.targetLibraryId
              ? libraryById.get(item.targetLibraryId)
              : undefined;
            const hasDuplicate = Boolean(item.duplicate);
            return (
              <div
                key={item.id}
                className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-xs odd:bg-stone-900/40"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium text-stone-100">{item.title}</div>
                  {item.authors.length > 0 && (
                    <div className="truncate text-[11px] text-stone-400">
                      {item.authors.join(', ')}
                    </div>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {hasDuplicate && (
                    <span
                      title="Possible duplicate exists in library"
                      className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-300 ring-1 ring-amber-500/30"
                    >
                      <AlertTriangle className="h-2.5 w-2.5 shrink-0" />
                      Duplicate
                    </span>
                  )}
                  {targetLib && (
                    <span className="max-w-[120px] truncate rounded-md bg-stone-800 px-2 py-0.5 text-[11px] font-medium text-stone-300">
                      {targetLib.name}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {duplicateCount > 0 && (
          <div className="flex items-start gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
            <span>
              {duplicateCount} {duplicateCount === 1 ? 'book has' : 'books have'} a possible
              duplicate already in your library.
            </span>
          </div>
        )}

        {skippedSelectedCount > 0 && (
          <p className="text-xs text-stone-400">
            {skippedSelectedCount} additional selected{' '}
            {skippedSelectedCount === 1 ? 'book is' : 'books are'} not ready to import and will be
            skipped.
          </p>
        )}

        {hasAudioImport && (
          <div className="flex flex-wrap gap-1.5 text-[11px] text-stone-400">
            <span className="rounded-full border border-stone-800 bg-stone-950/70 px-2.5 py-0.5">
              Loudness analysis: {analyzeLoudness ? 'On' : 'Off'}
            </span>
          </div>
        )}
      </div>

      <div className="flex shrink-0 items-center justify-end gap-2.5 border-t border-stone-800 px-5 py-3.5">
        <button
          type="button"
          onClick={onClose}
          disabled={importing}
          className="rounded-xl border border-stone-700 bg-stone-800/80 px-4 py-2 text-xs font-medium text-stone-200 transition hover:bg-stone-700 disabled:opacity-50"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={onConfirm}
          disabled={importing || items.length === 0}
          className="theme-accent-2-solid inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {importing ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <FolderInput className="h-3.5 w-3.5" />
          )}
          Import {items.length} {items.length === 1 ? 'Book' : 'Books'}
        </button>
      </div>
    </Modal>
  );
}
