import { Image as ImageIcon } from 'lucide-react';
import { useMemo } from 'react';
import { api } from '../../lib/api';
import type { AuthorSummary, BatchJob } from '../../types/api';
import {
  findDuplicateEntityGroups,
  normalizeEntityDuplicateKey,
} from './duplicate-entity-grouping';
import { MergeDuplicateEntitiesModal } from './MergeDuplicateEntitiesModal';

export { normalizeEntityDuplicateKey as normalizeAuthorDuplicateKey };

export interface DuplicateAuthorGroup {
  key: string;
  authors: AuthorSummary[];
  defaultTargetId: string;
}

function compareDefaultAuthorTarget(a: AuthorSummary, b: AuthorSummary): number {
  if (b.bookCount !== a.bookCount) return b.bookCount - a.bookCount;
  const aHasImg = a.imageUrl ? 1 : 0;
  const bHasImg = b.imageUrl ? 1 : 0;
  if (bHasImg !== aHasImg) return bHasImg - aHasImg;
  const aHasBio = (a.hasBio ?? Boolean(a.bio?.trim())) ? 1 : 0;
  const bHasBio = (b.hasBio ?? Boolean(b.bio?.trim())) ? 1 : 0;
  if (bHasBio !== aHasBio) return bHasBio - aHasBio;
  return a.name.localeCompare(b.name);
}

export function findDuplicateAuthorGroups(authors: AuthorSummary[]): DuplicateAuthorGroup[] {
  return findDuplicateEntityGroups(authors, compareDefaultAuthorTarget).map((g) => ({
    key: g.key,
    authors: g.items,
    defaultTargetId: g.defaultTargetId,
  }));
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
  const groups = useMemo(
    () => findDuplicateEntityGroups(authors, compareDefaultAuthorTarget),
    [authors]
  );

  return (
    <MergeDuplicateEntitiesModal
      entities={authors}
      groups={groups}
      title="Find & Merge Duplicate Authors"
      subtitle="Combine near-duplicate author names while keeping all books, photos, and bios."
      selectLabel="Select author to keep"
      emptyTitle="No duplicate authors detected"
      emptySubtitle={(count) =>
        `All ${count} ${count === 1 ? 'author looks' : 'authors look'} unique.`
      }
      errorFallback="Failed to start author merge job"
      renderItemMeta={(author) => (
        <>
          {author.imageUrl && (
            <span title="Has portrait photo" className="text-emerald-400">
              <ImageIcon className="h-3.5 w-3.5" />
            </span>
          )}
          <span>
            {author.bookCount} {author.bookCount === 1 ? 'book' : 'books'}
          </span>
        </>
      )}
      submitBatchMerge={(tasks) =>
        api.batchMergeAuthors(
          tasks.map((task) => ({
            targetAuthorId: task.targetId,
            sourceAuthorIds: task.sourceIds,
          }))
        )
      }
      onClose={onClose}
      onMerged={onMerged}
      onBatchJobUpdate={onBatchJobUpdate}
    />
  );
}
