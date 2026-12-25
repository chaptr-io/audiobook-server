import {
  BookOpen,
  CheckCircle2,
  Clock,
  Globe,
  Loader2,
  Search,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { api } from '../../lib/api';
import type { AudibleRegion } from '../../types/api';
import { Modal } from '../ui/Modal';

function formatCheckedAt(iso: string | null | undefined): string | null {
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

export interface CheckSeriesProvidersModalProps {
  open: boolean;
  seriesName: string;
  bookCount: number;
  tracked: boolean;
  audibleRegion: AudibleRegion;
  audibleCheckedAt?: string | null;
  submitting?: boolean;
  /** Optional preloaded Hardcover connection state (primarily for testing); when omitted, fetched on open. */
  hardcoverConnected?: boolean | null;
  onClose: () => void;
  onConfirm: () => void;
}

export function CheckSeriesProvidersModal({
  open,
  seriesName,
  bookCount,
  audibleRegion,
  audibleCheckedAt,
  submitting = false,
  hardcoverConnected: hardcoverConnectedProp,
  onClose,
  onConfirm,
}: CheckSeriesProvidersModalProps) {
  const titleId = useId();
  const [fetchedHardcoverConnected, setFetchedHardcoverConnected] = useState<boolean | null>(null);

  useEffect(() => {
    if (!open || hardcoverConnectedProp !== undefined) return;
    let cancelled = false;
    setFetchedHardcoverConnected(null);
    api
      .getHardcoverSettings()
      .then((res) => {
        if (!cancelled) setFetchedHardcoverConnected(Boolean(res.hasToken));
      })
      .catch(() => {
        if (!cancelled) setFetchedHardcoverConnected(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, hardcoverConnectedProp]);

  if (!open) return null;

  const hardcoverConnected =
    hardcoverConnectedProp !== undefined ? hardcoverConnectedProp : fetchedHardcoverConnected;
  const isRecheck = Boolean(audibleCheckedAt);
  const lastCheckedText = formatCheckedAt(audibleCheckedAt);
  const regionUpper = audibleRegion.toUpperCase();
  const actionLabel = isRecheck ? 'Recheck Providers' : 'Check Providers';

  const hardcoverStatus: 'active' | 'checking' | 'skipped-disconnected' =
    hardcoverConnected === null
      ? 'checking'
      : hardcoverConnected
        ? 'active'
        : 'skipped-disconnected';

  return (
    <Modal
      onClose={onClose}
      disableClose={submitting}
      ariaLabelledBy={titleId}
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
              {actionLabel}
            </h2>
            <p className="mt-0.5 truncate text-xs text-stone-400">{seriesName}</p>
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
            {bookCount > 0
              ? `${bookCount} owned ${bookCount === 1 ? 'book' : 'books'}`
              : 'Tracked series'}
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-stone-700/80 bg-stone-950/70 px-2.5 py-1">
            <Globe className="h-3 w-3 text-amber-400" aria-hidden="true" />
            Audible {regionUpper}
          </span>
          {lastCheckedText && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-stone-700/80 bg-stone-950/70 px-2.5 py-1 text-stone-400">
              <Clock className="h-3 w-3" aria-hidden="true" />
              Last checked {lastCheckedText}
            </span>
          )}
        </div>

        <div className="space-y-2.5">
          <p className="text-[11px] font-medium uppercase tracking-wider text-stone-400">
            Providers to be checked
          </p>

          <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-sm font-medium text-stone-100">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
                Audible ({regionUpper})
              </span>
              <span className="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-300">
                Included
              </span>
            </div>
            <ul className="mt-2 space-y-1.5 pl-6 text-xs text-stone-300 list-disc marker:text-amber-400/70">
              <li>
                Searches the Audible catalog using this series name and primary author to find
                missing released books and upcoming pre-orders.
              </li>
              <li>
                Refreshes Audible star ratings and review counts for your owned books in this
                series.
              </li>
            </ul>
          </div>

          <div
            className={`rounded-xl border p-3.5 ${
              hardcoverStatus === 'active'
                ? 'border-emerald-500/30 bg-emerald-500/5'
                : 'border-stone-800 bg-stone-950/60'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-sm font-medium text-stone-100">
                <Sparkles
                  className={`h-4 w-4 shrink-0 ${
                    hardcoverStatus === 'active' ? 'text-emerald-400' : 'text-stone-500'
                  }`}
                  aria-hidden="true"
                />
                Hardcover
              </span>
              {hardcoverStatus === 'active' && (
                <span className="shrink-0 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-300">
                  Included
                </span>
              )}
              {hardcoverStatus === 'checking' && (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-stone-800 px-2 py-0.5 text-[10px] font-medium text-stone-400">
                  <Loader2 className="h-2.5 w-2.5 animate-spin" aria-hidden="true" />
                  Checking…
                </span>
              )}
              {hardcoverStatus === 'skipped-disconnected' && (
                <span className="shrink-0 rounded-full bg-stone-800 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-stone-400">
                  Skipped
                </span>
              )}
            </div>
            <p className="mt-2 text-xs text-stone-400">
              {hardcoverStatus === 'active' &&
                'Searches Hardcover for audiobook editions only (skipping print and ebook-only releases) to find missing or upcoming audiobooks not on Audible.'}
              {hardcoverStatus === 'checking' &&
                'Checking whether a Hardcover API token is connected…'}
              {hardcoverStatus === 'skipped-disconnected' &&
                'No Hardcover API token is connected in Settings. Connect Hardcover to also check for missing and upcoming audiobook editions not on Audible.'}
            </p>
          </div>
        </div>

        <div className="flex items-start gap-2.5 rounded-xl border border-stone-800 bg-stone-950/60 px-3.5 py-3 text-xs text-stone-400">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-stone-400" aria-hidden="true" />
          <p>
            <strong className="font-medium text-stone-200">No library files are modified.</strong>{' '}
            Your audio files, embedded tags, covers, and match status stay untouched. The check runs
            as a background job so you can keep browsing.
          </p>
        </div>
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
          disabled={submitting}
          className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {submitting ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Starting…
            </>
          ) : (
            actionLabel
          )}
        </button>
      </div>
    </Modal>
  );
}
