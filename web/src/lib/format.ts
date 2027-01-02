import { getActiveResolvedLocale } from '../i18n';
import type { BookDetail, Track } from '../types/api';

/**
 * Formats seconds into human-friendly duration like "11h 24m" or "42m" or "3m 15s".
 */
export function formatDuration(totalSec: number): string {
  if (!Number.isFinite(totalSec) || totalSec <= 0) return '0m';
  const rounded = Math.floor(totalSec);
  const hours = Math.floor(rounded / 3600);
  const mins = Math.floor((rounded % 3600) / 60);
  const secs = rounded % 60;

  if (hours > 0) {
    return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  }
  if (mins > 0) {
    return `${mins}m`;
  }
  return `${secs}s`;
}

/**
 * Formats seconds into expanded duration like "20 hr 46 min" or "42 min".
 */
export function formatDurationLong(totalSec: number): string {
  if (!Number.isFinite(totalSec) || totalSec <= 0) return '0 min';
  const rounded = Math.floor(totalSec);
  const hours = Math.floor(rounded / 3600);
  const mins = Math.floor((rounded % 3600) / 60);
  const secs = rounded % 60;

  if (hours > 0) {
    return mins > 0 ? `${hours} hr ${mins} min` : `${hours} hr`;
  }
  if (mins > 0) {
    return `${mins} min`;
  }
  return `${secs} sec`;
}

/**
 * Formats seconds into playback clock "1:04:12" or "14:05".
 */
export function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const rounded = Math.floor(seconds);
  const hours = Math.floor(rounded / 3600);
  const mins = Math.floor((rounded % 3600) / 60);
  const secs = rounded % 60;
  const pad = (n: number) => String(n).padStart(2, '0');

  if (hours > 0) {
    return `${hours}:${pad(mins)}:${pad(secs)}`;
  }
  return `${mins}:${pad(secs)}`;
}

export interface FormatRelativeTimeOptions {
  /** When true, displays `<N>s ago` for durations under 60 seconds instead of `just now`. */
  secondsPrecision?: boolean;
  /** Label used for durations under 60 seconds when `secondsPrecision` is false (default `'just now'`). */
  justNowLabel?: string;
  /** Returned when `iso` is null/undefined/empty (default `''`). */
  emptyLabel?: string;
  /** When true, returns the raw `iso` string if it cannot be parsed instead of `''`. */
  fallbackRaw?: boolean;
  /** Days threshold after which a locale date is shown (`null` disables the cutoff; default `30`). */
  maxDaysBeforeDate?: number | null;
  /** Use `Math.round` instead of `Math.floor` for minute/hour/day buckets. */
  roundUnits?: boolean;
}

/**
 * Formats an ISO date string into a concise relative label ("just now", "5m ago", etc.).
 */
