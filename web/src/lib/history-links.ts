import type { BatchJobItemDetail, BatchJobItemResult, BatchJobKind } from '../types/api';
import type { ActivityLogEntry } from './api/activity';
import { getBatchJobDetailLinkLabel, getBatchJobResultHref } from './toast-stack';

export interface HistoryJobResultItem {
  bookId?: string;
  importedBookId?: string;
  title?: string;
  status?: string;
  message?: string;
  details?: BatchJobItemDetail[];
}

function resolveHistoryJobKind(
  entry: Pick<ActivityLogEntry, 'action' | 'details'>
): BatchJobKind | null {
  const detailsKind = typeof entry.details?.kind === 'string' ? entry.details.kind : null;
  const actionKind = entry.action.startsWith('batch_') ? entry.action.slice('batch_'.length) : null;
  return (detailsKind ?? actionKind) as BatchJobKind | null;
}

export function getHistoryJobResultLinkLabel(
  entry: Pick<ActivityLogEntry, 'action' | 'details'>
): string {
  const kind = resolveHistoryJobKind(entry);
  return kind ? getBatchJobDetailLinkLabel(kind) : 'View Book';
}

export function getHistoryEntryTargetHref(
  entry: Pick<ActivityLogEntry, 'targetType' | 'targetId'>
): string | null {
  if (!entry.targetId) return null;
  const encodedId = encodeURIComponent(entry.targetId);
  if (entry.targetType === 'book') {
    return `/books/${encodedId}`;
  }
  if (entry.targetType === 'series') {
    return `/series/${encodedId}`;
  }
  return null;
}

export function getHistoryJobResultHref(
  entry: Pick<ActivityLogEntry, 'action' | 'details'>,
  item: HistoryJobResultItem
): string | null {
  const kind = resolveHistoryJobKind(entry);

  if (kind) {
    return getBatchJobResultHref(kind, {
      bookId: item.bookId ?? '',
      importedBookId: item.importedBookId,
      status: (item.status as BatchJobItemResult['status']) ?? 'succeeded',
    });
  }

  if (item.importedBookId) {
    return `/books/${encodeURIComponent(item.importedBookId)}`;
  }
  if (item.bookId) {
    return `/books/${encodeURIComponent(item.bookId)}`;
  }
  return null;
}
