import {
  AlertCircle,
  ArchiveRestore,
  ArrowLeftRight,
  Ban,
  Clock,
  DatabaseBackup,
  Ear,
  FileAudio,
  FolderInput,
  FolderSync,
  GitMerge,
  Inbox,
  Loader2,
  Pause,
  RefreshCw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { formatScanCompletedSummary, JOB_LABELS } from '../../lib/batch-job-labels';
import { formatByteProgress, formatTransferRate } from '../../lib/format';
import { isBatchJobRunning } from '../../lib/toast-stack';
import type { BatchJob, BatchJobKind, EmbedJob } from '../../types/api';

export { formatScanCompletedSummary, JOB_LABELS };

export function JobIcon({ kind, status }: { kind: BatchJobKind; status: BatchJob['status'] }) {
  if (status === 'queued') {
    return <Clock className="h-4 w-4 shrink-0 text-amber-400/80" />;
  }
  if (status === 'paused') {
    return <Pause className="h-4 w-4 shrink-0 text-amber-400" />;
  }
  if (isBatchJobRunning(status)) {
    return <Loader2 className="h-4 w-4 shrink-0 animate-spin text-amber-400" />;
  }
  if (status === 'cancelled') {
    return <Ban className="h-4 w-4 shrink-0 text-stone-400" />;
  }
  if (status === 'failed') {
    return <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />;
  }
  if (
    kind === 'quick_match' ||
    kind === 'match_authors' ||
    kind === 'check_series_audible' ||
    kind === 'check_authors_audible' ||
    kind === 'check_narrators_audible' ||
    kind === 'refresh_ratings' ||
    kind === 'align_ebook'
  ) {
    return <Sparkles className="h-4 w-4 shrink-0 theme-accent-2-text" />;
  }
  if (kind === 'identify_audio') {
    return <Ear className="h-4 w-4 shrink-0 theme-accent-2-text" />;
  }
  if (
    kind === 'embed' ||
    kind === 'import_file_metadata' ||
    kind === 'check_file_metadata' ||
    kind === 'analyze_loudness' ||
    kind === 'detect_silence' ||
    kind === 'convert'
  ) {
    return <FileAudio className="h-4 w-4 shrink-0 theme-accent-2-text" />;
  }
  if (kind === 'organize') {
    return <FolderSync className="h-4 w-4 shrink-0 theme-accent-2-text" />;
  }
  if (kind === 'import' || kind === 'move_library') {
    return <FolderInput className="h-4 w-4 shrink-0 theme-accent-2-text" />;
  }
  if (kind === 'merge_authors' || kind === 'merge_narrators') {
    return <GitMerge className="h-4 w-4 shrink-0 theme-accent-2-text" />;
  }
  if (kind === 'inbox_scan' || kind === 'inbox_split') {
    return <Inbox className="h-4 w-4 shrink-0 theme-accent-2-text" />;
  }
  if (kind === 'backup' || kind === 'backup_restore') {
    return <DatabaseBackup className="h-4 w-4 shrink-0 theme-accent-2-text" />;
  }
  if (kind === 'server_sync') {
    return <ArrowLeftRight className="h-4 w-4 shrink-0 theme-accent-2-text" />;
  }
  if (kind === 'recycle_restore') {
    return <ArchiveRestore className="h-4 w-4 shrink-0 theme-accent-2-text" />;
  }
  if (
    kind === 'recycle_delete' ||
    kind === 'batch_delete' ||
    kind === 'inbox_delete' ||
    kind === 'prune_missing'
  ) {
    return <Trash2 className="h-4 w-4 shrink-0 theme-accent-2-text" />;
  }
  return <RefreshCw className="h-4 w-4 shrink-0 theme-accent-2-text" />;
}

export const EMBED_STORAGE_WAIT_THRESHOLD_SEC = 2;

export function isEmbedWaitingForFirstByte(
  embed: Pick<EmbedJob, 'status' | 'stage' | 'percent' | 'transferredBytes'>
): boolean {
  return (
    embed.status === 'running' &&
    embed.stage === 'preparing' &&
    embed.percent === 0 &&
    (embed.transferredBytes ?? 0) === 0
  );
}

export function getEmbedStageLabel(
  stage: EmbedJob['stage'],
  options?: { waitingForStorage?: boolean }
): string {
  if (stage === 'verifying') return 'Verifying & saving to library';
  if (stage === 'preparing') {
    return options?.waitingForStorage ? 'Waiting for storage…' : 'Staging file locally';
  }
  return 'Embedding metadata';
}

export function formatEmbedRunningSubtitle(embed: EmbedJob, elapsedSec = 0): string {
  const waitingForStorage =
    isEmbedWaitingForFirstByte(embed) && elapsedSec >= EMBED_STORAGE_WAIT_THRESHOLD_SEC;
  const stageLabel = getEmbedStageLabel(embed.stage, { waitingForStorage });
  const byteProgress = formatByteProgress(embed.transferredBytes, embed.totalBytes);
  const speed = formatTransferRate(embed.transferBytesPerSec);
  const metrics = [byteProgress, speed].filter(Boolean).join(' · ');
  const metricsPart = metrics ? ` · ${metrics}` : '';
  const trackPart =
    embed.totalTracks > 1 ? ` • file ${embed.currentTrack}/${embed.totalTracks}` : '';
  const filePart = !metrics && embed.trackFilename ? ` (${embed.trackFilename})` : '';
  return `${stageLabel}${metricsPart}${trackPart}${filePart}`;
}
