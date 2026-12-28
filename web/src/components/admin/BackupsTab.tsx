import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  DatabaseBackup,
  Download,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { backupsApi } from '../../lib/api/backups';
import { ApiError } from '../../lib/api/client';
import { DownloadSpeedTracker } from '../../lib/download-speed';
import { formatBytes, formatDateTime, formatRelativeTime } from '../../lib/format';
import { useAppQuery, useAppQueryClient } from '../../lib/query-client';
import { queryKeys } from '../../lib/query-keys';
import { isBatchJobRunning } from '../../lib/toast-stack';
import type { BackupItem, BackupTrigger, BatchJob } from '../../types/api';
import { SettingsPanel } from '../settings/SettingsPanel';
import { ConfirmModal } from '../ui/ConfirmModal';
import { Modal } from '../ui/Modal';
import { BackupArchiveBreakdownPanel, BackupBreakdownCard } from './BackupBreakdownCard';

const TRIGGER_BADGE: Record<BackupTrigger, { label: string; className: string }> = {
  manual: {
    label: 'Manual',
    className: 'theme-accent-2-pill',
  },
  scheduled: {
    label: 'Scheduled',
    className: 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30',
  },
  'pre-restore': {
    label: 'Pre-Restore Safety',
    className: 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30',
  },
};

export interface BackupsTabProps {
  batchJobs?: BatchJob[];
  defaultCreateOpen?: boolean;
  onBatchJobStarted?: (job: BatchJob) => void;
}

