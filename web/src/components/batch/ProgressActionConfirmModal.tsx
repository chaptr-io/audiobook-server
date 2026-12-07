import { BookCheck, Loader2, RotateCcw, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useModalBackHandler } from '../../lib/useModalBackHandler';

export type ProgressConfirmAction = 'mark-finished' | 'mark-unread' | 'reset-progress';

export interface ProgressActionConfirmModalProps {
  action: ProgressConfirmAction;
  bookTitle?: string;
  bookCount?: number;
  onClose: () => void;
  onConfirm: () => Promise<void> | void;
}

export function ProgressActionConfirmModal({
  action,
  bookTitle,
  bookCount,
  onClose,
  onConfirm,
}: ProgressActionConfirmModalProps) {
  const [busy, setBusy] = useState(false);

  useModalBackHandler(onClose, { canClose: () => !busy });

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [busy, onClose]);

  const handleConfirm = async () => {
    setBusy(true);
    try {
      await onConfirm();
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const isBatch = typeof bookCount === 'number';
  const countLabel = isBatch ? `${bookCount} selected ${bookCount === 1 ? 'book' : 'books'}` : null;

  const isMarkFinished = action === 'mark-finished';
  const isMarkUnread = action === 'mark-unread';

  const title = isMarkFinished
    ? isBatch && bookCount !== 1
      ? 'Mark Books as Finished?'
      : 'Mark as Finished?'
    : isMarkUnread
      ? 'Mark as Unread?'
      : 'Reset Progress?';

  const confirmLabel = isMarkFinished
    ? busy
      ? 'Marking…'
      : 'Mark Finished'
    : isMarkUnread
      ? busy
        ? 'Updating…'
        : 'Mark Unread'
      : busy
        ? 'Resetting…'
        : 'Reset Progress';

  const Icon = isMarkFinished ? BookCheck : RotateCcw;
  const iconContainerClass = isMarkFinished
    ? 'bg-emerald-500/15 text-emerald-400'
    : 'bg-amber-500/15 text-amber-400';
  const confirmButtonClass = isMarkFinished
    ? 'bg-emerald-600 text-white hover:bg-emerald-500'
    : 'bg-amber-500 text-stone-950 hover:bg-amber-400';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="progress-action-dialog-title"
      onClick={() => {
        if (!busy) onClose();
      }}
      className="animate-backdrop-in fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="animate-modal-in w-full max-w-sm overflow-hidden rounded-2xl border border-stone-800 bg-stone-900 shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-stone-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${iconContainerClass}`}
            >
              <Icon className="h-4 w-4" />
            </div>
            <h2
              id="progress-action-dialog-title"
              className="text-base font-semibold text-stone-100"
            >
              {title}
            </h2>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Close confirmation dialog"
            className="rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100 disabled:opacity-50"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="px-5 py-4 text-xs leading-relaxed text-stone-300">
          {isMarkFinished ? (
            isBatch ? (
              <>
                Mark <span className="font-semibold text-stone-100">{countLabel}</span> as finished?
                This will set their listening progress to 100%.
              </>
            ) : (
              <>
                Mark <span className="font-semibold text-stone-100">{bookTitle}</span> as finished?
                This will set its listening progress to 100%.
              </>
            )
          ) : isMarkUnread ? (
            <>
              Mark <span className="font-semibold text-stone-100">{bookTitle}</span> as not finished
              and reset its listening progress to 0:00?
            </>
          ) : isBatch ? (
            <>
              Reset listening progress for{' '}
              <span className="font-semibold text-stone-100">{countLabel}</span> back to unlistened
              (0:00)?
            </>
          ) : (
            <>
              Reset listening progress for{' '}
              <span className="font-semibold text-stone-100">{bookTitle}</span> back to unlistened
              (0:00)?
            </>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-stone-800 bg-stone-950/60 px-5 py-3.5">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="rounded-xl border border-stone-700 bg-stone-900 px-4 py-2 text-xs font-medium text-stone-300 transition hover:bg-stone-800 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleConfirm()}
            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition disabled:opacity-50 ${confirmButtonClass}`}
          >
            {busy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Icon className="h-3.5 w-3.5" />
            )}
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
