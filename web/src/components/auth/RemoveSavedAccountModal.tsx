import { AlertTriangle, X } from 'lucide-react';
import { useModalBackHandler } from '../../lib/useModalBackHandler';

interface RemoveSavedAccountModalProps {
  username: string;
  isNative: boolean;
  onClose: () => void;
  onConfirm: () => void;
}

export function RemoveSavedAccountModal({
  username,
  isNative,
  onClose,
  onConfirm,
}: RemoveSavedAccountModalProps) {
  useModalBackHandler(onClose);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="remove-account-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm rounded-2xl border border-stone-800 bg-stone-950 p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-500/15 text-rose-400 ring-1 ring-rose-500/30">
              <AlertTriangle className="h-4 w-4" />
            </div>
            <h2 id="remove-account-title" className="text-base font-semibold text-stone-100">
              Remove {username}?
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-900 hover:text-stone-200"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="text-xs leading-relaxed text-stone-300">
          {isNative
            ? `This removes ${username} from this device, along with its saved login session, offline sync queue, and downloaded audiobooks.`
            : `This removes ${username} from saved accounts in this browser. You can sign back in anytime.`}
        </p>

        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-stone-800 px-4 py-2 text-xs font-medium text-stone-300 transition hover:bg-stone-900"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="rounded-xl bg-rose-500 px-4 py-2 text-xs font-semibold text-white transition hover:bg-rose-400"
          >
            Remove
          </button>
        </div>
      </div>
    </div>
  );
}
