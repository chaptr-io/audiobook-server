import {
  formatByteProgress,
  formatBytes,
  formatClock,
  formatTransferRate,
} from '../../../lib/format';
import type { BatchConvertTelemetry, BatchJob } from '../../../types/api';
import { DiagnosticsMetricCard } from './ToastDiagnosticsPrimitives';

export function formatConvertProfile(telemetry: BatchConvertTelemetry): string {
  if (telemetry.isStreamCopy) return 'Stream copy';
  if (telemetry.format === 'opus') {
    return `Opus ${telemetry.bitrate}${telemetry.mono ? ' mono' : ''}`;
  }
  return `AAC ${telemetry.bitrate}`;
}

export function formatConvertSpeed(speedX: number): string {
  if (!Number.isFinite(speedX) || speedX <= 0) return '0x';
  if (speedX >= 100) return `${Math.round(speedX)}x`;
  return `${speedX.toFixed(1)}x`;
}

export function formatConvertSizeDelta(
  sourceBytes: number,
  outputBytes: number | null | undefined
): string | null {
  if (sourceBytes <= 0) return null;
  if (outputBytes == null || !Number.isFinite(outputBytes)) {
    return `from ${formatBytes(sourceBytes)}`;
  }
  const deltaPct = Math.round(((outputBytes - sourceBytes) / sourceBytes) * 100);
  const pctStr = deltaPct > 0 ? `+${deltaPct}%` : `${deltaPct}%`;
  return `from ${formatBytes(sourceBytes)} (${pctStr})`;
}

export function formatConvertCollapsedTelemetry(
  job: BatchJob,
  etaSec: number | null
): string | null {
  const t = job.convertTelemetry;
  if (!t) return null;

  const profile = formatConvertProfile(t);
  const etaPart = etaSec != null ? `ETA ~${formatClock(etaSec)}` : null;

  switch (t.phase) {
    case 'preparing':
      return [
        'Preparing',
        profile,
        t.sourceTrackCount > 0
          ? `${t.sourceTrackCount} ${t.sourceTrackCount === 1 ? 'file' : 'files'}`
          : null,
      ]
        .filter(Boolean)
        .join(' · ');

    case 'encoding': {
      const audioProgress =
        t.totalDurationSec > 0 && t.encodedDurationSec > 0
          ? `${formatClock(t.encodedDurationSec)} / ${formatClock(t.totalDurationSec)}`
          : null;
      const speedPart = t.encodingSpeedX ? formatConvertSpeed(t.encodingSpeedX) : null;
      const chunkPart =
        (t.totalChunks ?? 0) > 1 ? `${t.completedChunks ?? 0}/${t.totalChunks} chunks` : null;
      return [profile, audioProgress ?? chunkPart, speedPart, etaPart].filter(Boolean).join(' · ');
    }

    case 'muxing':
      return [
        (t.totalChunks ?? 0) > 1 ? `Muxing ${t.totalChunks} chunks` : 'Muxing chapters',
        profile,
      ]
        .filter(Boolean)
        .join(' · ');

    case 'copying': {
      const byteProgress = formatByteProgress(job.transferredBytes, job.totalBytes);
      const speed = formatTransferRate(job.transferBytesPerSec);
      return ['Copying', byteProgress, speed, etaPart].filter(Boolean).join(' · ');
    }

    case 'finalizing': {
      const sizeSummary =
        t.sourceBytes > 0 && t.outputBytes != null
          ? `${formatBytes(t.sourceBytes)} → ${formatBytes(t.outputBytes)}`
          : null;
      return ['Finalizing', sizeSummary].filter(Boolean).join(' · ');
    }
  }
}

interface ConvertDiagnosticsGridProps {
  job: BatchJob;
  telemetry: BatchConvertTelemetry;
  isRunning: boolean;
  effectivePercent: number;
  byteProgressText: string | null;
  speedText: string | null;
  showTransferMetric: boolean;
}

