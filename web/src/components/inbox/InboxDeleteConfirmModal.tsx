import { AlertCircle, AlertTriangle, ArchiveRestore, Loader2, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import type { InboxStagedItem } from '../../types/api';

export type InboxDeleteMode = 'recycle_bin' | 'permanent';

export interface InboxDeleteConfirmModalProps {
  targets: InboxStagedItem[];
  deleting: boolean;
  deleteError: string | null;
  onConfirm: (mode: InboxDeleteMode) => void;
  onClose: () => void;
}

export function InboxDeleteConfirmModal({
  targets,
  deleting,
  deleteError,
  onConfirm,
  onClose,
}: InboxDeleteConfirmModalProps) {
  const [mode, setMode] = useState<InboxDeleteMode>('recycle_bin');
  const isPermanent = mode === 'permanent';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="inbox-delete-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={() => {
        if (!deleting) onClose();
      }}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-stone-700 bg-stone-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-stone-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                isPermanent
                  ? 'bg-rose-500/15 text-rose-400'
                  : 'bg-amber-500/15 text-amber-400'
              }`}
            >
              {isPermanent ? (
                <AlertTriangle className="h-5 w-5" />
              ) : (
                <Trash2 className="h-5 w-5" />
              )}
            </div>
            <div>
              <h3 id="inbox-delete-modal-title" className="text-base font-semibold text-stone-100">
                {targets.length === 1
                  ? 'Delete Book from Inbox?'
                  : `Delete ${targets.length} Books from Inbox?`}
              </h3>
              <p className="text-xs text-stone-400">
                {isPermanent
                  ? 'This permanently deletes the files from your inbox folder on disk.'
                  : 'Moves files to the Recycle Bin so you can restore them back to the inbox later.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              if (!deleting) onClose();
            }}
            disabled={deleting}
            aria-label="Close delete confirmation"
            className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-800 hover:text-stone-200 disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-3.5 overflow-y-auto px-5 py-4">
          <div className="max-h-44 space-y-2 overflow-y-auto pr-1">
            {targets.map((target) => (
              <div
                key={target.id}
                className="rounded-xl border border-stone-800 bg-stone-950/70 px-3 py-2"
              >
                <div className="truncate text-sm font-medium text-stone-100">{target.title}</div>
                <div className="mt-0.5 break-all font-mono text-[11px] text-stone-400">
                  {target.sourceRelativePath}
                </div>
              </div>
            ))}
          </div>

          <div className="space-y-2" role="radiogroup" aria-label="Inbox deletion mode">
            <label
              htmlFor="inbox-delete-mode-recycle"
              className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 transition ${
                mode === 'recycle_bin'
                  ? 'border-amber-500/50 bg-amber-500/10'
                  : 'border-stone-800 bg-stone-950/40 hover:border-stone-700'
              }`}
            >
              <input
                id="inbox-delete-mode-recycle"
                type="radio"
                name="inboxDeleteMode"
                value="recycle_bin"
                checked={mode === 'recycle_bin'}
                disabled={deleting}
                onChange={() => setMode('recycle_bin')}
                className="mt-0.5 h-4 w-4 border-stone-700 bg-stone-900 accent-amber-500"
              />
              <div className="space-y-1 text-xs">
                <span className="flex items-center gap-1.5 font-semibold text-stone-100">
                  <ArchiveRestore className="h-3.5 w-3.5 text-amber-400" />
                  Move to Recycle Bin
                  <span className="rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
                    Recommended
                  </span>
                </span>
                <span className="block text-stone-400">
                  Moves files to the inbox&apos;s hidden Recycle Bin. You can restore them back to
                  the inbox anytime from Admin &rarr; Recycle Bin.
                </span>
              </div>
            </label>

            <label
              htmlFor="inbox-delete-mode-permanent"
              className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 transition ${
                mode === 'permanent'
                  ? 'border-rose-500/50 bg-rose-500/10'
                  : 'border-stone-800 bg-stone-950/40 hover:border-stone-700'
              }`}
            >
              <input
                id="inbox-delete-mode-permanent"
                type="radio"
                name="inboxDeleteMode"
                value="permanent"
                checked={mode === 'permanent'}
                disabled={deleting}
                onChange={() => setMode('permanent')}
                className="mt-0.5 h-4 w-4 border-stone-700 bg-stone-900 accent-rose-500"
              />
              <div className="space-y-1 text-xs">
                <span className="flex items-center gap-1.5 font-semibold text-stone-100">
                  <AlertTriangle className="h-3.5 w-3.5 text-rose-400" />
                  Delete Permanently
                </span>
                <span className="block text-stone-400">
                  Immediately erases the audio files and sidecars from your inbox folder on disk.
                  This cannot be undone.
                </span>
              </div>
            </label>
          </div>

          {deleteError && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{deleteError}</span>
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-stone-800 px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            disabled={deleting}
            className="rounded-xl border border-stone-700 bg-stone-800/80 px-4 py-2 text-xs font-medium text-stone-200 transition hover:bg-stone-700 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onConfirm(mode)}
            disabled={deleting}
            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${
              isPermanent
                ? 'bg-rose-600 text-white hover:bg-rose-500'
                : 'bg-amber-500 text-stone-950 hover:bg-amber-400'
            }`}
          >
            {deleting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : isPermanent ? (
              <Trash2 className="h-3.5 w-3.5" />
            ) : (
              <ArchiveRestore className="h-3.5 w-3.5" />
            )}
            {isPermanent
              ? targets.length === 1
                ? 'Delete Permanently'
                : `Delete ${targets.length} Permanently`
              : targets.length === 1
                ? 'Move to Recycle Bin'
                : `Move ${targets.length} to Recycle Bin`}
          </button>
        </div>
      </div>
    </div>
  );
}
