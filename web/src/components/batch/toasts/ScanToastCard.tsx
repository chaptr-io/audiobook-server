import {
  AlertCircle,
  Ban,
  ChevronDown,
  ChevronUp,
  Loader2,
  RefreshCw,
  RotateCw,
  Square,
  X,
} from 'lucide-react';
import { Fragment, memo } from 'react';
import { formatClock } from '../../../lib/format';
import { formatItemRate, isScanRunning } from '../../../lib/toast-stack';
import type { ScanBookAction, ScanProgress } from '../../../types/api';
import { formatScanCompletedSummary } from '../batch-toast-utils';
import { type ScanActionFilter, ScanChangedBooksList } from '../ScanChangedBooksList';
import { ScanDiagnosticsPanel } from './ScanDiagnosticsPanel';
import { getToastCardClassName, ToastStartedAt } from './ToastDiagnosticsPrimitives';

interface ScanToastCardProps {
  scan: ScanProgress;
  nowMs: number;
  isAdmin: boolean;
  isExpanded: boolean;
  isCancelling: boolean;
  isRetrying?: boolean;
  activeFilter: ScanActionFilter;
  isLoadingItems: boolean;
  loadError?: string;
  hasLoadScanItems: boolean;
  onToggleDetails: (scan: ScanProgress, targetFilter?: ScanActionFilter) => void;
  onSelectFilter: (scan: ScanProgress, targetFilter: ScanActionFilter) => void;
  onLoadAllItems: (runId: string) => void;
  onCancelScan?: (runId: string) => void;
  onRetryScan?: (scan: ScanProgress) => void;
  onDismissScan?: (runId: string) => void;
  onNavigate?: () => void;
}

