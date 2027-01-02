import {
  ArchiveRestore,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Inbox,
  Layers,
  Minus,
  Square,
  Trash2,
} from 'lucide-react';
import { formatBytes, formatShortDate } from '../../../lib/format';
import { formatExpiryCountdown, type RecycleBinDisplayEntry } from '../../../lib/recycle-bin-list';
import type { RecycledBookItem } from '../../../types/api';
import { getRecycleItemNoun } from './recycle-bin-helpers';
import { RecycleBinItemRow } from './RecycleBinItemRow';

type BatchEntry = Extract<RecycleBinDisplayEntry, { kind: 'batch' }>;

interface RecycleBinBatchGroupCardProps {
  entry: BatchEntry;
  isExpanded: boolean;
  selectedIds: Set<string>;
  activeBookId: string | null;
  isPlaying: boolean;
  loadingPreviewPlayId: string | null;
  busy: boolean;
  itemErrors: Record<string, string>;
  onToggleExpand: (batchId: string) => void;
  onToggleSelectBatch: (items: RecycledBookItem[]) => void;
  onToggleSelect: (id: string) => void;
  onPlayPreview: (item: RecycledBookItem) => void;
  onTogglePlay: () => void;
  onPlayBook: (id: string) => void;
  onReadEbook: (item: RecycledBookItem) => void;
  onRequestRestore: (ids: string[]) => void;
  onRequestDelete: (ids: string[]) => void;
  onDismissError: (id: string) => void;
}

export function RecycleBinBatchGroupCard({
  entry,
  isExpanded,
  selectedIds,
  activeBookId,
  isPlaying,
  loadingPreviewPlayId,
  busy,
  itemErrors,
  onToggleExpand,
  onToggleSelectBatch,
  onToggleSelect,
  onPlayPreview,
  onTogglePlay,
  onPlayBook,
  onReadEbook,
  onRequestRestore,
  onRequestDelete,
  onDismissError,
}: RecycleBinBatchGroupCardProps) {
  const batchIds = entry.items.map((i) => i.id);
  const selectedInBatchCount = entry.items.filter((i) => selectedIds.has(i.id)).length;
  const allInBatchSelected = selectedInBatchCount === entry.items.length;
  const someInBatchSelected = selectedInBatchCount > 0 && !allInBatchSelected;
  const batchNoun = entry.allInbox
    ? entry.items.length === 1
      ? 'inbox item'
      : 'inbox items'
    : getRecycleItemNoun(entry.items, entry.items.length);
  const batchExpiryText = formatExpiryCountdown(entry.expiresAt);

  return (
    <div
      className={`overflow-hidden rounded-2xl border transition ${
        allInBatchSelected || someInBatchSelected
          ? 'border-amber-500/40 bg-amber-500/5'
          : 'border-stone-800/80 bg-stone-900/60 hover:border-stone-700/80'
      }`}
    >
      <div className="flex flex-col sm:flex-row sm:items-stretch">
        <div className="flex min-w-0 flex-1 items-stretch">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleSelectBatch(entry.items);
            }}
            aria-label={`Select all ${entry.items.length} items in ${entry.label}`}
            className="flex shrink-0 cursor-pointer items-start pl-3.5 pr-1 pt-4 text-stone-400 hover:text-stone-100"
          >
            {allInBatchSelected ? (
              <CheckSquare className="h-4 w-4 text-amber-400" />
            ) : someInBatchSelected ? (
              <span className="flex h-4 w-4 items-center justify-center rounded border border-amber-400 bg-amber-500/20 text-amber-400">
                <Minus className="h-3 w-3" />
              </span>
            ) : (
              <Square className="h-4 w-4" />
            )}
          </button>

          <button
            type="button"
            onClick={() => onToggleExpand(entry.batchId)}
            aria-expanded={isExpanded}
            className="flex min-w-0 flex-1 cursor-pointer items-start gap-3 py-3.5 pl-2 pr-3 text-left"
          >
            <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-amber-500/25 bg-amber-500/10 text-amber-400">
              <Layers className="h-4 w-4" />
            </div>

            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-stone-100">
                  {isExpanded ? (
                    <ChevronDown className="h-4 w-4 shrink-0 text-stone-400" />
                  ) : (
                    <ChevronRight className="h-4 w-4 shrink-0 text-stone-400" />
                  )}
                  <span className="truncate">{entry.label}</span>
                </span>
                <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                  {entry.items.length} {batchNoun}
                </span>
                {entry.allInbox ? (
                  <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                    <Inbox className="h-2.5 w-2.5" />
                    Inbox
                  </span>
                ) : (
                  entry.libraryNames.map((libName) => (
                    <span
                      key={libName}
                      className="rounded-full bg-stone-800 px-2 py-0.5 text-[10px] font-medium text-stone-300"
                    >
                      {libName}
                    </span>
                  ))
                )}
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-stone-400">
                <span>Deleted {formatShortDate(entry.trashedAt) || entry.trashedAt}</span>
                {entry.trashedByUsername && <span>by {entry.trashedByUsername}</span>}
                {entry.totalSizeBytes !== null && <span>{formatBytes(entry.totalSizeBytes)}</span>}
                {batchExpiryText && <span className="text-amber-400/90">{batchExpiryText}</span>}
              </div>
            </div>
          </button>
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 px-3.5 pb-3.5 sm:py-3.5 sm:pl-2">
          <button
            type="button"
            disabled={busy}
            onClick={(e) => {
              e.stopPropagation();
              onRequestRestore(batchIds);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-300 transition hover:bg-emerald-500/20 disabled:opacity-50"
          >
            <ArchiveRestore className="h-3.5 w-3.5" />
            Restore All ({entry.items.length})
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={(e) => {
              e.stopPropagation();
              onRequestDelete(batchIds);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/20 disabled:opacity-50"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete All
          </button>
        </div>
      </div>

      {isExpanded && (
        <div className="space-y-2 border-t border-stone-800/80 bg-stone-950/35 p-2.5 sm:p-3">
          {entry.items.map((item) => (
            <RecycleBinItemRow
              key={item.id}
              item={item}
              nested
              isSelected={selectedIds.has(item.id)}
              isCurrentBook={activeBookId === item.id}
              isPlaying={isPlaying}
              isLoadingPreview={loadingPreviewPlayId === item.id}
              busy={busy}
              itemError={itemErrors[item.id]}
              onToggleSelect={onToggleSelect}
              onPlayPreview={onPlayPreview}
              onTogglePlay={onTogglePlay}
              onPlayBook={onPlayBook}
              onReadEbook={onReadEbook}
              onRequestRestore={onRequestRestore}
              onRequestDelete={onRequestDelete}
              onDismissError={onDismissError}
            />
          ))}
        </div>
      )}
    </div>
  );
}
