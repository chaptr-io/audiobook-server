import { useMemo } from 'react';
import { api } from '../../lib/api';
import { formatDuration } from '../../lib/format';
import type { BatchJob, NarratorSummary } from '../../types/api';
import { findDuplicateEntityGroups } from './duplicate-entity-grouping';
import { MergeDuplicateEntitiesModal } from './MergeDuplicateEntitiesModal';

export interface DuplicateNarratorGroup {
  key: string;
  narrators: NarratorSummary[];
  defaultTargetId: string;
}

function compareDefaultNarratorTarget(a: NarratorSummary, b: NarratorSummary): number {
  if (b.bookCount !== a.bookCount) return b.bookCount - a.bookCount;
  if (b.totalDurationSec !== a.totalDurationSec) return b.totalDurationSec - a.totalDurationSec;
  return a.name.localeCompare(b.name);
}

export function findDuplicateNarratorGroups(
  narrators: NarratorSummary[]
): DuplicateNarratorGroup[] {
  return findDuplicateEntityGroups(narrators, compareDefaultNarratorTarget).map((g) => ({
    key: g.key,
    narrators: g.items,
    defaultTargetId: g.defaultTargetId,
  }));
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
  const groups = useMemo(
    () => findDuplicateEntityGroups(narrators, compareDefaultNarratorTarget),
    [narrators]
  );

  return (
    <MergeDuplicateEntitiesModal
      entities={narrators}
      groups={groups}
      title="Find & Merge Duplicate Narrators"
      subtitle="Combine near-duplicate narrator names while keeping all narrated books."
      selectLabel="Select narrator to keep"
      emptyTitle="No duplicate narrators detected"
      emptySubtitle={(count) =>
        `All ${count} ${count === 1 ? 'narrator looks' : 'narrators look'} unique.`
      }
      errorFallback="Failed to start narrator merge job"
      renderItemMeta={(narrator) => (
        <span>
          {narrator.bookCount} {narrator.bookCount === 1 ? 'book' : 'books'}
          {narrator.totalDurationSec > 0 ? ` · ${formatDuration(narrator.totalDurationSec)}` : ''}
        </span>
      )}
      submitBatchMerge={(tasks) =>
        api.batchMergeNarrators(
          tasks.map((task) => ({
            targetNarratorId: task.targetId,
            sourceNarratorIds: task.sourceIds,
          }))
        )
      }
      onClose={onClose}
      onMerged={onMerged}
      onBatchJobUpdate={onBatchJobUpdate}
    />
  );
}