export const ScanToastCard = memo(function ScanToastCard({
  scan,
  nowMs,
  isAdmin,
  isExpanded,
  isCancelling,
  isRetrying = false,
  activeFilter,
  isLoadingItems,
  loadError,
  hasLoadScanItems,
  onToggleDetails,
  onSelectFilter,
  onLoadAllItems,
  onCancelScan,
  onRetryScan,
  onDismissScan,
  onNavigate,
}: ScanToastCardProps) {
  const running = isScanRunning(scan.phase);
  const isCancelled = scan.phase === 'cancelled';
  const isError = scan.phase === 'failed' || scan.phase === 'aborted';
  const scopeName = scan.libraryName ?? 'Library';
  const totalChanges = scan.booksAdded + scan.booksUpdated + scan.booksMissing;
  const canExpandChanges =
    !running &&
    totalChanges > 0 &&
    ((scan.changedBooks?.length ?? 0) > 0 || (isAdmin && hasLoadScanItems));
  const hasDiagnosticsData =
    running ||
    scan.processedBooks > 0 ||
    scan.tracksScanned > 0 ||
    scan.tracksSkipped > 0 ||
    (scan.recentBooks?.length ?? 0) > 0;
  const canExpand = running || canExpandChanges || hasDiagnosticsData;
  const showExpanded = isExpanded && canExpand;
  const allItems = scan.changedBooks ?? [];
  const categoryButtons: Array<{
    action: ScanBookAction;
    label: string;
    count: number;
    hoverClass: string;
  }> = [];
  if (scan.booksAdded > 0) {
    categoryButtons.push({
      action: 'added',
      label: `+${scan.booksAdded} added`,
      count: scan.booksAdded,
      hoverClass: 'hover:text-stone-200',
    });
  }
  if (scan.booksUpdated > 0) {
    categoryButtons.push({
      action: 'updated',
      label: `${scan.booksUpdated} updated`,
      count: scan.booksUpdated,
      hoverClass: 'hover:text-amber-300',
    });
  }
  if (scan.booksMissing > 0) {
    categoryButtons.push({
      action: 'missing',
      label: `${scan.booksMissing} missing`,
      count: scan.booksMissing,
      hoverClass: 'hover:text-rose-300',
    });
  }
  const scanStartedMs = Date.parse(scan.startedAt);
  const scanElapsedMs =
    running && Number.isFinite(scanStartedMs) ? Math.max(0, nowMs - scanStartedMs) : 0;
  const scanElapsedSec = Math.floor(scanElapsedMs / 1000);
  const scanningStartedMs = scan.scanningStartedAt ? Date.parse(scan.scanningStartedAt) : NaN;
  const scanningElapsedMs =
    running && Number.isFinite(scanningStartedMs)
      ? Math.max(0, nowMs - scanningStartedMs)
      : scanElapsedMs;
  const scanRateText =
    running && scan.phase === 'scanning' && scanningElapsedMs >= 1000 && scan.processedBooks > 0
      ? formatItemRate((scan.processedBooks * 1000) / scanningElapsedMs)
      : null;
  const percentText = scan.percent > 0 && scan.percent < 1 ? '<1%' : `${Math.round(scan.percent)}%`;

  let subtitle: string;
  if (running && isCancelling) {
    subtitle =
      scan.totalBooks > 0
        ? `Stopping at ${scan.processedBooks}/${scan.totalBooks}…`
        : 'Stopping scan…';
  } else if (scan.phase === 'discovering') {
    const files = scan.discoveredFiles ?? 0;
    const dirs = scan.discoveredDirs ?? 0;
    subtitle =
      files > 0 || dirs > 0
        ? `Discovering… ${files.toLocaleString()} files in ${dirs.toLocaleString()} folders`
        : 'Discovering audiobooks…';
  } else if (scan.phase === 'scanning') {
    const countPart =
      scan.totalBooks > 0 ? `${scan.processedBooks}/${scan.totalBooks}` : 'Scanning files…';
    const ratePart = scanRateText ? ` • ${scanRateText}` : '';
    const addedPart = scan.booksAdded > 0 ? ` • +${scan.booksAdded} new` : '';
    const titlePart = scan.currentBookTitle ? ` • ${scan.currentBookTitle}` : '';
    subtitle = `${countPart}${ratePart}${addedPart}${titlePart}`;
  } else if (scan.phase === 'finalizing') {
    subtitle = 'Finalizing library…';
  } else if (scan.phase === 'completed') {
    subtitle = formatScanCompletedSummary(scan);
  } else if (isCancelled) {
    subtitle =
      scan.totalBooks > 0
        ? `Stopped at ${scan.processedBooks}/${scan.totalBooks} books`
        : 'Scan cancelled';
  } else {
    subtitle = scan.error ?? 'Scan did not complete';
  }

  const showExpandableSummary =
    (scan.phase === 'completed' || isCancelled) && canExpandChanges && categoryButtons.length > 0;

  return (
    <div className={getToastCardClassName()}>
      <div
        className={`p-2.5 ${canExpand ? 'cursor-pointer transition hover:bg-stone-800/30' : ''}`}
        onClick={canExpand ? () => onToggleDetails(scan, 'all') : undefined}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            {running ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-amber-400" />
            ) : isCancelled ? (
              <Ban className="h-4 w-4 shrink-0 text-stone-400" />
            ) : isError ? (
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
            ) : (
              <RefreshCw className="h-4 w-4 shrink-0 theme-accent-2-text" />
            )}
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-stone-100">
                {running
                  ? isCancelling
                    ? `Cancelling ${scopeName}`
                    : `Scanning ${scopeName}`
                  : scan.phase === 'completed'
                    ? `Scanned ${scopeName}`
                    : isCancelled
                      ? `Scan Cancelled • ${scopeName}`
                      : scan.phase === 'aborted'
                        ? `Scan Aborted • ${scopeName}`
                        : `Scan Failed • ${scopeName}`}
              </div>
              {showExpandableSummary ? (
                <div className="flex flex-wrap items-center gap-x-1 text-[11px] text-stone-400">
                  {isCancelled && scan.totalBooks > 0 && (
                    <>
                      <span>
                        Stopped at {scan.processedBooks}/{scan.totalBooks}
                      </span>
                      <span aria-hidden="true">•</span>
                    </>
                  )}
                  {categoryButtons.map((seg, idx) => (
                    <Fragment key={seg.action}>
                      {idx > 0 && <span aria-hidden="true">•</span>}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleDetails(scan, seg.action);
                        }}
                        className={`cursor-pointer transition ${seg.hoverClass}`}
                        title={`Show ${seg.action} books`}
                      >
                        {seg.label}
                      </button>
                    </Fragment>
                  ))}
                </div>
              ) : (
                <div className="truncate text-[11px] text-stone-400" title={subtitle}>
                  {subtitle}
                </div>
              )}
            </div>
          </div>

          {running ? (
            <div className="flex shrink-0 items-center gap-1">
              <span className="font-mono text-[11px] font-medium tabular-nums text-stone-300">
                {scan.totalBooks > 0
                  ? `${percentText} · ${formatClock(scanElapsedSec)}`
                  : formatClock(scanElapsedSec)}
              </span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleDetails(scan, 'all');
                }}
                title={showExpanded ? 'Hide scan diagnostics' : 'Show live scan diagnostics'}
                aria-label={showExpanded ? 'Hide scan diagnostics' : 'Show live scan diagnostics'}
                aria-expanded={showExpanded}
                className="rounded-lg p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-200"
              >
                {showExpanded ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </button>
              {isAdmin && onCancelScan && (
                <button
                  type="button"
                  disabled={isCancelling}
                  onClick={(e) => {
                    e.stopPropagation();
                    onCancelScan(scan.runId);
                  }}
                  title={isCancelling ? 'Stopping scan…' : 'Cancel scan'}
                  className="inline-flex items-center gap-1 rounded-lg border border-stone-700/80 bg-stone-800/80 px-2 py-1 text-[11px] font-medium text-stone-300 transition hover:border-rose-500/40 hover:bg-rose-500/15 hover:text-rose-300 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Square className="h-2.5 w-2.5 fill-current" />
                  <span>{isCancelling ? 'Stopping…' : 'Cancel'}</span>
                </button>
              )}
            </div>
          ) : (
            <div className="flex shrink-0 items-center gap-1">
              {canExpand && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleDetails(scan, 'all');
                  }}
                  title={
                    showExpanded
                      ? 'Hide scan details'
                      : canExpandChanges
                        ? 'Show changed books'
                        : 'Show scan details'
                  }
                  aria-label={
                    showExpanded
                      ? 'Hide scan details'
                      : canExpandChanges
                        ? 'Show changed books'
                        : 'Show scan details'
                  }
                  aria-expanded={showExpanded}
                  className="rounded-lg p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-200"
                >
                  {showExpanded ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </button>
              )}
              {(isCancelled || isError) && isAdmin && onRetryScan && (
                <button
                  type="button"
                  disabled={isRetrying}
                  onClick={(e) => {
                    e.stopPropagation();
                    onRetryScan(scan);
                  }}
                  title={isRetrying ? 'Retrying scan…' : `Retry scan for ${scopeName}`}
                  className="inline-flex items-center gap-1 rounded-lg border border-stone-700/80 bg-stone-800/80 px-2 py-1 text-[11px] font-medium text-stone-200 transition hover:border-amber-500/50 hover:bg-amber-500/15 hover:text-amber-300 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <RotateCw className={`h-3 w-3 ${isRetrying ? 'animate-spin' : ''}`} />
                  <span>{isRetrying ? 'Retrying…' : 'Retry'}</span>
                </button>
              )}
              {onDismissScan && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDismissScan(scan.runId);
                  }}
                  aria-label="Dismiss scan notification"
                  title="Dismiss"
                  className="shrink-0 rounded-lg p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          )}
        </div>

        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-stone-800">
          {scan.phase === 'discovering' && !isCancelling ? (
            <div className="indeterminate-bar h-full rounded-full bg-amber-400" />
          ) : (
            <div
              className={`h-full transition-all duration-300 ${
                isError
                  ? 'bg-rose-500'
                  : isCancelled
                    ? 'bg-stone-500'
                    : scan.phase === 'completed'
                      ? 'theme-accent-2-bar'
                      : 'bg-amber-400'
              }`}
              style={{
                width: `${scan.percent > 0 ? Math.min(100, Math.max(2, scan.percent)) : 0}%`,
              }}
            />
          )}
        </div>

        <ToastStartedAt startedAt={scan.startedAt} className="mt-1" />

        {isError && scan.error && <p className="mt-1.5 text-[11px] text-rose-300">{scan.error}</p>}
      </div>

      {showExpanded &&
        (running || !canExpandChanges ? (
          <ScanDiagnosticsPanel scan={scan} nowMs={nowMs} />
        ) : (
          <ScanChangedBooksList
            items={allItems}
            booksAdded={scan.booksAdded}
            booksUpdated={scan.booksUpdated}
            booksMissing={scan.booksMissing}
            activeFilter={activeFilter}
            onSelectFilter={(filter) => onSelectFilter(scan, filter)}
            isLoading={isLoadingItems}
            loadError={loadError}
            truncated={scan.changedBooksTruncated}
            canLoadAll={isAdmin && hasLoadScanItems}
            onLoadAll={() => onLoadAllItems(scan.runId)}
            onNavigate={onNavigate}
            variant="toast"
          />
        ))}
    </div>
  );
});