export function formatRelativeTime(
  iso: string | null | undefined,
  options?: FormatRelativeTimeOptions
): string {
  if (!iso) return options?.emptyLabel ?? '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return options?.fallbackRaw ? iso : '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) {
    if (options?.secondsPrecision) {
      return `${Math.max(0, Math.round((Date.now() - ts) / 1000))}s ago`;
    }
    return options?.justNowLabel ?? 'just now';
  }
  const toUnit = options?.roundUnits ? Math.round : Math.floor;
  const diffMin = toUnit(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = toUnit(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = toUnit(diffHr / 24);
  const maxDays = options?.maxDaysBeforeDate === undefined ? 30 : options.maxDaysBeforeDate;
  if (maxDays === null || diffDay < maxDays) {
    return `${diffDay}d ago`;
  }
  return new Date(ts).toLocaleDateString(getActiveResolvedLocale());
}

/**
 * Formats an ISO date string into a short localized date ("Jan 5, 2026"), or `''` if invalid.
 */
export function formatShortDate(iso: unknown): string {
  if (typeof iso !== 'string' || !iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  return new Date(ts).toLocaleDateString(getActiveResolvedLocale(), {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

/**
 * Formats an ISO timestamp into a short localized date + time ("Jan 5, 3:45 PM").
 */
export function formatDateTime(
  iso: string | null | undefined,
  options?: { includeYear?: boolean; emptyLabel?: string }
): string {
  if (!iso) return options?.emptyLabel ?? '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(getActiveResolvedLocale(), {
    month: 'short',
    day: 'numeric',
    ...(options?.includeYear ? { year: 'numeric' } : {}),
    hour: 'numeric',
    minute: '2-digit',
  });
}

/**
 * Formats a playback speed multiplier like "1x", "1.25x", "1.5x".
 */
export function formatRate(rate: number): string {
  return `${rate.toFixed(3).replace(/\.?0+$/, '')}x`;
}

/**
 * Formats a processing throughput rate like "12.4 books/s" or "150 tracks/s".
 */
export function formatThroughputRate(
  count: number,
  durationMs: number,
  unit: string
): string | null {
  if (count <= 0 || durationMs <= 0) return null;
  const perSec = count / (durationMs / 1000);
  if (!Number.isFinite(perSec) || perSec <= 0) return null;
  if (perSec >= 100) return `${Math.round(perSec).toLocaleString()} ${unit}/s`;
  if (perSec >= 10) return `${perSec.toFixed(1)} ${unit}/s`;
  return `${perSec.toFixed(2)} ${unit}/s`;
}

/**
 * Formats a millisecond duration into compact telemetry strings ("420ms", "2.5s", "1:35", or "1m 35s").
 */
export function formatDurationMs(
  ms: number,
  options?: { style?: 'clock' | 'minutes' | 'minutes_full' | 'minutes_rounded' }
): string {
  if (!Number.isFinite(ms) || ms < 0) return '0ms';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const sec = ms / 1000;
  const style = options?.style ?? 'clock';
  if (style === 'minutes_rounded') {
    const roundedSec = Math.round(sec);
    if (roundedSec < 60) return `${roundedSec}s`;
    const mins = Math.floor(roundedSec / 60);
    const remSec = roundedSec % 60;
    return `${mins}m ${remSec}s`;
  }
  if (sec < 60) {
    if (style === 'minutes_full') return `${sec.toFixed(1)}s`;
    return `${sec.toFixed(sec < 10 ? 1 : 0)}s`;
  }
  if (style === 'clock') {
    return formatClock(Math.floor(sec));
  }
  const mins = Math.floor(sec / 60);
  const remSec = Math.round(sec % 60);
  if (style === 'minutes') {
    return remSec > 0 ? `${mins}m ${remSec}s` : `${mins}m`;
  }
  return `${mins}m ${remSec}s`;
}

export function computeOverallPosition(
  tracks: Track[],
  trackIndex: number,
  trackPositionSec: number
): number {
  let elapsed = 0;
  for (let i = 0; i < trackIndex && i < tracks.length; i++) {
    elapsed += tracks[i]?.durationSec ?? 0;
  }
  return elapsed + Math.max(0, trackPositionSec);
}

export function findActiveChapter(book: BookDetail, trackId: string, positionSec: number) {
  const chapters = book.chapters;
  let firstForTrack: (typeof chapters)[number] | null = null;
  let active: (typeof chapters)[number] | null = null;
  const threshold = positionSec + 0.1;
  for (let i = 0; i < chapters.length; i++) {
    const ch = chapters[i]!;
    if (ch.trackId !== trackId) continue;
    if (firstForTrack === null) firstForTrack = ch;
    if (ch.startSec <= threshold) {
      active = ch;
    }
  }
  return active ?? firstForTrack;
}

export function detectDeviceName(): string {
  const ua = navigator.userAgent;
  let browser = 'Browser';
  if (ua.includes('Edg/')) browser = 'Edge';
  else if (ua.includes('Chrome/')) browser = 'Chrome';
  else if (ua.includes('Firefox/')) browser = 'Firefox';
  else if (ua.includes('Safari/') && !ua.includes('Chrome')) browser = 'Safari';

  let os = 'Web';
  if (ua.includes('iPhone')) os = 'iPhone';
  else if (ua.includes('iPad')) os = 'iPad';
  else if (ua.includes('Android')) os = 'Android';
  else if (ua.includes('Windows')) os = 'Windows';
  else if (ua.includes('Mac OS X')) os = 'macOS';
  else if (ua.includes('Linux')) os = 'Linux';

  return `${browser} on ${os}`;
}

export interface FormatBytesOptions {
  /** Use binary IEC units (KiB/MiB/GiB/TiB) with rounded sub-KiB values and 0 decimals at >= 100. */
  binary?: boolean;
  /** Use 0 decimal places for sub-KB values and values >= 100, and 1 decimal place for GB < 100. */
  compactHundreds?: boolean;
}

export function formatBytes(bytes: number, options?: FormatBytesOptions): string {
  if (options?.binary || options?.compactHundreds) {
    if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
    const units = options.binary ? ['B', 'KiB', 'MiB', 'GiB', 'TiB'] : ['B', 'KB', 'MB', 'GB'];
    let value = bytes;
    let unitIndex = 0;
    while (value >= 1024 && unitIndex < units.length - 1) {
      value /= 1024;
      unitIndex += 1;
    }
    if (unitIndex === 0) {
      return `${options.binary ? Math.round(value) : value.toFixed(0)} B`;
    }
    return `${value >= 100 ? value.toFixed(0) : value.toFixed(1)} ${units[unitIndex]}`;
  }
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

/**
 * Formats seconds into days/hours/minutes like "3d 4h 12m", "11h 24m", or "42m".
 */
export function formatDaysHoursMinutes(totalSec: number): string {
  if (!Number.isFinite(totalSec) || totalSec <= 0) return '0m';
  const totalMin = Math.round(totalSec / 60);
  const days = Math.floor(totalMin / (60 * 24));
  const hours = Math.floor((totalMin % (60 * 24)) / 60);
  const mins = totalMin % 60;

  if (days > 0) {
    return `${days.toLocaleString()}d ${hours}h ${mins}m`;
  }
  if (hours > 0) {
    return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  }
  return `${mins}m`;
}

/**
 * Formats storage bytes up to TB (e.g. "1.42 TB", "420.50 GB", "812.3 MB").
 */
export function formatStorageSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  const gb = mb / 1024;
  if (gb < 1024) return `${gb.toFixed(2)} GB`;
  const tb = gb / 1024;
  return `${tb.toFixed(2)} TB`;
}

/**
 * Formats a transfer rate in bytes/sec as a concise human-readable speed like "112.4 MB/s".
 */
export function formatTransferRate(bytesPerSec: number | null | undefined): string | null {
  if (
    bytesPerSec === null ||
    bytesPerSec === undefined ||
    !Number.isFinite(bytesPerSec) ||
    bytesPerSec <= 0
  ) {
    return null;
  }
  return `${formatBytes(bytesPerSec)}/s`;
}

/**
 * Formats byte transfer progress like "312.0 MB / 1.25 GB".
 */
export function formatByteProgress(
  transferredBytes: number | null | undefined,
  totalBytes: number | null | undefined
): string | null {
  if (
    transferredBytes === null ||
    transferredBytes === undefined ||
    totalBytes === null ||
    totalBytes === undefined ||
    !Number.isFinite(transferredBytes) ||
    !Number.isFinite(totalBytes) ||
    totalBytes <= 0
  ) {
    return null;
  }
  const clamped = Math.max(0, Math.min(transferredBytes, totalBytes));
  return `${formatBytes(clamped)} / ${formatBytes(totalBytes)}`;
}

/**
 * Splits a full POSIX or Windows path into its directory prefix (including trailing separator)
 * and final segment (filename or leaf folder name).
 */
export function splitFilePath(fullPath: string): { dir: string; file: string } {
  const normalized = fullPath.length > 1 ? fullPath.replace(/[/\\]+$/, '') : fullPath;
  const lastSep = Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\'));
  if (lastSep < 0) {
    return { dir: '', file: normalized };
  }
  return {
    dir: normalized.slice(0, lastSep + 1),
    file: normalized.slice(lastSep + 1),
  };
}

export function formatPublishedDate(
  publishedDate: string | null | undefined,
  publishedYear: number | null | undefined
): string | null {
  if (publishedDate) {
    const full = publishedDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (full?.[1] && full[2] && full[3]) {
      const dt = new Date(Date.UTC(Number(full[1]), Number(full[2]) - 1, Number(full[3])));
      return dt.toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        timeZone: 'UTC',
      });
    }
    const ym = publishedDate.match(/^(\d{4})-(\d{2})$/);
    if (ym?.[1] && ym[2]) {
      const dt = new Date(Date.UTC(Number(ym[1]), Number(ym[2]) - 1, 1));
      return dt.toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        timeZone: 'UTC',
      });
    }
    return publishedDate;
  }
  return publishedYear ? String(publishedYear) : null;
}

