import type { BatchJobItemDetail } from '../events';

export function formatBatchBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

export function formatBatchDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0s';
  const totalSec = Math.round(seconds);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hours > 0) {
    return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  }
  if (mins > 0) {
    return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
  }
  return `${secs}s`;
}

export function formatBatchSizeDelta(
  beforeBytes: number,
  afterBytes: number
): { deltaText: string; tone: 'positive' | 'warning' | 'default' } {
  const safeBefore = Number.isFinite(beforeBytes) && beforeBytes > 0 ? beforeBytes : 0;
  const safeAfter = Number.isFinite(afterBytes) && afterBytes > 0 ? afterBytes : 0;
  const diff = safeAfter - safeBefore;
  if (diff === 0) {
    return { deltaText: '0 B (0%)', tone: 'default' };
  }
  const absText = formatBatchBytes(Math.abs(diff));
  const sign = diff > 0 ? '+' : '-';
  const pct = safeBefore > 0 ? Math.round((diff / safeBefore) * 100) : 0;
  const pctStr = pct > 0 ? `+${pct}%` : `${pct}%`;
  return {
    deltaText: safeBefore > 0 ? `${sign}${absText} (${pctStr})` : `${sign}${absText}`,
    tone: diff < 0 ? 'positive' : 'warning',
  };
}

export function buildItemDetails(
  entries: ReadonlyArray<BatchJobItemDetail | null | undefined | false | '' | 0>
): BatchJobItemDetail[] | undefined {
  const details: BatchJobItemDetail[] = [];
  for (const entry of entries) {
    if (!entry) continue;
    if (entry.value.trim().length === 0) continue;
    details.push(entry);
  }
  return details.length > 0 ? details : undefined;
}

export function formatTruncatedList(items: readonly string[], limit = 5): string {
  const cleaned = items.map((s) => s.trim()).filter((s) => s.length > 0);
  if (cleaned.length === 0) return '';
  if (cleaned.length <= limit) return cleaned.join(', ');
  const visible = cleaned.slice(0, limit).join(', ');
  return `${visible} +${cleaned.length - limit} more`;
}
