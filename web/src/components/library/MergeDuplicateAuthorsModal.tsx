import { Check, GitMerge, Image as ImageIcon, Loader2, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { ApiError, api } from '../../lib/api';
import type { AuthorSummary, BatchJob } from '../../types/api';
import { Modal } from '../ui/Modal';
import { RadioButtonOption, RadioGroup, RadioIndicator } from '../ui/RadioGroup';

export interface DuplicateAuthorGroup {
  key: string;
  authors: AuthorSummary[];
  defaultTargetId: string;
}

const NAME_SUFFIXES = new Set(['jr', 'sr', 'ii', 'iii', 'iv', 'v', 'phd', 'md']);

/**
 * Normalizes an author name into a canonical comparison key so near-duplicates
 * like "J.K. Rowling" / "J. K. Rowling" / "Rowling, J.K." group together.
 */
export function normalizeAuthorDuplicateKey(rawName: string): string {
  let cleaned = rawName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/ł/g, 'l')
    .replace(/ø/g, 'o')
    .replace(/æ/g, 'ae')
    .replace(/œ/g, 'oe')
    .replace(/ð/g, 'd')
    .replace(/þ/g, 'th');

  // Convert "Last, First" to "First Last" unless the part after the comma is a suffix (e.g. "Jr.")
  const commaParts = cleaned.split(',');
  if (commaParts.length === 2) {
    const left = commaParts[0]!.trim();
    const right = commaParts[1]!.trim();
    const rightClean = right.replace(/\./g, '');
    if (left && right && !NAME_SUFFIXES.has(rightClean)) {
      cleaned = `${right} ${left}`;
    }
  }

  // Strip punctuation and whitespace while preserving non-Latin letters/digits
  return cleaned.replace(/[^\p{L}\p{N}]/gu, '');
}

function pickDefaultTarget(group: AuthorSummary[]): AuthorSummary {
  const sorted = [...group].sort((a, b) => {
    if (b.bookCount !== a.bookCount) return b.bookCount - a.bookCount;
    const aHasImg = a.imageUrl ? 1 : 0;
    const bHasImg = b.imageUrl ? 1 : 0;
    if (bHasImg !== aHasImg) return bHasImg - aHasImg;
    const aHasBio = (a.hasBio ?? Boolean(a.bio?.trim())) ? 1 : 0;
    const bHasBio = (b.hasBio ?? Boolean(b.bio?.trim())) ? 1 : 0;
    if (bHasBio !== aHasBio) return bHasBio - aHasBio;
    return a.name.localeCompare(b.name);
  });
  return sorted[0]!;
}

export function findDuplicateAuthorGroups(authors: AuthorSummary[]): DuplicateAuthorGroup[] {
  const byKey = new Map<string, AuthorSummary[]>();
  for (const author of authors) {
    const key = normalizeAuthorDuplicateKey(author.name);
    if (!key) continue;
    const list = byKey.get(key) ?? [];
    list.push(author);
    byKey.set(key, list);
  }

  const groups: DuplicateAuthorGroup[] = [];
  for (const [key, list] of byKey) {
    if (list.length < 2) continue;
    const sorted = [...list].sort(
      (a, b) => b.bookCount - a.bookCount || a.name.localeCompare(b.name)
    );
    groups.push({
      key,
      authors: sorted,
      defaultTargetId: pickDefaultTarget(sorted).id,
    });
  }

  groups.sort((a, b) => {
    const aBooks = a.authors.reduce((sum, x) => sum + x.bookCount, 0);
    const bBooks = b.authors.reduce((sum, x) => sum + x.bookCount, 0);
    return bBooks - aBooks || a.key.localeCompare(b.key);
  });

  return groups;
}

interface MergeDuplicateAuthorsModalProps {
  authors: AuthorSummary[];
  onClose: () => void;
  onMerged: (mergedAuthorIds: string[]) => void;
  onBatchJobUpdate: (job: BatchJob) => void;
}

