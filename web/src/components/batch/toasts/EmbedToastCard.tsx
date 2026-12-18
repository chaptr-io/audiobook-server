import {
  AlertCircle,
  Ban,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  FileAudio,
  Loader2,
  RotateCw,
  Square,
  X,
} from 'lucide-react';
import { memo } from 'react';
import { Link } from 'react-router-dom';
import { formatByteProgress, formatClock, formatTransferRate } from '../../../lib/format';
import { isEmbedRunning } from '../../../lib/toast-stack';
import type { EmbedJob } from '../../../types/api';
import {
  EMBED_STORAGE_WAIT_THRESHOLD_SEC,
  formatEmbedRunningSubtitle,
  getEmbedStageLabel,
  isEmbedWaitingForFirstByte,
} from '../batch-toast-utils';
import {
  computeByteEtaSec,
  DiagnosticsHeaderRow,
  DiagnosticsMetricCard,
  getToastCardClassName,
  ToastStartedAt,
} from './ToastDiagnosticsPrimitives';

interface EmbedToastCardProps {
  embed: EmbedJob;
  nowMs: number;
  isAdmin: boolean;
  isExpanded: boolean;
  isCancelling: boolean;
  isRetrying?: boolean;
  onToggleExpand: () => void;
  onCancelEmbed?: (bookId: string) => void;
  onRetryEmbed?: (embed: EmbedJob) => void;
  onDismissEmbed?: (jobId: string) => void;
  onNavigate?: () => void;
}

