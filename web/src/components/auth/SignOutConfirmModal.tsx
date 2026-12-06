import { Loader2, LogOut, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useModalBackHandler } from '../../lib/useModalBackHandler';

export interface SignOutConfirmModalProps {
  username: string;
  onClose: () => void;
  onConfirm: () => Promise<void> | void;
}

export function SignOutConfirmModal({
  username,
  onClose,
  onConfirm,
}: SignOutConfirmModalProps) {
  const [signingOut, setSigningOut] = useState(false);

  useModalBackHandler(onClose, { canClose: () => !signingOut });

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !signingOut) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [signingOut, onClose]);

  const handleConfirm = async () => {
    setSigningOut(true);
    try {
      await onConfirm();
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="sign-out-dialog-title"
      onClick={() => {
        if (!signingOut) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm overflow-hidden rounded-2xl border border-stone-800 bg-stone-900 shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-stone-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-rose-500/15 text-rose-400">
              <LogOut className="h-4 w-4" />
            </div>
            <h2 id="sign-out-dialog-title" className="text-base font-semibold text-stone-100">
              Sign Out?
            </h2>
          </div>
          <button
            type="button"
            disabled={signingOut}
            onClick={onClose}
            aria-label="Close sign-out confirmation"
            className="rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100 disabled:opacity-50"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="px-5 py-4 text-xs leading-relaxed text-stone-300">
          Sign out of <span className="font-semibold text-stone-100">{username}</span> on this
          device? You will need to sign in again to access your library.
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-stone-800 bg-stone-950/60 px-5 py-3.5">
          <button
            type="button"
            disabled={signingOut}
            onClick={onClose}
            className="rounded-xl border border-stone-700 bg-stone-900 px-4 py-2 text-xs font-medium text-stone-300 transition hover:bg-stone-800 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={signingOut}
            onClick={handleConfirm}
            className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-rose-500 disabled:opacity-50"
          >
            {signingOut ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <LogOut className="h-3.5 w-3.5" />
            )}
            {signingOut ? 'Signing Out…' : 'Sign Out'}
          </button>
        </div>
      </div>
    </div>
  );
}
