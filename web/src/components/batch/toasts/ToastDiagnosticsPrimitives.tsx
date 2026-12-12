import { Activity, Clock } from 'lucide-react';
import type { ReactNode } from 'react';
import { formatClock } from '../../../lib/format';
import type { BatchConvertTelemetry } from '../../../types/api';

export type ToastCardMode = 'floating' | 'tray';

export function getToastCardClassName(mode: ToastCardMode = 'floating'): string {
  return mode === 'tray'
    ? 'overflow-hidden rounded-xl border border-stone-700/80 bg-stone-900/95'
    : 'overflow-hidden rounded-xl border border-stone-700/80 bg-stone-900/95 theme-popover-shadow backdrop-blur-xl';
}

export function formatDurationMs(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '0ms';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const sec = ms / 1000;
  if (sec < 60) return `${sec.toFixed(sec < 10 ? 1 : 0)}s`;
  return formatClock(Math.floor(sec));
}

export function computeByteEtaSec(
  transferredBytes: number | null | undefined,
  totalBytes: number | null | undefined,
  bytesPerSec: number | null | undefined
): number | null {
  if (
    transferredBytes == null ||
    totalBytes == null ||
    bytesPerSec == null ||
    !Number.isFinite(transferredBytes) ||
    !Number.isFinite(totalBytes) ||
    !Number.isFinite(bytesPerSec) ||
    bytesPerSec <= 0 ||
    totalBytes <= 0
  ) {
    return null;
  }
  const remaining = totalBytes - transferredBytes;
  if (remaining <= 0) return null;
  return Math.max(1, Math.round(remaining / bytesPerSec));
}

export function computeConvertEtaSec(
  telemetry: BatchConvertTelemetry | null | undefined
): number | null {
  if (telemetry?.phase !== 'encoding') return null;
  const { totalDurationSec, encodedDurationSec, encodingSpeedX } = telemetry;
  if (
    encodingSpeedX == null ||
    !Number.isFinite(encodingSpeedX) ||
    encodingSpeedX <= 0 ||
    !Number.isFinite(totalDurationSec) ||
    totalDurationSec <= 0 ||
    !Number.isFinite(encodedDurationSec)
  ) {
    return null;
  }
  const remainingAudioSec = totalDurationSec - encodedDurationSec;
  if (remainingAudioSec <= 0) return null;
  return Math.max(1, Math.round(remainingAudioSec / encodingSpeedX));
}

export function computeItemEtaSec(
  completed: number,
  total: number,
  elapsedMs: number,
  minCompleted = 1
): number | null {
  if (
    !Number.isFinite(completed) ||
    !Number.isFinite(total) ||
    !Number.isFinite(elapsedMs) ||
    completed < minCompleted ||
    total <= completed ||
    elapsedMs < 1000
  ) {
    return null;
  }
  const remaining = total - completed;
  return Math.max(1, Math.round((remaining * elapsedMs) / (completed * 1000)));
}

export function formatToastStartedAt(
  startedAt: string | number | null | undefined,
  nowMs: number = Date.now()
): { label: string; full: string } | null {
  if (startedAt === null || startedAt === undefined) return null;
  let ms: number;
  if (typeof startedAt === 'number') {
    if (!Number.isFinite(startedAt) || startedAt <= 0) return null;
    ms = startedAt;
  } else {
    const trimmed = startedAt.trim();
    if (!trimmed) return null;
    ms = Date.parse(trimmed);
    if (!Number.isFinite(ms) || ms <= 0) return null;
  }

  const date = new Date(ms);
  const nowYear = new Date(nowMs).getFullYear();
  const sameYear = date.getFullYear() === nowYear;
  const label = date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
    hour: 'numeric',
    minute: '2-digit',
  });

  return {
    label,
    full: `Started ${date.toLocaleString()}`,
  };
}

interface ToastStartedAtProps {
  startedAt: string | number | null | undefined;
  className?: string;
}

export function ToastStartedAt({ startedAt, className = '' }: ToastStartedAtProps) {
  const formatted = formatToastStartedAt(startedAt);
  if (!formatted) return null;

  return (
    <div
      className={`flex items-center gap-1 text-[10px] tabular-nums text-stone-500 ${className}`.trim()}
      title={formatted.full}
    >
      <Clock className="h-2.5 w-2.5 shrink-0 opacity-80" />
      <span className="truncate">Started {formatted.label}</span>
    </div>
  );
}

interface DiagnosticsHeaderRowProps {
  label: string;
  etaSec?: number | null;
  rightText?: string | null;
  icon?: ReactNode;
}

export function DiagnosticsHeaderRow({
  label,
  etaSec,
  rightText,
  icon,
}: DiagnosticsHeaderRowProps) {
  const badge = rightText ?? (etaSec != null ? `ETA ~${formatClock(etaSec)}` : null);
  return (
    <div className="flex items-center justify-between gap-2 text-stone-300">
      <div className="flex min-w-0 items-center gap-1.5 font-medium">
        {icon ?? <Activity className="h-3.5 w-3.5 shrink-0 text-amber-400" />}
        <span className="truncate" title={label}>
          {label}
        </span>
      </div>
      {badge && (
        <span className="shrink-0 font-mono text-[10px] tabular-nums text-stone-400">{badge}</span>
      )}
    </div>
  );
}

interface DiagnosticsMetricCardProps {
  label: string;
  value: string;
  detail?: string | null;
}

export function DiagnosticsMetricCard({ label, value, detail }: DiagnosticsMetricCardProps) {
  return (
    <div className="min-w-0 rounded-md border border-stone-800/80 bg-stone-900/60 px-2 py-1">
      <div className="flex items-baseline justify-between gap-2">
        <span className="shrink-0 text-[10px] uppercase tracking-wider text-stone-500">
          {label}
        </span>
        <span className="truncate font-mono text-[11px] tabular-nums text-stone-200">{value}</span>
      </div>
      {detail && (
        <div className="truncate text-[10px] leading-tight text-stone-400" title={detail}>
          {detail}
        </div>
      )}
    </div>
  );
}
