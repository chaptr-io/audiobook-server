import {
  AlertTriangle,
  ArchiveRestore,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Clock,
  Database,
  FileAudio,
  HardDrive,
  Inbox,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Search,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { usePlayerShallow } from '../../context/PlayerContext';
import { ApiError, api } from '../../lib/api';
import { formatBytes } from '../../lib/format';
import {
  filterAndSortRecycleItems,
  formatExpiryCountdown,
  RECYCLE_BIN_PAGE_SIZES,
  RECYCLE_BIN_SORT_OPTIONS,
  type RecycleBinPageSize,
  type RecycleBinSortField,
  readStoredRecycleBinPageSize,
  readStoredRecycleBinSort,
  writeStoredRecycleBinPageSize,
  writeStoredRecycleBinSort,
} from '../../lib/recycle-bin-list';
import type { SortDirection } from '../../lib/sort';
import { isBatchJobRunning } from '../../lib/toast-stack';
import type { BatchJob, LibrarySummary, RecycledBookItem } from '../../types/api';
import { BookCover } from '../library/BookCover';
import { SettingsPanel } from '../settings/SettingsPanel';
import { ClearableInput } from '../ui/ClearableInput';
import { Modal } from '../ui/Modal';
import { Select } from '../ui/Select';
import { SortDropdown } from '../ui/SortDropdown';

const INBOX_FILTER_VALUE = '__inbox__';
const VERSION_FILTER_VALUE = '__version__';

function formatRecycleDisplayTitle(item: RecycledBookItem): string {
  return item.versionLabel ? `${item.title} (${item.versionLabel})` : item.title;
}

function getRecycleItemNoun(items: RecycledBookItem[], count = items.length): string {
  const allVersions = items.length > 0 && items.every((i) => i.source === 'version');
  const hasVersions = items.some((i) => i.source === 'version');
  if (allVersions) {
    return count === 1 ? 'audio version' : 'audio versions';
  }
  if (hasVersions) {
    return count === 1 ? 'item' : 'items';
  }
  return count === 1 ? 'audiobook' : 'audiobooks';
}

type PendingRecycleConfirm =
  | { kind: 'restore_books'; items: RecycledBookItem[] }
  | { kind: 'delete_books'; items: RecycledBookItem[] }
  | { kind: 'empty_bin'; items: RecycledBookItem[]; libraryName: string | null };

interface RecycleBinConfirmModalProps {
  confirmState: PendingRecycleConfirm;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
}

function RecycleBinConfirmModal({
  confirmState,
  busy,
  onClose,
  onConfirm,
}: RecycleBinConfirmModalProps) {
  const [confirmStep, setConfirmStep] = useState<1 | 2>(1);

  const { items } = confirmState;
  const isRestore = confirmState.kind === 'restore_books';
  const isEmptyBin = confirmState.kind === 'empty_bin';
  const count = items.length;
  const allVersions = count > 0 && items.every((i) => i.source === 'version');
  const hasVersions = items.some((i) => i.source === 'version');
  const allInbox = count > 0 && items.every((i) => i.source === 'inbox');
  const nounSingular = allVersions ? 'audio version' : hasVersions ? 'item' : 'audiobook';
  const noun = getRecycleItemNoun(items, count);
  const previewItems = items.slice(0, 8);
  const extraCount = Math.max(0, count - previewItems.length);
  const totalBytes = items.reduce((sum, item) => sum + (item.sizeBytes ?? 0), 0);

  if (isRestore) {
    const restoreHeading =
      count === 1
        ? `Restore ${allVersions ? 'Audio Version' : hasVersions ? 'Item' : 'Audiobook'}?`
        : `Restore ${count} ${allVersions ? 'Audio Versions' : hasVersions ? 'Items' : 'Audiobooks'}?`;
    const restoreSubtitle =
      count === 1
        ? `This ${nounSingular} will be moved back out of the Recycle Bin.`
        : `These ${count} selected ${noun} will be moved back out of the Recycle Bin.`;
    const restoreConfirmLabel = count === 1 ? 'Restore' : `Restore ${count}`;

    return (
      <Modal
        onClose={onClose}
        disableClose={busy}
        ariaLabelledBy="recycle-bin-restore-confirm-title"
        panelClassName="max-w-lg rounded-2xl border border-emerald-500/40 bg-stone-900 shadow-2xl"
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-stone-800 px-5 py-4">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
              <ArchiveRestore className="h-4.5 w-4.5" />
            </div>
            <div>
              <h2
                id="recycle-bin-restore-confirm-title"
                className="text-base font-semibold text-stone-100"
              >
                {restoreHeading}
              </h2>
              <p className="mt-0.5 text-xs text-stone-400">{restoreSubtitle}</p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Close confirmation dialog"
            className="rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100 disabled:opacity-40"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <div className="rounded-xl border border-stone-800 bg-stone-950/70 p-3">
            <div className="mb-2 flex items-center justify-between gap-2 text-[11px] font-medium text-stone-400">
              <span>
                {count} {noun} to restore
              </span>
              {totalBytes > 0 && (
                <span className="inline-flex items-center gap-1 text-stone-300">
                  <HardDrive className="h-3 w-3 text-stone-500" />
                  {formatBytes(totalBytes)}
                </span>
              )}
            </div>
            <ul className="max-h-36 space-y-1 overflow-y-auto text-xs text-stone-300">
              {previewItems.map((item) => (
                <li key={item.id} className="truncate">
                  • <span className="font-medium text-stone-100">{item.title}</span>
                  {item.versionLabel && (
                    <span className="text-stone-400"> ({item.versionLabel})</span>
                  )}
                  {item.author && <span className="text-stone-500"> — {item.author}</span>}
                </li>
              ))}
              {extraCount > 0 && (
                <li className="pt-1 font-medium text-stone-400">
                  …and {extraCount} more {getRecycleItemNoun(items, extraCount)}
                </li>
              )}
            </ul>
          </div>

          <p className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 px-3.5 py-2.5 text-xs leading-relaxed text-stone-300">
            {allVersions
              ? 'Recycled audio version files will be moved back and reattached to their audiobook.'
              : allInbox
                ? 'Recycled files will be moved back to the Inbox.'
                : 'Recycled files will be moved back to their original location and restored to your library.'}
          </p>
        </div>

        <div className="flex shrink-0 flex-col-reverse gap-2 border-t border-stone-800 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-end">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="w-full rounded-xl border border-stone-700 bg-stone-800/80 px-4 py-2 text-xs font-medium text-stone-200 transition hover:bg-stone-700 disabled:opacity-50 sm:w-auto"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-50 sm:w-auto"
          >
            {busy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <ArchiveRestore className="h-3.5 w-3.5" />
            )}
            {restoreConfirmLabel}
          </button>
        </div>
      </Modal>
    );
  }

  const heading = isEmptyBin
    ? 'Empty Recycle Bin?'
    : count === 1
      ? `Permanently Delete ${allVersions ? 'Audio Version' : hasVersions ? 'Item' : 'Audiobook'}?`
      : `Permanently Delete ${count} ${allVersions ? 'Audio Versions' : hasVersions ? 'Items' : 'Audiobooks'}?`;

  const subtitle = isEmptyBin
    ? confirmState.libraryName
      ? `All ${count} ${noun} in "${confirmState.libraryName}" will be permanently removed.`
      : `All ${count} ${noun} in the Recycle Bin will be permanently removed.`
    : count === 1
      ? `This ${nounSingular} will be permanently removed from the Recycle Bin.`
      : `These ${count} selected ${noun} will be permanently removed from the Recycle Bin.`;

  const confirmLabel = isEmptyBin
    ? 'Empty Recycle Bin'
    : count === 1
      ? 'Delete Permanently'
      : `Delete ${count} Permanently`;

  const finalConfirmLabel = isEmptyBin
    ? 'Yes, Empty Recycle Bin'
    : count === 1
      ? 'Yes, Delete Permanently'
      : `Yes, Delete ${count} Permanently`;

  if (confirmStep === 2) {
    return (
      <Modal
        onClose={() => setConfirmStep(1)}
        disableClose={busy}
        ariaLabelledBy="recycle-bin-final-confirm-title"
        panelClassName="max-w-md rounded-2xl border border-rose-500/60 bg-stone-900 shadow-2xl"
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-stone-800 px-5 py-4">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-500/20 text-rose-400">
              <AlertTriangle className="h-4.5 w-4.5" />
            </div>
            <div>
              <h2
                id="recycle-bin-final-confirm-title"
                className="text-base font-semibold text-stone-100"
              >
                Final Confirmation
              </h2>
              <p className="mt-0.5 text-xs text-rose-300/90">
                This action is permanent and cannot be undone.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Close confirmation dialog"
            className="rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100 disabled:opacity-40"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4 text-xs leading-relaxed text-stone-300">
          <p>
            Are you absolutely sure you want to permanently delete{' '}
            <strong className="font-semibold text-stone-100">
              {count} {noun}
            </strong>
            {totalBytes > 0 && (
              <>
                {' '}
                (<strong className="font-semibold text-stone-100">{formatBytes(totalBytes)}</strong>
                )
              </>
            )}
            {isEmptyBin && confirmState.libraryName ? (
              <>
                {' '}
                from{' '}
                <strong className="font-semibold text-stone-100">{confirmState.libraryName}</strong>
              </>
            ) : null}
            ?
          </p>
          <p className="rounded-xl border border-rose-500/25 bg-rose-500/10 px-3.5 py-2.5 text-rose-200">
            {allVersions
              ? 'Only the archived audio version files will be erased immediately. Each audiobook and its primary audio will remain intact.'
              : hasVersions
                ? 'All associated files on disk will be erased immediately, along with database metadata, listening progress, and bookmarks for deleted audiobooks.'
                : 'All associated files on disk, cached covers, metadata, listening progress, and bookmarks will be erased immediately.'}
          </p>
        </div>

        <div className="flex shrink-0 flex-col-reverse gap-2 border-t border-stone-800 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-end">
          <button
            type="button"
            disabled={busy}
            onClick={() => setConfirmStep(1)}
            className="w-full rounded-xl border border-stone-700 bg-stone-800/80 px-4 py-2 text-xs font-medium text-stone-200 transition hover:bg-stone-700 disabled:opacity-50 sm:w-auto"
          >
            Go Back
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-rose-500 disabled:opacity-50 sm:w-auto"
          >
            {busy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Trash2 className="h-3.5 w-3.5" />
            )}
            {finalConfirmLabel}
          </button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      onClose={onClose}
      disableClose={busy}
      ariaLabelledBy="recycle-bin-confirm-title"
      panelClassName="max-w-lg rounded-2xl border border-rose-500/40 bg-stone-900 shadow-2xl"
    >
      <div className="flex shrink-0 items-start justify-between gap-3 border-b border-stone-800 px-5 py-4">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-500/15 text-rose-400">
            <AlertTriangle className="h-4.5 w-4.5" />
          </div>
          <div>
            <h2 id="recycle-bin-confirm-title" className="text-base font-semibold text-stone-100">
              {heading}
            </h2>
            <p className="mt-0.5 text-xs text-stone-400">{subtitle}</p>
          </div>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={onClose}
          aria-label="Close confirmation dialog"
          className="rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100 disabled:opacity-40"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
        <div className="rounded-xl border border-stone-800 bg-stone-950/70 p-3">
          <div className="mb-2 flex items-center justify-between gap-2 text-[11px] font-medium text-stone-400">
            <span>
              {count} {noun} affected
            </span>
            {totalBytes > 0 && (
              <span className="inline-flex items-center gap-1 text-stone-300">
                <HardDrive className="h-3 w-3 text-stone-500" />
                {formatBytes(totalBytes)} to be freed
              </span>
            )}
          </div>
          <ul className="max-h-36 space-y-1 overflow-y-auto text-xs text-stone-300">
            {previewItems.map((item) => (
              <li key={item.id} className="truncate">
                • <span className="font-medium text-stone-100">{item.title}</span>
                {item.versionLabel && (
                  <span className="text-stone-400"> ({item.versionLabel})</span>
                )}
                {item.author && <span className="text-stone-500"> — {item.author}</span>}
              </li>
            ))}
            {extraCount > 0 && (
              <li className="pt-1 font-medium text-stone-400">
                …and {extraCount} more {getRecycleItemNoun(items, extraCount)}
              </li>
            )}
          </ul>
        </div>

        <div className="space-y-2.5 rounded-xl border border-rose-500/25 bg-rose-500/5 p-3.5">
          <p className="text-xs font-semibold text-rose-300">What will happen if you continue:</p>
          <ul className="space-y-2 text-xs text-stone-300">
            <li className="flex items-start gap-2.5">
              <HardDrive className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
              <span>
                <strong className="font-medium text-stone-100">Files removed from disk:</strong>{' '}
                Recycled audio files in{' '}
                <code className="rounded bg-stone-800 px-1 py-0.5 text-[11px] text-stone-200">
                  .recycle-bin/
                </code>{' '}
                (and the{' '}
                <code className="rounded bg-stone-800 px-1 py-0.5 text-[11px] text-stone-200">
                  .recycle-bin/
                </code>{' '}
                folder if empty)
                {allVersions
                  ? ' will be permanently deleted.'
                  : ' along with cached cover images will be permanently deleted.'}
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <Database className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
              <span>
                {allVersions ? (
                  <>
                    <strong className="font-medium text-stone-100">Audiobook preserved:</strong>{' '}
                    Only the archived version {count === 1 ? 'record is' : 'records are'} removed;
                    each audiobook, its primary audio, listening progress, and bookmarks remain
                    intact.
                  </>
                ) : (
                  <>
                    <strong className="font-medium text-stone-100">Database records erased:</strong>{' '}
                    Saved metadata, listening progress, and bookmarks for{' '}
                    {hasVersions
                      ? 'deleted audiobooks will be permanently erased (archived versions only remove their version files).'
                      : `${count === 1 ? 'this audiobook' : 'these audiobooks'} will be permanently deleted.`}
                  </>
                )}
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
              <span>
                <strong className="font-medium text-stone-100">Cannot be undone:</strong> Once
                deleted from the Recycle Bin,{' '}
                {count === 1 ? `this ${nounSingular}` : `these ${noun}`} cannot be restored.
              </span>
            </li>
          </ul>
        </div>
      </div>

      <div className="flex flex-col-reverse gap-2 border-t border-stone-800 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-end">
        <button
          type="button"
          disabled={busy}
          onClick={onClose}
          className="w-full rounded-xl border border-stone-700 bg-stone-800/80 px-4 py-2 text-xs font-medium text-stone-200 transition hover:bg-stone-700 disabled:opacity-50 sm:w-auto"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => setConfirmStep(2)}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-rose-500 disabled:opacity-50 sm:w-auto"
        >
          <Trash2 className="h-3.5 w-3.5" />
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

interface RecycleBinSectionProps {
  libraries: LibrarySummary[];
  batchJobs?: BatchJob[];
  onLibraryChanged: () => void;
  onBatchJobStarted?: (job: BatchJob) => void;
}

const RETENTION_PRESETS = [
  { label: 'Manual only (Off)', value: 0 },
  { label: '7 days', value: 7 },
  { label: '14 days', value: 14 },
  { label: '30 days', value: 30 },
  { label: '60 days', value: 60 },
  { label: '90 days', value: 90 },
];

function formatRelativeDate(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  return new Date(ms).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function RecycleBinSection({
  libraries,
  batchJobs = [],
  onLibraryChanged,
  onBatchJobStarted,
}: RecycleBinSectionProps) {
  const player = usePlayerShallow((s) => ({
    book: s.book ? { id: s.book.id } : null,
    isPlaying: s.isPlaying,
    togglePlay: s.togglePlay,
    playBook: s.playBook,
    playPreviewBook: s.playPreviewBook,
    dismissBooksWithoutSync: s.dismissBooksWithoutSync,
  }));
  const [items, setItems] = useState<RecycledBookItem[]>([]);
  const [totalSizeBytes, setTotalSizeBytes] = useState(0);
  const [retentionDays, setRetentionDays] = useState(30);
  const [libraryFilter, setLibraryFilter] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<RecycleBinSortField>(
    () => readStoredRecycleBinSort().sortBy
  );
  const [sortDir, setSortDir] = useState<SortDirection>(() => readStoredRecycleBinSort().sortDir);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSizeState] = useState<RecycleBinPageSize>(readStoredRecycleBinPageSize);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [savingRetention, setSavingRetention] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [itemErrors, setItemErrors] = useState<Record<string, string>>({});
  const [pendingConfirm, setPendingConfirm] = useState<PendingRecycleConfirm | null>(null);
  const [loadingPreviewPlayId, setLoadingPreviewPlayId] = useState<string | null>(null);
  const errorRef = useRef<HTMLDivElement | null>(null);
  const listTopRef = useRef<HTMLDivElement | null>(null);
  const handledJobIdsRef = useRef<Set<string>>(
    new Set(
      batchJobs
        .filter(
          (job) =>
            (job.kind === 'recycle_restore' || job.kind === 'recycle_delete') &&
            !isBatchJobRunning(job.status)
        )
        .map((job) => job.jobId)
    )
  );
  const activeRecycleJob = useMemo(
    () =>
      batchJobs.find(
        (job) =>
          (job.kind === 'recycle_restore' || job.kind === 'recycle_delete') &&
          isBatchJobRunning(job.status)
      ) ?? null,
    [batchJobs]
  );
  const busy = submitting || activeRecycleJob !== null;

  const handlePlayPreviewItem = useCallback(
    async (item: RecycledBookItem) => {
      if (!item.filesMoved) return;
      if (player.book?.id === item.id) {
        void player.togglePlay();
        return;
      }
      setLoadingPreviewPlayId(item.id);
      setItemErrors((prev) => {
        if (!prev[item.id]) return prev;
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      try {
        const detail =
          item.source === 'version'
            ? await api.getRecycledVersionPlayback(item.id)
            : await api.getRecycledInboxPlayback(item.id);
        await player.playPreviewBook(detail, { autoplay: true });
      } catch (err) {
        const msg =
          err instanceof ApiError
            ? err.message
            : item.source === 'version'
              ? 'Unable to play recycled audio version'
              : 'Unable to play recycled inbox item';
        setItemErrors((prev) => ({ ...prev, [item.id]: msg }));
      } finally {
        setLoadingPreviewPlayId((prev) => (prev === item.id ? null : prev));
      }
    },
    [player]
  );

  useEffect(() => {
    if (error && errorRef.current) {
      errorRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [error]);

  const loadBin = useCallback(
    async (preserveError = false) => {
      setLoading(true);
      if (!preserveError) {
        setError(null);
      }
      try {
        const res =
          libraryFilter === INBOX_FILTER_VALUE
            ? await api.listRecycleBin({ source: 'inbox' })
            : libraryFilter === VERSION_FILTER_VALUE
              ? await api.listRecycleBin({ source: 'version' })
              : libraryFilter
                ? await api.listRecycleBin({ libraryId: libraryFilter })
                : await api.listRecycleBin();
        setItems(res.items);
        setTotalSizeBytes(res.totalSizeBytes);
        setRetentionDays(res.retentionDays);
        setSelectedIds((prev) => {
          const validIds = new Set(res.items.map((i) => i.id));
          const next = new Set<string>();
          for (const id of prev) {
            if (validIds.has(id)) next.add(id);
          }
          return next;
        });
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'Failed to load Recycle Bin');
      } finally {
        setLoading(false);
      }
    },
    [libraryFilter]
  );

  useEffect(() => {
    void loadBin();
  }, [loadBin]);

  useEffect(() => {
    for (const job of batchJobs) {
      if (
        (job.kind !== 'recycle_restore' && job.kind !== 'recycle_delete') ||
        isBatchJobRunning(job.status)
      ) {
        continue;
      }
      if (handledJobIdsRef.current.has(job.jobId)) continue;
      handledJobIdsRef.current.add(job.jobId);

      const failedResults = job.results.filter((r) => r.status === 'failed');
      const skippedResults = job.results.filter((r) => r.status === 'skipped');
      let jobError: string | null = null;

      if (job.status === 'failed') {
        jobError =
          job.error ??
          (job.kind === 'recycle_restore'
            ? 'Failed to restore from Recycle Bin'
            : 'Failed to permanently delete from Recycle Bin');
      } else if (failedResults.length > 0) {
        const first = failedResults[0]!;
        if (job.totalBooks === 1 && first.bookId) {
          setItemErrors((prev) => ({
            ...prev,
            [first.bookId]: first.message ?? 'Operation failed',
          }));
        } else {
          jobError = `Could not ${job.kind === 'recycle_restore' ? 'restore' : 'delete'} "${first.title ?? first.bookId}": ${first.message ?? 'Operation failed'}${
            failedResults.length > 1 ? ` (+${failedResults.length - 1} more)` : ''
          }`;
        }
      } else if (skippedResults.length > 0 && job.succeededCount === 0) {
        const first = skippedResults[0]!;
        if (job.totalBooks === 1 && first.bookId) {
          setItemErrors((prev) => ({
            ...prev,
            [first.bookId]: first.message ?? 'Item could not be processed',
          }));
        } else {
          jobError = `${first.message ?? 'Items could not be processed'}${
            skippedResults.length > 1 ? ` (+${skippedResults.length - 1} more)` : ''
          }`;
        }
      }

      if (jobError) {
        setError(jobError);
      }
      if (job.kind === 'recycle_restore' && job.succeededCount > 0) {
        onLibraryChanged();
      }
      void loadBin(Boolean(jobError || failedResults.length > 0));
    }
  }, [batchJobs, loadBin, onLibraryChanged]);

  const hasSearch = searchQuery.trim().length > 0;

  const filteredItems = useMemo(
    () => filterAndSortRecycleItems(items, searchQuery, sortBy, sortDir),
    [items, searchQuery, sortBy, sortDir]
  );

  const totalPages = Math.max(1, Math.ceil(filteredItems.length / pageSize));
  const clampedPage = Math.min(currentPage, totalPages);
  const pageStartIndex = (clampedPage - 1) * pageSize;
  const pageItems = useMemo(
    () => filteredItems.slice(pageStartIndex, pageStartIndex + pageSize),
    [filteredItems, pageStartIndex, pageSize]
  );

  const handlePageSizeChange = (nextSize: RecycleBinPageSize) => {
    setPageSizeState(nextSize);
    writeStoredRecycleBinPageSize(nextSize);
    setCurrentPage(1);
  };

  const handlePageChange = (nextPage: number) => {
    const bounded = Math.max(1, Math.min(nextPage, totalPages));
    setCurrentPage(bounded);
    listTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const allSelected = useMemo(
    () => filteredItems.length > 0 && filteredItems.every((i) => selectedIds.has(i.id)),
    [filteredItems, selectedIds]
  );

  const toggleSelectAll = () => {
    if (allSelected) {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const item of filteredItems) next.delete(item.id);
        return next;
      });
    } else {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const item of filteredItems) next.add(item.id);
        return next;
      });
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const requestRestore = (bookIds: string[]) => {
    if (bookIds.length === 0) return;
    if (bookIds.length > 2000) {
      setError('Select at most 2,000 items per restore operation.');
      return;
    }
    const idSet = new Set(bookIds);
    const targetItems = items.filter((item) => idSet.has(item.id));
    if (targetItems.length === 0) return;
    setPendingConfirm({ kind: 'restore_books', items: targetItems });
  };

  const handleRestore = async (bookIds: string[]) => {
    if (bookIds.length === 0 || busy) return;
    if (bookIds.length > 2000) {
      setError('Select at most 2,000 items per restore operation.');
      setPendingConfirm(null);
      return;
    }
    setSubmitting(true);
    setError(null);
    setItemErrors((prev) => {
      const next = { ...prev };
      for (const id of bookIds) delete next[id];
      return next;
    });

    const isSingle = bookIds.length === 1;
    const singleId = isSingle ? bookIds[0] : null;
    const targetItems = bookIds
      .map((id) => items.find((i) => i.id === id))
      .filter((i): i is RecycledBookItem => Boolean(i));
    const dismissIds = targetItems.map((i) => i.id);

    // Release active player handle before restoring (prevents SMB EACCES)
    if (player.book?.id && dismissIds.includes(player.book.id)) {
      player.dismissBooksWithoutSync(dismissIds);
      await new Promise((r) => window.setTimeout(r, 150));
    }

    try {
      const job = await api.startRecycleRestore(bookIds);
      onBatchJobStarted?.(job);
      setPendingConfirm(null);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Failed to restore from Recycle Bin';
      if (singleId) {
        setItemErrors((prev) => ({ ...prev, [singleId]: msg }));
      } else {
        setError(msg);
      }
      setPendingConfirm(null);
    } finally {
      setSubmitting(false);
    }
  };

  const requestPermanentDelete = (bookIds: string[]) => {
    if (bookIds.length === 0) return;
    const idSet = new Set(bookIds);
    const targetItems = items.filter((item) => idSet.has(item.id));
    if (targetItems.length === 0) return;
    setPendingConfirm({ kind: 'delete_books', items: targetItems });
  };

  const requestEmptyBin = () => {
    if (items.length === 0) return;
    const activeLibrary =
      libraryFilter === INBOX_FILTER_VALUE
        ? 'Inbox'
        : libraryFilter === VERSION_FILTER_VALUE
          ? 'Audio Versions'
          : libraryFilter
            ? (libraries.find((lib) => lib.id === libraryFilter)?.name ?? null)
            : null;
    setPendingConfirm({ kind: 'empty_bin', items, libraryName: activeLibrary });
  };

  const handleConfirmDelete = async () => {
    if (!pendingConfirm || busy) return;
    const targetItems = pendingConfirm.items;
    if (pendingConfirm.kind !== 'empty_bin' && targetItems.length > 2000) {
      setError('Select at most 2,000 items per delete operation.');
      setPendingConfirm(null);
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const dismissIds = targetItems.map((i) => i.id);
      if (player.book?.id && dismissIds.includes(player.book.id)) {
        player.dismissBooksWithoutSync(dismissIds);
        await new Promise((r) => window.setTimeout(r, 150));
      } else if (dismissIds.length > 0) {
        player.dismissBooksWithoutSync(dismissIds);
      }

      const job =
        pendingConfirm.kind === 'empty_bin'
          ? libraryFilter === INBOX_FILTER_VALUE
            ? await api.startRecycleDelete({ source: 'inbox' })
            : libraryFilter === VERSION_FILTER_VALUE
              ? await api.startRecycleDelete({ source: 'version' })
              : await api.startRecycleDelete({ libraryId: libraryFilter || undefined })
          : await api.startRecycleDelete({ bookIds: targetItems.map((item) => item.id) });

      onBatchJobStarted?.(job);
      setPendingConfirm(null);
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : pendingConfirm.kind === 'empty_bin'
            ? 'Failed to empty Recycle Bin'
            : 'Failed to permanently delete';
      setError(msg);
      setPendingConfirm(null);
    } finally {
      setSubmitting(false);
    }
  };

  const handleRetentionChange = async (nextDays: number) => {
    setSavingRetention(true);
    setError(null);
    try {
      const res = await api.updateRecycleBinSettings(nextDays);
      setRetentionDays(res.retentionDays);
      await loadBin();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update retention setting');
    } finally {
      setSavingRetention(false);
    }
  };

  const recycleBinSummary = loading
    ? '…'
    : items.length === 0
      ? 'Empty'
      : `${items.length} ${items.length === 1 ? 'item' : 'items'} · ${formatBytes(totalSizeBytes)}`;

  return (
    <>
      <SettingsPanel
        title="Recycle Bin"
        summary={recycleBinSummary}
        defaultOpen
        persist={false}
        bodyClassName="space-y-4 p-4"
      >
        {error && (
          <div
            ref={errorRef}
            className="scroll-mt-24 flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-300"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <span>{error}</span>
          </div>
        )}

        {/* Header & Controls */}
        <div className="rounded-xl border border-stone-800/80 bg-stone-950/60 p-4">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="space-y-1">
              <p className="text-xs text-stone-400">
                Deleted library audiobooks, inbox items, and recycled audio versions are stored in
                hidden{' '}
                <code className="rounded bg-stone-800 px-1 py-0.5 text-[11px] text-stone-300">
                  .recycle-bin/
                </code>{' '}
                folders so you can restore them or let auto-purge free up disk space.
              </p>
              <div className="flex flex-wrap items-center gap-3 pt-1 text-xs text-stone-300">
                <span className="inline-flex items-center gap-1.5">
                  <Trash2 className="h-3.5 w-3.5 text-stone-500" />
                  {items.length} {items.length === 1 ? 'item' : 'items'}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <HardDrive className="h-3.5 w-3.5 text-stone-500" />
                  {formatBytes(totalSizeBytes)}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Select
                id="recycle-bin-library-filter"
                value={libraryFilter}
                onChange={(v) => {
                  setLibraryFilter(v);
                  setCurrentPage(1);
                }}
                ariaLabel="Filter by source or library"
                triggerClassName="rounded-xl px-3 py-2"
                options={[
                  { value: '', label: 'All Sources' },
                  { value: INBOX_FILTER_VALUE, label: 'Inbox' },
                  { value: VERSION_FILTER_VALUE, label: 'Audio Versions' },
                  ...libraries.map((lib) => ({ value: lib.id, label: lib.name })),
                ]}
              />

              <label
                htmlFor="recycle-bin-retention-days"
                className="inline-flex items-center gap-2 rounded-xl border border-stone-800 bg-stone-950/70 px-3 py-1.5 text-xs text-stone-300"
              >
                <Clock className="h-3.5 w-3.5 text-amber-400" />
                <span className="whitespace-nowrap text-stone-400">Auto-purge:</span>
                <Select
                  id="recycle-bin-retention-days"
                  value={String(retentionDays)}
                  disabled={savingRetention}
                  onChange={(v) => void handleRetentionChange(Number(v))}
                  variant="ghost"
                  triggerClassName="px-1 py-0 font-medium"
                  options={[
                    ...RETENTION_PRESETS.map((p) => ({
                      value: String(p.value),
                      label: p.label,
                    })),
                    ...(!RETENTION_PRESETS.some((p) => p.value === retentionDays)
                      ? [{ value: String(retentionDays), label: `${retentionDays} days` }]
                      : []),
                  ]}
                />
              </label>

              <button
                type="button"
                disabled={loading || busy}
                onClick={() => void loadBin()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-stone-700 bg-stone-900 px-3 py-2 text-xs font-medium text-stone-300 transition hover:bg-stone-800 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                Refresh
              </button>

              <button
                type="button"
                disabled={busy || items.length === 0}
                onClick={requestEmptyBin}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600/90 px-3 py-2 text-xs font-semibold text-white transition hover:bg-rose-500 disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Empty Bin
              </button>
            </div>
          </div>
        </div>

        {/* Search, Sort & Page Size */}
        {!loading && items.length > 0 && (
          <div
            ref={listTopRef}
            className="scroll-mt-24 flex flex-col gap-2 sm:flex-row sm:items-center"
          >
            <ClearableInput
              id="recycle-bin-search"
              name="recycleBinSearch"
              type="search"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setCurrentPage(1);
              }}
              onClear={() => {
                setSearchQuery('');
                setCurrentPage(1);
              }}
              placeholder="Search title, author, path, library…"
              aria-label="Search Recycle Bin"
              clearLabel="Clear Recycle Bin search"
              clearSize="sm"
              autoExpand={false}
              wrapperClassName="min-w-0 flex-1"
              leftAdornment={
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-stone-500" />
              }
              className="w-full rounded-xl border border-stone-800 bg-stone-950 py-1.5 pl-8.5 text-xs text-stone-100 placeholder:text-stone-500 focus:border-amber-500 focus:outline-none"
            />

            <div className="flex flex-wrap items-center gap-2">
              <SortDropdown
                options={RECYCLE_BIN_SORT_OPTIONS}
                value={sortBy}
                direction={sortDir}
                onChange={(nextField, nextDir) => {
                  setSortBy(nextField);
                  setSortDir(nextDir);
                  writeStoredRecycleBinSort(nextField, nextDir);
                  setCurrentPage(1);
                }}
                ariaLabel="Sort items"
                buttonClassName="min-w-[148px]"
              />

              <Select
                id="recycle-bin-page-size"
                value={String(pageSize)}
                onChange={(v) => handlePageSizeChange(Number(v) as RecycleBinPageSize)}
                ariaLabel="Items per page"
                variant="surface"
                align="right"
                triggerClassName="rounded-xl font-medium"
                options={RECYCLE_BIN_PAGE_SIZES.map((size) => ({
                  value: String(size),
                  label: `${size} / page`,
                }))}
              />
            </div>
          </div>
        )}

        {/* Bulk selection bar */}
        {items.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-stone-800 bg-stone-900/60 px-4 py-2.5 text-xs">
            <button
              type="button"
              disabled={filteredItems.length === 0}
              onClick={toggleSelectAll}
              className="inline-flex items-center gap-2 font-medium text-stone-300 hover:text-stone-100 disabled:opacity-40"
            >
              {allSelected ? (
                <CheckSquare className="h-4 w-4 text-amber-400" />
              ) : (
                <Square className="h-4 w-4 text-stone-500" />
              )}
              {selectedIds.size > 0
                ? `${selectedIds.size} of ${items.length} selected`
                : hasSearch
                  ? `Select all matching (${filteredItems.length})`
                  : `Select all (${items.length})`}
            </button>

            {selectedIds.size > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => requestRestore(Array.from(selectedIds))}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600/90 px-3 py-1.5 font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-50"
                >
                  {busy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <ArchiveRestore className="h-3.5 w-3.5" />
                  )}
                  Restore ({selectedIds.size})
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => requestPermanentDelete(Array.from(selectedIds))}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600/90 px-3 py-1.5 font-semibold text-white transition hover:bg-rose-500 disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete Permanently ({selectedIds.size})
                </button>
              </div>
            )}
          </div>
        )}

        {/* List */}
        {loading ? (
          <div className="flex items-center justify-center gap-2 rounded-2xl border border-stone-800/80 bg-stone-900/40 py-14 text-sm text-stone-400">
            <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
            Loading Recycle Bin…
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-stone-800/80 bg-stone-900/40 py-14 text-center">
            <Trash2 className="h-8 w-8 text-stone-600" />
            <p className="text-sm font-medium text-stone-300">Recycle Bin is empty</p>
            <p className="max-w-sm text-xs text-stone-500">
              Audiobooks deleted with &ldquo;Move to Recycle Bin&rdquo; and recycled originals from
              audio conversions will appear here so you can restore them or free up disk space
              later.
            </p>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-stone-800/80 bg-stone-900/40 py-12 text-center">
            <Search className="h-7 w-7 text-stone-600" />
            <p className="text-sm font-medium text-stone-300">No matching items</p>
            <p className="max-w-sm text-xs text-stone-500">
              No recycled items match &ldquo;{searchQuery.trim()}&rdquo;.
            </p>
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setCurrentPage(1);
              }}
              className="mt-1 rounded-xl border border-stone-700 bg-stone-900 px-3 py-1.5 text-xs font-medium text-stone-200 transition hover:bg-stone-800"
            >
              Clear search
            </button>
          </div>
        ) : (
          <div className="space-y-2">
            {pageItems.map((item) => {
              const isSelected = selectedIds.has(item.id);
              const isInboxItem = item.source === 'inbox';
              const isVersionItem = item.source === 'version';
              const isPreviewItem = isInboxItem || isVersionItem;
              const expiryText = formatExpiryCountdown(item.expiresAt);
              const isCurrentBook = player.book?.id === item.id;
              const isPlayingThis = isCurrentBook && player.isPlaying;
              const isLoadingThis = isPreviewItem && loadingPreviewPlayId === item.id;
              const canPlay = item.filesMoved;
              const displayTitle = formatRecycleDisplayTitle(item);
              const itemError = itemErrors[item.id];
              const coverBookId = isVersionItem ? item.bookId : item.id;
              return (
                <div
                  key={item.id}
                  className={`flex flex-col gap-3 rounded-2xl border p-3.5 transition ${
                    isSelected
                      ? 'border-amber-500/40 bg-amber-500/5'
                      : 'border-stone-800/80 bg-stone-900/50 hover:border-stone-700/80'
                  }`}
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <button
                        type="button"
                        onClick={() => toggleSelect(item.id)}
                        aria-label={`Select ${formatRecycleDisplayTitle(item)}`}
                        className="mt-1 shrink-0 text-stone-400 hover:text-stone-100"
                      >
                        {isSelected ? (
                          <CheckSquare className="h-4 w-4 text-amber-400" />
                        ) : (
                          <Square className="h-4 w-4" />
                        )}
                      </button>

                      <div className="h-14 w-14 shrink-0 overflow-hidden rounded-lg border border-stone-800 bg-stone-950">
                        <BookCover
                          title={item.title}
                          author={item.author}
                          coverUrl={
                            isInboxItem
                              ? item.filesMoved
                                ? api.getRecycledInboxCoverUrl(item.id)
                                : null
                              : item.hasCover && coverBookId
                                ? `/api/books/${coverBookId}/cover${
                                    item.coverHash ? `?v=${encodeURIComponent(item.coverHash)}` : ''
                                  }`
                                : null
                          }
                          className="h-full w-full"
                        />
                      </div>

                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          {isVersionItem && item.bookId && !item.bookTrashed ? (
                            <Link
                              to={`/books/${item.bookId}`}
                              className="truncate text-sm font-semibold text-stone-100 transition hover:text-amber-300"
                            >
                              {item.title}
                            </Link>
                          ) : (
                            <p className="truncate text-sm font-semibold text-stone-100">
                              {item.title}
                            </p>
                          )}
                          {isVersionItem ? (
                            <>
                              <span className="inline-flex items-center gap-1 rounded-full theme-accent-2-pill px-2 py-0.5 text-[10px] font-medium">
                                <FileAudio className="h-2.5 w-2.5" />
                                {item.versionLabel ?? 'Audio Version'}
                              </span>
                              {item.versionFormat && (
                                <span className="rounded-full bg-stone-800 px-2 py-0.5 text-[10px] font-medium uppercase text-stone-300">
                                  {item.versionFormat}
                                </span>
                              )}
                              {item.libraryName && (
                                <span className="rounded-full bg-stone-800 px-2 py-0.5 text-[10px] font-medium text-stone-300">
                                  {item.libraryName}
                                </span>
                              )}
                              {item.bookTrashed && (
                                <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                                  Parent book in bin
                                </span>
                              )}
                            </>
                          ) : isInboxItem ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                              <Inbox className="h-2.5 w-2.5" />
                              Inbox
                            </span>
                          ) : item.libraryName ? (
                            <span className="rounded-full bg-stone-800 px-2 py-0.5 text-[10px] font-medium text-stone-300">
                              {item.libraryName}
                            </span>
                          ) : null}
                          {!item.filesMoved && (
                            <span className="rounded-full border border-stone-700 bg-stone-800/80 px-2 py-0.5 text-[10px] font-medium text-stone-400">
                              Files missing
                            </span>
                          )}
                        </div>
                        {item.author && (
                          <p className="truncate text-xs text-stone-400">{item.author}</p>
                        )}
                        <p
                          className="truncate font-mono text-[11px] text-stone-500"
                          title={item.originalRelativePath}
                        >
                          {item.originalRelativePath}
                        </p>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-stone-400">
                          <span>Deleted {formatRelativeDate(item.trashedAt)}</span>
                          {item.trashedByUsername && <span>by {item.trashedByUsername}</span>}
                          {isVersionItem && item.versionTrackCount ? (
                            <span>
                              {item.versionTrackCount}{' '}
                              {item.versionTrackCount === 1 ? 'file' : 'files'}
                            </span>
                          ) : null}
                          {item.sizeBytes !== null && <span>{formatBytes(item.sizeBytes)}</span>}
                          {expiryText && <span className="text-amber-400/90">{expiryText}</span>}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 sm:pl-2">
                      <button
                        type="button"
                        disabled={busy || !canPlay || isLoadingThis}
                        onClick={() => {
                          if (isPreviewItem) {
                            void handlePlayPreviewItem(item);
                          } else if (isCurrentBook) {
                            void player.togglePlay();
                          } else {
                            void player.playBook(item.id);
                          }
                        }}
                        title={
                          !canPlay
                            ? 'Audio files are not available in Recycle Bin'
                            : isPlayingThis
                              ? `Pause ${displayTitle}`
                              : `Play ${displayTitle}`
                        }
                        aria-label={
                          isPlayingThis ? `Pause ${displayTitle}` : `Play ${displayTitle}`
                        }
                        className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition disabled:opacity-40 ${
                          isPlayingThis
                            ? 'bg-amber-500 text-stone-950 hover:bg-amber-400'
                            : 'border border-amber-500/30 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20'
                        }`}
                      >
                        {isLoadingThis ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            Loading…
                          </>
                        ) : isPlayingThis ? (
                          <>
                            <Pause className="h-3.5 w-3.5 fill-current" />
                            Pause
                          </>
                        ) : (
                          <>
                            <Play className="h-3.5 w-3.5 fill-current" />
                            Play
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => requestRestore([item.id])}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-300 transition hover:bg-emerald-500/20 disabled:opacity-50"
                      >
                        <ArchiveRestore className="h-3.5 w-3.5" />
                        Restore
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => requestPermanentDelete([item.id])}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/20 disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Delete
                      </button>
                    </div>
                  </div>
                  {itemError && (
                    <div className="flex items-start justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                      <div className="flex items-start gap-2">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                        <span className="break-words">{itemError}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setItemErrors((prev) => {
                            const next = { ...prev };
                            delete next[item.id];
                            return next;
                          })
                        }
                        aria-label="Dismiss error"
                        className="shrink-0 rounded p-0.5 text-rose-300/70 hover:bg-rose-500/20 hover:text-rose-200"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}

            {totalPages > 1 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-stone-800/80 bg-stone-900/50 px-3 py-2.5">
                <span className="text-xs text-stone-400">
                  Showing {pageStartIndex + 1}–
                  {Math.min(pageStartIndex + pageSize, filteredItems.length)} of{' '}
                  {filteredItems.length}
                  {hasSearch ? ` matching (${items.length} total)` : ''}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={clampedPage <= 1}
                    onClick={() => handlePageChange(clampedPage - 1)}
                    className="inline-flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1.5 text-xs font-medium text-stone-200 transition hover:border-stone-600 hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                    Prev
                  </button>
                  <span className="px-2 text-xs font-medium text-stone-300">
                    Page {clampedPage} of {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={clampedPage >= totalPages}
                    onClick={() => handlePageChange(clampedPage + 1)}
                    className="inline-flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1.5 text-xs font-medium text-stone-200 transition hover:border-stone-600 hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    Next
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </SettingsPanel>

      {pendingConfirm && (
        <RecycleBinConfirmModal
          confirmState={pendingConfirm}
          busy={busy}
          onClose={() => setPendingConfirm(null)}
          onConfirm={() => {
            if (pendingConfirm.kind === 'restore_books') {
              void handleRestore(pendingConfirm.items.map((item) => item.id));
            } else {
              void handleConfirmDelete();
            }
          }}
        />
      )}
    </>
  );
}
