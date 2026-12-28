import {
  Activity,
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileText,
  Info,
  Pause,
  Play,
  RotateCw,
  Square,
  Undo2,
  X,
} from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { formatByteProgress, formatClock, formatTransferRate } from '../../../lib/format';
import { useScrollVirtualizer } from '../../../lib/useWindowVirtualizer';
import {
  formatItemRate,
  getBatchJobDetailLinkLabel,
  getBatchJobEntityLabel,
  getBatchJobItemHref,
  getBatchJobPrimaryTarget,
  getBatchJobResultHref,
  isBatchJobExecuting,
  isBatchJobPaused,
  isBatchJobPausing,
  isBatchJobQueued,
  isBatchJobRunning,
  type UndoRecycleBatchStatus,
} from '../../../lib/toast-stack';
import type { BatchJob, EmbedJob } from '../../../types/api';
import {
  EMBED_STORAGE_WAIT_THRESHOLD_SEC,
  formatEmbedRunningSubtitle,
  getEmbedStageLabel,
  isEmbedWaitingForFirstByte,
  JOB_LABELS,
  JobIcon,
} from '../batch-toast-utils';
import { ConvertDiagnosticsGrid, formatConvertCollapsedTelemetry } from './ConvertDiagnosticsPanel';
import { ExpandableTaskItemRow } from './ExpandableTaskItemRow';
import {
  computeByteEtaSec,
  computeConvertEtaSec,
  computeItemEtaSec,
  DiagnosticsHeaderRow,
  DiagnosticsMetricCard,
  getToastCardClassName,
  ToastStartedAt,
} from './ToastDiagnosticsPrimitives';

type BatchJobResultFilter = 'all' | 'succeeded' | 'skipped' | 'failed';
type BatchJobResultItem = BatchJob['results'][number];

const RESULTS_VIEWPORT_HEIGHT = 288; // Matches max-h-72 (18rem)
const RESULTS_OVERSCAN = 6;
const RESULT_ROW_GAP = 4;
const RESULT_ROW_HEIGHT_COMPACT = 36;
const RESULT_ROW_HEIGHT_WITH_MESSAGE = 52;
const EXPANDED_ROW_FALLBACK_HEIGHT = 136;

interface BatchJobResultRowProps {
  item: BatchJobResultItem;
  jobKind: BatchJob['kind'];
  entityLabel: string | null;
  libraryId: string | null;
  isExpanded: boolean;
  onToggle: (bookId: string) => void;
  rowMeasureRef?: (node: Element | null) => void;
  dataIndex?: number;
  onNavigate?: () => void;
  style?: React.CSSProperties;
}

const BatchJobResultRow = memo(function BatchJobResultRow({
  item,
  jobKind,
  entityLabel,
  libraryId,
  isExpanded,
  onToggle,
  rowMeasureRef,
  dataIndex,
  onNavigate,
  style,
}: BatchJobResultRowProps) {
  const itemHref = getBatchJobResultHref(jobKind, item, libraryId);
  const linkLabel = getBatchJobDetailLinkLabel(jobKind);
  const statusLabel =
    item.status === 'succeeded' ? 'Succeeded' : item.status === 'failed' ? 'Failed' : 'Skipped';
  const statusBadgeClass =
    item.status === 'succeeded'
      ? 'theme-accent-2-pill'
      : item.status === 'failed'
        ? 'bg-rose-500/15 text-rose-300'
        : 'bg-stone-800 text-stone-400';
  const iconBadgeClass =
    item.status === 'succeeded'
      ? 'theme-accent-2-pill'
      : item.status === 'failed'
        ? 'bg-rose-500/15 text-rose-400'
        : 'bg-stone-800 text-stone-400';

  const handleToggle = useCallback(() => {
    onToggle(item.bookId);
  }, [onToggle, item.bookId]);

  const hasExpandableDetails = Boolean(item.details && item.details.length > 0);
  const useDirectNavigate = Boolean(itemHref && !hasExpandableDetails);

  return (
    <ExpandableTaskItemRow
      icon={
        item.status === 'succeeded' ? (
          <CheckCircle2 className="h-3 w-3" />
        ) : item.status === 'failed' ? (
          <AlertCircle className="h-3 w-3" />
        ) : (
          <span className="h-1.5 w-1.5 rounded-full bg-current" />
        )
      }
      iconClassName={iconBadgeClass}
      title={item.title}
      entityLabel={entityLabel}
      statusLabel={statusLabel}
      statusBadgeClassName={statusBadgeClass}
      previewText={item.message}
      message={item.message}
      messageTone={item.status === 'failed' ? 'danger' : 'default'}
      details={item.details}
      href={itemHref}
      linkLabel={linkLabel}
      onNavigate={onNavigate}
      directNavigate={useDirectNavigate}
      trailingSlot={
        itemHref && hasExpandableDetails ? (
          <Link
            to={itemHref}
            onClick={(e) => {
              e.stopPropagation();
              onNavigate?.();
            }}
            title={`${linkLabel}: ${item.title}`}
            aria-label={`${linkLabel}: ${item.title}`}
            className="flex items-center justify-center rounded-md border border-stone-700/70 bg-stone-800/70 p-1.5 text-stone-300 transition hover:border-amber-500/40 hover:bg-amber-500/15 hover:text-amber-300"
          >
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        ) : undefined
      }
      isExpanded={isExpanded}
      onToggle={handleToggle}
      rowMeasureRef={rowMeasureRef}
      dataIndex={dataIndex}
      compact
      style={style}
    />
  );
});

