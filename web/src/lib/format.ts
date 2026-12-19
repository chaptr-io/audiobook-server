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

/**
 * Formats an ISO date string into a concise relative label ("just now", "5m ago", etc.).
 */
export function formatRelativeTime(iso: string): string {
  const diffSec = Math.floor((Date.now() - Date.parse(iso)) / 1000);
  if (!Number.isFinite(diffSec)) return '';
  if (diffSec < 60) return 'just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  if (diffSec < 86400 * 30) return `${Math.floor(diffSec / 86400)}d ago`;
  return new Date(iso).toLocaleDateString();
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

export function formatBytes(bytes: number): string {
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
