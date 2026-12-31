import {
  AlertTriangle,
  CheckCircle2,
  FolderSearch,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { AUDIBLE_REGION_LABELS } from '../../lib/inbox-helpers';
import type { AudibleRegion, InboxStagedItem } from '../../types/api';
import { Modal } from '../ui/Modal';

export interface InboxScanConfirmOptions {
  skipMatched: boolean;
}

export interface InboxScanConfirmModalProps {
  inboxPath: string | null;
  region: AudibleRegion;
  autoQuickMatch: boolean;
  items: InboxStagedItem[];
  liveInboxCount: number;
  scannedAt: string | null;
  starting: boolean;
  onConfirm: (options: InboxScanConfirmOptions) => void;
  onClose: () => void;
}

export function InboxScanConfirmModal({
  inboxPath,
  region,
  autoQuickMatch,
  items,
  liveInboxCount,
  scannedAt,
  starting,
  onConfirm,
  onClose,
}: InboxScanConfirmModalProps) {
  const [skipMatched, setSkipMatched] = useState(true);

  const hasStagedItems = items.length > 0;
  const autoMatchedCount = items.filter((it) => it.matchStatus === 'matched').length;
  const manualMatchedCount = items.filter((it) => it.matchStatus === 'manual').length;
  const alreadyMatchedCount = autoMatchedCount + manualMatchedCount;
  const lowConfidenceCount = items.filter((it) => it.matchStatus === 'low_confidence').length;
  const unmatchedCount = items.filter((it) => it.matchStatus === 'unmatched').length;
  const rescanCount = items.length - alreadyMatchedCount;
  const allAlreadyMatched = hasStagedItems && alreadyMatchedCount === items.length;

  const regionLabel =
    AUDIBLE_REGION_LABELS.find((entry) => entry.value === region)?.label ??
    `Audible (${region.toUpperCase()})`;

  return (
    <Modal
      onClose={onClose}
      disableClose={starting}
      ariaLabelledBy="inbox-scan-modal-title"
      backdropClassName="animate-backdrop-in"
      panelClassName="animate-modal-in max-w-lg rounded-2xl border border-stone-800 bg-stone-900 theme-modal-shadow"
    >
      <div className="flex shrink-0 items-start justify-between gap-3 border-b border-stone-800 px-5 py-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
            <RefreshCw className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h3 id="inbox-scan-modal-title" className="text-base font-semibold text-stone-100">
              {hasStagedItems ? 'Rescan Inbox?' : 'Scan Inbox?'}
            </h3>
            <p className="truncate text-xs text-stone-400">
              {inboxPath ? (
                <span className="font-mono text-stone-300">{inboxPath}</span>
              ) : (
                'Inspect inbox audiobooks and stage them for import.'
              )}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            if (!starting) onClose();
          }}
          disabled={starting}
          aria-label="Close scan confirmation"
          className="shrink-0 rounded-lg p-1.5 text-stone-400 hover:bg-stone-800 hover:text-stone-200 disabled:opacity-50"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
        {/* Current Inbox Status */}
        <div className="rounded-xl border border-stone-800 bg-stone-950/70 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-stone-200">
              {hasStagedItems
                ? `${items.length} ${items.length === 1 ? 'book' : 'books'} currently scanned`
                : liveInboxCount > 0
                  ? `${liveInboxCount} ${liveInboxCount === 1 ? 'audiobook' : 'audiobooks'} waiting in inbox`
                  : 'No books currently staged'}
            </span>
            {scannedAt && (
              <span className="text-[11px] text-stone-500 tabular-nums">
                Last scanned {new Date(scannedAt).toLocaleTimeString()}
              </span>
            )}
          </div>

          {hasStagedItems ? (
            <div className="mt-2.5 flex flex-wrap gap-1.5 text-[11px]">
              {alreadyMatchedCount > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 font-medium text-emerald-300 ring-1 ring-emerald-500/25">
                  <CheckCircle2 className="h-3 w-3 shrink-0" />
                  {alreadyMatchedCount} matched
                  {manualMatchedCount > 0 ? ` (${manualMatchedCount} manual)` : ''}
                </span>
              )}
              {lowConfidenceCount > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 font-medium text-amber-300 ring-1 ring-amber-500/25">
                  {lowConfidenceCount} low confidence
                </span>
              )}
              {unmatchedCount > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-stone-800 px-2 py-0.5 font-medium text-stone-300 ring-1 ring-stone-700">
                  {unmatchedCount} unmatched
                </span>
              )}
            </div>
          ) : (
            <p className="mt-1 text-xs text-stone-400">
              {liveInboxCount > 0
                ? 'These books have not been probed or matched yet.'
                : 'Scanning will check your inbox folder for any newly added audiobooks.'}
            </p>
          )}
        </div>

        {/* What Will Happen */}
        <div className="space-y-2">
          <h4 className="text-[11px] font-semibold uppercase tracking-wider text-stone-400">
            What this scan will do
          </h4>
          <ul className="space-y-2 text-xs text-stone-300">
            <li className="flex items-start gap-2.5">
              <FolderSearch className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
              <span>
                <strong className="font-medium text-stone-200">Discover &amp; probe files:</strong>{' '}
                Checks for new, modified, or removed audiobooks and reads audio tags, durations,
                covers, and local <span className="font-mono text-stone-200">metadata.json</span>{' '}
                sidecars.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
              <span>
                <strong className="font-medium text-stone-200">Metadata matching:</strong>{' '}
                {autoQuickMatch ? (
                  <>
                    Runs Quick Match using{' '}
                    <span className="font-medium text-stone-200">{regionLabel}</span> and your
                    configured metadata providers.
                  </>
                ) : (
                  'Auto Quick Match is off — stages books using local audio tags, folder names, and sidecars only.'
                )}
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-400" />
              <span>
                <strong className="font-medium text-stone-200">
                  Library routing &amp; checks:
                </strong>{' '}
                Suggests target libraries (subfolder, existing series, routing rules, author/genre
                match, or default library) and checks for duplicates or destination conflicts.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
              <span>
                <strong className="font-medium text-stone-200">Non-destructive:</strong> No files on
                disk are moved, renamed, or deleted until you click{' '}
                <span className="font-medium text-stone-200">Import Selected</span>.
              </span>
            </li>
          </ul>
        </div>

        {/* Skip Already-Matched Option */}
        <div className="space-y-2.5 rounded-xl border border-stone-800 bg-stone-950/50 p-3.5">
          <label
            htmlFor="inbox-scan-skip-matched"
            className="flex cursor-pointer items-start gap-2.5 text-xs"
          >
            <input
              id="inbox-scan-skip-matched"
              name="skipMatched"
              type="checkbox"
              checked={skipMatched}
              disabled={starting}
              onChange={(e) => setSkipMatched(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-stone-700 bg-stone-900 accent-amber-500"
            />
            <span className="space-y-1">
              <strong className="block font-medium text-stone-100">
                Skip books already matched
              </strong>
              {hasStagedItems && alreadyMatchedCount > 0 ? (
                skipMatched ? (
                  <span className="block text-stone-400">
                    {allAlreadyMatched
                      ? `All ${alreadyMatchedCount} currently scanned ${alreadyMatchedCount === 1 ? 'book is' : 'books are'} already matched and will be kept as-is (preserving matches and staged edits). Only newly added, modified, or removed files will be updated.`
                      : `${alreadyMatchedCount} already-matched ${alreadyMatchedCount === 1 ? 'book' : 'books'} with unchanged files will be kept as-is (preserving matches and staged edits). ${rescanCount} unmatched or low-confidence ${rescanCount === 1 ? 'book' : 'books'} and any newly added or modified files will be scanned.`}
                  </span>
                ) : (
                  <span className="block text-stone-400">
                    Every book in the inbox will be re-probed and re-matched from scratch.
                  </span>
                )
              ) : (
                <span className="block text-stone-400">
                  Keeps unchanged auto-matched and manually matched books as-is, and skips
                  re-matching books that already have a matched sidecar on disk.
                </span>
              )}
            </span>
          </label>

          {!skipMatched && hasStagedItems && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
              <span>
                Re-scanning all {items.length} currently scanned{' '}
                {items.length === 1 ? 'book' : 'books'} from scratch will overwrite existing
                matches, manual matches, and any unsaved edits to staged items.
              </span>
            </div>
          )}
        </div>
      </div>

      <div className="flex shrink-0 items-center justify-end gap-2.5 border-t border-stone-800 px-5 py-3.5">
        <button
          type="button"
          onClick={onClose}
          disabled={starting}
          className="rounded-xl border border-stone-700 bg-stone-800/80 px-4 py-2 text-xs font-medium text-stone-200 transition hover:bg-stone-700 disabled:opacity-50"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={() => onConfirm({ skipMatched })}
          disabled={starting}
          className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {starting ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <RefreshCw className="h-3.5 w-3.5" />
          )}
          {hasStagedItems ? 'Start Rescan' : 'Start Scan'}
        </button>
      </div>
    </Modal>
  );
}