interface BatchJobResultsListProps {
  jobId: string;
  items: BatchJobResultItem[];
  jobKind: BatchJob['kind'];
  entityLabel: string | null;
  libraryId: string | null;
  resetKey: string;
  onNavigate?: () => void;
}

const BatchJobResultsList = memo(function BatchJobResultsList({
  jobId,
  items,
  jobKind,
  entityLabel,
  libraryId,
  resetKey,
  onNavigate,
}: BatchJobResultsListProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());

  const prevJobIdRef = useRef(jobId);
  useEffect(() => {
    if (prevJobIdRef.current === jobId) return;
    prevJobIdRef.current = jobId;
    setExpandedIds(new Set());
  }, [jobId]);

  const handleToggleItem = useCallback((bookId: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(bookId)) {
        next.delete(bookId);
      } else {
        next.add(bookId);
      }
      return next;
    });
  }, []);

  const prevResetKeyRef = useRef(resetKey);
  useEffect(() => {
    if (prevResetKeyRef.current === resetKey) return;
    prevResetKeyRef.current = resetKey;
    const el = scrollRef.current;
    if (el) el.scrollTop = 0;
  }, [resetKey]);

  const { virtualItems, totalSize, measureElement } = useScrollVirtualizer({
    count: items.length,
    estimateSize: (index) => {
      const item = items[index];
      if (!item) return RESULT_ROW_HEIGHT_COMPACT;
      if (expandedIds.has(item.bookId)) return EXPANDED_ROW_FALLBACK_HEIGHT;
      return item.message ? RESULT_ROW_HEIGHT_WITH_MESSAGE : RESULT_ROW_HEIGHT_COMPACT;
    },
    scrollElementRef: scrollRef,
    overscan: RESULTS_OVERSCAN,
    gap: RESULT_ROW_GAP,
    getItemKey: (index) => items[index]?.bookId ?? index,
    fallbackViewportHeight: RESULTS_VIEWPORT_HEIGHT,
  });

  return (
    <div ref={scrollRef} className="thin-scrollbar max-h-72 overflow-y-auto px-2 pt-1.5 pb-2.5">
      <ul className="relative" style={{ height: totalSize }}>
        {virtualItems.map((virtualRow) => {
          const item = items[virtualRow.index];
          if (!item) return null;
          return (
            <BatchJobResultRow
              key={virtualRow.key}
              item={item}
              jobKind={jobKind}
              entityLabel={entityLabel}
              libraryId={libraryId}
              isExpanded={expandedIds.has(item.bookId)}
              onToggle={handleToggleItem}
              rowMeasureRef={measureElement}
              dataIndex={virtualRow.index}
              onNavigate={onNavigate}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                transform: `translateY(${virtualRow.start}px)`,
              }}
            />
          );
        })}
      </ul>
    </div>
  );
});

interface ServerBatchJobToastCardProps {
  job: BatchJob;
  nowMs: number;
  isAdmin: boolean;
  isExpanded: boolean;
  isCancelling: boolean;
  isPausing?: boolean;
  isResuming?: boolean;
  isRetrying?: boolean;
  undoStatus?: UndoRecycleBatchStatus;
  libraryId?: string | null;
  embedsByBookId?: Record<string, EmbedJob>;
  onToggleExpand: () => void;
  onCancelJob?: (jobId: string) => void;
  onPauseJob?: (jobId: string) => void;
  onResumeJob?: (jobId: string) => void;
  onRetryJob?: (jobId: string) => void;
  onUndoRecycleBatch?: (batchId: string) => void;
  onDismiss: (jobId: string) => void;
  onNavigate?: () => void;
}

