import { Check, GitMerge, Loader2, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { ApiError, api } from '../../lib/api';
import { formatDuration } from '../../lib/format';
import { useModalBackHandler } from '../../lib/useModalBackHandler';
import type { BatchJob, BatchJobItemResult, NarratorSummary } from '../../types/api';
import { normalizeAuthorDuplicateKey } from './MergeDuplicateAuthorsModal';

export interface DuplicateNarratorGroup {
  key: string;
  narrators: NarratorSummary[];
  defaultTargetId: string;
}

function pickDefaultTarget(group: NarratorSummary[]): NarratorSummary {
  const sorted = [...group].sort((a, b) => {
    if (b.bookCount !== a.bookCount) return b.bookCount - a.bookCount;
    if (b.totalDurationSec !== a.totalDurationSec) return b.totalDurationSec - a.totalDurationSec;
    return a.name.localeCompare(b.name);
  });
  return sorted[0]!;
}

export function findDuplicateNarratorGroups(
  narrators: NarratorSummary[]
): DuplicateNarratorGroup[] {
  const byKey = new Map<string, NarratorSummary[]>();
  for (const narrator of narrators) {
    const key = normalizeAuthorDuplicateKey(narrator.name);
    if (!key) continue;
    const list = byKey.get(key) ?? [];
    list.push(narrator);
    byKey.set(key, list);
  }

  const groups: DuplicateNarratorGroup[] = [];
  for (const [key, list] of byKey) {
    if (list.length < 2) continue;
    const sorted = [...list].sort(
      (a, b) => b.bookCount - a.bookCount || a.name.localeCompare(b.name)
    );
    groups.push({
      key,
      narrators: sorted,
      defaultTargetId: pickDefaultTarget(sorted).id,
    });
  }

  groups.sort((a, b) => {
    const aBooks = a.narrators.reduce((sum, x) => sum + x.bookCount, 0);
    const bBooks = b.narrators.reduce((sum, x) => sum + x.bookCount, 0);
    return bBooks - aBooks || a.key.localeCompare(b.key);
  });

  return groups;
}

interface MergeDuplicateNarratorsModalProps {
  narrators: NarratorSummary[];
  onClose: () => void;
  onMerged: (mergedNarratorIds: string[]) => void;
  onBatchJobUpdate: (job: BatchJob) => void;
}

export function MergeDuplicateNarratorsModal({
  narrators,
  onClose,
  onMerged,
  onBatchJobUpdate,
}: MergeDuplicateNarratorsModalProps) {
  const groups = useMemo(() => findDuplicateNarratorGroups(narrators), [narrators]);
  const [targetByGroup, setTargetByGroup] = useState<Record<string, string>>({});
  const [mergingKey, setMergingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isBusy = mergingKey !== null;
  useModalBackHandler(onClose, { canClose: () => !isBusy });

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isBusy) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isBusy, onClose]);

  const getTargetId = (group: DuplicateNarratorGroup) =>
    targetByGroup[group.key] ?? group.defaultTargetId;

  const runMergeTasks = async (
    tasks: Array<{ targetId: string; targetName: string; sourceIds: string[] }>
  ) => {
    if (tasks.length === 0) return;
    const jobId = `merge-narrators-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const startedAt = new Date().toISOString();
    const total = tasks.length;
    const results: BatchJobItemResult[] = [];
    let completed = 0;
    let succeeded = 0;
    let failed = 0;
    let firstError: string | null = null;

    const emit = (overrides: Partial<BatchJob>) => {
      onBatchJobUpdate({
        jobId,
        kind: 'merge_narrators',
        status: 'running',
        totalBooks: total,
        completedBooks: completed,
        succeededCount: succeeded,
        skippedCount: 0,
        failedCount: failed,
        currentBookId: null,
        currentBookTitle: null,
        percent: total > 0 ? Math.round((completed / total) * 100) : 100,
        stage: null,
        startedAt,
        finishedAt: null,
        results: [...results],
        error: firstError,
        ...overrides,
      });
    };

    emit({
      currentBookId: tasks[0]!.targetId,
      currentBookTitle: tasks[0]!.targetName,
      stage: `Merging into ${tasks[0]!.targetName}…`,
      percent: 0,
    });

    for (const task of tasks) {
      emit({
        currentBookId: task.targetId,
        currentBookTitle: task.targetName,
        stage: `Merging into ${task.targetName}…`,
      });
      try {
        const res = await api.mergeNarrators({
          targetNarratorId: task.targetId,
          sourceNarratorIds: task.sourceIds,
        });
        completed++;
        succeeded++;
        results.push({
          bookId: task.targetId,
          title: task.targetName,
          status: 'succeeded',
          message: `Merged ${res.mergedNarratorIds.length} duplicate ${res.mergedNarratorIds.length === 1 ? 'narrator' : 'narrators'} (${res.affectedBookCount} ${res.affectedBookCount === 1 ? 'book' : 'books'} updated)`,
        });
        onMerged(res.mergedNarratorIds);
      } catch (err) {
        const msg = err instanceof ApiError ? err.message : 'Failed to merge narrators';
        if (!firstError) firstError = msg;
        completed++;
        failed++;
        results.push({
          bookId: task.targetId,
          title: task.targetName,
          status: 'failed',
          message: msg,
        });
      }
      emit({
        currentBookId: task.targetId,
        currentBookTitle: task.targetName,
      });
    }

    emit({
      status: failed > 0 && succeeded === 0 ? 'failed' : 'completed',
      currentBookId: null,
      currentBookTitle: null,
      stage: null,
      percent: 100,
      finishedAt: new Date().toISOString(),
    });
  };

  const handleMergeGroup = async (group: DuplicateNarratorGroup) => {
    const targetId = getTargetId(group);
    const sourceIds = group.narrators.filter((n) => n.id !== targetId).map((n) => n.id);
    if (sourceIds.length === 0) return;

    const targetName = group.narrators.find((n) => n.id === targetId)?.name ?? 'narrator';
    setMergingKey(group.key);
    setError(null);
    try {
      await runMergeTasks([{ targetId, targetName, sourceIds }]);
    } finally {
      setMergingKey(null);
    }
  };

  const handleMergeAll = () => {
    const tasks = groups
      .map((group) => {
        const targetId = getTargetId(group);
        const sourceIds = group.narrators.filter((n) => n.id !== targetId).map((n) => n.id);
        const targetName = group.narrators.find((n) => n.id === targetId)?.name ?? 'narrator';
        return { targetId, targetName, sourceIds };
      })
      .filter((t) => t.sourceIds.length > 0);
    if (tasks.length === 0) return;

    onClose();
    void runMergeTasks(tasks);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Find & Merge Duplicate Narrators"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={() => {
        if (!isBusy) onClose();
      }}
    >
      <div
        className="flex max-h-[85dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-stone-800 bg-stone-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-stone-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400">
              <GitMerge className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-stone-100">
                Find &amp; Merge Duplicate Narrators
              </h2>
              <p className="text-xs text-stone-400">
                Combine near-duplicate narrator names while keeping all narrated books.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isBusy}
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-800 hover:text-stone-100 disabled:opacity-50"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4">
          {error && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
              {error}
            </div>
          )}

          {groups.length === 0 ? (
            <div className="rounded-xl border border-stone-800 bg-stone-950/60 px-4 py-8 text-center">
              <Check className="mx-auto mb-2 h-6 w-6 text-emerald-400" />
              <p className="text-sm font-medium text-stone-200">No duplicate narrators detected</p>
              <p className="mt-1 text-xs text-stone-400">
                All {narrators.length}{' '}
                {narrators.length === 1 ? 'narrator looks' : 'narrators look'} unique.
              </p>
            </div>
          ) : (
            groups.map((group) => {
              const selectedTargetId = getTargetId(group);
              const isMergingThis = mergingKey === group.key;
              return (
                <div
                  key={group.key}
                  className="rounded-xl border border-stone-800 bg-stone-950/60 p-3.5"
                >
                  <div className="mb-2.5 flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium uppercase tracking-wider text-stone-400">
                      Select narrator to keep
                    </span>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleMergeGroup(group)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/35 bg-amber-500/15 px-2.5 py-1 text-xs font-medium text-amber-200 transition hover:bg-amber-500/25 disabled:opacity-50"
                    >
                      {isMergingThis ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <GitMerge className="h-3.5 w-3.5" />
                      )}
                      {isMergingThis ? 'Merging…' : 'Merge'}
                    </button>
                  </div>

                  <div className="space-y-1.5">
                    {group.narrators.map((narrator) => {
                      const isTarget = narrator.id === selectedTargetId;
                      return (
                        <label
                          key={narrator.id}
                          className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs transition ${
                            isTarget
                              ? 'border-amber-500/40 bg-amber-500/10 text-stone-100'
                              : 'border-stone-800/80 bg-stone-900/60 text-stone-300 hover:border-stone-700'
                          }`}
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <input
                              type="radio"
                              name={`merge-narrator-target-${group.key}`}
                              checked={isTarget}
                              disabled={isBusy}
                              onChange={() =>
                                setTargetByGroup((prev) => ({
                                  ...prev,
                                  [group.key]: narrator.id,
                                }))
                              }
                              className="h-3.5 w-3.5 accent-amber-500"
                            />
                            <span className="truncate font-medium">{narrator.name}</span>
                            {isTarget && (
                              <span className="shrink-0 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                                Keep
                              </span>
                            )}
                          </span>
                          <span className="flex shrink-0 items-center gap-2 text-[11px] text-stone-400">
                            <span>
                              {narrator.bookCount} {narrator.bookCount === 1 ? 'book' : 'books'}
                              {narrator.totalDurationSec > 0
                                ? ` · ${formatDuration(narrator.totalDurationSec)}`
                                : ''}
                            </span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-stone-800 bg-stone-950/60 px-5 py-3.5">
          <button
            type="button"
            disabled={isBusy}
            onClick={onClose}
            className="rounded-xl border border-stone-700 bg-stone-900 px-4 py-2 text-xs font-medium text-stone-300 hover:bg-stone-800 disabled:opacity-50"
          >
            Close
          </button>
          {groups.length > 0 && (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleMergeAll()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-50"
            >
              <GitMerge className="h-3.5 w-3.5" />
              {`Merge All (${groups.length} ${groups.length === 1 ? 'Group' : 'Groups'})`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
