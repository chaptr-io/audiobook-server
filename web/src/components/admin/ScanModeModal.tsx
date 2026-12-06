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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="scan-mode-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isBusy) onClose();
      }}
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-700/80 bg-slate-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <HardDrive className="h-4 w-4 shrink-0 text-indigo-400" />
            <h2
              id="scan-mode-modal-title"
              className="truncate text-base font-semibold text-white"
            >
              Scan {scopeLabel}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            aria-label="Close"
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5">
          <p className="text-sm leading-relaxed text-slate-300">
            Walks every folder in {scopeLabel} to pick up newly added, removed, or modified audio
            files, sidecar metadata, and cover images.
          </p>
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-slate-800 px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            className="rounded-lg border border-slate-700 bg-slate-800/80 px-3.5 py-2 text-sm font-medium text-slate-200 transition hover:bg-slate-800 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={isBusy}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-indigo-500 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${isBusy ? 'animate-spin' : ''}`} />
            Start Scan
          </button>
        </div>
      </div>
    </div>
  );
}
