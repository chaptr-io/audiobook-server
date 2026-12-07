import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FileAudio,
  Folder,
  Loader2,
  Maximize2,
  Pause,
  Pencil,
  Play,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { Dispatch, SetStateAction } from 'react';
import { Link } from 'react-router-dom';
import { formatBytes, formatClock, formatDuration } from '../../lib/format';
import {
  applySeriesEditToItems,
  findSameSeriesItemIds,
  getInboxPreviewTrackPath,
  getSourceDisplayInfo,
  getSuggestionBadgeClass,
  resolveInboxAudibleRegion,
} from '../../lib/inbox-helpers';
import type {
  AudibleRegion,
  CustomSearchLink,
  InboxStagedItem,
  LibrarySummary,
} from '../../types/api';
import { BookExternalLinksMenu } from '../library/BookExternalLinksMenu';
import { ClearableInput } from '../ui/ClearableInput';

export interface SeriesEditSession {
  itemId: string;
  linkedIds: string[];
  syncAll: boolean;
}

interface InboxStagedItemCardProps {
  item: InboxStagedItem;
  allItems: InboxStagedItem[];
  libraries: LibrarySummary[];
  libraryById: Map<string, LibrarySummary>;
  inboxPath: string | null | undefined;
  defaultAudibleRegion: AudibleRegion | undefined;
  linksRegionOverride: AudibleRegion | null;
  customSearchLinks: CustomSearchLink[];
  tracksExpanded: boolean;
  editingPath: boolean;
  seriesEditSession: SeriesEditSession | null;
  previewItemId: string | null;
  previewPlaying: boolean;
  previewLoading: boolean;
  previewTimeSec: number;
  previewError: { itemId: string; message: string } | null;
  disableDelete: boolean;
  onUpdateItemAndPreview: (
    itemId: string,
    updater: (item: InboxStagedItem) => InboxStagedItem,
    debounceMs?: number
  ) => void;
  onUpdateItemsAndPreview: (
    updater: (prevItems: InboxStagedItem[]) => InboxStagedItem[],
    debounceMs?: number
  ) => void;
  onSeriesEditSessionChange: Dispatch<SetStateAction<SeriesEditSession | null>>;
  onToggleTracksExpanded: (id: string) => void;
  onToggleEditingPath: (id: string) => void;
  onToggleItemPreview: (item: InboxStagedItem) => void;
  onOpenAudibleSearchModal: (item: InboxStagedItem) => void;
  onOpenDeleteModal: (item: InboxStagedItem) => void;
  onOpenCoverLightbox: (cover: { src: string; title: string; subtitle?: string | null }) => void;
  onLinksRegionChange: (nextRegion: AudibleRegion) => void;
  onCustomSearchLinksChange: (links: CustomSearchLink[]) => void;
}

