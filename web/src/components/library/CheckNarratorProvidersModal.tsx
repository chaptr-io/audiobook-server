import { CheckCircle2, Database, Info, Loader2, ShieldCheck, Sparkles } from 'lucide-react';
import { useId } from 'react';
import type { AudibleRegion } from '../../types/api';
import { SettingSwitch } from '../ui/SettingSwitch';
import {
  CheckProvidersModalShell,
  formatProvidersCheckedAt,
  useHardcoverConnectionStatus,
} from './CheckProvidersModalShell';

export interface CheckNarratorProvidersModalProps {
  open: boolean;
  narratorName: string;
  bookCount: number;
  audibleRegion: AudibleRegion;
  checkedAt?: string | null;
  lastCheckedIncludedHardcover?: boolean | null;
  includeHardcover: boolean;
  submitting?: boolean;
  /** Optional preloaded Hardcover connection state (primarily for testing); when omitted, fetched on open. */
  hardcoverConnected?: boolean | null;
  onToggleIncludeHardcover: (enabled: boolean) => void;
  onClose: () => void;
  onConfirm: () => void;
}

export function CheckNarratorProvidersModal({
  open,
  narratorName,
  bookCount,
  audibleRegion,
  checkedAt,
  lastCheckedIncludedHardcover,
  includeHardcover,
  submitting = false,
  hardcoverConnected: hardcoverConnectedProp,
  onToggleIncludeHardcover,
  onClose,
  onConfirm,
}: CheckNarratorProvidersModalProps) {
  const hardcoverToggleId = useId();
  const hardcoverConnected = useHardcoverConnectionStatus(open, hardcoverConnectedProp);
  if (!open) return null;

  const isRecheck = Boolean(checkedAt);
  const lastCheckedText = formatProvidersCheckedAt(checkedAt);
  const regionUpper = audibleRegion.toUpperCase();
  const actionLabel = isRecheck ? 'Refresh Missing Books' : 'Check for Books';
  const hardcoverEffective = hardcoverConnected === true && includeHardcover;

  return (
    <CheckProvidersModalShell
      title={actionLabel}
      entityName={narratorName}
      bookCountLabel={`${bookCount} owned ${bookCount === 1 ? 'book' : 'books'}`}
      audibleRegion={audibleRegion}
      lastCheckedLabel={
        lastCheckedText
          ? `Last checked ${lastCheckedText}${lastCheckedIncludedHardcover === true ? ' (Audible + Hardcover)' : ''}`
          : null
      }
      submitting={submitting}
      confirmDisabled={hardcoverConnected === null}
      confirmBusyLabel="Checking…"
      onClose={onClose}
      onConfirm={onConfirm}
    >
      <div className="space-y-2.5">
        <p className="text-[11px] font-medium uppercase tracking-wider text-stone-400">
          Discovery Providers
        </p>

        <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-sm font-medium text-stone-100">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
              Audible ({regionUpper})
            </span>
            <span className="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-300">
              Always included
            </span>
          </div>
          <ul className="mt-2 list-disc space-y-1.5 pl-6 text-xs text-stone-300 marker:text-amber-400/70">
            <li>
              Searches the Audible catalog for released and upcoming audiobooks narrated by{' '}
              <strong className="font-medium text-stone-100">{narratorName}</strong> that are not
              yet in your library.
            </li>
            <li>
              Provides authoritative audiobook durations, Audible star ratings and review counts,
              and full narrator lists for the{' '}
              <strong className="font-medium text-stone-100">Solo &amp; Duo</strong> filter.
            </li>
          </ul>
        </div>

        <div
          className={`rounded-xl border p-3.5 transition ${
            hardcoverEffective
              ? 'border-emerald-500/35 bg-emerald-500/5'
              : 'border-stone-800 bg-stone-950/60'
          }`}
        >
          <div className="flex items-center justify-between gap-3">
            <label
              htmlFor={hardcoverToggleId}
              className={`flex min-w-0 items-center gap-2 text-sm font-medium ${
                hardcoverConnected === false
                  ? 'cursor-not-allowed text-stone-400'
                  : 'cursor-pointer text-stone-100'
              }`}
            >
              <Sparkles
                className={`h-4 w-4 shrink-0 ${
                  hardcoverEffective ? 'text-emerald-400' : 'text-stone-500'
                }`}
                aria-hidden="true"
              />
              <span>Include Hardcover</span>
              <span className="rounded-full bg-stone-800 px-2 py-0.5 text-[10px] font-medium text-stone-400">
                Optional
              </span>
            </label>

            {hardcoverConnected === null ? (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-stone-800 px-2 py-0.5 text-[10px] font-medium text-stone-400">
                <Loader2 className="h-2.5 w-2.5 animate-spin" aria-hidden="true" />
                Checking…
              </span>
            ) : (
              <SettingSwitch
                id={hardcoverToggleId}
                size="sm"
                tone="emerald"
                checked={hardcoverEffective}
                label="Include Hardcover in narrator discovery"
                disabled={submitting || hardcoverConnected === false}
                onCheckedChange={onToggleIncludeHardcover}
              />
            )}
          </div>

          {hardcoverConnected === false ? (
            <p className="mt-2 text-xs text-stone-400">
              No Hardcover API token is connected in Settings. Connect Hardcover to optionally
              supplement Audible with community-tracked audiobook editions.
            </p>
          ) : (
            <div className="mt-2.5 space-y-2 text-xs text-stone-300">
              <p className="text-stone-300">
                Queries Hardcover audiobook editions credited to this narrator (strictly filtered to
                the <strong className="font-medium text-stone-100">Narrator</strong> role so books
                they only wrote are excluded) and merges any missing titles into the Audible
                results.
              </p>
              <ul className="list-disc space-y-1 pl-5 text-stone-400 marker:text-stone-600">
                <li>
                  <strong className="font-medium text-stone-200">What it adds:</strong> non-Audible
                  or direct-to-listener releases (such as Soundbooth Theater, GraphicAudio, or
                  regional exclusives) and early upcoming announcements not yet listed on Audible.
                </li>
                <li>
                  <strong className="font-medium text-stone-200">Audible always wins:</strong> when
                  both providers have the same book, Audible&apos;s metadata, duration, ratings, and
                  full narrator list are kept.
                </li>
                <li>
                  <strong className="font-medium text-stone-200">Things to know:</strong> Hardcover
                  is community-curated, so Hardcover-only entries may have book-wide (print + ebook
                  + audio) ratings and occasionally incomplete co-narrator credits when using the
                  Solo &amp; Duo filter.
                </li>
              </ul>
              <p className="flex items-center gap-1.5 text-[11px] text-stone-400">
                <Info className="h-3.5 w-3.5 shrink-0 text-stone-500" aria-hidden="true" />
                <span>Your Hardcover preference is saved to your account for future checks.</span>
              </p>
            </div>
          )}
        </div>
      </div>

      <div className="space-y-2 rounded-xl border border-stone-800 bg-stone-950/60 px-3.5 py-3 text-xs text-stone-400">
        <div className="flex items-start gap-2.5">
          <Database className="mt-0.5 h-4 w-4 shrink-0 text-stone-400" aria-hidden="true" />
          <p>
            <strong className="font-medium text-stone-200">Results are saved automatically.</strong>{' '}
            Discovered books are cached in the database so they stay visible after page refreshes
            and clear automatically as you add books to your library.
          </p>
        </div>
        <div className="flex items-start gap-2.5">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-stone-400" aria-hidden="true" />
          <p>
            <strong className="font-medium text-stone-200">No library files are modified.</strong>{' '}
            Your audio files, embedded tags, covers, and match status stay untouched.
          </p>
        </div>
      </div>
    </CheckProvidersModalShell>
  );
}