/**
 * Formats a string list for text input editing, using `; ` when any item
 * contains a comma so values like "Mystery, Thriller & Suspense" round-trip cleanly.
 */
export function formatDelimitedList(items: string[]): string {
  if (items.length === 0) return '';
  const separator = items.some((item) => item.includes(',')) ? '; ' : ', ';
  return items.join(separator);
}

/**
 * Parses a text input containing genres/tags while preserving commas inside
 * semicolon-separated items or single "A, B & C" compound phrases.
 */
export function parseDelimitedList(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];

  let items: string[];
  if (trimmed.includes(';')) {
    items = trimmed.split(/;+/);
  } else if (trimmed.includes(',')) {
    const parts = trimmed
      .split(/,+/)
      .map((part) => part.trim())
      .filter(Boolean);
    const lastPart = parts[parts.length - 1] ?? '';
    const earlierHasAmp = parts.slice(0, -1).some((part) => part.includes('&'));
    if (parts.length >= 2 && !earlierHasAmp && /(?:^|\s)&\s/.test(lastPart)) {
      items = [trimmed];
    } else {
      items = parts;
    }
  } else {
    items = [trimmed];
  }

  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const cleaned = item.trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(cleaned);
    }
  }
  return out;
}

/**
 * Formats a review/rating count compactly ("1.2k", "3.4M", "420").
 */
export function formatRatingCount(count: number): string {
  if (count >= 1_000_000) {
    return `${(count / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  }
  if (count >= 1_000) {
    return `${(count / 1_000).toFixed(1).replace(/\.0$/, '')}k`;
  }
  return count.toLocaleString();
}