export function InboxStagedItemCard({
  item,
  allItems,
  libraries,
  libraryById,
  inboxPath,
  defaultAudibleRegion,
  linksRegionOverride,
  customSearchLinks,
  tracksExpanded,
  editingPath,
  seriesEditSession,
  previewItemId,
  previewPlaying,
  previewLoading,
  previewTimeSec,
  previewError,
  disableDelete,
  onUpdateItemAndPreview,
  onUpdateItemsAndPreview,
  onSeriesEditSessionChange,
  onToggleTracksExpanded,
  onToggleEditingPath,
  onToggleItemPreview,
  onOpenAudibleSearchModal,
  onOpenDeleteModal,
  onOpenCoverLightbox,
  onLinksRegionChange,
  onCustomSearchLinksChange,
}: InboxStagedItemCardProps) {
  const targetLib = libraryById.get(item.targetLibraryId);
  const targetFolders = targetLib?.folders ?? [];
  const selectedFolder =
    targetFolders.find((f) => f.id === item.targetFolderId) ?? targetFolders[0] ?? null;
  const sourceInfo = getSourceDisplayInfo(inboxPath, item);
  const firstFilename = sourceInfo.filenames[0] ?? null;
  const extraFileCount = Math.max(0, sourceInfo.filenames.length - 1);
  const audibleRegion = resolveInboxAudibleRegion(item.matchedSource, defaultAudibleRegion);
  const itemLinksRegion = linksRegionOverride ?? audibleRegion;

  const previewPath = getInboxPreviewTrackPath(item);
  const isThisPreview = previewItemId === item.id;
  const isThisPlaying = isThisPreview && previewPlaying;
  const isThisLoading = isThisPreview && previewLoading;
  const hasThisError = previewError?.itemId === item.id;

  return (
    <div
      className={`rounded-2xl border p-4 transition ${
        item.status === 'conflict'
          ? 'border-rose-500/40 bg-rose-950/15'
          : item.selected
            ? 'border-stone-700 bg-stone-900/75'
            : 'border-stone-800/80 bg-stone-900/40 opacity-75'
      }`}
    >
      <div className="flex flex-col gap-4 lg:flex-row">
        {/* Selection & Cover */}
        <div className="flex items-start gap-3">
          <input
            id={`inbox-select-${item.id}`}
            name={`select-${item.id}`}
            type="checkbox"
            checked={item.selected}
            onChange={(e) => {
              const checked = e.target.checked;
              onUpdateItemAndPreview(item.id, (cur) => ({ ...cur, selected: checked }));
            }}
            aria-label={`Select ${item.title}`}
            className="mt-1 h-4 w-4 rounded border-stone-600 bg-stone-950 text-amber-500 focus:ring-amber-500"
          />

          <div className="relative h-24 w-24 shrink-0 overflow-hidden rounded-xl border border-stone-800 bg-stone-950">
            {item.coverUrl ? (
              <button
                type="button"
                onClick={() =>
                  onOpenCoverLightbox({
                    src: item.coverUrl!,
                    title: item.title || item.sourceRelativePath,
                    subtitle: item.authors.join(', ') || null,
                  })
                }
                aria-label={`View larger cover for ${item.title || item.sourceRelativePath}`}
                title="Click to view larger cover"
                className="group/cover relative block h-full w-full cursor-zoom-in overflow-hidden rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-amber-400"
              >
                <img
                  src={item.coverUrl}
                  alt={item.title}
                  className="h-full w-full object-cover transition-transform duration-200 group-hover/cover:scale-[1.03]"
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-stone-950/75 text-stone-100 opacity-0 shadow-lg ring-1 ring-stone-700/60 backdrop-blur-sm transition-opacity duration-150 group-hover/cover:opacity-100 group-focus-visible/cover:opacity-100"
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                </span>
              </button>
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-stone-600">
                <BookOpen className="h-6 w-6" />
                <span className="text-[10px]">
                  {item.hasLocalCover ? 'Local cover' : 'No cover'}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Metadata & Placement */}
        <div className="min-w-0 flex-1 space-y-3">
          {/* Source + Match Badges */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-xs text-stone-400">
              <button
                type="button"
                onClick={() => onToggleItemPreview(item)}
                disabled={!previewPath}
                title={
                  hasThisError
                    ? previewError.message
                    : isThisPlaying
                      ? `Pause preview of ${item.title}`
                      : `Play preview of ${item.title}`
                }
                aria-label={
                  isThisPlaying ? `Pause preview of ${item.title}` : `Play preview of ${item.title}`
                }
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${
                  isThisPlaying
                    ? 'border-amber-500/50 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
                    : hasThisError
                      ? 'border-rose-500/40 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20'
                      : 'border-stone-700 bg-stone-950 text-stone-200 hover:border-amber-500/40 hover:bg-stone-800'
                }`}
              >
                {isThisLoading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
                ) : isThisPlaying ? (
                  <Pause className="h-3.5 w-3.5 fill-current" />
                ) : (
                  <Play className="h-3.5 w-3.5 fill-current" />
                )}
                <span>{isThisPlaying ? 'Pause' : 'Play'}</span>
                {isThisPreview && previewTimeSec > 0 && (
                  <span className="font-mono text-[11px] tabular-nums opacity-80">
                    {formatClock(previewTimeSec)}
                  </span>
                )}
              </button>
              <span>
                {item.trackCount} track{item.trackCount === 1 ? '' : 's'}
              </span>
              {item.durationSec > 0 && <span>• {formatDuration(item.durationSec)}</span>}
              <span>• {formatBytes(item.sizeBytes)}</span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {item.matchStatus === 'matched' && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-medium text-emerald-300 ring-1 ring-emerald-500/30">
                  <Sparkles className="h-3 w-3" />
                  Audible Match
                  {item.matchConfidence !== null ? ` • ${item.matchConfidence}%` : ''}
                </span>
              )}
              {item.matchStatus === 'low_confidence' && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-medium text-amber-300 ring-1 ring-amber-500/30">
                  <AlertTriangle className="h-3 w-3" />
                  Low Confidence
                  {item.matchConfidence !== null ? ` • ${item.matchConfidence}%` : ''}
                </span>
              )}
              {item.matchStatus === 'manual' && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-medium text-emerald-300 ring-1 ring-emerald-500/30">
                  <CheckCircle2 className="h-3 w-3" />
                  Manual Audible Match
                </span>
              )}
              {item.matchStatus === 'unmatched' && (
                <span className="inline-flex items-center gap-1 rounded-full bg-stone-800 px-2.5 py-0.5 text-xs font-medium text-stone-400">
                  Unmatched
                </span>
              )}

              <BookExternalLinksMenu
                book={{
                  id: item.id,
                  title: item.title,
                  author: item.authors[0] ?? null,
                  authors: item.authors.map((name, idx) => ({
                    id: `${item.id}-author-${idx}`,
                    name,
                  })),
                  asin: item.asin,
                }}
                region={itemLinksRegion}
                onRegionChange={onLinksRegionChange}
                customSearchLinks={customSearchLinks}
                onCustomSearchLinksChange={onCustomSearchLinksChange}
                align="right"
                size="xs"
              />

              <button
                type="button"
                onClick={() => onOpenAudibleSearchModal(item)}
                className="inline-flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1 text-xs font-medium text-stone-200 hover:bg-stone-800"
              >
                <Search className="h-3 w-3 text-amber-400" />
                Match Audible
              </button>

              <button
                type="button"
                onClick={() => onOpenDeleteModal(item)}
                disabled={disableDelete}
                title="Delete from inbox"
                aria-label={`Delete ${item.title} from inbox`}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-xs font-medium text-rose-300 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Trash2 className="h-3 w-3" />
                Delete
              </button>
            </div>
          </div>

          {/* Source Folder Path & Filename(s) */}
          <div className="space-y-1 rounded-lg border border-stone-800/80 bg-stone-950/60 px-2.5 py-2 font-mono text-[11px]">
            <div className="flex min-w-0 items-start gap-1.5">
              <Folder className="mt-0.5 h-3.5 w-3.5 shrink-0 text-stone-500" />
              <span className="min-w-0 break-all">
                {sourceInfo.pathPrefix && (
                  <span className="text-stone-500">{sourceInfo.pathPrefix}</span>
                )}
                <span className="text-stone-200">{sourceInfo.pathHighlight}</span>
              </span>
            </div>
            {firstFilename && (
              <div className="flex min-w-0 flex-wrap items-start gap-1.5">
                <FileAudio className="mt-0.5 h-3.5 w-3.5 shrink-0 text-stone-500" />
                <span className="min-w-0 break-all text-stone-300">{firstFilename}</span>
                {extraFileCount > 0 && (
                  <button
                    type="button"
                    onClick={() => onToggleTracksExpanded(item.id)}
                    className="shrink-0 rounded bg-stone-800 px-1.5 py-0.5 font-sans text-[10px] font-medium text-amber-300 hover:bg-stone-700"
                  >
                    +{extraFileCount} more
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Editable Metadata Fields */}
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label
                htmlFor={`inbox-title-${item.id}`}
                className="mb-1 block text-[11px] font-medium text-stone-400"
              >
                Title
              </label>
              <ClearableInput
                id={`inbox-title-${item.id}`}
                name="title"
                type="text"
                clearSize="sm"
                value={item.title}
                onChange={(e) => {
                  const val = e.target.value;
                  onUpdateItemAndPreview(item.id, (cur) => ({ ...cur, title: val }), 350);
                }}
                onClear={() => {
                  onUpdateItemAndPreview(item.id, (cur) => ({ ...cur, title: '' }), 350);
                }}
                className="w-full rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-sm text-stone-100 focus:border-amber-500 focus:outline-none"
              />
            </div>
            <div>
              <label
                htmlFor={`inbox-authors-${item.id}`}
                className="mb-1 block text-[11px] font-medium text-stone-400"
              >
                Author(s)
              </label>
              <ClearableInput
                id={`inbox-authors-${item.id}`}
                name="authors"
                type="text"
                clearSize="sm"
                value={item.authors.join(', ')}
                onChange={(e) => {
                  const nextAuthors = e.target.value
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean);
                  onUpdateItemAndPreview(item.id, (cur) => ({ ...cur, authors: nextAuthors }), 350);
                }}
                onClear={() => {
                  onUpdateItemAndPreview(item.id, (cur) => ({ ...cur, authors: [] }), 350);
                }}
                placeholder="Author Name"
                className="w-full rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-sm text-stone-100 placeholder-stone-600 focus:border-amber-500 focus:outline-none"
              />
            </div>
            <div>
              <div className="mb-1 flex items-center justify-between gap-2">
                <label
                  htmlFor={`inbox-series-${item.id}`}
                  className="block text-[11px] font-medium text-stone-400"
                >
                  Series
                </label>
                {seriesEditSession?.itemId === item.id &&
                  seriesEditSession.linkedIds.length > 1 && (
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() =>
                        onSeriesEditSessionChange((prev) =>
                          prev && prev.itemId === item.id
                            ? { ...prev, syncAll: !prev.syncAll }
                            : prev
                        )
                      }
                      title={
                        seriesEditSession.syncAll
                          ? 'Editing all staged books in this series together. Click to edit only this book.'
                          : 'Editing only this book. Click to sync all staged books in this series.'
                      }
                      className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium transition ${
                        seriesEditSession.syncAll
                          ? 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30 hover:bg-amber-500/25'
                          : 'bg-stone-800 text-stone-400 ring-1 ring-stone-700 hover:text-stone-200'
                      }`}
                    >
                      {seriesEditSession.syncAll
                        ? `Syncing ${seriesEditSession.linkedIds.length} books`
                        : 'This book only'}
                    </button>
                  )}
              </div>
              <ClearableInput
                id={`inbox-series-${item.id}`}
                name="series"
                type="text"
                clearSize="sm"
                value={item.series ?? ''}
                onFocus={() => {
                  const linkedIds = findSameSeriesItemIds(allItems, item.id);
                  onSeriesEditSessionChange({
                    itemId: item.id,
                    linkedIds,
                    syncAll: true,
                  });
                }}
                onBlur={() => {
                  onSeriesEditSessionChange((prev) => (prev?.itemId === item.id ? null : prev));
                }}
                onChange={(e) => {
                  const val = e.target.value || null;
                  const targetIds =
                    seriesEditSession?.itemId === item.id
                      ? new Set(seriesEditSession.syncAll ? seriesEditSession.linkedIds : [item.id])
                      : new Set(findSameSeriesItemIds(allItems, item.id));
                  onUpdateItemsAndPreview(
                    (prev) => applySeriesEditToItems(prev, targetIds, val),
                    350
                  );
                }}
                onClear={() => {
                  const targetIds =
                    seriesEditSession?.itemId === item.id
                      ? new Set(seriesEditSession.syncAll ? seriesEditSession.linkedIds : [item.id])
                      : new Set(findSameSeriesItemIds(allItems, item.id));
                  onUpdateItemsAndPreview(
                    (prev) => applySeriesEditToItems(prev, targetIds, null),
                    350
                  );
                }}
                placeholder="Optional series"
                className="w-full rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-sm text-stone-100 placeholder-stone-600 focus:border-amber-500 focus:outline-none"
              />
            </div>
            <div>
              <label
                htmlFor={`inbox-series-index-${item.id}`}
                className="mb-1 block text-[11px] font-medium text-stone-400"
              >
                Book #
              </label>
              <ClearableInput
                id={`inbox-series-index-${item.id}`}
                name="seriesIndex"
                type="text"
                clearSize="sm"
                value={item.seriesIndex ?? ''}
                onChange={(e) => {
                  const val = e.target.value || null;
                  onUpdateItemAndPreview(item.id, (cur) => ({ ...cur, seriesIndex: val }), 350);
                }}
                onClear={() => {
                  onUpdateItemAndPreview(item.id, (cur) => ({ ...cur, seriesIndex: null }), 350);
                }}
                placeholder="e.g. 1"
                className="w-full rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-sm text-stone-100 placeholder-stone-600 focus:border-amber-500 focus:outline-none"
              />
            </div>
          </div>

          {/* Target Library & Destination Path */}
          <div className="grid gap-3 rounded-xl border border-stone-800/90 bg-stone-950/60 p-3 md:grid-cols-12">
            <div className="md:col-span-4">
              <div className="mb-1 flex items-center justify-between gap-2">
                <label
                  htmlFor={`inbox-target-library-${item.id}`}
                  className="text-[11px] font-medium text-stone-400"
                >
                  Target Library
                </label>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${getSuggestionBadgeClass(
                    item.suggestionMatchType
                  )}`}
                  title={item.suggestionReason}
                >
                  {item.suggestionReason}
                </span>
              </div>
              <select
                id={`inbox-target-library-${item.id}`}
                name="targetLibraryId"
                value={item.targetLibraryId}
                onChange={(e) => {
                  const nextLibId = e.target.value;
                  const nextFolderId = libraryById.get(nextLibId)?.folders[0]?.id ?? '';
                  onUpdateItemAndPreview(item.id, (cur) => ({
                    ...cur,
                    targetLibraryId: nextLibId,
                    targetFolderId: nextFolderId,
                  }));
                }}
                className="w-full rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1.5 text-sm text-stone-100 focus:border-amber-500 focus:outline-none"
              >
                {libraries.map((lib) => (
                  <option key={lib.id} value={lib.id}>
                    {lib.name}
                  </option>
                ))}
              </select>

              {targetFolders.length > 1 && (
                <select
                  id={`inbox-target-folder-${item.id}`}
                  name="targetFolderId"
                  aria-label="Target library folder"
                  value={item.targetFolderId}
                  onChange={(e) => {
                    const nextFolderId = e.target.value;
                    onUpdateItemAndPreview(item.id, (cur) => ({
                      ...cur,
                      targetFolderId: nextFolderId,
                    }));
                  }}
                  className="mt-1.5 w-full rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1 font-mono text-xs text-stone-300 focus:border-amber-500 focus:outline-none"
                >
                  {targetFolders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.fullPath}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="md:col-span-8">
              <div className="mb-1 flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-stone-400">Destination Folder</span>
                <div className="flex items-center gap-2">
                  {item.manualTargetRelativePath && (
                    <button
                      type="button"
                      onClick={() => {
                        onUpdateItemAndPreview(item.id, (cur) => ({
                          ...cur,
                          manualTargetRelativePath: null,
                        }));
                      }}
                      className="inline-flex items-center gap-1 text-[11px] text-amber-400 hover:text-amber-300"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Reset to template
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onToggleEditingPath(item.id)}
                    className="inline-flex items-center gap-1 text-[11px] text-stone-400 hover:text-stone-200"
                  >
                    <Pencil className="h-3 w-3" />
                    {editingPath ? 'Done' : 'Edit Path'}
                  </button>
                </div>
              </div>

              {editingPath ? (
                <ClearableInput
                  id={`inbox-manual-path-${item.id}`}
                  name="manualTargetRelativePath"
                  aria-label="Manual destination relative path"
                  type="text"
                  clearSize="sm"
                  value={item.manualTargetRelativePath ?? item.targetRelativePath}
                  onChange={(e) => {
                    const val = e.target.value;
                    onUpdateItemAndPreview(
                      item.id,
                      (cur) => ({ ...cur, manualTargetRelativePath: val }),
                      350
                    );
                  }}
                  onClear={() => {
                    onUpdateItemAndPreview(
                      item.id,
                      (cur) => ({ ...cur, manualTargetRelativePath: '' }),
                      350
                    );
                  }}
                  placeholder={item.schemaTargetRelativePath}
                  className="w-full rounded-lg border border-amber-500/40 bg-stone-900 px-2.5 py-1.5 font-mono text-xs text-stone-100 focus:border-amber-500 focus:outline-none"
                />
              ) : (
                <div className="rounded-lg border border-stone-800 bg-stone-900/90 px-2.5 py-1.5 font-mono text-xs text-stone-200">
                  {selectedFolder && (
                    <span className="text-stone-500">{selectedFolder.fullPath}/</span>
                  )}
                  <span className="text-amber-300">{item.targetRelativePath}</span>
                </div>
              )}

              <button
                type="button"
                onClick={() => onToggleTracksExpanded(item.id)}
                className="mt-1.5 inline-flex items-center gap-1 text-[11px] text-stone-400 hover:text-stone-200"
              >
                {tracksExpanded ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" />
                )}
                Track filenames ({item.tracks.length})
              </button>

              {tracksExpanded && (
                <div className="mt-1.5 max-h-36 space-y-1 overflow-y-auto rounded-lg border border-stone-800 bg-stone-900/70 p-2 font-mono text-[11px]">
                  {item.tracks.map((tr) => (
                    <div
                      key={tr.sourceRelativePath}
                      className="flex flex-wrap items-center gap-1.5 text-stone-400"
                    >
                      <span className="truncate">{tr.filename}</span>
                      <span className="text-stone-600">→</span>
                      <span className="truncate text-emerald-300">{tr.targetFilename}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Warnings & Conflicts */}
          {item.status === 'conflict' && item.conflictReason && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
              <span>{item.conflictReason}</span>
            </div>
          )}

          {item.duplicate && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-950/30 px-3 py-2 text-xs text-amber-200">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
              <span>
                Possible duplicate:{' '}
                {item.duplicate.bookId ? (
                  <Link
                    to={`/books/${encodeURIComponent(item.duplicate.bookId)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-semibold underline decoration-amber-400/60 underline-offset-2 hover:text-amber-100"
                  >
                    {item.duplicate.title}
                    <ExternalLink className="h-3 w-3 shrink-0" />
                  </Link>
                ) : (
                  <strong>{item.duplicate.title}</strong>
                )}
                {item.duplicate.libraryName ? ` in ${item.duplicate.libraryName}` : ''} —{' '}
                {item.duplicate.reason}
              </span>
            </div>
          )}

          {item.warnings.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {item.warnings.map((w, idx) => (
                <span
                  key={idx}
                  className="rounded-full bg-stone-800 px-2.5 py-0.5 text-[11px] text-stone-300"
                >
                  {w}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
