import { CheckCircle2, Loader2, ShieldCheck, Sparkles } from 'lucide-react';
import type { AudibleRegion } from '../../types/api';
import {
  CheckProvidersModalShell,
  formatProvidersCheckedAt,
  useHardcoverConnectionStatus,
} from './CheckProvidersModalShell';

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
  const hardcoverConnected = useHardcoverConnectionStatus(open, hardcoverConnectedProp);
  if (!open) return null;

  const isRecheck = Boolean(audibleCheckedAt);
  const lastCheckedText = formatProvidersCheckedAt(audibleCheckedAt);
  const regionUpper = audibleRegion.toUpperCase();
  const actionLabel = isRecheck ? 'Recheck Providers' : 'Check Providers';
  const hardcoverStatus: 'active' | 'checking' | 'skipped-disconnected' =
    hardcoverConnected === null
      ? 'checking'
      : hardcoverConnected
        ? 'active'
        : 'skipped-disconnected';

  return (
    <CheckProvidersModalShell
      title={actionLabel}
      entityName={seriesName}
      bookCountLabel={
        bookCount > 0
          ? `${bookCount} owned ${bookCount === 1 ? 'book' : 'books'}`
          : 'Tracked series'
      }
      audibleRegion={audibleRegion}
      lastCheckedLabel={lastCheckedText ? `Last checked ${lastCheckedText}` : null}
      submitting={submitting}
      confirmBusyLabel="Starting…"
      onClose={onClose}
      onConfirm={onConfirm}
    >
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
          <ul className="mt-2 list-disc space-y-1.5 pl-6 text-xs text-stone-300 marker:text-amber-400/70">
            <li>
              Searches the Audible catalog using this series name and primary author to find missing
              released books and upcoming pre-orders.
            </li>
            <li>
              Refreshes Audible star ratings and review counts for your owned books in this series.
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
    </CheckProvidersModalShell>
  );
}
