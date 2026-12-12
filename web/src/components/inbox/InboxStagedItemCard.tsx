import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Folder,
  Loader2,
  Pause,
  Pencil,
  Play,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { type Dispatch, type SetStateAction, useState } from 'react';
import { Link } from 'react-router-dom';
import { formatBytes, formatClock, formatDuration } from '../../lib/format';
import {
  applySeriesEditToItems,
  findSameSeriesItemIds,
  getDefaultInboxCardExpansion,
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
import { BookFileCardHeader } from '../shared/BookFileCardHeader';
import { FilePathsPreviewPanel } from '../shared/FilePathsPreviewPanel';
import { AutoExpandInput } from '../ui/AutoExpandInput';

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
  const defaultExpansion = getDefaultInboxCardExpansion(item);
  const [metadataExpanded, setMetadataExpanded] = useState(defaultExpansion.metadata);
  const [filesExpanded, setFilesExpanded] = useState(defaultExpansion.files);

  const isFilesOpen = filesExpanded || editingPath;

  const targetLib = libraryById.get(item.targetLibraryId);
  const targetFolders = targetLib?.folders ?? [];
  const selectedFolder =
    targetFolders.find((f) => f.id === item.targetFolderId) ?? targetFolders[0] ?? null;
  const sourceInfo = getSourceDisplayInfo(inboxPath, item);
  const firstFilename = sourceInfo.filenames[0] ?? null;
  const extraFileCount = Math.max(0, sourceInfo.filenames.length - 1);
  const firstTargetFilename = item.tracks[0]?.targetFilename ?? null;
  const extraTargetFileCount = Math.max(0, item.tracks.length - 1);
  const audibleRegion = resolveInboxAudibleRegion(item.matchedSource, defaultAudibleRegion);
  const itemLinksRegion = linksRegionOverride ?? audibleRegion;

  const previewPath = getInboxPreviewTrackPath(item);
  const isThisPreview = previewItemId === item.id;
  const isThisPlaying = isThisPreview && previewPlaying;
  const isThisLoading = isThisPreview && previewLoading;
  const hasThisError = previewError?.itemId === item.id;

  const metadataSectionId = `inbox-metadata-panel-${item.id}`;
  const filesSectionId = `inbox-files-panel-${item.id}`;
  const displayTitle = item.title.trim() || item.sourceRelativePath;
  const displayAuthors = item.authors.join(', ');
  const displaySeries = item.series
    ? item.seriesIndex
      ? `${item.series} #${item.seriesIndex}`
      : item.series
    : null;

  return (
    <div
      className={`rounded-2xl border p-3.5 transition sm:p-4 ${
        item.status === 'conflict'
          ? 'border-rose-500/40 bg-rose-950/15'
          : item.selected
            ? 'border-stone-700 bg-stone-900/75'
            : 'border-stone-800/80 bg-stone-900/40 opacity-75'
      }`}
    >
      <div className="space-y-3">
        {/* Compact Header: Checkbox + Cover + Summary */}
        <BookFileCardHeader
          checkbox={{
            id: `inbox-select-${item.id}`,
            name: `select-${item.id}`,
            checked: item.selected,
            ariaLabel: `Select ${item.title}`,
            onChange: (checked) =>
              onUpdateItemAndPreview(item.id, (cur) => ({ ...cur, selected: checked })),
          }}
          cover={{
            thumbSrc: item.coverUrl,
            fullSrc: item.coverUrl,
            alt: displayTitle,
            subtitle: displayAuthors || null,
            fallbackLabel: item.hasLocalCover ? 'Local cover' : 'No cover',
            onOpenLightbox: onOpenCoverLightbox,
          }}
          title={displayTitle}
          author={displayAuthors || null}
          series={displaySeries}
          badges={
            <>
              {item.matchStatus === 'matched' && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300 ring-1 ring-emerald-500/30">
                  <Sparkles className="h-3 w-3" />
                  Audible Match
                  {item.matchConfidence !== null ? ` • ${item.matchConfidence}%` : ''}
                </span>
              )}
              {item.matchStatus === 'low_confidence' && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-300 ring-1 ring-amber-500/30">
                  <AlertTriangle className="h-3 w-3" />
                  Low Confidence
                  {item.matchConfidence !== null ? ` • ${item.matchConfidence}%` : ''}
                </span>
              )}
              {item.matchStatus === 'manual' && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300 ring-1 ring-emerald-500/30">
                  <CheckCircle2 className="h-3 w-3" />
                  Manual Audible Match
                </span>
              )}
              {item.matchStatus === 'unmatched' && (
                <span className="inline-flex items-center gap-1 rounded-full bg-stone-800 px-2 py-0.5 text-[11px] font-medium text-stone-400">
                  Unmatched
                </span>
              )}

              <span className="inline-flex flex-wrap items-center gap-1 text-[11px] text-stone-400">
                <span>
                  {item.trackCount} track{item.trackCount === 1 ? '' : 's'}
                </span>
                {item.durationSec > 0 && <span>• {formatDuration(item.durationSec)}</span>}
                <span>• {formatBytes(item.sizeBytes)}</span>
              </span>
            </>
          }
        />

        {/* Target Library + Quick Actions */}
        <div className="flex flex-col gap-2 border-t border-stone-800/80 pt-2.5 lg:flex-row lg:items-center lg:justify-between">
          {/* Target Library Selector */}
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor={`inbox-target-library-${item.id}`} className="sr-only">
              Target Library
            </label>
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
              className="rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1 text-xs font-medium text-stone-100 focus:border-amber-500 focus:outline-none"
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
                className="max-w-full rounded-lg border border-stone-700 bg-stone-950 px-2 py-1 font-mono text-[11px] text-stone-300 focus:border-amber-500 focus:outline-none"
              >
                {targetFolders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.fullPath}
                  </option>
                ))}
              </select>
            )}

            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${getSuggestionBadgeClass(
                item.suggestionMatchType
              )}`}
              title={item.suggestionReason}
            >
              {item.suggestionReason}
            </span>
          </div>

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => onToggleItemPreview(item)}
              disabled={!previewPath}
              title={
                hasThisError
                  ? previewError.message
                  : isThisPlaying
                    ? `Pause preview of ${displayTitle}`
                    : `Play preview of ${displayTitle}`
              }
              aria-label={
                isThisPlaying
                  ? `Pause preview of ${displayTitle}`
                  : `Play preview of ${displayTitle}`
              }
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium whitespace-nowrap transition disabled:cursor-not-allowed disabled:opacity-40 sm:gap-1.5 sm:px-2.5 sm:text-xs ${
                isThisPlaying
                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
                  : hasThisError
                    ? 'border-rose-500/40 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20'
                    : 'border-stone-700 bg-stone-950 text-stone-200 hover:border-amber-500/40 hover:bg-stone-800'
              }`}
            >
              {isThisLoading ? (
                <Loader2 className="h-3 w-3 animate-spin text-amber-400 sm:h-3.5 sm:w-3.5" />
              ) : isThisPlaying ? (
                <Pause className="h-3 w-3 fill-current sm:h-3.5 sm:w-3.5" />
              ) : (
                <Play className="h-3 w-3 fill-current sm:h-3.5 sm:w-3.5" />
              )}
              <span>{isThisPlaying ? 'Pause' : 'Play'}</span>
              {isThisPreview && previewTimeSec > 0 && (
                <span className="font-mono text-[11px] tabular-nums opacity-80">
                  {formatClock(previewTimeSec)}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => onOpenAudibleSearchModal(item)}
              title="Match Audible"
              className="inline-flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-950 px-2 py-1 text-[11px] font-medium whitespace-nowrap text-stone-200 hover:bg-stone-800 sm:px-2.5 sm:text-xs"
            >
              <Search className="h-3 w-3 text-amber-400" />
              <span className="sm:hidden">Match</span>
              <span className="hidden sm:inline">Match Audible</span>
            </button>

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
              onClick={() => onOpenDeleteModal(item)}
              disabled={disableDelete}
              title="Delete from inbox"
              aria-label={`Delete ${displayTitle} from inbox`}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[11px] font-medium whitespace-nowrap text-rose-300 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-50 sm:px-2.5 sm:text-xs"
            >
              <Trash2 className="h-3 w-3" />
              <span>Delete</span>
            </button>
          </div>
        </div>

        {/* Collapsible Section Toggles */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-expanded={metadataExpanded}
            aria-controls={metadataSectionId}
            onClick={() => setMetadataExpanded((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
              metadataExpanded
                ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                : 'border-stone-800 bg-stone-950/70 text-stone-300 hover:border-stone-700 hover:text-stone-100'
            }`}
          >
            {metadataExpanded ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" />
            )}
            <Pencil className="h-3 w-3" />
            <span>Edit metadata</span>
          </button>

          <button
            type="button"
            aria-expanded={isFilesOpen}
            aria-controls={filesSectionId}
            onClick={() => {
              if (editingPath) {
                onToggleEditingPath(item.id);
              }
              setFilesExpanded((prev) => !prev);
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
              isFilesOpen
                ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                : 'border-stone-800 bg-stone-950/70 text-stone-300 hover:border-stone-700 hover:text-stone-100'
            }`}
          >
            {isFilesOpen ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" />
            )}
            <Folder className="h-3 w-3" />
            <span>Files &amp; paths</span>
            {item.manualTargetRelativePath && (
              <span
                className="rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-medium text-amber-300"
                title="Custom destination path override active"
              >
                Custom
              </span>
            )}
          </button>
        </div>

        {/* Collapsible 1: Editable Metadata Fields */}
        {metadataExpanded && (
          <div
            id={metadataSectionId}
            className="grid gap-2.5 rounded-xl border border-stone-800/90 bg-stone-950/50 p-3 sm:grid-cols-2 lg:grid-cols-4"
          >
            <div>
              <label
                htmlFor={`inbox-title-${item.id}`}
                className="mb-1 block text-[11px] font-medium text-stone-400"
              >
                Title
              </label>
              <AutoExpandInput
                id={`inbox-title-${item.id}`}
                name="title"
                type="text"
                value={item.title}
                onChange={(e) => {
                  const val = e.target.value;
                  onUpdateItemAndPreview(item.id, (cur) => ({ ...cur, title: val }), 350);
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
              <AutoExpandInput
                id={`inbox-authors-${item.id}`}
                name="authors"
                type="text"
                value={item.authors.join(', ')}
                onChange={(e) => {
                  const nextAuthors = e.target.value
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean);
                  onUpdateItemAndPreview(item.id, (cur) => ({ ...cur, authors: nextAuthors }), 350);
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
              <AutoExpandInput
                id={`inbox-series-${item.id}`}
                name="series"
                type="text"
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
              <AutoExpandInput
                id={`inbox-series-index-${item.id}`}
                name="seriesIndex"
                type="text"
                value={item.seriesIndex ?? ''}
                onChange={(e) => {
                  const val = e.target.value || null;
                  onUpdateItemAndPreview(item.id, (cur) => ({ ...cur, seriesIndex: val }), 350);
                }}
                placeholder="e.g. 1"
                className="w-full rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-sm text-stone-100 placeholder-stone-600 focus:border-amber-500 focus:outline-none"
              />
            </div>
          </div>
        )}

        {/* Collapsible 2: Destination & Source Files/Paths */}
        {isFilesOpen && (
          <FilePathsPreviewPanel
            id={filesSectionId}
            destination={{
              rootPrefix: selectedFolder ? `${selectedFolder.fullPath}/` : null,
              relativePath: item.targetRelativePath,
              firstFilename: firstTargetFilename,
              extraCount: extraTargetFileCount,
              canEdit: true,
              isEditing: editingPath,
              hasManualOverride: Boolean(item.manualTargetRelativePath),
              editInputId: `inbox-manual-path-${item.id}`,
              editValue: item.manualTargetRelativePath ?? item.targetRelativePath,
              editPlaceholder: item.schemaTargetRelativePath,
              onEditValueChange: (val) =>
                onUpdateItemAndPreview(
                  item.id,
                  (cur) => ({ ...cur, manualTargetRelativePath: val }),
                  350
                ),
              onToggleEdit: () => onToggleEditingPath(item.id),
              onResetOverride: () =>
                onUpdateItemAndPreview(item.id, (cur) => ({
                  ...cur,
                  manualTargetRelativePath: null,
                })),
            }}
            source={{
              rootPrefix: sourceInfo.pathPrefix,
              relativePath: sourceInfo.pathHighlight,
              firstFilename,
              extraCount: extraFileCount,
            }}
            tracks={item.tracks.map((tr) => ({
              key: tr.sourceRelativePath,
              currentFilename: tr.filename,
              targetFilename: tr.targetFilename,
            }))}
            tracksExpanded={tracksExpanded}
            onToggleTracksExpanded={() => onToggleTracksExpanded(item.id)}
          />
        )}

        {/* Warnings & Conflicts (always visible) */}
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
                  className="font-semibold underline decoration-amber-400/50 underline-offset-2 transition hover:text-amber-100"
                >
                  {item.duplicate.title}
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
  );
}