export function BackupsTab({
  batchJobs = [],
  defaultCreateOpen = false,
  onBatchJobStarted,
}: BackupsTabProps) {
  const queryClient = useAppQueryClient();
  const [expandedBackups, setExpandedBackups] = useState<Record<string, boolean>>({});
  const [creating, setCreating] = useState(false);
  const [includeCovers, setIncludeCovers] = useState(false);
  const activeBackupJob =
    batchJobs.find((job) => job.kind === 'backup' && isBatchJobRunning(job.status)) ?? null;
  const isBackupRunning = creating || activeBackupJob !== null;
  const handledCompletedBackupIdsRef = useRef<Set<string>>(
    new Set(
      batchJobs
        .filter((job) => job.kind === 'backup' && job.status === 'completed')
        .map((job) => job.jobId)
    )
  );
  const handledCompletedRestoreIdsRef = useRef<Set<string>>(
    new Set(
      batchJobs
        .filter((job) => job.kind === 'backup_restore' && job.status === 'completed')
        .map((job) => job.jobId)
    )
  );

  // Upload & restore state
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [clearSessions, setClearSessions] = useState(true);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Modals & busy states
  const [deleteTarget, setDeleteTarget] = useState<BackupItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [restoreTarget, setRestoreTarget] = useState<BackupItem | null>(null);
  const [confirmUploadRestoreOpen, setConfirmUploadRestoreOpen] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [restartingInfo, setRestartingInfo] = useState<{
    safetyBackupFilename: string;
    phase: 'restarting' | 'reconnected';
  } | null>(null);

  const [message, setMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const backupsQuery = useAppQuery({
    queryKey: queryKeys.admin.backups(),
    queryFn: () => backupsApi.getBackups(),
  });

  const backups = backupsQuery.data?.backups ?? [];
  const totalSizeBytes = backupsQuery.data?.totalSizeBytes ?? 0;
  const currentBreakdown = backupsQuery.data?.currentBreakdown ?? null;
  const loading = backupsQuery.isPending;
  const hasLoadedOnce = backupsQuery.isSuccess || backupsQuery.isError;
  const queryError = backupsQuery.isError
    ? backupsQuery.error instanceof ApiError
      ? backupsQuery.error.message
      : 'Failed to load backups'
    : null;
  const error = actionError ?? queryError;
  const setError = setActionError;

  const loadBackups = useCallback(async () => {
    setActionError(null);
    await queryClient.invalidateQueries({ queryKey: queryKeys.admin.backups() });
  }, [queryClient]);

  useEffect(() => {
    let shouldReload = false;
    for (const job of batchJobs) {
      if (job.kind !== 'backup' || job.status !== 'completed') continue;
      if (!handledCompletedBackupIdsRef.current.has(job.jobId)) {
        handledCompletedBackupIdsRef.current.add(job.jobId);
        shouldReload = true;
      }
    }
    if (shouldReload) {
      void loadBackups();
    }
  }, [batchJobs, loadBackups]);

  const waitForServerRestart = useCallback(async (safetyBackupFilename: string) => {
    setRestartingInfo({ safetyBackupFilename, phase: 'restarting' });
    // Brief initial pause so the server has time to shut down before we poll /health
    await new Promise((r) => setTimeout(r, 1500));

    for (let attempt = 0; attempt < 60; attempt += 1) {
      try {
        const res = await fetch('/health', { cache: 'no-store' });
        if (res.ok) {
          setRestartingInfo({ safetyBackupFilename, phase: 'reconnected' });
          setTimeout(() => {
            window.location.reload();
          }, 900);
          return;
        }
      } catch {
        // Server is still restarting
      }
      await new Promise((r) => setTimeout(r, 1000));
    }

    setRestartingInfo(null);
    setError(
      'The server took longer than expected to come back online. Please refresh the page manually.'
    );
  }, []);

  useEffect(() => {
    for (const job of batchJobs) {
      if (job.kind !== 'backup_restore' || job.status !== 'completed') continue;
      if (job.jobId.startsWith('client-restore-upload-')) continue;
      if (handledCompletedRestoreIdsRef.current.has(job.jobId)) continue;
      handledCompletedRestoreIdsRef.current.add(job.jobId);
      void backupsApi
        .getRestoreBackupResult(job.jobId)
        .then((res) => {
          if (res.restarting) {
            void waitForServerRestart(res.safetyBackupFilename);
          } else {
            setMessage(
              `Restore staged (safety backup: ${res.safetyBackupFilename}). Restart the server to apply.`
            );
          }
        })
        .catch(() => {
          const fallbackSafety =
            job.results[0]?.message?.replace(/^Safety backup:\s*/i, '') || 'pre-restore backup';
          void waitForServerRestart(fallbackSafety);
        });
    }
  }, [batchJobs, waitForServerRestart]);

  const handleCreateBackup = async () => {
    setCreating(true);
    setError(null);
    setMessage(null);
    try {
      const job = await backupsApi.createBackup({ includeCovers });
      onBatchJobStarted?.(job);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to start backup');
    } finally {
      setCreating(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setError(null);
    setMessage(null);
    try {
      await backupsApi.deleteBackup(deleteTarget.filename);
      setMessage(`Deleted backup ${deleteTarget.filename}.`);
      setDeleteTarget(null);
      await loadBackups();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to delete backup');
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  const handleConfirmRestoreExisting = async () => {
    if (!restoreTarget) return;
    setRestoring(true);
    setError(null);
    setMessage(null);
    try {
      const job = await backupsApi.startRestoreBackup(restoreTarget.filename, { clearSessions });
      onBatchJobStarted?.(job);
      setRestoreTarget(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to start backup restore');
      setRestoreTarget(null);
    } finally {
      setRestoring(false);
    }
  };

  const handleConfirmRestoreUpload = async () => {
    if (!selectedFile) return;
    const file = selectedFile;
    setRestoring(true);
    setError(null);
    setMessage(null);
    const uploadJobId = `client-restore-upload-${Date.now()}`;
    const startedAt = new Date().toISOString();
    const speedTracker = new DownloadSpeedTracker();
    let lastEmitMs = 0;

    onBatchJobStarted?.({
      jobId: uploadJobId,
      kind: 'backup_restore',
      status: 'running',
      totalBooks: 1,
      completedBooks: 0,
      succeededCount: 0,
      skippedCount: 0,
      failedCount: 0,
      currentBookId: file.name,
      currentBookTitle: file.name,
      percent: 0,
      stage: 'Uploading backup archive',
      currentFile: file.name,
      transferredBytes: 0,
      totalBytes: file.size,
      transferBytesPerSec: null,
      startedAt,
      finishedAt: null,
      results: [],
      error: null,
    });

    try {
      const job = await backupsApi.startRestoreBackupUpload(file, {
        clearSessions,
        onProgress: ({ loadedBytes, totalBytes }) => {
          const now = Date.now();
          const speed = speedTracker.record(uploadJobId, loadedBytes, now);
          if (now - lastEmitMs < 150 && loadedBytes < totalBytes) return;
          lastEmitMs = now;
          const pct =
            totalBytes > 0 ? Math.min(99, Math.round((loadedBytes / totalBytes) * 100)) : 0;
          onBatchJobStarted?.({
            jobId: uploadJobId,
            kind: 'backup_restore',
            status: 'running',
            totalBooks: 1,
            completedBooks: 0,
            succeededCount: 0,
            skippedCount: 0,
            failedCount: 0,
            currentBookId: file.name,
            currentBookTitle: file.name,
            percent: pct,
            stage: 'Uploading backup archive',
            currentFile: file.name,
            transferredBytes: loadedBytes,
            totalBytes,
            transferBytesPerSec: speed,
            startedAt,
            finishedAt: null,
            results: [],
            error: null,
          });
        },
      });
      onBatchJobStarted?.({
        jobId: uploadJobId,
        kind: 'backup_restore',
        status: 'completed',
        totalBooks: 1,
        completedBooks: 1,
        succeededCount: 1,
        skippedCount: 0,
        failedCount: 0,
        currentBookId: null,
        currentBookTitle: null,
        percent: 100,
        stage: null,
        currentFile: null,
        transferredBytes: file.size,
        totalBytes: file.size,
        transferBytesPerSec: null,
        startedAt,
        finishedAt: new Date().toISOString(),
        results: [
          {
            bookId: file.name,
            title: file.name,
            status: 'succeeded',
            message: 'Uploaded — staging restore',
            details: [
              { label: 'File size', value: formatBytes(file.size), mono: true },
              { label: 'Stage', value: 'Upload complete — staging restore', tone: 'positive' },
            ],
          },
        ],
        error: null,
      });
      onBatchJobStarted?.(job);
      setConfirmUploadRestoreOpen(false);
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Failed to upload backup for restore';
      setError(msg);
      onBatchJobStarted?.({
        jobId: uploadJobId,
        kind: 'backup_restore',
        status: 'failed',
        totalBooks: 1,
        completedBooks: 1,
        succeededCount: 0,
        skippedCount: 0,
        failedCount: 1,
        currentBookId: null,
        currentBookTitle: null,
        percent: 0,
        startedAt,
        finishedAt: new Date().toISOString(),
        results: [
          {
            bookId: file.name,
            title: file.name,
            status: 'failed',
            message: msg,
            details: [
              { label: 'File size', value: formatBytes(file.size), mono: true },
              { label: 'Stage', value: 'Upload failed', tone: 'danger' },
            ],
          },
        ],
        error: msg,
      });
      setConfirmUploadRestoreOpen(false);
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div className="space-y-4">
      {message && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300">
          {message}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
          {error}
        </div>
      )}

      {/* Live Backup Contents Breakdown */}
      {currentBreakdown && (
        <BackupBreakdownCard breakdown={currentBreakdown} includeCovers={includeCovers} />
      )}

      {/* Create Backup */}
      <SettingsPanel
        title="Create Backup"
        summary={isBackupRunning ? 'Running…' : includeCovers ? 'DB + Covers' : 'DB only'}
        defaultOpen={defaultCreateOpen}
        bodyClassName="space-y-3 p-4"
      >
        <p className="text-xs text-stone-400">
          Takes an atomic SQLite snapshot (users, libraries, progress, stats, bookmarks, notes,
          settings) and optionally bundles cached cover art. Automatic daily backups can be
          configured under Scans → Scheduled Tasks.
        </p>

        <label
          htmlFor="backup-include-covers"
          className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-stone-800 bg-stone-950/60 px-3.5 py-2.5 text-xs text-stone-300"
        >
          <input
            id="backup-include-covers"
            name="includeCovers"
            type="checkbox"
            checked={includeCovers}
            onChange={(e) => setIncludeCovers(e.target.checked)}
            disabled={isBackupRunning}
            className="mt-0.5 h-4 w-4 rounded border-stone-600 bg-stone-900 text-amber-500 focus:ring-amber-500"
          />
          <span>
            <span className="font-medium text-stone-200">Include cover art</span>
            <span className="block text-stone-400">
              Recommended for moving between environments (e.g. Dev → Prod). Skips regenerable
              thumbnails.
            </span>
          </span>
        </label>

        <button
          type="button"
          onClick={() => void handleCreateBackup()}
          disabled={isBackupRunning || restoring}
          className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-50"
        >
          {isBackupRunning ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <DatabaseBackup className="h-3.5 w-3.5" />
          )}
          {isBackupRunning ? 'Creating Backup…' : 'Back Up Now'}
        </button>
      </SettingsPanel>

      {/* Upload & Restore */}
      <SettingsPanel
        title="Upload & Restore"
        summary={restoring ? 'Restoring…' : selectedFile ? selectedFile.name : '.tar.gz'}
        bodyClassName="space-y-3 p-4"
      >
        <p className="text-xs text-stone-400">
          Restore a <code className="text-stone-300">.tar.gz</code> backup downloaded from this
          server or another environment. An automatic pre-restore safety backup is created first,
          and the server restarts cleanly to apply the restore.
        </p>
        <p className="rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-[11px] text-amber-200/90">
          <strong>Moving to a new host?</strong> UI backups intentionally exclude{' '}
          <code className="text-amber-100">/data/.jwt-secret</code>. Copy your original{' '}
          <code className="text-amber-100">.jwt-secret</code> file (or set the same{' '}
          <code className="text-amber-100">JWT_SECRET</code> env var) to keep encrypted SSO,
          Hardcover, remote-sync, and API keys intact — otherwise re-enter those secrets after
          restoring.
        </p>

        <div>
          <label htmlFor="backup-upload-file" className="sr-only">
            Select backup archive (.tar.gz)
          </label>
          <input
            ref={fileInputRef}
            id="backup-upload-file"
            name="backupFile"
            type="file"
            accept=".tar.gz,application/gzip,application/x-gzip"
            onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
            disabled={restoring}
            className="block w-full cursor-pointer rounded-xl border border-stone-700 bg-stone-950 px-3 py-2 text-xs text-stone-300 file:mr-3 file:rounded-lg file:border-0 file:bg-stone-800 file:px-3 file:py-1 file:text-xs file:font-medium file:text-stone-200 hover:file:bg-stone-700"
          />
        </div>

        <label
          htmlFor="backup-clear-sessions"
          className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-stone-800 bg-stone-950/60 px-3.5 py-2.5 text-xs text-stone-300"
        >
          <input
            id="backup-clear-sessions"
            name="clearSessions"
            type="checkbox"
            checked={clearSessions}
            onChange={(e) => setClearSessions(e.target.checked)}
            disabled={restoring}
            className="mt-0.5 h-4 w-4 rounded border-stone-600 bg-stone-900 text-amber-500 focus:ring-amber-500"
          />
          <span>
            <span className="font-medium text-stone-200">Clear active sessions on restore</span>
            <span className="block text-stone-400">
              Recommended when restoring across environments with different JWT secrets.
            </span>
          </span>
        </label>

        <button
          type="button"
          onClick={() => setConfirmUploadRestoreOpen(true)}
          disabled={!selectedFile || restoring || isBackupRunning}
          className="inline-flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/15 px-4 py-2 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/25 disabled:opacity-50"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Upload &amp; Restore
        </button>
      </SettingsPanel>

      {/* Saved Backups List */}
      <SettingsPanel
        title="Saved Backups"
        summary={
          loading && !hasLoadedOnce
            ? '…'
            : backups.length > 0
              ? `${backups.length} · ${formatBytes(totalSizeBytes)}`
              : '0'
        }
        bodyClassName="space-y-3 p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-stone-400">
            {backups.length} {backups.length === 1 ? 'backup' : 'backups'} stored (
            {formatBytes(totalSizeBytes)} total)
          </p>
          <button
            type="button"
            onClick={() => void loadBackups()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-xl border border-stone-700 bg-stone-900 px-3 py-1.5 text-xs font-medium text-stone-300 transition hover:bg-stone-800 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {loading && !hasLoadedOnce ? (
          <div className="flex h-32 items-center justify-center">
            <Loader2 className="h-6 w-6 animate-spin text-amber-400" />
          </div>
        ) : backups.length === 0 ? (
          <div className="mt-4 rounded-xl border border-dashed border-stone-800 bg-stone-950/40 px-4 py-10 text-center text-xs text-stone-400">
            No backups saved yet. Click{' '}
            <span className="font-semibold text-stone-200">Back Up Now</span> above to create your
            first snapshot.
          </div>
        ) : (
          <div className="mt-4 divide-y divide-stone-800/80 overflow-hidden rounded-xl border border-stone-800/80 bg-stone-950/40">
            {backups.map((item) => {
              const badge = TRIGGER_BADGE[item.trigger];
              const isExpanded = Boolean(expandedBackups[item.filename]);
              const toggleExpanded = () =>
                setExpandedBackups((prev) => ({
                  ...prev,
                  [item.filename]: !prev[item.filename],
                }));
              return (
                <div key={item.filename} className="px-4 py-3.5">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate font-mono text-xs font-medium text-stone-100">
                          {item.filename}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                        {item.includeCovers === true && (
                          <span className="rounded-full bg-stone-800 px-2 py-0.5 text-[10px] text-stone-300">
                            DB + Covers
                          </span>
                        )}
                        {item.includeCovers === false && (
                          <span className="rounded-full bg-stone-800 px-2 py-0.5 text-[10px] text-stone-400">
                            DB Only
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-stone-400">
                        <span title={formatDateTime(item.createdAt, { includeYear: true })}>
                          {formatRelativeTime(item.createdAt)} (
                          {formatDateTime(item.createdAt, { includeYear: true })})
                        </span>
                        <span className="font-medium text-stone-300">
                          {formatBytes(item.sizeBytes)}
                        </span>
                        {item.breakdown && (
                          <span>
                            DB {formatBytes(item.breakdown.dbSizeBytes)}
                            {item.includeCovers !== false && item.breakdown.coversSizeBytes > 0
                              ? ` • Covers ${formatBytes(item.breakdown.coversSizeBytes)}`
                              : ''}
                          </span>
                        )}
                        {item.manifest && (
                          <span>
                            {item.manifest.stats.books.toLocaleString()} books •{' '}
                            {item.manifest.stats.users.toLocaleString()} users
                            {item.manifest.includeCovers
                              ? ` • ${item.manifest.coverCount.toLocaleString()} covers`
                              : ''}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 flex-nowrap items-center gap-1.5 sm:gap-2">
                      {item.breakdown && (
                        <button
                          type="button"
                          onClick={toggleExpanded}
                          aria-expanded={isExpanded}
                          className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-stone-700 bg-stone-900 px-2 py-1.5 text-[11px] font-medium text-stone-300 transition hover:bg-stone-800 hover:text-stone-100 sm:px-2.5 sm:text-xs"
                        >
                          {isExpanded ? (
                            <ChevronDown className="h-3 w-3 shrink-0 sm:h-3.5 sm:w-3.5" />
                          ) : (
                            <ChevronRight className="h-3 w-3 shrink-0 sm:h-3.5 sm:w-3.5" />
                          )}
                          Breakdown
                        </button>
                      )}
                      <a
                        href={backupsApi.getBackupDownloadUrl(item.filename)}
                        download={item.filename}
                        className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-stone-700 bg-stone-900 px-2 py-1.5 text-[11px] font-medium text-stone-200 transition hover:bg-stone-800 sm:gap-1.5 sm:px-2.5 sm:text-xs"
                      >
                        <Download className="h-3 w-3 shrink-0 sm:h-3.5 sm:w-3.5" />
                        Download
                      </a>
                      <button
                        type="button"
                        onClick={() => setRestoreTarget(item)}
                        disabled={restoring}
                        className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-amber-500/40 bg-amber-500/10 px-2 py-1.5 text-[11px] font-medium text-amber-200 transition hover:bg-amber-500/20 disabled:opacity-50 sm:gap-1.5 sm:px-2.5 sm:text-xs"
                      >
                        <RotateCcw className="h-3 w-3 shrink-0 sm:h-3.5 sm:w-3.5" />
                        Restore
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(item)}
                        disabled={deleting || restoring}
                        className="inline-flex shrink-0 items-center justify-center rounded-lg border border-stone-700 bg-stone-900 px-2 py-1.5 text-[11px] font-medium text-stone-300 transition hover:border-red-500/50 hover:bg-red-500/10 hover:text-red-300 disabled:opacity-50 sm:px-2.5 sm:text-xs"
                        aria-label={`Delete backup ${item.filename}`}
                        title="Delete backup"
                      >
                        <Trash2 className="h-3 w-3 sm:h-3.5 sm:w-3.5" />
                      </button>
                    </div>
                  </div>

                  {isExpanded && item.breakdown && (
                    <BackupArchiveBreakdownPanel
                      breakdown={item.breakdown}
                      includeCovers={item.includeCovers}
                    />
                  )}
                </div>
              );
            })}
          </div>
        )}
      </SettingsPanel>

      {/* Confirm Delete Modal */}
      {deleteTarget && (
        <ConfirmModal
          title="Delete Backup?"
          message={
            <>
              Permanently delete{' '}
              <span className="font-mono font-semibold text-stone-100">
                {deleteTarget.filename}
              </span>{' '}
              ({formatBytes(deleteTarget.sizeBytes)})? This cannot be undone.
            </>
          }
          confirmLabel="Delete"
          confirmingLabel="Deleting…"
          tone="danger"
          busy={deleting}
          onConfirm={handleConfirmDelete}
          onClose={() => setDeleteTarget(null)}
        />
      )}

      {/* Confirm Restore Existing Modal */}
      {restoreTarget && (
        <ConfirmModal
          title="Restore From Backup?"
          message={
            <div className="space-y-2">
              <p>
                Restore the database
                {restoreTarget.includeCovers ? ' and cached cover art' : ''} from{' '}
                <span className="font-mono font-semibold text-stone-100">
                  {restoreTarget.filename}
                </span>
                ?
              </p>
              <p className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  A pre-restore safety backup will be created automatically, then the server will
                  restart (~2 seconds) to apply the restore.
                  {clearSessions
                    ? ' Active sessions will be cleared and you will sign in again.'
                    : ''}
                </span>
              </p>
            </div>
          }
          confirmLabel="Restore & Restart"
          confirmingLabel="Staging Restore…"
          tone="warning"
          busy={restoring}
          onConfirm={handleConfirmRestoreExisting}
          onClose={() => setRestoreTarget(null)}
        />
      )}

      {/* Confirm Upload & Restore Modal */}
      {confirmUploadRestoreOpen && selectedFile && (
        <ConfirmModal
          title="Upload & Restore Backup?"
          message={
            <div className="space-y-2">
              <p>
                Upload and restore from{' '}
                <span className="font-mono font-semibold text-stone-100">{selectedFile.name}</span>{' '}
                ({formatBytes(selectedFile.size)})?
              </p>
              <p className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-200">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  This replaces the current SQLite database (and covers if included in the archive).
                  A pre-restore safety backup is saved automatically before the server restarts.
                </span>
              </p>
            </div>
          }
          confirmLabel="Upload & Restore"
          confirmingLabel="Uploading & Validating…"
          tone="warning"
          busy={restoring}
          onConfirm={handleConfirmRestoreUpload}
          onClose={() => setConfirmUploadRestoreOpen(false)}
        />
      )}

      {/* Server Restarting Overlay */}
      {restartingInfo && (
        <Modal
          onClose={() => {}}
          disableClose
          ariaLabel="Server restarting"
          panelClassName="max-w-md rounded-2xl border border-stone-800 bg-stone-900 shadow-2xl"
        >
          <div className="overflow-y-auto p-6 text-center">
            {restartingInfo.phase === 'restarting' ? (
              <>
                <Loader2 className="mx-auto h-8 w-8 animate-spin text-amber-400" />
                <h3 className="mt-3 text-base font-semibold text-stone-100">
                  Applying Restore &amp; Restarting Server…
                </h3>
                <p className="mt-1.5 text-xs text-stone-400">
                  Safety backup saved as{' '}
                  <span className="font-mono text-stone-200">
                    {restartingInfo.safetyBackupFilename}
                  </span>
                  . Waiting for the server to come back online…
                </p>
              </>
            ) : (
              <>
                <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-400" />
                <h3 className="mt-3 text-base font-semibold text-stone-100">Server Back Online!</h3>
                <p className="mt-1.5 text-xs text-stone-400">Reloading the app…</p>
              </>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