export function MergeDuplicateAuthorsModal({
  authors,
  onClose,
  onMerged,
  onBatchJobUpdate,
}: MergeDuplicateAuthorsModalProps) {
  const groups = useMemo(() => findDuplicateAuthorGroups(authors), [authors]);
  const [targetByGroup, setTargetByGroup] = useState<Record<string, string>>({});
  const [mergingKey, setMergingKey] = useState<string | null>(null);
  const [submittedKeys, setSubmittedKeys] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);

  const visibleGroups = useMemo(
    () => groups.filter((g) => !submittedKeys.has(g.key)),
    [groups, submittedKeys]
  );

  const isBusy = mergingKey !== null;

  const getTargetId = (group: DuplicateAuthorGroup) => {
    const candidate = targetByGroup[group.key];
    if (candidate && group.authors.some((a) => a.id === candidate)) {
      return candidate;
    }
    return group.defaultTargetId;
  };

  const runMergeTasks = async (
    tasks: Array<{ groupKey: string; targetId: string; sourceIds: string[] }>
  ) => {
    if (tasks.length === 0) return;
    const job = await api.batchMergeAuthors(
      tasks.map((task) => ({
        targetAuthorId: task.targetId,
        sourceAuthorIds: task.sourceIds,
      }))
    );
    onBatchJobUpdate(job);
    setSubmittedKeys((prev) => {
      const next = new Set(prev);
      for (const task of tasks) next.add(task.groupKey);
      return next;
    });
    onMerged(tasks.flatMap((task) => task.sourceIds));
  };

  const handleMergeGroup = async (group: DuplicateAuthorGroup) => {
    if (submittedKeys.has(group.key)) return;
    const targetId = getTargetId(group);
    const sourceIds = group.authors.filter((a) => a.id !== targetId).map((a) => a.id);
    if (sourceIds.length === 0) return;

    setMergingKey(group.key);
    setError(null);
    try {
      await runMergeTasks([{ groupKey: group.key, targetId, sourceIds }]);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to start author merge job');
    } finally {
      setMergingKey(null);
    }
  };

  const handleMergeAll = async () => {
    const tasks = visibleGroups
      .map((group) => {
        const targetId = getTargetId(group);
        const sourceIds = group.authors.filter((a) => a.id !== targetId).map((a) => a.id);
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
      setError(err instanceof ApiError ? err.message : 'Failed to start author merge job');
    } finally {
      setMergingKey(null);
    }
  };

  return (
    <Modal
      onClose={onClose}
      disableClose={isBusy}
      ariaLabel="Find & Merge Duplicate Authors"
      panelClassName="max-w-lg rounded-2xl border border-stone-800 bg-stone-900 shadow-2xl"
    >
      <div className="flex shrink-0 items-center justify-between border-b border-stone-800 px-5 py-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400">
            <GitMerge className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-stone-100">
              Find &amp; Merge Duplicate Authors
            </h2>
            <p className="text-xs text-stone-400">
              Combine near-duplicate author names while keeping all books, photos, and bios.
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

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
            {error}
          </div>
        )}

        {groups.length === 0 ? (
          <div className="rounded-xl border border-stone-800 bg-stone-950/60 px-4 py-8 text-center">
            <Check className="mx-auto mb-2 h-6 w-6 text-emerald-400" />
            <p className="text-sm font-medium text-stone-200">No duplicate authors detected</p>
            <p className="mt-1 text-xs text-stone-400">
              All {authors.length} {authors.length === 1 ? 'author looks' : 'authors look'} unique.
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
                    Select author to keep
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
                  onValueChange={(authorId) =>
                    setTargetByGroup((prev) => ({
                      ...prev,
                      [group.key]: authorId,
                    }))
                  }
                  disabled={isBusy}
                  ariaLabel="Select author to keep"
                  className="space-y-1.5"
                >
                  {group.authors.map((author) => {
                    const isTarget = author.id === selectedTargetId;
                    return (
                      <RadioButtonOption<string>
                        key={author.id}
                        value={author.id}
                        disabled={isBusy}
                        className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs transition disabled:cursor-not-allowed disabled:opacity-50 ${
                          isTarget
                            ? 'border-amber-500/40 bg-amber-500/10 text-stone-100'
                            : 'border-stone-800/80 bg-stone-900/60 text-stone-300 hover:border-stone-700'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <RadioIndicator checked={isTarget} size="sm" tone="amber" />
                          <span className="truncate font-medium">{author.name}</span>
                          {isTarget && (
                            <span className="shrink-0 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                              Keep
                            </span>
                          )}
                        </span>
                        <span className="flex shrink-0 items-center gap-2 text-[11px] text-stone-400">
                          {author.imageUrl && (
                            <span title="Has portrait photo" className="text-emerald-400">
                              <ImageIcon className="h-3.5 w-3.5" />
                            </span>
                          )}
                          <span>
                            {author.bookCount} {author.bookCount === 1 ? 'book' : 'books'}
                          </span>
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
    </Modal>
  );
}
