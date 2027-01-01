import type { AppDatabase } from '../../db';
import type { AudioIdentifyResult } from '../../lib/audio-identify';
import type { SilenceDetectResult } from '../../lib/chapters';
import type { CreateBackupResult, StageRestoreResult } from '../backup';
import type { BatchJobState } from '../events';
import {
  type InboxStagedItem,
  invalidateInboxListingCache,
  loadPersistedInboxScanCache,
  prunePersistedInboxScanCache,
  updatePersistedInboxScanItems,
} from '../inbox';
import type { InboxScanResult, ServerSyncJobResultEntry } from './runners/host';
import { pruneInboxScanResultsFromCache } from './runners/organize-inbox-jobs';

export class BatchResultCaches {
  readonly inboxScanResults = new Map<string, InboxScanResult>();
  readonly silenceDetectResults = new Map<
    string,
    { bookId: string; result: SilenceDetectResult }
  >();
  readonly audioIdentifyResults = new Map<
    string,
    { targetId: string; result: AudioIdentifyResult }
  >();
  readonly backupResults = new Map<string, CreateBackupResult>();
  readonly backupRestoreResults = new Map<string, StageRestoreResult>();
  readonly serverSyncResults = new Map<string, ServerSyncJobResultEntry>();
  latestInboxScanJobId: string | null = null;

  constructor(private readonly db: AppDatabase) {}

  setLatestInboxScanJobId(jobId: string | null): void {
    this.latestInboxScanJobId = jobId;
  }

  getSilenceDetectResult(jobId: string): { bookId: string; result: SilenceDetectResult } | null {
    return this.silenceDetectResults.get(jobId) ?? null;
  }

  getAudioIdentifyResult(jobId: string): { targetId: string; result: AudioIdentifyResult } | null {
    return this.audioIdentifyResults.get(jobId) ?? null;
  }

  getBackupResult(jobId: string): CreateBackupResult | null {
    return this.backupResults.get(jobId) ?? null;
  }

  getBackupRestoreResult(jobId: string): StageRestoreResult | null {
    return this.backupRestoreResults.get(jobId) ?? null;
  }

  getServerSyncResult(jobId: string, ownerUserId: string): ServerSyncJobResultEntry | null {
    const entry = this.serverSyncResults.get(jobId);
    if (!entry || entry.ownerUserId !== ownerUserId) return null;
    return entry;
  }

  getLatestSilenceDetectForBook(
    bookId: string,
    jobs: Iterable<BatchJobState>,
    cloneJob: (job: BatchJobState) => BatchJobState
  ):
    | { status: 'running'; job: BatchJobState }
    | { status: 'completed'; jobId: string; result: SilenceDetectResult }
    | null {
    for (const job of jobs) {
      if (
        job.kind === 'detect_silence' &&
        (job.status === 'running' || job.status === 'cancelling') &&
        job.currentBookId === bookId
      ) {
        return { status: 'running', job: cloneJob(job) };
      }
    }

    let latest: { jobId: string; result: SilenceDetectResult } | null = null;
    for (const [jobId, entry] of this.silenceDetectResults.entries()) {
      if (entry.bookId === bookId) {
        latest = { jobId, result: entry.result };
      }
    }
    return latest ? { status: 'completed', jobId: latest.jobId, result: latest.result } : null;
  }

  clearSilenceDetectResultsForBook(bookId: string): void {
    for (const [jobId, entry] of this.silenceDetectResults.entries()) {
      if (entry.bookId === bookId) {
        this.silenceDetectResults.delete(jobId);
      }
    }
  }

  getInboxScanResult(jobId?: string): InboxScanResult | null {
    const targetId = jobId ?? this.latestInboxScanJobId;
    if (targetId) {
      const inMem = this.inboxScanResults.get(targetId);
      if (inMem) return inMem;
    }
    if (!jobId) {
      const persisted = loadPersistedInboxScanCache(this.db);
      if (persisted) {
        return {
          scannedAt: persisted.scannedAt,
          inboxPath: persisted.inboxPath,
          items: persisted.items,
          ...(persisted.splitFolders ? { splitFolders: persisted.splitFolders } : {}),
        };
      }
    }
    return null;
  }

  updateLatestInboxScanItems(items: InboxStagedItem[]): void {
    updatePersistedInboxScanItems(this.db, items);
    const targetId = this.latestInboxScanJobId;
    if (!targetId) return;
    const cached = this.inboxScanResults.get(targetId);
    if (!cached) return;
    const normalizePath = (p: string) => p.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const cachedPaths = new Set(cached.items.map((it) => normalizePath(it.sourceRelativePath)));
    const incomingPaths = new Set(items.map((it) => normalizePath(it.sourceRelativePath)));
    if (
      cachedPaths.size !== incomingPaths.size ||
      [...incomingPaths].some((p) => !cachedPaths.has(p))
    ) {
      return;
    }
    this.inboxScanResults.set(targetId, { ...cached, items });
  }

  replaceInboxScanItem(sourceRelativePath: string, replacementItems: InboxStagedItem[]): void {
    const targetId = this.latestInboxScanJobId;
    if (!targetId) return;
    const cached = this.inboxScanResults.get(targetId);
    if (!cached) return;
    const persisted = loadPersistedInboxScanCache(this.db);
    if (persisted && persisted.inboxPath === cached.inboxPath) {
      this.inboxScanResults.set(targetId, {
        ...cached,
        items: persisted.items,
        ...(persisted.splitFolders ? { splitFolders: persisted.splitFolders } : {}),
      });
      return;
    }
    const normalizePath = (p: string) => p.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const targetRel = normalizePath(sourceRelativePath);
    const idx = cached.items.findIndex((it) => normalizePath(it.sourceRelativePath) === targetRel);
    if (idx === -1) return;
    const nextItems = [
      ...cached.items.slice(0, idx),
      ...replacementItems,
      ...cached.items.slice(idx + 1),
    ];
    this.inboxScanResults.set(targetId, { ...cached, items: nextItems });
  }

  pruneInboxScanResults(sourceRelativePaths: string[]): void {
    pruneInboxScanResultsFromCache(this.inboxScanResults, sourceRelativePaths);
    prunePersistedInboxScanCache(this.db, sourceRelativePaths);
    invalidateInboxListingCache();
  }

  deleteForJob(jobId: string): void {
    this.inboxScanResults.delete(jobId);
    this.silenceDetectResults.delete(jobId);
    this.audioIdentifyResults.delete(jobId);
    this.backupResults.delete(jobId);
    this.backupRestoreResults.delete(jobId);
    this.serverSyncResults.delete(jobId);
    if (this.latestInboxScanJobId === jobId) {
      this.latestInboxScanJobId = null;
    }
  }
}
