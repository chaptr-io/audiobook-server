import { Clock, FolderSearch, Layers } from 'lucide-react';
import type { ScanActiveBook, ScanActiveBookStage, ScanProgress } from '../../../types/api';
import {
  computeItemEtaSec,
  DiagnosticsHeaderRow,
  DiagnosticsMetricCard,
  formatDurationMs,
} from './ToastDiagnosticsPrimitives';

interface ScanDiagnosticsPanelProps {
  scan: ScanProgress;
  nowMs: number;
}

const STAGE_LABELS: Record<ScanActiveBookStage, string> = {
  probing: 'Probing',
  chapters: 'Chapters',
  cover: 'Cover',
  metadata: 'Metadata',
  saving: 'Saving',
};

function formatPhaseLabel(phase: ScanProgress['phase']): string {
  switch (phase) {
    case 'discovering':
      return 'Discovering files';
    case 'scanning':
      return 'Scanning & probing';
    case 'finalizing':
      return 'Finalizing library';
    case 'cancelling':
      return 'Cancelling';
    case 'completed':
      return 'Completed';
    case 'cancelled':
      return 'Cancelled';
    case 'aborted':
      return 'Aborted';
    case 'failed':
      return 'Failed';
  }
}

function formatActiveStage(book: ScanActiveBook): string {
  const base = STAGE_LABELS[book.stage] ?? book.stage;
  if (book.stage === 'probing' && book.totalTracks > 1) {
    return `${base} ${book.completedTracks}/${book.totalTracks}`;
  }
  return base;
}

export function ScanDiagnosticsPanel({ scan, nowMs }: ScanDiagnosticsPanelProps) {
  const activeBooks = scan.activeBooks ?? [];
  const recentBooks = scan.recentBooks ?? [];
  const unchangedBooks = Math.max(0, scan.processedBooks - scan.booksAdded - scan.booksUpdated);
  const totalProcessedTracks = scan.tracksScanned + scan.tracksSkipped;

  const scanningStartedMs = scan.scanningStartedAt
    ? Date.parse(scan.scanningStartedAt)
    : Date.parse(scan.startedAt);
  const scanningElapsedMs = Number.isFinite(scanningStartedMs)
    ? Math.max(0, nowMs - scanningStartedMs)
    : 0;
  const etaSec =
    scan.phase === 'scanning'
      ? computeItemEtaSec(scan.processedBooks, scan.totalBooks, scanningElapsedMs, 2)
      : null;

  return (
    <div className="thin-scrollbar max-h-72 space-y-1.5 overflow-y-auto border-t border-stone-800/90 bg-stone-950/60 px-2.5 pt-2 pb-3 text-[11px]">
      <DiagnosticsHeaderRow label={formatPhaseLabel(scan.phase)} etaSec={etaSec} />

      {/* Discovery telemetry */}
      {scan.phase === 'discovering' && (
        <div className="rounded-lg border border-stone-800/80 bg-stone-900/70 px-2.5 py-2">
          <div className="flex items-center justify-between gap-2 text-stone-300">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <FolderSearch className="h-3.5 w-3.5 shrink-0 text-amber-400/90" />
              Walking folders
            </span>
            <span className="font-mono text-[10px] tabular-nums text-stone-400">
              {(scan.discoveredFiles ?? 0).toLocaleString()} files ·{' '}
              {(scan.discoveredDirs ?? 0).toLocaleString()} dirs
            </span>
          </div>
          {scan.currentDir && (
            <div
              className="mt-1 truncate font-mono text-[10px] text-stone-500"
              title={scan.currentDir}
            >
              {scan.currentDir}
            </div>
          )}
        </div>
      )}

      {/* Summary counters */}
      {scan.phase !== 'discovering' && (
        <div className="grid grid-cols-2 gap-1.5">
          <DiagnosticsMetricCard
            label="Books"
            value={`${scan.processedBooks.toLocaleString()}${scan.totalBooks > 0 ? ` / ${scan.totalBooks.toLocaleString()}` : ''}`}
            detail={`+${scan.booksAdded} new · ${scan.booksUpdated} upd · ${unchangedBooks} same`}
          />
          <DiagnosticsMetricCard
            label="Tracks"
            value={`${totalProcessedTracks.toLocaleString()}${scan.totalTracks ? ` / ${scan.totalTracks.toLocaleString()}` : ''}`}
            detail={`${scan.tracksScanned} probed · ${scan.tracksSkipped} cached${scan.tracksMoved > 0 ? ` · ${scan.tracksMoved} moved` : ''}`}
          />
        </div>
      )}

      {/* Active in-flight workers */}
      {activeBooks.length > 0 && (
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[10px] font-medium uppercase tracking-wider text-stone-400">
            <span className="inline-flex items-center gap-1">
              <Layers className="h-3 w-3 text-amber-400/80" />
              Active workers
            </span>
            <span className="font-mono tabular-nums text-stone-500">
              {activeBooks.length}
              {scan.concurrency ? ` / ${scan.concurrency}` : ''}
            </span>
          </div>
          <div className="space-y-1">
            {activeBooks.map((book) => {
              const startedMs = Date.parse(book.startedAt);
              const elapsedMs = Number.isFinite(startedMs) ? Math.max(0, nowMs - startedMs) : 0;
              const elapsedColor =
                elapsedMs >= 30_000
                  ? 'text-rose-400'
                  : elapsedMs >= 10_000
                    ? 'text-amber-300'
                    : 'text-stone-400';
              return (
                <div
                  key={`${book.path}-${book.startedAt}`}
                  className="flex items-center justify-between gap-2 rounded-lg border border-stone-800/70 bg-stone-900/70 px-2 py-1"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium text-stone-200" title={book.path}>
                      {book.path}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <span className="rounded bg-stone-800 px-1.5 py-0.5 font-mono text-[10px] text-amber-300/90">
                      {formatActiveStage(book)}
                    </span>
                    <span className={`font-mono text-[10px] tabular-nums ${elapsedColor}`}>
                      {formatDurationMs(elapsedMs)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Recent completed books */}
      {recentBooks.length > 0 && (
        <div className="space-y-1">
          <div className="flex items-center gap-1 text-[10px] font-medium uppercase tracking-wider text-stone-400">
            <Clock className="h-3 w-3 text-stone-500" />
            <span>Recent books</span>
          </div>
          <div className="space-y-0.5">
            {recentBooks.map((book, idx) => {
              const durColor =
                book.durationMs >= 15_000
                  ? 'text-rose-400'
                  : book.durationMs >= 5_000
                    ? 'text-amber-300'
                    : 'text-stone-400';
              const actionColor =
                book.action === 'added'
                  ? 'theme-accent-2-text'
                  : book.action === 'updated'
                    ? 'text-amber-400'
                    : 'text-stone-500';
              const actionLabel =
                book.action === 'added' ? '+new' : book.action === 'updated' ? 'upd' : 'same';
              return (
                <div
                  key={`${book.path}-${idx}`}
                  className="flex items-center justify-between gap-2 rounded px-1.5 py-0.5 hover:bg-stone-900/70"
                >
                  <div className="min-w-0 flex-1 truncate text-stone-300" title={book.path}>
                    {book.title}
                    {book.trackCount > 1 && (
                      <span className="ml-1 text-[10px] text-stone-500">({book.trackCount}t)</span>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5 font-mono text-[10px] tabular-nums">
                    <span className={actionColor}>{actionLabel}</span>
                    <span className={durColor}>{formatDurationMs(book.durationMs)}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