export function ConvertDiagnosticsGrid({
  job,
  telemetry: t,
  isRunning,
  effectivePercent,
  byteProgressText,
  speedText,
  showTransferMetric,
}: ConvertDiagnosticsGridProps) {
  const profile = formatConvertProfile(t);
  const originalDetail = isRunning
    ? t.originalHandling === 'recycle'
      ? 'Recycle orig.'
      : 'Keep orig.'
    : t.originalHandling === 'recycle'
      ? 'Recycled orig.'
      : 'Kept orig.';

  if (!isRunning) {
    const savedBytes = t.outputBytes != null ? t.sourceBytes - t.outputBytes : null;
    const savedDetail =
      savedBytes != null && t.sourceBytes > 0
        ? formatConvertSizeDelta(t.sourceBytes, t.outputBytes)
        : t.sourceBytes > 0
          ? `Source ${formatBytes(t.sourceBytes)}`
          : null;

    return (
      <div className="grid grid-cols-2 gap-1.5">
        <DiagnosticsMetricCard
          label="Size"
          value={t.outputBytes != null ? formatBytes(t.outputBytes) : '—'}
          detail={savedDetail}
        />
        <DiagnosticsMetricCard label="Target" value={profile} detail={`M4B · ${originalDetail}`} />
        {job.totalBooks > 1 && (
          <DiagnosticsMetricCard
            label="Books"
            value={`${job.completedBooks.toLocaleString()} / ${job.totalBooks.toLocaleString()}`}
            detail={[
              `${job.succeededCount} ok`,
              job.failedCount > 0 ? `${job.failedCount} fail` : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          />
        )}
        {t.totalDurationSec > 0 && (
          <DiagnosticsMetricCard
            label="Audio"
            value={formatClock(t.totalDurationSec)}
            detail={[
              t.sourceTrackCount > 0
                ? `${t.sourceTrackCount} ${t.sourceTrackCount === 1 ? 'file' : 'files'}`
                : null,
              t.chapterCount > 0 ? `${t.chapterCount} ch` : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          />
        )}
      </div>
    );
  }

  const isEncoding = t.phase === 'encoding';
  const isMuxing = t.phase === 'muxing';
  const isParallel = (t.totalChunks ?? 0) > 1;

  // Card 1: Speed / Audio progress
  const audioCard = isEncoding
    ? {
        label: t.isStreamCopy ? 'Audio' : 'Speed',
        value: t.encodingSpeedX
          ? formatConvertSpeed(t.encodingSpeedX)
          : t.isStreamCopy
            ? 'Stream copy'
            : 'Starting…',
        detail:
          t.totalDurationSec > 0
            ? `${formatClock(t.encodedDurationSec)} / ${formatClock(t.totalDurationSec)}`
            : null,
      }
    : isMuxing
      ? {
          label: 'Audio',
          value: t.totalDurationSec > 0 ? formatClock(t.totalDurationSec) : '—',
          detail: t.encodingSpeedX
            ? `Muxing · ${formatConvertSpeed(t.encodingSpeedX)}`
            : 'Muxing chapters',
        }
      : {
          label: 'Audio',
          value: t.totalDurationSec > 0 ? formatClock(t.totalDurationSec) : '—',
          detail: [
            t.sourceTrackCount > 0
              ? `${t.sourceTrackCount} ${t.sourceTrackCount === 1 ? 'file' : 'files'}`
              : null,
            t.chapterCount > 0 ? `${t.chapterCount} ch` : null,
          ]
            .filter(Boolean)
            .join(' · '),
        };

  // Card 2: Written / Output / Source size
  const sizeCard =
    t.outputBytes != null && t.outputBytes > 0
      ? {
          label: isEncoding ? 'Written' : 'Output',
          value: formatBytes(t.outputBytes),
          detail: isEncoding
            ? t.sourceBytes > 0
              ? `Source ${formatBytes(t.sourceBytes)}`
              : 'Encoding…'
            : formatConvertSizeDelta(t.sourceBytes, t.outputBytes),
        }
      : {
          label: 'Source',
          value: t.sourceBytes > 0 ? formatBytes(t.sourceBytes) : '—',
          detail: [
            t.sourceTrackCount > 0
              ? `${t.sourceTrackCount} ${t.sourceTrackCount === 1 ? 'file' : 'files'}`
              : null,
            t.chapterCount > 0 ? `${t.chapterCount} ch` : null,
          ]
            .filter(Boolean)
            .join(' · '),
        };

  // Card 4: Contextual (Transfer during copying > Workers during parallel Opus > Books if batch > Source info)
  const fourthCard =
    t.phase === 'copying' && showTransferMetric
      ? {
          label: 'Transfer',
          value: byteProgressText ?? `${effectivePercent}%`,
          detail: speedText ?? 'Calculating speed…',
        }
      : isParallel && (isEncoding || isMuxing)
        ? {
            label: 'Workers',
            value: isMuxing
              ? `${t.totalChunks}/${t.totalChunks} done`
              : `${t.activeWorkers ?? 0}/${t.parallelWorkers ?? 1} active`,
            detail: isMuxing
              ? 'Combining chunks'
              : `${t.completedChunks ?? 0} / ${t.totalChunks} chunks done`,
          }
        : job.totalBooks > 1
          ? {
              label: 'Books',
              value: `${job.completedBooks.toLocaleString()} / ${job.totalBooks.toLocaleString()}`,
              detail: [
                `${job.succeededCount} ok`,
                job.failedCount > 0 ? `${job.failedCount} fail` : null,
              ]
                .filter(Boolean)
                .join(' · '),
            }
          : {
              label: 'Source',
              value:
                t.sourceTrackCount > 0
                  ? `${t.sourceTrackCount} ${t.sourceTrackCount === 1 ? 'track' : 'tracks'}`
                  : '—',
              detail: [
                t.chapterCount > 0 ? `${t.chapterCount} chapters` : 'No chapters',
                t.sourceBytes > 0 ? formatBytes(t.sourceBytes) : null,
              ]
                .filter(Boolean)
                .join(' · '),
            };

  return (
    <div className="grid grid-cols-2 gap-1.5">
      <DiagnosticsMetricCard
        label={audioCard.label}
        value={audioCard.value}
        detail={audioCard.detail}
      />
      <DiagnosticsMetricCard
        label={sizeCard.label}
        value={sizeCard.value}
        detail={sizeCard.detail}
      />
      <DiagnosticsMetricCard label="Target" value={profile} detail={`M4B · ${originalDetail}`} />
      <DiagnosticsMetricCard
        label={fourthCard.label}
        value={fourthCard.value}
        detail={fourthCard.detail}
      />
    </div>
  );
}
