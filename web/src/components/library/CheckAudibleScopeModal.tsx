import { Globe, Library, Loader2, Search, X } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { Modal } from '../ui/Modal';

export type CheckAudibleScope = 'all' | 'current';

interface CheckAudibleScopeModalProps {
  open: boolean;
  subject: 'series' | 'authors';
  libraryId: string | null;
  libraryName?: string | null;
  submitting?: boolean;
  onClose: () => void;
  onConfirm: (scope: CheckAudibleScope) => void;
}

export function CheckAudibleScopeModal({
  open,
  subject,
  libraryId,
  libraryName,
  submitting = false,
  onClose,
  onConfirm,
}: CheckAudibleScopeModalProps) {
  const [scope, setScope] = useState<CheckAudibleScope | null>(null);
  const titleId = useId();
  const radioGroupName = useId();

  useEffect(() => {
    if (open) {
      setScope(null);
    }
  }, [open]);

  if (!open) return null;

  const canCheckCurrent = Boolean(libraryId);
  const subjectLabel = subject === 'series' ? 'series' : 'authors';
  const description =
    subject === 'series'
      ? 'Choose which libraries to check on Audible for missing & newer series books.'
      : 'Choose which libraries to check on Audible for missing author books.';

  return (
    <Modal
      onClose={onClose}
      disableClose={submitting}
      ariaLabelledBy={titleId}
      panelClassName="theme-modal-shadow max-w-md rounded-2xl border border-stone-800 bg-stone-900"
    >
      <div className="flex items-start justify-between gap-3 border-b border-stone-800 px-5 py-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            aria-hidden="true"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/25"
          >
            <Search className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <h2 id={titleId} className="text-base font-semibold text-stone-100">
              Check Audible
            </h2>
            <p className="mt-0.5 text-xs text-stone-400">{description}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          disabled={submitting}
          aria-label="Close"
          className="rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="space-y-2.5 p-5">
        <label
          className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 transition ${
            scope === 'all'
              ? 'border-amber-500/50 bg-amber-500/10'
              : 'border-stone-800 bg-stone-950/60 hover:border-stone-700 hover:bg-stone-800/50'
          }`}
        >
          <input
            type="radio"
            name={radioGroupName}
            value="all"
            checked={scope === 'all'}
            onChange={() => setScope('all')}
            disabled={submitting}
            className="mt-0.5 h-4 w-4 shrink-0 accent-amber-500"
          />
          <span
            aria-hidden="true"
            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
              scope === 'all' ? 'bg-amber-500/20 text-amber-400' : 'bg-stone-800 text-stone-400'
            }`}
          >
            <Globe className="h-3.5 w-3.5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium text-stone-100">All libraries</span>
            <span className="mt-0.5 block text-xs text-stone-400">
              Check {subjectLabel} across every library on the server.
            </span>
          </span>
        </label>

        <label
          className={`flex items-start gap-3 rounded-xl border p-3.5 transition ${
            !canCheckCurrent
              ? 'cursor-not-allowed border-stone-800/70 bg-stone-950/30 opacity-50'
              : scope === 'current'
                ? 'cursor-pointer border-amber-500/50 bg-amber-500/10'
                : 'cursor-pointer border-stone-800 bg-stone-950/60 hover:border-stone-700 hover:bg-stone-800/50'
          }`}
        >
          <input
            type="radio"
            name={radioGroupName}
            value="current"
            checked={scope === 'current'}
            onChange={() => setScope('current')}
            disabled={submitting || !canCheckCurrent}
            className="mt-0.5 h-4 w-4 shrink-0 accent-amber-500"
          />
          <span
            aria-hidden="true"
            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
              scope === 'current' && canCheckCurrent
                ? 'bg-amber-500/20 text-amber-400'
                : 'bg-stone-800 text-stone-400'
            }`}
          >
            <Library className="h-3.5 w-3.5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium text-stone-100">Current library only</span>
            <span className="mt-0.5 block truncate text-xs text-stone-400">
              {libraryName
                ? `Only check ${subjectLabel} in "${libraryName}".`
                : `Only check ${subjectLabel} in the library you are currently viewing.`}
            </span>
          </span>
        </label>
      </div>

      <div className="flex items-center justify-end gap-2 border-t border-stone-800 px-5 py-3.5">
        <button
          type="button"
          onClick={onClose}
          disabled={submitting}
          className="rounded-lg border border-stone-700 bg-stone-900 px-3.5 py-2 text-xs font-medium text-stone-200 transition hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={() => {
            if (scope) onConfirm(scope);
          }}
          disabled={submitting || !scope}
          className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {submitting ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Starting…
            </>
          ) : (
            'Check Audible'
          )}
        </button>
      </div>
    </Modal>
  );
}
