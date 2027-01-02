import { Check, GitMerge, Loader2, X } from 'lucide-react';
import { type ReactNode, useMemo, useState } from 'react';
import { ApiError } from '../../lib/api';
import type { BatchJob } from '../../types/api';
import { Modal } from '../ui/Modal';
import { RadioButtonOption, RadioGroup, RadioIndicator } from '../ui/RadioGroup';
import type { DuplicateEntityGroup } from './duplicate-entity-grouping';

export interface MergeDuplicateEntitiesModalProps<
  T extends { id: string; name: string; bookCount: number },
> {
  entities: T[];
  groups: DuplicateEntityGroup<T>[];
  title: string;
  subtitle: string;
  selectLabel: string;
  emptyTitle: string;
  emptySubtitle: (count: number) => string;
  errorFallback: string;
  renderItemMeta: (item: T) => ReactNode;
  submitBatchMerge: (
    tasks: Array<{ groupKey: string; targetId: string; sourceIds: string[] }>
  ) => Promise<BatchJob>;
  onClose: () => void;
  onMerged: (mergedIds: string[]) => void;
  onBatchJobUpdate: (job: BatchJob) => void;
}

export function MergeDuplicateEntitiesModal<
  T extends { id: string; name: string; bookCount: number },
>({
  entities,
  groups,
  title,
  subtitle,
  selectLabel,
  emptyTitle,
  emptySubtitle,
  errorFallback,
  renderItemMeta,
  submitBatchMerge,
  onClose,
  onMerged,
  onBatchJobUpdate,
}: MergeDuplicateEntitiesModalProps<T>) {
  const [targetByGroup, setTargetByGroup] = useState<Record<string, string>>({});
  const [mergingKey, setMergingKey] = useState<string | null>(null);
  const [submittedKeys, setSubmittedKeys] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);

  const visibleGroups = useMemo(
    () => groups.filter((g) => !submittedKeys.has(g.key)),
    [groups, submittedKeys]
  );

  const isBusy = mergingKey !== null;

  const getTargetId = (group: DuplicateEntityGroup<T>) => {
    const candidate = targetByGroup[group.key];
    if (candidate && group.items.some((item) => item.id === candidate)) {
      return candidate;
    }
    return group.defaultTargetId;
  };

  const runMergeTasks = async (
    tasks: Array<{ groupKey: string; targetId: string; sourceIds: string[] }>
  ) => {
    if (tasks.length === 0) return;
    const job = await submitBatchMerge(tasks);
    onBatchJobUpdate(job);
    setSubmittedKeys((prev) => {
      const next = new Set(prev);
      for (const task of tasks) next.add(task.groupKey);
      return next;
    });
    onMerged(tasks.flatMap((task) => task.sourceIds));
  };

  const handleMergeGroup = async (group: DuplicateEntityGroup<T>) => {
    if (submittedKeys.has(group.key)) return;
    const targetId = getTargetId(group);
    const sourceIds = group.items.filter((item) => item.id !== targetId).map((item) => item.id);
    if (sourceIds.length === 0) return;

    setMergingKey(group.key);
    setError(null);
    try {
      await runMergeTasks([{ groupKey: group.key, targetId, sourceIds }]);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : errorFallback);
    } finally {
      setMergingKey(null);
    }
  };

  const handleMergeAll = async () => {
    const tasks = visibleGroups
      .map((group) => {
        const targetId = getTargetId(group);
        const sourceIds = group.items.filter((item) => item.id !== targetId).map((item) => item.id);
        return { groupKey: group.key, targetId, sourceIds };
      })
      .filter((t) => t.sourceIds.length > 0);
    if (tasks.length === 0) return;

    setMergingKey('__all__');
    setError(null);
    try {
      await runMergeTasks(tasks);
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : errorFallback);
    } finally {
      setMergingKey(null);
    }
  };

  return (
    <Modal
      onClose={onClose}
      disableClose={isBusy}
      ariaLabel={title}
      backdropClassName="animate-backdrop-in"
      panelClassName="theme-modal-shadow max-w-lg rounded-2xl border border-stone-800 bg-stone-900"
    >
      <div className="flex shrink-0 items-center justify-between border-b border-stone-800 px-5 py-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400">
            <GitMerge className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-stone-100">{title}</h2>
            <p className="text-xs text-stone-400">{subtitle}</p>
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

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
            {error}
          </div>
        )}

        {visibleGroups.length === 0 ? (
          <div className="rounded-xl border border-stone-800 bg-stone-950/60 px-4 py-8 text-center">
            <Check className="mx-auto mb-2 h-6 w-6 text-emerald-400" />
            <p className="text-sm font-medium text-stone-200">{emptyTitle}</p>
            <p className="mt-1 text-xs text-stone-400">{emptySubtitle(entities.length)}</p>
          </div>
        ) : (
          visibleGroups.map((group) => {
            const selectedTargetId = getTargetId(group);
            const isMergingThis = mergingKey === group.key;
            return (
              <div
                key={group.key}
                className="rounded-xl border border-stone-800 bg-stone-950/60 p-3.5"
              >
                <div className="mb-2.5 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium uppercase tracking-wider text-stone-400">
                    {selectLabel}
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

                <RadioGroup<string>
                  value={selectedTargetId}
                  onValueChange={(entityId) =>
                    setTargetByGroup((prev) => ({
                      ...prev,
                      [group.key]: entityId,
                    }))
                  }
                  disabled={isBusy}
                  ariaLabel={selectLabel}
                  className="space-y-1.5"
                >
                  {group.items.map((item) => {
                    const isTarget = item.id === selectedTargetId;
                    return (
                      <RadioButtonOption<string>
                        key={item.id}
                        value={item.id}
                        disabled={isBusy}
                        className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs transition disabled:cursor-not-allowed disabled:opacity-50 ${
                          isTarget
                            ? 'border-amber-500/40 bg-amber-500/10 text-stone-100'
                            : 'border-stone-800/80 bg-stone-900/60 text-stone-300 hover:border-stone-700'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <RadioIndicator checked={isTarget} size="sm" tone="amber" />
                          <span className="truncate font-medium">{item.name}</span>
                          {isTarget && (
                            <span className="shrink-0 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                              Keep
                            </span>
                          )}
                        </span>
                        <span className="flex shrink-0 items-center gap-2 text-[11px] text-stone-400">
                          {renderItemMeta(item)}
                        </span>
                      </RadioButtonOption>
                    );
                  })}
                </RadioGroup>
              </div>
            );
          })
        )}
      </div>

      <div className="flex shrink-0 items-center justify-end gap-2 border-t border-stone-800 bg-stone-950/60 px-5 py-3.5">
        <button
          type="button"
          disabled={isBusy}
          onClick={onClose}
          className="rounded-xl border border-stone-700 bg-stone-900 px-4 py-2 text-xs font-medium text-stone-300 hover:bg-stone-800 disabled:opacity-50"
        >
          Close
        </button>
        {visibleGroups.length > 0 && (
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void handleMergeAll()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-50"
          >
            <GitMerge className="h-3.5 w-3.5" />
            {`Merge All (${visibleGroups.length} ${visibleGroups.length === 1 ? 'Group' : 'Groups'})`}
          </button>
        )}
      </div>
    </Modal>
  );
}