export const EmbedToastCard = memo(function EmbedToastCard({
  embed,
  nowMs,
  isAdmin,
  isExpanded,
  isCancelling,
  isRetrying = false,
  onToggleExpand,
  onCancelEmbed,
  onRetryEmbed,
  onDismissEmbed,
  onNavigate,
}: EmbedToastCardProps) {
  const isRunning = isEmbedRunning(embed.status);
  const isCancelled = embed.status === 'cancelled';
  const isFailed = embed.status === 'failed';
  const startedMs = Date.parse(embed.startedAt);
  const finishedMs = embed.finishedAt ? Date.parse(embed.finishedAt) : NaN;
  const elapsedSec =
    isRunning && Number.isFinite(startedMs)
      ? Math.max(0, Math.floor((nowMs - startedMs) / 1000))
      : !isRunning && Number.isFinite(startedMs) && Number.isFinite(finishedMs)
        ? Math.max(0, Math.floor((finishedMs - startedMs) / 1000))
        : 0;
  const waitingForStorage =
    isRunning &&
    isEmbedWaitingForFirstByte(embed) &&
    elapsedSec >= EMBED_STORAGE_WAIT_THRESHOLD_SEC;
  const stageLabel = isCancelling
    ? 'Stopping embed…'
    : getEmbedStageLabel(embed.stage, { waitingForStorage });
  const byteProgressText = formatByteProgress(embed.transferredBytes, embed.totalBytes);
  const speedText = formatTransferRate(embed.transferBytesPerSec);
  const etaSec = isRunning
    ? computeByteEtaSec(embed.transferredBytes, embed.totalBytes, embed.transferBytesPerSec)
    : null;
  const subtitle = isRunning
    ? isCancelling
      ? 'Stopping embed…'
      : formatEmbedRunningSubtitle(embed, elapsedSec)
    : isCancelled || isFailed
      ? 'Original file untouched'
      : `Embedded into ${embed.totalTracks} ${
          embed.totalTracks === 1 ? 'audio file' : 'audio files'
        }`;

  return (
    <div className={getToastCardClassName()}>
      <div
        className="cursor-pointer p-2.5 transition hover:bg-stone-800/30"
        onClick={(e) => {
          if ((e.target as HTMLElement).closest('button, a')) return;
          onToggleExpand();
        }}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            {isRunning ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-amber-400" />
            ) : isCancelled ? (
              <Ban className="h-4 w-4 shrink-0 text-stone-400" />
            ) : isFailed ? (
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
            ) : (
              <FileAudio className="h-4 w-4 shrink-0 theme-accent-2-text" />
            )}
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-stone-100">
                {isRunning
                  ? isCancelling
                    ? 'Cancelling Embed'
                    : 'Embedding Metadata'
                  : isCancelled
                    ? 'Embed Cancelled'
                    : isFailed
                      ? 'Embed Failed'
                      : 'Metadata Embedded'}
              </div>
              <div
                className="truncate text-[11px] font-medium text-stone-300"
                title={embed.bookTitle}
              >
                {embed.bookTitle}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <span className="font-mono text-[11px] font-medium tabular-nums text-stone-300">
              {isRunning ? `${embed.percent}% · ${formatClock(elapsedSec)}` : `${embed.percent}%`}
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleExpand();
              }}
              title={isExpanded ? 'Hide embed details' : 'Show embed diagnostics'}
              aria-label={isExpanded ? 'Hide embed details' : 'Show embed diagnostics'}
              className="rounded-lg p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-200"
            >
              {isExpanded ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronUp className="h-3.5 w-3.5" />
              )}
            </button>
            {isRunning && isAdmin && onCancelEmbed && (
              <button
                type="button"
                disabled={isCancelling}
                onClick={(e) => {
                  e.stopPropagation();
                  onCancelEmbed(embed.bookId);
                }}
                title={isCancelling ? 'Stopping embed…' : 'Cancel embed'}
                className="inline-flex items-center gap-1 rounded-lg border border-stone-700/80 bg-stone-800/80 px-2 py-1 text-[11px] font-medium text-stone-300 transition hover:border-rose-500/40 hover:bg-rose-500/15 hover:text-rose-300 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Square className="h-2.5 w-2.5 fill-current" />
                <span>{isCancelling ? 'Stopping…' : 'Cancel'}</span>
              </button>
            )}
            {(isCancelled || isFailed) && isAdmin && onRetryEmbed && (
              <button
                type="button"
                disabled={isRetrying}
                onClick={(e) => {
                  e.stopPropagation();
                  onRetryEmbed(embed);
                }}
                title={isRetrying ? 'Retrying embed…' : 'Retry embed'}
                className="inline-flex items-center gap-1 rounded-lg border border-stone-700/80 bg-stone-800/80 px-2 py-1 text-[11px] font-medium text-stone-200 transition hover:border-amber-500/50 hover:bg-amber-500/15 hover:text-amber-300 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <RotateCw className={`h-3 w-3 ${isRetrying ? 'animate-spin' : ''}`} />
                <span>{isRetrying ? 'Retrying…' : 'Retry'}</span>
              </button>
            )}
            {!isRunning && onDismissEmbed && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onDismissEmbed(embed.jobId);
                }}
                title="Dismiss"
                className="rounded-lg p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        <div className="mt-1 truncate text-[11px] text-stone-400" title={subtitle}>
          {subtitle}
        </div>

        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-stone-800">
          {isRunning && !isCancelling && isEmbedWaitingForFirstByte(embed) ? (
            <div className="indeterminate-bar h-full rounded-full bg-amber-400" />
          ) : (
            <div
              className={`h-full transition-all duration-300 ${
                isFailed
                  ? 'bg-rose-500'
                  : isCancelled
                    ? 'bg-stone-500'
                    : embed.status === 'completed'
                      ? 'theme-accent-2-bar'
                      : 'bg-amber-400'
              }`}
              style={{ width: `${Math.max(4, embed.percent)}%` }}
            />
          )}
        </div>

        <ToastStartedAt startedAt={embed.startedAt} className="mt-1" />

        {isFailed && embed.error && (
          <p className="mt-1.5 text-[11px] text-rose-300">{embed.error}</p>
        )}
      </div>

      {isExpanded && (
        <div className="space-y-1.5 border-t border-stone-800 bg-stone-950/70 px-2.5 py-2 text-[11px]">
          <DiagnosticsHeaderRow
            label={stageLabel}
            etaSec={etaSec}
            rightText={
              etaSec == null && elapsedSec > 0
                ? `${isRunning ? 'Elapsed' : 'Duration'} ${formatClock(elapsedSec)}`
                : null
            }
          />

          <div className="grid grid-cols-2 gap-1.5">
            <DiagnosticsMetricCard
              label="Tracks"
              value={`${embed.currentTrack} / ${Math.max(1, embed.totalTracks)}`}
              detail={`${embed.percent}% complete`}
            />
            <DiagnosticsMetricCard
              label="Transfer"
              value={byteProgressText ?? (isRunning ? 'Waiting…' : 'Done')}
              detail={
                speedText ??
                (waitingForStorage ? 'Waiting for storage' : isRunning ? 'Preparing…' : 'Complete')
              }
            />
          </div>

          <Link
            to={`/books/${encodeURIComponent(embed.bookId)}`}
            onClick={() => onNavigate?.()}
            className="group flex items-start gap-2 rounded-lg border border-stone-800/80 bg-stone-900/60 px-2.5 py-1.5 transition hover:border-amber-500/40 hover:bg-stone-800/70 active:bg-stone-800"
          >
            <span
              className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md ${
                isRunning
                  ? 'bg-amber-500/15 text-amber-400'
                  : isFailed
                    ? 'bg-rose-500/15 text-rose-400'
                    : isCancelled
                      ? 'bg-stone-800 text-stone-400'
                      : 'theme-accent-2-pill'
              }`}
            >
              {isRunning ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : isFailed ? (
                <AlertCircle className="h-3 w-3" />
              ) : isCancelled ? (
                <Ban className="h-3 w-3" />
              ) : (
                <CheckCircle2 className="h-3 w-3" />
              )}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-xs font-medium text-stone-100 group-hover:text-amber-300">
                  {embed.bookTitle}
                </span>
                <span className="shrink-0 rounded bg-stone-800/90 px-1 py-px text-[9px] font-medium text-stone-400">
                  Book
                </span>
                <span
                  className={`shrink-0 rounded px-1 py-px text-[9px] font-medium ${
                    isRunning
                      ? 'bg-amber-500/15 text-amber-300'
                      : isFailed
                        ? 'bg-rose-500/15 text-rose-300'
                        : isCancelled
                          ? 'bg-stone-800 text-stone-400'
                          : 'theme-accent-2-pill'
                  }`}
                >
                  {isRunning
                    ? isCancelling
                      ? 'Stopping'
                      : 'Embedding'
                    : isFailed
                      ? 'Failed'
                      : isCancelled
                        ? 'Cancelled'
                        : 'Embedded'}
                </span>
              </div>
              <p className="mt-0.5 truncate text-[11px] leading-tight text-stone-400">
                {isFailed && embed.error ? embed.error : subtitle}
              </p>
            </div>
            <ChevronRight className="h-3.5 w-3.5 shrink-0 self-center text-stone-500 transition group-hover:translate-x-0.5 group-hover:text-amber-300" />
          </Link>
        </div>
      )}
    </div>
  );
});
