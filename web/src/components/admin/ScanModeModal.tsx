import { HardDrive, RefreshCw, X } from 'lucide-react';
import { useModalBackHandler } from '../../lib/useModalBackHandler';

interface ScanModeModalProps {
  isOpen: boolean;
  scopeLabel: string;
  isBusy?: boolean;
  onClose: () => void;
  onConfirm: () => void;
}

export function ScanModeModal({
  isOpen,
  scopeLabel,
  isBusy = false,
  onClose,
  onConfirm,
}: ScanModeModalProps) {
  useModalBackHandler(
    () => {
      if (!isBusy) onClose();
    },
    { enabled: isOpen, canClose: () => !isBusy }
  );

  if (!isOpen) return null;

  return (
    <div
      className="animate-backdrop-in fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="scan-mode-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isBusy) onClose();
      }}
    >
      <div className="animate-modal-in w-full max-w-md overflow-hidden rounded-2xl border border-stone-800 bg-stone-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-stone-800 px-5 py-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400">
              <HardDrive className="h-4 w-4" />
            </div>
            <h2
              id="scan-mode-modal-title"
              className="truncate text-base font-semibold text-stone-100"
            >
              Scan {scopeLabel}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            aria-label="Close"
            className="rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100 disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5">
          <p className="text-sm leading-relaxed text-stone-300">
            Walks every folder in {scopeLabel} to pick up newly added, removed, or modified audio
            files, sidecar metadata, and cover images.
          </p>
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-stone-800 bg-stone-950/60 px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            className="rounded-xl border border-stone-700 bg-stone-900 px-4 py-2 text-xs font-medium text-stone-300 transition hover:bg-stone-800 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={isBusy}
            className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${isBusy ? 'animate-spin' : ''}`} />
            Start Scan
          </button>
        </div>
      </div>
    </div>
  );
}
