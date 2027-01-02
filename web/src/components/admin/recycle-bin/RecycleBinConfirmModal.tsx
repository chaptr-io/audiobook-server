import {
  AlertTriangle,
  ArchiveRestore,
  Database,
  HardDrive,
  Loader2,
  Trash2,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { formatBytes } from '../../../lib/format';
import { ConfirmModal } from '../../ui/ConfirmModal';
import { Modal } from '../../ui/Modal';
import {
  getRecycleItemNoun,
  isRecycledEbook,
  type PendingRecycleConfirm,
} from './recycle-bin-helpers';

interface RecycleBinConfirmModalProps {
  confirmState: PendingRecycleConfirm;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
}

export function RecycleBinConfirmModal({
  confirmState,
  busy,
  onClose,
  onConfirm,
}: RecycleBinConfirmModalProps) {
  const [confirmStep, setConfirmStep] = useState<1 | 2>(1);

  const { items } = confirmState;
  const isRestore = confirmState.kind === 'restore_books';
  const isEmptyBin = confirmState.kind === 'empty_bin';
  const count = items.length;
  const allVersions = count > 0 && items.every((i) => i.source === 'version');
  const hasVersions = items.some((i) => i.source === 'version');
  const allInbox = count > 0 && items.every((i) => i.source === 'inbox');
  const allEbooks = count > 0 && items.every((i) => i.source !== 'version' && isRecycledEbook(i));
  const hasEbooks = items.some((i) => i.source !== 'version' && isRecycledEbook(i));
  const nounSingular = getRecycleItemNoun(items, 1);
  const noun = getRecycleItemNoun(items, count);
  const headingNoun = getRecycleItemNoun(items, count, true);
  const previewItems = items.slice(0, 8);
  const extraCount = Math.max(0, count - previewItems.length);
  const totalBytes = items.reduce((sum, item) => sum + (item.sizeBytes ?? 0), 0);

  if (isRestore) {
    const restoreHeading =
      count === 1 ? `Restore ${headingNoun}?` : `Restore ${count} ${headingNoun}?`;
    const restoreSubtitle =
      count === 1
        ? `This ${nounSingular} will be moved back out of the Recycle Bin.`
        : `These ${count} selected ${noun} will be moved back out of the Recycle Bin.`;
    const restoreConfirmLabel = count === 1 ? 'Restore' : `Restore ${count}`;

    return (
      <ConfirmModal
        title={restoreHeading}
        message={
          <div className="space-y-4">
            <p className="text-stone-400">{restoreSubtitle}</p>
            <div className="rounded-xl border border-stone-800 bg-stone-950/70 p-3">
              <div className="mb-2 flex items-center justify-between gap-2 text-[11px] font-medium text-stone-400">
                <span>
                  {count} {noun} to restore
                </span>
                {totalBytes > 0 && (
                  <span className="inline-flex items-center gap-1 text-stone-300">
                    <HardDrive className="h-3 w-3 text-stone-500" />
                    {formatBytes(totalBytes)}
                  </span>
                )}
              </div>
              <ul className="max-h-36 space-y-1 overflow-y-auto text-xs text-stone-300">
                {previewItems.map((item) => (
                  <li key={item.id} className="truncate">
                    • <span className="font-medium text-stone-100">{item.title}</span>
                    {item.versionLabel && (
                      <span className="text-stone-400"> ({item.versionLabel})</span>
                    )}
                    {item.author && <span className="text-stone-500"> — {item.author}</span>}
                  </li>
                ))}
                {extraCount > 0 && (
                  <li className="pt-1 font-medium text-stone-400">
                    …and {extraCount} more {getRecycleItemNoun(items, extraCount)}
                  </li>
                )}
              </ul>
            </div>
            <p className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 px-3.5 py-2.5 text-xs leading-relaxed text-stone-300">
              {allVersions
                ? 'Recycled audio version files will be moved back and reattached to their audiobook.'
                : allInbox
                  ? 'Recycled files will be moved back to the Inbox.'
                  : 'Recycled files will be moved back to their original location and restored to your library.'}
            </p>
          </div>
        }
        confirmLabel={restoreConfirmLabel}
        confirmingLabel={restoreConfirmLabel}
        tone="success"
        panelMaxWidthClass="max-w-lg"
        icon={<ArchiveRestore className="h-4 w-4" />}
        busy={busy}
        onConfirm={onConfirm}
        onClose={onClose}
      />
    );
  }

  const isFinalStep = confirmStep === 2;
  const heading = isFinalStep
    ? 'Final Confirmation'
    : isEmptyBin
      ? 'Empty Recycle Bin?'
      : count === 1
        ? `Permanently Delete ${headingNoun}?`
        : `Permanently Delete ${count} ${headingNoun}?`;

  const subtitle = isFinalStep
    ? 'This action is permanent and cannot be undone.'
    : isEmptyBin
      ? confirmState.libraryName
        ? `All ${count} ${noun} in "${confirmState.libraryName}" will be permanently removed.`
        : `All ${count} ${noun} in the Recycle Bin will be permanently removed.`
      : count === 1
        ? `This ${nounSingular} will be permanently removed from the Recycle Bin.`
        : `These ${count} selected ${noun} will be permanently removed from the Recycle Bin.`;

  const confirmLabel = isFinalStep
    ? isEmptyBin
      ? 'Yes, Empty Recycle Bin'
      : count === 1
        ? 'Yes, Delete Permanently'
        : `Yes, Delete ${count} Permanently`
    : isEmptyBin
      ? 'Empty Recycle Bin'
      : count === 1
        ? 'Delete Permanently'
        : `Delete ${count} Permanently`;

  return (
    <Modal
      onClose={isFinalStep ? () => setConfirmStep(1) : onClose}
      disableClose={busy}
      ariaLabelledBy={isFinalStep ? 'recycle-bin-final-confirm-title' : 'recycle-bin-confirm-title'}
      backdropClassName="animate-backdrop-in"
      panelClassName={`theme-modal-shadow rounded-2xl border bg-stone-900 ${
        isFinalStep ? 'max-w-md border-rose-500/60' : 'max-w-lg border-rose-500/40'
      }`}
    >
      <div className="flex shrink-0 items-start justify-between gap-3 border-b border-stone-800 px-5 py-4">
        <div className="flex items-start gap-3">
          <div
            className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-rose-400 ${
              isFinalStep ? 'bg-rose-500/20' : 'bg-rose-500/15'
            }`}
          >
            <AlertTriangle className="h-4.5 w-4.5" />
          </div>
          <div>
            <h2
              id={isFinalStep ? 'recycle-bin-final-confirm-title' : 'recycle-bin-confirm-title'}
              className="text-base font-semibold text-stone-100"
            >
              {heading}
            </h2>
            <p className={`mt-0.5 text-xs ${isFinalStep ? 'text-rose-300/90' : 'text-stone-400'}`}>
              {subtitle}
            </p>
          </div>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={onClose}
          aria-label="Close confirmation dialog"
          className="rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100 disabled:opacity-40"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {isFinalStep ? (
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4 text-xs leading-relaxed text-stone-300">
          <p>
            Are you absolutely sure you want to permanently delete{' '}
            <strong className="font-semibold text-stone-100">
              {count} {noun}
            </strong>
            {totalBytes > 0 && (
              <>
                {' '}
                (<strong className="font-semibold text-stone-100">{formatBytes(totalBytes)}</strong>
                )
              </>
            )}
            {isEmptyBin && confirmState.libraryName ? (
              <>
                {' '}
                from{' '}
                <strong className="font-semibold text-stone-100">{confirmState.libraryName}</strong>
              </>
            ) : null}
            ?
          </p>
          <p className="rounded-xl border border-rose-500/25 bg-rose-500/10 px-3.5 py-2.5 text-rose-200">
            {allVersions
              ? 'Only the archived audio version files will be erased immediately. Each audiobook and its primary audio will remain intact.'
              : allInbox
                ? 'All associated recycled Inbox files on disk will be erased immediately.'
                : allEbooks
                  ? 'All associated files on disk, cached covers, metadata, and reading progress will be erased immediately.'
                  : hasVersions || hasEbooks
                    ? 'All associated files on disk will be erased immediately, along with database metadata, progress, and bookmarks for deleted library items.'
                    : 'All associated files on disk, cached covers, metadata, listening progress, and bookmarks will be erased immediately.'}
          </p>
        </div>
      ) : (
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <div className="rounded-xl border border-stone-800 bg-stone-950/70 p-3">
            <div className="mb-2 flex items-center justify-between gap-2 text-[11px] font-medium text-stone-400">
              <span>
                {count} {noun} affected
              </span>
              {totalBytes > 0 && (
                <span className="inline-flex items-center gap-1 text-stone-300">
                  <HardDrive className="h-3 w-3 text-stone-500" />
                  {formatBytes(totalBytes)} to be freed
                </span>
              )}
            </div>
            <ul className="max-h-36 space-y-1 overflow-y-auto text-xs text-stone-300">
              {previewItems.map((item) => (
                <li key={item.id} className="truncate">
                  • <span className="font-medium text-stone-100">{item.title}</span>
                  {item.versionLabel && (
                    <span className="text-stone-400"> ({item.versionLabel})</span>
                  )}
                  {item.author && <span className="text-stone-500"> — {item.author}</span>}
                </li>
              ))}
              {extraCount > 0 && (
                <li className="pt-1 font-medium text-stone-400">
                  …and {extraCount} more {getRecycleItemNoun(items, extraCount)}
                </li>
              )}
            </ul>
          </div>

          <div className="space-y-2.5 rounded-xl border border-rose-500/25 bg-rose-500/5 p-3.5">
            <p className="text-xs font-semibold text-rose-300">What will happen if you continue:</p>
            <ul className="space-y-2 text-xs text-stone-300">
              <li className="flex items-start gap-2.5">
                <HardDrive className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                <span>
                  <strong className="font-medium text-stone-100">Files removed from disk:</strong>{' '}
                  {allVersions || (!allInbox && !hasEbooks)
                    ? 'Recycled audio files in '
                    : 'Recycled files in '}
                  <code className="rounded bg-stone-800 px-1 py-0.5 text-[11px] text-stone-200">
                    .recycle-bin/
                  </code>{' '}
                  (and the{' '}
                  <code className="rounded bg-stone-800 px-1 py-0.5 text-[11px] text-stone-200">
                    .recycle-bin/
                  </code>{' '}
                  folder if empty)
                  {allVersions || allInbox
                    ? ' will be permanently deleted.'
                    : ' along with cached cover images will be permanently deleted.'}
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <Database className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                <span>
                  {allVersions ? (
                    <>
                      <strong className="font-medium text-stone-100">Audiobook preserved:</strong>{' '}
                      Only the archived version {count === 1 ? 'record is' : 'records are'} removed;
                      each audiobook, its primary audio, listening progress, and bookmarks remain
                      intact.
                    </>
                  ) : allInbox ? (
                    <>
                      <strong className="font-medium text-stone-100">
                        Recycle Bin record erased:
                      </strong>{' '}
                      The recycled Inbox {count === 1 ? 'entry' : 'entries'} will be permanently
                      removed from the Recycle Bin.
                    </>
                  ) : allEbooks ? (
                    <>
                      <strong className="font-medium text-stone-100">
                        Database records erased:
                      </strong>{' '}
                      Saved metadata and reading progress for{' '}
                      {count === 1 ? 'this eBook' : 'these eBooks'} will be permanently deleted.
                    </>
                  ) : (
                    <>
                      <strong className="font-medium text-stone-100">
                        Database records erased:
                      </strong>{' '}
                      Saved metadata, progress, and bookmarks for{' '}
                      {hasVersions
                        ? 'deleted library items will be permanently erased (archived versions only remove their version files).'
                        : hasEbooks
                          ? `${count === 1 ? `this ${nounSingular}` : `these ${noun}`} will be permanently deleted.`
                          : `${count === 1 ? 'this audiobook' : 'these audiobooks'} will be permanently deleted.`}
                    </>
                  )}
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                <span>
                  <strong className="font-medium text-stone-100">Cannot be undone:</strong> Once
                  deleted from the Recycle Bin,{' '}
                  {count === 1 ? `this ${nounSingular}` : `these ${noun}`} cannot be restored.
                </span>
              </li>
            </ul>
          </div>
        </div>
      )}

      <div className="flex shrink-0 flex-col-reverse gap-2 border-t border-stone-800 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-end">
        <button
          type="button"
          disabled={busy}
          onClick={isFinalStep ? () => setConfirmStep(1) : onClose}
          className="w-full rounded-xl border border-stone-700 bg-stone-800/80 px-4 py-2 text-xs font-medium text-stone-200 transition hover:bg-stone-700 disabled:opacity-50 sm:w-auto"
        >
          {isFinalStep ? 'Go Back' : 'Cancel'}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={isFinalStep ? onConfirm : () => setConfirmStep(2)}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-rose-500 disabled:opacity-50 sm:w-auto"
        >
          {busy && isFinalStep ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Trash2 className="h-3.5 w-3.5" />
          )}
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
