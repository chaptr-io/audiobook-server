import { BookOpen, Clock, Globe, Loader2, Search, X } from 'lucide-react';
import { type ReactNode, useEffect, useId, useState } from 'react';
import { api } from '../../lib/api';
import type { AudibleRegion } from '../../types/api';
import { Modal } from '../ui/Modal';

export function formatProvidersCheckedAt(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function useHardcoverConnectionStatus(
  open: boolean,
  preloaded: boolean | null | undefined
): boolean | null {
  const [fetched, setFetched] = useState<boolean | null>(null);

  useEffect(() => {
    if (!open || preloaded !== undefined) return;
    let cancelled = false;
    setFetched(null);
    api
      .getHardcoverSettings()
      .then((res) => {
        if (!cancelled) setFetched(Boolean(res.hasToken));
      })
      .catch(() => {
        if (!cancelled) setFetched(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, preloaded]);

  return preloaded !== undefined ? preloaded : fetched;
}

export interface CheckProvidersModalShellProps {
  title: string;
  entityName: string;
  bookCountLabel: string;
  audibleRegion: AudibleRegion;
  lastCheckedLabel: string | null;
  submitting: boolean;
  confirmDisabled?: boolean;
  confirmBusyLabel: string;
  onClose: () => void;
  onConfirm: () => void;
  children: ReactNode;
}

export function CheckProvidersModalShell({
  title,
  entityName,
  bookCountLabel,
  audibleRegion,
  lastCheckedLabel,
  submitting,
  confirmDisabled = false,
  confirmBusyLabel,
  onClose,
  onConfirm,
  children,
}: CheckProvidersModalShellProps) {
  const titleId = useId();
  const regionUpper = audibleRegion.toUpperCase();

  return (
    <Modal
      onClose={onClose}
      disableClose={submitting}
      ariaLabelledBy={titleId}
      backdropClassName="animate-backdrop-in"
      panelClassName="theme-modal-shadow max-w-lg rounded-2xl border border-stone-800 bg-stone-900"
    >
      <div className="flex shrink-0 items-start justify-between gap-3 border-b border-stone-800 px-5 py-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            aria-hidden="true"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/25"
          >
            <Search className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <h2 id={titleId} className="text-base font-semibold text-stone-100">
              {title}
            </h2>
            <p className="mt-0.5 truncate text-xs text-stone-400">{entityName}</p>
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

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-stone-300">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-stone-700/80 bg-stone-950/70 px-2.5 py-1">
            <BookOpen className="h-3 w-3 text-amber-400" aria-hidden="true" />
            {bookCountLabel}
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-stone-700/80 bg-stone-950/70 px-2.5 py-1">
            <Globe className="h-3 w-3 text-amber-400" aria-hidden="true" />
            Audible {regionUpper}
          </span>
          {lastCheckedLabel && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-stone-700/80 bg-stone-950/70 px-2.5 py-1 text-stone-400">
              <Clock className="h-3 w-3" aria-hidden="true" />
              {lastCheckedLabel}
            </span>
          )}
        </div>

        {children}
      </div>

      <div className="flex shrink-0 items-center justify-end gap-2 border-t border-stone-800 px-5 py-3.5">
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
          onClick={onConfirm}
          disabled={submitting || confirmDisabled}
          className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {submitting ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {confirmBusyLabel}
            </>
          ) : (
            title
          )}
        </button>
      </div>
    </Modal>
  );
}