export const ServerBatchJobToastCard = memo(function ServerBatchJobToastCard({
  job,
  nowMs,
  isAdmin,
  isExpanded,
  isCancelling,
  isPausing = false,
  isResuming = false,
  isRetrying = false,
  undoStatus,
  libraryId = null,
  embedsByBookId,
  onToggleExpand,
  onCancelJob,
  onPauseJob,
  onResumeJob,
  onRetryJob,
  onUndoRecycleBatch,
  onDismiss,
  onNavigate,
}: ServerBatchJobToastCardProps) {
  const [selectedFilter, setSelectedFilter] = useState<BatchJobResultFilter>('all');

  const {
    succeededResultsCount,
    skippedResultsCount,
    failedResultsCount,
    hasMultipleResultCategories,
    activeJobFilter,
    filteredResults,
  } = useMemo(() => {
    let succeeded = 0;
    let skipped = 0;
    let failed = 0;
    for (const item of job.results) {
      if (item.status === 'succeeded') succeeded += 1;
      else if (item.status === 'skipped') skipped += 1;
      else if (item.status === 'failed') failed += 1;
    }
    const categories = (succeeded > 0 ? 1 : 0) + (skipped > 0 ? 1 : 0) + (failed > 0 ? 1 : 0);
    const hasMultiple = categories > 1;
    const activeFilter: BatchJobResultFilter =
      !hasMultiple ||
      (selectedFilter === 'succeeded' && succeeded === 0) ||
      (selectedFilter === 'skipped' && skipped === 0) ||
      (selectedFilter === 'failed' && failed === 0)
        ? 'all'
        : selectedFilter;
    const filtered =
      activeFilter === 'all'
        ? job.results
        : job.results.filter((item) => item.status === activeFilter);
    return {
      succeededResultsCount: succeeded,
      skippedResultsCount: skipped,
      failedResultsCount: failed,
      hasMultipleResultCategories: hasMultiple,
      activeJobFilter: activeFilter,
      filteredResults: filtered,
    };
  }, [job.results, selectedFilter]);

  const isQueued = isBatchJobQueued(job.status);
  const isPaused = isBatchJobPaused(job.status);
  const isPausingStatus = isBatchJobPausing(job.status);
  const isExecuting = isBatchJobExecuting(job.status);
  const isRunning = isBatchJobRunning(job.status);
  const isCancelled = job.status === 'cancelled';
  const isDone = !isRunning && !isPaused;
  const showPauseButton =
    Boolean(job.canPause) &&
    isRunning &&
    (isAdmin || Boolean(job.ownerUserId)) &&
    Boolean(onPauseJob);
  const showResumeButton =
    isPaused &&
    Boolean(job.canResume) &&
    (isAdmin || Boolean(job.ownerUserId)) &&
    Boolean(onResumeJob);
  const showCancelButton =
    (isRunning || isPaused) && (isAdmin || Boolean(job.ownerUserId)) && Boolean(onCancelJob);
  const showCombinedControls = (showPauseButton || showResumeButton) && showCancelButton;
  const showUndoButton =
    isDone &&
    isAdmin &&
    job.succeededCount > 0 &&
    Boolean(job.recycleBatchId) &&
    (job.kind === 'batch_delete' || job.kind === 'inbox_delete') &&
    Boolean(onUndoRecycleBatch);
  const showRetryButton =
    isDone &&
    Boolean(job.canRetry) &&
    (job.status === 'failed' ||
      job.status === 'cancelled' ||
      (job.status === 'completed' && job.failedCount > 0)) &&
    (isAdmin || Boolean(job.ownerUserId)) &&
    Boolean(onRetryJob);
  const entityLabel = getBatchJobEntityLabel(job.kind);
  const currentItemHref = getBatchJobItemHref(job.kind, job.currentBookId, libraryId);
  const primaryTarget = getBatchJobPrimaryTarget(job, libraryId);
  const activeBatchBookEmbed =
    job.kind === 'embed' && isRunning && job.currentBookId
      ? embedsByBookId?.[job.currentBookId]
      : undefined;
  const matchedBookEmbed =
    activeBatchBookEmbed &&
    activeBatchBookEmbed.status === 'running' &&
    activeBatchBookEmbed.batchJobId === job.jobId
      ? activeBatchBookEmbed
      : null;
  const effectivePercent = matchedBookEmbed
    ? Math.min(
        99,
        Math.round(
          ((job.completedBooks + matchedBookEmbed.percent / 100) / Math.max(1, job.totalBooks)) *
            100
        )
      )
    : job.percent;

  const jobStartedMs = Date.parse(job.startedAt);
  const jobElapsedMs =
    isExecuting && Number.isFinite(jobStartedMs) ? Math.max(0, nowMs - jobStartedMs) : 0;
  const jobElapsedSec = Math.floor(jobElapsedMs / 1000);
  const matchedEmbedStartedMs = matchedBookEmbed ? Date.parse(matchedBookEmbed.startedAt) : NaN;
  const matchedEmbedElapsedSec =
    matchedBookEmbed && Number.isFinite(matchedEmbedStartedMs)
      ? Math.max(0, Math.floor((nowMs - matchedEmbedStartedMs) / 1000))
      : jobElapsedSec;
  const matchedEmbedWaitingForFirstByte = matchedBookEmbed
    ? isEmbedWaitingForFirstByte(matchedBookEmbed)
    : false;
  const matchedEmbedWaitingForStorage =
    matchedEmbedWaitingForFirstByte && matchedEmbedElapsedSec >= EMBED_STORAGE_WAIT_THRESHOLD_SEC;
  const isWaitingForInitialProgress =
    isExecuting &&
    !isCancelling &&
    (job.kind === 'inbox_scan'
      ? job.totalBooks === 0 && effectivePercent < 10
      : job.kind === 'backup' || job.kind === 'server_sync'
        ? effectivePercent === 0
        : effectivePercent === 0 &&
          job.completedBooks === 0 &&
          (matchedBookEmbed ? matchedEmbedWaitingForFirstByte : (job.transferredBytes ?? 0) === 0));
  const showItemRate =
    isExecuting &&
    !isCancelling &&
    !matchedBookEmbed &&
    job.totalBooks > 1 &&
    job.completedBooks > 0 &&
    jobElapsedMs >= 1000 &&
    (job.kind === 'rescan' ||
      job.kind === 'import_file_metadata' ||
      job.kind === 'check_file_metadata' ||
      job.kind === 'sync_sidecars' ||
      job.kind === 'quick_match' ||
      job.kind === 'match_authors' ||
      job.kind === 'hardcover_sync');
  const jobRateText = showItemRate
    ? formatItemRate(
        (job.completedBooks * 1000) / jobElapsedMs,
        job.kind === 'match_authors' ? 'author' : 'book',
        job.kind === 'match_authors' ? 'authors' : 'books'
      )
    : null;

  const jobLabel = JOB_LABELS[job.kind];
  const syncTitleSuffix =
    job.kind === 'server_sync' && job.currentBookTitle ? ` · ${job.currentBookTitle}` : '';
  const titleText =
    isRunning && isCancelling
      ? `Cancelling ${jobLabel}`
      : isCancelled
        ? `${jobLabel} Cancelled`
        : `${jobLabel}${syncTitleSuffix}`;

  let subtitleText: string;
  if (isQueued) {
    const waitingLabel = job.stage ?? 'Waiting in queue';
    const countPart =
      job.totalBooks > 0
        ? `${job.totalBooks} ${
            job.kind === 'match_authors'
              ? job.totalBooks === 1
                ? 'author'
                : 'authors'
              : job.kind === 'inbox_scan'
                ? job.totalBooks === 1
                  ? 'audiobook'
                  : 'audiobooks'
                : job.totalBooks === 1
                  ? 'book'
                  : 'books'
          }`
        : null;
    subtitleText = countPart ? `${waitingLabel} • ${countPart}` : waitingLabel;
  } else if (isRunning && isCancelling) {
    subtitleText =
      job.kind === 'backup'
        ? 'Stopping backup…'
        : job.kind === 'server_sync'
          ? 'Stopping sync…'
          : job.totalBooks > 0
            ? `Stopping at ${job.completedBooks}/${job.totalBooks}…`
            : `Stopping ${jobLabel.toLowerCase()}…`;
  } else if (isPausingStatus) {
    subtitleText =
      job.totalBooks > 0
        ? `Pausing after current item (${job.completedBooks}/${job.totalBooks})…`
        : 'Pausing after current item…';
  } else if (isPaused) {
    const parts = [
      job.totalBooks > 0 ? `Paused at ${job.completedBooks}/${job.totalBooks}` : 'Paused',
    ];
    if (job.succeededCount > 0) parts.push(`${job.succeededCount} succeeded`);
    if (job.skippedCount > 0) parts.push(`${job.skippedCount} skipped`);
    if (job.failedCount > 0) parts.push(`${job.failedCount} failed`);
    subtitleText = parts.join(' • ');
  } else if (isRunning) {
    if (job.kind === 'backup') {
      subtitleText = job.stage ?? 'Starting backup…';
    } else if (job.kind === 'server_sync') {
      subtitleText = job.stage ?? 'Starting server sync…';
    } else if (job.kind === 'inbox_scan') {
      subtitleText =
        job.totalBooks > 0
          ? job.currentBookTitle
            ? `${job.completedBooks}/${job.totalBooks} • ${job.currentBookTitle}`
            : `${job.completedBooks}/${job.totalBooks} ${
                job.totalBooks === 1 ? 'audiobook' : 'audiobooks'
              }`
          : (job.stage ?? 'Discovering inbox files…');
    } else if (job.kind === 'identify_audio' && job.totalBooks === 1 && job.currentBookTitle) {
      subtitleText = job.currentBookTitle;
    } else {
      subtitleText = job.currentBookTitle
        ? `${job.completedBooks}/${job.totalBooks} • ${job.currentBookTitle}`
        : `Starting (${job.totalBooks} ${
            job.kind === 'match_authors'
              ? job.totalBooks === 1
                ? 'author'
                : 'authors'
              : job.totalBooks === 1
                ? 'book'
                : 'books'
          })…`;
    }
  } else if (isCancelled) {
    if (job.kind === 'backup') {
      subtitleText = 'Backup cancelled';
    } else if (job.kind === 'server_sync') {
      subtitleText = 'Server sync cancelled';
    } else {
      const parts = [`Stopped at ${job.completedBooks}/${job.totalBooks}`];
      if (job.succeededCount > 0) parts.push(`${job.succeededCount} succeeded`);
      if (job.skippedCount > 0) parts.push(`${job.skippedCount} skipped`);
      if (job.failedCount > 0) parts.push(`${job.failedCount} failed`);
      subtitleText = parts.join(' • ');
    }
  } else if (job.kind === 'backup') {
    subtitleText =
      job.status === 'failed'
        ? 'Backup failed'
        : (job.results[0]?.message ?? job.results[0]?.title ?? 'Backup complete');
  } else if (job.kind === 'server_sync') {
    subtitleText =
      job.status === 'failed'
        ? 'Server sync failed'
        : (job.stage ?? job.results[0]?.message ?? 'Server sync complete');
  } else if (job.kind === 'inbox_scan') {
    subtitleText =
      job.status === 'failed'
        ? 'Scan failed'
        : job.succeededCount === 0
          ? 'No audiobooks found'
          : `${job.succeededCount} ${job.succeededCount === 1 ? 'audiobook' : 'audiobooks'} found`;
  } else {
    subtitleText =
      `${job.succeededCount} succeeded` +
      (job.skippedCount > 0 ? ` • ${job.skippedCount} skipped` : '') +
      (job.failedCount > 0 ? ` • ${job.failedCount} failed` : '');
  }

  const canExpand =
    isRunning ||
    job.results.length > 0 ||
    job.totalBooks > 0 ||
    (job.totalBytes ?? 0) > 0 ||
    Boolean(job.stage);
  const activeBytesTransferred = matchedBookEmbed
    ? matchedBookEmbed.transferredBytes
    : job.transferredBytes;
  const activeBytesTotal = matchedBookEmbed ? matchedBookEmbed.totalBytes : job.totalBytes;
  const activeBytesPerSec = matchedBookEmbed
    ? matchedBookEmbed.transferBytesPerSec
    : job.transferBytesPerSec;
  const liveEtaSec = isExecuting
    ? (computeByteEtaSec(activeBytesTransferred, activeBytesTotal, activeBytesPerSec) ??
      (job.kind === 'convert' ? computeConvertEtaSec(job.convertTelemetry) : null) ??
      computeItemEtaSec(job.completedBooks, job.totalBooks, jobElapsedMs))
    : null;
  const convertTelemetry = job.kind === 'convert' ? (job.convertTelemetry ?? null) : null;
  const activeStageDisplay = matchedBookEmbed
    ? getEmbedStageLabel(matchedBookEmbed.stage, {
        waitingForStorage: matchedEmbedWaitingForStorage,
      })
    : isQueued
      ? (job.stage ?? 'Queued')
      : isPaused
        ? 'Paused'
        : isRunning
          ? isCancelling
            ? 'Stopping…'
            : isPausingStatus
              ? 'Pausing…'
              : (job.stage ?? 'Running')
          : isCancelled
            ? 'Cancelled'
            : job.status === 'failed'
              ? 'Failed'
              : 'Completed';
  const itemUnitLabel = job.kind === 'match_authors' ? 'Authors' : 'Items';
  const showItemsMetric = job.totalBooks > 0;
  const showTransferMetric =
    (activeBytesTotal ?? 0) > 0 ||
    (activeBytesTransferred ?? 0) > 0 ||
    (activeBytesPerSec ?? 0) > 0;
  const [showInfo, setShowInfo] = useState(false);
  const jobInfoText =
    job.kind === 'check_series_audible'
      ? 'Checked Audible for missing books, upcoming releases, and updated ratings for matched owned books in each series.'
      : job.kind === 'check_authors_audible'
        ? 'Checked Audible for missing books and upcoming releases by each author.'
        : job.kind === 'refresh_ratings'
          ? 'Fetched the latest ratings from Audible (or fallback metadata providers) for each book.'
          : null;

  return (
    <div className={getToastCardClassName()}>
      <div
        className={`p-2.5 ${canExpand ? 'cursor-pointer transition hover:bg-stone-800/30' : ''}`}
        onClick={
          canExpand
            ? (e) => {
                if ((e.target as HTMLElement).closest('button, a')) return;
                onToggleExpand();
              }
            : undefined
        }
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <JobIcon kind={job.kind} status={job.status} />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-xs font-semibold text-stone-100">{titleText}</span>
                {jobInfoText && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowInfo((prev) => !prev);
                    }}
                    title={jobInfoText}
                    aria-label="What this task did"
                    aria-expanded={showInfo}
                    className={`shrink-0 rounded p-0.5 transition ${
                      showInfo
                        ? 'bg-amber-500/20 text-amber-300'
                        : 'text-stone-400 hover:bg-stone-800 hover:text-stone-200'
                    }`}
                  >
                    <Info className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              {primaryTarget ? (
                <div
                  className="truncate text-[11px] font-medium text-stone-300"
                  title={primaryTarget.title}
                >
                  {primaryTarget.title}
                </div>
              ) : (
                <div
                  className="line-clamp-2 break-words text-[11px] leading-snug text-stone-400"
                  title={subtitleText}
                >
                  {subtitleText}
                </div>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {isQueued && (
              <span className="rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-amber-300">
                {job.queuePosition ? `Queued #${job.queuePosition}` : 'Queued'}
              </span>
            )}
            {isExecuting && (
              <span className="font-mono text-[11px] font-medium tabular-nums text-stone-300">
                {matchedBookEmbed ||
                job.totalBooks > 1 ||
                (job.totalBytes ?? 0) > 0 ||
                job.stage ||
                effectivePercent > 0
                  ? `${effectivePercent}% · ${formatClock(jobElapsedSec)}`
                  : formatClock(jobElapsedSec)}
              </span>
            )}
            {canExpand && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleExpand();
                }}
                title={isExpanded ? 'Hide details' : 'Show live diagnostics & details'}
                aria-label={isExpanded ? 'Hide details' : 'Show live diagnostics & details'}
                aria-expanded={isExpanded}
                className="rounded-lg p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-200"
              >
                {isExpanded ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </button>
            )}
            {showCombinedControls && onCancelJob ? (
              <div
                role="group"
                aria-label={`${jobLabel} controls`}
                className="inline-flex items-center divide-x divide-stone-700/80 overflow-hidden rounded-lg border border-stone-700/80 bg-stone-800/80"
              >
                {showPauseButton && onPauseJob && (
                  <button
                    type="button"
                    disabled={isPausing || isPausingStatus || isCancelling}
                    onClick={(e) => {
                      e.stopPropagation();
                      onPauseJob(job.jobId);
                    }}
                    title={
                      isPausing || isPausingStatus ? `Pausing ${jobLabel}…` : `Pause ${jobLabel}`
                    }
                    aria-label={
                      isPausing || isPausingStatus ? `Pausing ${jobLabel}` : `Pause ${jobLabel}`
                    }
                    className="inline-flex items-center justify-center px-2 py-1.5 text-stone-300 transition hover:bg-amber-500/15 hover:text-amber-300 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-amber-400/70 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Pause
                      className={`h-3 w-3 fill-current ${isPausing || isPausingStatus ? 'animate-pulse' : ''}`}
                    />
                  </button>
                )}
                {showResumeButton && onResumeJob && (
                  <button
                    type="button"
                    disabled={isResuming || isCancelling}
                    onClick={(e) => {
                      e.stopPropagation();
                      onResumeJob(job.jobId);
                    }}
                    title={isResuming ? `Resuming ${jobLabel}…` : `Resume ${jobLabel}`}
                    aria-label={isResuming ? `Resuming ${jobLabel}` : `Resume ${jobLabel}`}
                    className="inline-flex items-center justify-center bg-amber-500/15 px-2 py-1.5 text-amber-300 transition hover:bg-amber-500/25 hover:text-amber-200 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-amber-400/70 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Play className={`h-3 w-3 fill-current ${isResuming ? 'animate-pulse' : ''}`} />
                  </button>
                )}
                <button
                  type="button"
                  disabled={isCancelling}
                  onClick={(e) => {
                    e.stopPropagation();
                    onCancelJob(job.jobId);
                  }}
                  title={isCancelling ? `Stopping ${jobLabel}…` : `Cancel ${jobLabel}`}
                  aria-label={isCancelling ? `Stopping ${jobLabel}` : `Cancel ${jobLabel}`}
                  className="inline-flex items-center justify-center px-2 py-1.5 text-stone-300 transition hover:bg-rose-500/15 hover:text-rose-300 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-rose-400/70 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Square
                    className={`h-3 w-3 fill-current ${isCancelling ? 'animate-pulse' : ''}`}
                  />
                </button>
              </div>
            ) : (
              <>
                {showPauseButton && onPauseJob && (
                  <button
                    type="button"
                    disabled={isPausing || isPausingStatus || isCancelling}
                    onClick={(e) => {
                      e.stopPropagation();
                      onPauseJob(job.jobId);
                    }}
                    title={
                      isPausing || isPausingStatus ? `Pausing ${jobLabel}…` : `Pause ${jobLabel}`
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-stone-700/80 bg-stone-800/80 px-2 py-1 text-[11px] font-medium text-stone-300 transition hover:border-amber-500/40 hover:bg-amber-500/15 hover:text-amber-300 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Pause className="h-2.5 w-2.5 fill-current" />
                    <span>{isPausing || isPausingStatus ? 'Pausing…' : 'Pause'}</span>
                  </button>
                )}
                {showResumeButton && onResumeJob && (
                  <button
                    type="button"
                    disabled={isResuming || isCancelling}
                    onClick={(e) => {
                      e.stopPropagation();
                      onResumeJob(job.jobId);
                    }}
                    title={isResuming ? `Resuming ${jobLabel}…` : `Resume ${jobLabel}`}
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2 py-1 text-[11px] font-medium text-amber-200 transition hover:border-amber-400/60 hover:bg-amber-500/25 hover:text-amber-100 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Play className="h-2.5 w-2.5 fill-current" />
                    <span>{isResuming ? 'Resuming…' : 'Resume'}</span>
                  </button>
                )}
                {showCancelButton && onCancelJob && (
                  <button
                    type="button"
                    disabled={isCancelling}
                    onClick={(e) => {
                      e.stopPropagation();
                      onCancelJob(job.jobId);
                    }}
                    title={isCancelling ? `Stopping ${jobLabel}…` : `Cancel ${jobLabel}`}
                    className="inline-flex items-center gap-1 rounded-lg border border-stone-700/80 bg-stone-800/80 px-2 py-1 text-[11px] font-medium text-stone-300 transition hover:border-rose-500/40 hover:bg-rose-500/15 hover:text-rose-300 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Square className="h-2.5 w-2.5 fill-current" />
                    <span>{isCancelling ? 'Stopping…' : 'Cancel'}</span>
                  </button>
                )}
              </>
            )}
            {showUndoButton && onUndoRecycleBatch && job.recycleBatchId && (
              <button
                type="button"
                disabled={Boolean(undoStatus)}
                onClick={(e) => {
                  e.stopPropagation();
                  onUndoRecycleBatch(job.recycleBatchId!);
                }}
                title={
                  undoStatus === 'undoing'
                    ? 'Restoring from Recycle Bin…'
                    : undoStatus === 'undone'
                      ? 'Restore started'
                      : undoStatus === 'unavailable'
                        ? 'Already restored or permanently deleted from Recycle Bin'
                        : 'Restore deleted items from Recycle Bin'
                }
                className={
                  undoStatus === 'unavailable'
                    ? 'inline-flex items-center gap-1 rounded-lg border border-stone-700/70 bg-stone-800/60 px-2 py-1 text-[11px] font-medium text-stone-400 disabled:cursor-not-allowed disabled:opacity-75'
                    : 'inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2 py-1 text-[11px] font-medium text-emerald-300 transition hover:border-emerald-400/60 hover:bg-emerald-500/25 hover:text-emerald-200 disabled:cursor-not-allowed disabled:opacity-60'
                }
              >
                <Undo2 className="h-3 w-3" />
                <span>
                  {undoStatus === 'undoing'
                    ? 'Undoing…'
                    : undoStatus === 'undone'
                      ? 'Restoring'
                      : undoStatus === 'unavailable'
                        ? 'Unavailable'
                        : 'Undo'}
                </span>
              </button>
            )}
            {showRetryButton && onRetryJob && (
              <button
                type="button"
                disabled={isRetrying}
                onClick={(e) => {
                  e.stopPropagation();
                  onRetryJob(job.jobId);
                }}
                title={
                  isRetrying
                    ? `Retrying ${jobLabel}…`
                    : job.status === 'completed' && job.failedCount > 0
                      ? `Retry failed items in ${jobLabel}`
                      : `Retry ${jobLabel}`
                }
                className="inline-flex items-center gap-1 rounded-lg border border-stone-700/80 bg-stone-800/80 px-2 py-1 text-[11px] font-medium text-stone-200 transition hover:border-amber-500/50 hover:bg-amber-500/15 hover:text-amber-300 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <RotateCw className={`h-3 w-3 ${isRetrying ? 'animate-spin' : ''}`} />
                <span>{isRetrying ? 'Retrying…' : 'Retry'}</span>
              </button>
            )}
            {isDone && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onDismiss(job.jobId);
                }}
                aria-label="Dismiss task notification"
                title="Dismiss"
                className="rounded-lg p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {matchedBookEmbed &&
          (() => {
            const byteProgress = formatByteProgress(
              matchedBookEmbed.transferredBytes,
              matchedBookEmbed.totalBytes
            );
            const speed = formatTransferRate(matchedBookEmbed.transferBytesPerSec);
            const metrics = [byteProgress, speed].filter(Boolean).join(' · ');
            const stageLabel = getEmbedStageLabel(matchedBookEmbed.stage, {
              waitingForStorage: matchedEmbedWaitingForStorage,
            });
            return (
              <div
                className="mt-1 truncate text-[11px] tabular-nums text-stone-400"
                title={formatEmbedRunningSubtitle(matchedBookEmbed, matchedEmbedElapsedSec)}
              >
                {matchedEmbedWaitingForStorage
                  ? stageLabel
                  : `${stageLabel} (${matchedBookEmbed.percent}%)`}
                {metrics ? ` · ${metrics}` : ''}
              </div>
            );
          })()}

        {isExecuting &&
          !isCancelling &&
          !matchedBookEmbed &&
          !isExpanded &&
          (() => {
            if (convertTelemetry) {
              const convertTelemetryText = formatConvertCollapsedTelemetry(job, liveEtaSec);
              if (convertTelemetryText) {
                return (
                  <div
                    className="mt-1 line-clamp-2 break-words text-[11px] leading-snug tabular-nums text-stone-400"
                    title={convertTelemetryText}
                  >
                    {convertTelemetryText}
                  </div>
                );
              }
            }
            const byteProgress = formatByteProgress(job.transferredBytes, job.totalBytes);
            const speed = formatTransferRate(job.transferBytesPerSec);
            const stagePart =
              job.kind === 'backup' ||
              (job.kind === 'inbox_scan' &&
                job.totalBooks === 0 &&
                !job.currentFile &&
                !byteProgress)
                ? null
                : (job.stage ?? null);
            const metrics =
              job.kind === 'backup'
                ? [byteProgress, speed, job.currentFile].filter(Boolean)
                : [stagePart, job.currentFile, byteProgress, speed ?? jobRateText].filter(Boolean);
            if (metrics.length === 0) return null;
            const telemetryText = metrics.join(' · ');
            return (
              <div
                className="mt-1 line-clamp-2 break-words text-[11px] leading-snug tabular-nums text-stone-400"
                title={telemetryText}
              >
                {telemetryText}
              </div>
            );
          })()}

        {/* Progress bar */}
        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-stone-800">
          {isWaitingForInitialProgress ? (
            <div className="indeterminate-bar h-full rounded-full bg-amber-400" />
          ) : (
            <div
              className={`h-full transition-all duration-300 ${
                job.status === 'failed'
                  ? 'bg-rose-500'
                  : isCancelled
                    ? 'bg-stone-500'
                    : job.status === 'completed'
                      ? job.failedCount > 0
                        ? 'bg-amber-400'
                        : 'theme-accent-2-bar'
                      : 'bg-amber-400'
              }`}
              style={{
                width: `${
                  isCancelled
                    ? effectivePercent > 0
                      ? Math.min(100, Math.max(4, effectivePercent))
                      : 0
                    : Math.min(100, Math.max(4, effectivePercent))
                }%`,
              }}
            />
          )}
        </div>

        <ToastStartedAt startedAt={job.startedAt} className="mt-1" />

        {showInfo && jobInfoText && (
          <div className="mt-2 rounded-lg border border-stone-800 bg-stone-950/70 px-2.5 py-1.5 text-[11px] leading-relaxed text-stone-300">
            {jobInfoText}
          </div>
        )}

        {job.error && <p className="mt-1.5 text-[11px] text-rose-300">{job.error}</p>}
      </div>

      {isExpanded &&
        canExpand &&
        (() => {
          const byteProgressText = formatByteProgress(activeBytesTransferred, activeBytesTotal);
          const speedText = formatTransferRate(activeBytesPerSec);
          const activeFile = matchedBookEmbed?.trackFilename ?? job.currentFile ?? null;
          const finishedMs = job.finishedAt ? Date.parse(job.finishedAt) : NaN;
          const totalDurationSec =
            !isRunning && Number.isFinite(jobStartedMs) && Number.isFinite(finishedMs)
              ? Math.max(0, Math.floor((finishedMs - jobStartedMs) / 1000))
              : jobElapsedSec;

          const finishedSummaryParts = [
            activeStageDisplay,
            showItemsMetric
              ? `${job.completedBooks.toLocaleString()}/${job.totalBooks.toLocaleString()}`
              : null,
            showTransferMetric && byteProgressText ? byteProgressText : null,
          ].filter(Boolean);

          return (
            <div className="border-t border-stone-800 bg-stone-950/70">
              {/* Compact summary bar for finished non-convert jobs; full live diagnostics while active */}
              {isDone && !convertTelemetry ? (
                <div className="flex items-center justify-between gap-2 border-b border-stone-800/80 px-2.5 py-1.5 text-[11px] text-stone-300">
                  <div className="flex min-w-0 items-center gap-1.5 font-medium">
                    <Activity className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                    <span className="truncate" title={finishedSummaryParts.join(' · ')}>
                      {finishedSummaryParts.join(' · ')}
                    </span>
                  </div>
                  {totalDurationSec > 0 && (
                    <span className="shrink-0 font-mono text-[10px] tabular-nums text-stone-400">
                      Duration {formatClock(totalDurationSec)}
                    </span>
                  )}
                </div>
              ) : (
                <div className="space-y-1.5 border-b border-stone-800/80 px-2.5 py-2 text-[11px]">
                  <DiagnosticsHeaderRow
                    label={activeStageDisplay}
                    etaSec={liveEtaSec}
                    rightText={
                      liveEtaSec == null && totalDurationSec > 0
                        ? `${isRunning ? 'Elapsed' : 'Duration'} ${formatClock(totalDurationSec)}`
                        : null
                    }
                  />

                  {convertTelemetry ? (
                    <ConvertDiagnosticsGrid
                      job={job}
                      telemetry={convertTelemetry}
                      isRunning={isRunning}
                      effectivePercent={effectivePercent}
                      byteProgressText={byteProgressText}
                      speedText={speedText}
                      showTransferMetric={showTransferMetric}
                    />
                  ) : (
                    (showItemsMetric || showTransferMetric) && (
                      <div
                        className={`grid gap-1.5 ${
                          showItemsMetric && showTransferMetric ? 'grid-cols-2' : 'grid-cols-1'
                        }`}
                      >
                        {showItemsMetric && (
                          <DiagnosticsMetricCard
                            label={itemUnitLabel}
                            value={`${job.completedBooks.toLocaleString()} / ${job.totalBooks.toLocaleString()}`}
                            detail={[
                              `${job.succeededCount} ok`,
                              job.skippedCount > 0 ? `${job.skippedCount} skip` : null,
                              job.failedCount > 0 ? `${job.failedCount} fail` : null,
                              jobRateText,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          />
                        )}
                        {showTransferMetric && (
                          <DiagnosticsMetricCard
                            label={job.kind === 'identify_audio' ? 'Audio' : 'Transfer'}
                            value={byteProgressText ?? `${effectivePercent}%`}
                            detail={
                              speedText ??
                              (job.kind === 'identify_audio'
                                ? isRunning
                                  ? 'Clip progress'
                                  : 'Done'
                                : isRunning
                                  ? 'Calculating speed…'
                                  : 'Done')
                            }
                          />
                        )}
                      </div>
                    )
                  )}

                  {isRunning && (job.currentBookTitle || activeFile || matchedBookEmbed) && (
                    <div className="rounded-lg border border-stone-800/70 bg-stone-900/70 px-2 py-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 items-start gap-1.5 text-stone-200">
                          <FileText className="mt-0.5 h-3 w-3 shrink-0 text-amber-400/80" />
                          {job.currentBookTitle && currentItemHref ? (
                            <Link
                              to={currentItemHref}
                              onClick={() => onNavigate?.()}
                              className="min-w-0 break-words font-medium leading-snug transition hover:text-amber-300"
                              title={job.currentBookTitle}
                            >
                              {job.currentBookTitle}
                            </Link>
                          ) : (
                            <span
                              className="min-w-0 break-words font-medium leading-snug"
                              title={job.currentBookTitle ?? activeFile ?? undefined}
                            >
                              {job.currentBookTitle ?? activeFile}
                            </span>
                          )}
                        </div>
                        {matchedBookEmbed && matchedBookEmbed.totalTracks > 0 && (
                          <span className="shrink-0 rounded bg-stone-800 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-amber-300/90">
                            Track {matchedBookEmbed.currentTrack}/{matchedBookEmbed.totalTracks}
                          </span>
                        )}
                        {!matchedBookEmbed &&
                          convertTelemetry &&
                          convertTelemetry.sourceTrackCount > 1 && (
                            <span className="shrink-0 rounded bg-stone-800 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-amber-300/90">
                              {convertTelemetry.sourceTrackCount} → 1 file
                            </span>
                          )}
                      </div>
                      {activeFile && activeFile !== job.currentBookTitle && (
                        <div
                          className="mt-1 break-words font-mono text-[10px] leading-snug text-stone-400 [overflow-wrap:anywhere]"
                          title={activeFile}
                        >
                          {activeFile}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {job.results.length > 0 && (
                <>
                  {hasMultipleResultCategories && (
                    <div className="flex flex-wrap items-center gap-1 border-b border-stone-800/80 px-2.5 py-1.5">
                      <button
                        type="button"
                        onClick={() => setSelectedFilter('all')}
                        className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                          activeJobFilter === 'all'
                            ? 'bg-stone-800 text-stone-100'
                            : 'text-stone-400 hover:bg-stone-800/60 hover:text-stone-200'
                        }`}
                      >
                        All ({job.results.length})
                      </button>
                      {succeededResultsCount > 0 && (
                        <button
                          type="button"
                          onClick={() => setSelectedFilter('succeeded')}
                          className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                            activeJobFilter === 'succeeded'
                              ? 'theme-accent-2-pill'
                              : 'text-stone-400 hover:bg-stone-800/60 hover:text-stone-200'
                          }`}
                        >
                          Succeeded ({succeededResultsCount})
                        </button>
                      )}
                      {skippedResultsCount > 0 && (
                        <button
                          type="button"
                          onClick={() => setSelectedFilter('skipped')}
                          className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                            activeJobFilter === 'skipped'
                              ? 'bg-stone-700/70 text-stone-200'
                              : 'text-stone-400 hover:bg-stone-800/60 hover:text-stone-200'
                          }`}
                        >
                          Skipped ({skippedResultsCount})
                        </button>
                      )}
                      {failedResultsCount > 0 && (
                        <button
                          type="button"
                          onClick={() => setSelectedFilter('failed')}
                          className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                            activeJobFilter === 'failed'
                              ? 'bg-rose-500/20 text-rose-300'
                              : 'text-stone-400 hover:bg-stone-800/60 hover:text-rose-300'
                          }`}
                        >
                          Failed ({failedResultsCount})
                        </button>
                      )}
                    </div>
                  )}
                  <BatchJobResultsList
                    jobId={job.jobId}
                    items={filteredResults}
                    jobKind={job.kind}
                    entityLabel={entityLabel}
                    libraryId={libraryId}
                    resetKey={`${job.jobId}:${activeJobFilter}`}
                    onNavigate={onNavigate}
                  />
                </>
              )}
            </div>
          );
        })()}
    </div>
  );
});
