import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FastForward,
  Folder,
  Loader2,
  Pause,
  Pencil,
  Play,
  Rewind,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  type FormEvent,
  type MouseEvent,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Link } from 'react-router-dom';
import { formatBytes, formatClock, formatDuration } from '../../lib/format';
import { formatMatchSourceLabel } from '../../lib/match-sources';
import {
  type InboxGroupMode,
  applySeriesEditToItems,
  findSeriesSyncItemIds,
  getDefaultInboxCardExpansion,
  getInboxItemFormatLabel,
  getInboxPreviewTrackPath,
  getSourceDisplayInfo,
  getSuggestionBadgeClass,
  resolveInboxAudibleRegion,
  shouldIgnoreInboxCardClick,
} from '../../lib/inbox-helpers';
import type {
  AudibleRegion,
  CustomSearchLink,
  InboxStagedItem,
  LibrarySummary,
  SearchLinkLayoutItem,
} from '../../types/api';
import { BookExternalLinksMenu } from '../library/BookExternalLinksMenu';
import { BookFileCardHeader } from '../shared/BookFileCardHeader';
import { FilePathsPreviewPanel } from '../shared/FilePathsPreviewPanel';
import { AutoExpandInput } from '../ui/AutoExpandInput';
import { Select } from '../ui/Select';

interface InboxStagedItemCardProps {
  item: InboxStagedItem;
  allItems: InboxStagedItem[];
  groupMode?: InboxGroupMode;
  libraries: LibrarySummary[];
  libraryById: Map<string, LibrarySummary>;
  inboxPath: string | null | undefined;
  defaultAudibleRegion: AudibleRegion | undefined;
  linksRegionOverride: AudibleRegion | null;
  customSearchLinks: CustomSearchLink[];
  searchLinksLayout?: SearchLinkLayoutItem[] | null;
  tracksExpanded: boolean;
  previewItemId: string | null;
  previewPlaying: boolean;
  previewLoading: boolean;
  previewTimeSec: number;
  previewError: { itemId: string; message: string } | null;
  disableDelete: boolean;
  locked?: boolean;
  isHighlighted?: boolean;
  libraryManagedByGroup?: boolean;
  hideSuggestionBadge?: boolean;
  onJumpToItem?: (itemId: string) => void;
  onUpdateItemAndPreview: (
    itemId: string,
    updater: (item: InboxStagedItem) => InboxStagedItem,
    debounceMs?: number
  ) => void;
  onUpdateItemsAndPreview: (
    updater: (prevItems: InboxStagedItem[]) => InboxStagedItem[],
    debounceMs?: number
  ) => void;
  onToggleTracksExpanded: (id: string) => void;
  onToggleItemPreview: (item: InboxStagedItem) => void;
  onSeekItemPreview?: (item: InboxStagedItem, deltaSec: number) => void;
  onOpenAudibleSearchModal: (item: InboxStagedItem) => void;
  onOpenDeleteModal: (item: InboxStagedItem) => void;
  onOpenCoverLightbox: (cover: { src: string; title: string; subtitle?: string | null }) => void;
  onLinksRegionChange: (nextRegion: AudibleRegion) => void;
  onCustomSearchLinksChange: (links: CustomSearchLink[]) => void;
}

export const InboxStagedItemCard = memo(function InboxStagedItemCard({
  item,
  allItems,
  groupMode = 'author_series',
  libraries,
  libraryById,
  inboxPath,
  defaultAudibleRegion,
  linksRegionOverride,
  customSearchLinks,
  searchLinksLayout,
  tracksExpanded,
  previewItemId,
  previewPlaying,
  previewLoading,
  previewTimeSec,
  previewError,
  disableDelete,
  locked = false,
  isHighlighted = false,
  libraryManagedByGroup = false,
  hideSuggestionBadge = false,
  onJumpToItem,
  onUpdateItemAndPreview,
  onUpdateItemsAndPreview,
  onToggleTracksExpanded,
  onToggleItemPreview,
  onSeekItemPreview,
  onOpenAudibleSearchModal,
  onOpenDeleteModal,
  onOpenCoverLightbox,
  onLinksRegionChange,
  onCustomSearchLinksChange,
}: InboxStagedItemCardProps) {
  const defaultExpansion = getDefaultInboxCardExpansion(item);
  const [metadataExpanded, setMetadataExpanded] = useState(defaultExpansion.metadata);
  const [filesExpanded, setFilesExpanded] = useState(defaultExpansion.files);

  const committedAuthorsText = item.authors.join(', ');
  const committedNarratorsText = item.narrators.join(', ');
  const committedSeries = item.series ?? '';
  const committedSeriesIndex = item.seriesIndex ?? '';

  const [draftTitle, setDraftTitle] = useState(item.title);
  const [draftAuthors, setDraftAuthors] = useState(committedAuthorsText);
  const [draftNarrators, setDraftNarrators] = useState(committedNarratorsText);
  const [draftSeries, setDraftSeries] = useState(committedSeries);
  const [draftSeriesIndex, setDraftSeriesIndex] = useState(committedSeriesIndex);
  const [draftTargetLibraryId, setDraftTargetLibraryId] = useState(item.targetLibraryId);
  const [draftTargetFolderId, setDraftTargetFolderId] = useState(item.targetFolderId);
  const [syncSeriesAll, setSyncSeriesAll] = useState(true);

  useEffect(() => {
    setDraftTitle(item.title);
    setDraftAuthors(committedAuthorsText);
    setDraftNarrators(committedNarratorsText);
    setDraftSeries(committedSeries);
    setDraftSeriesIndex(committedSeriesIndex);
    setDraftTargetLibraryId(item.targetLibraryId);
    setDraftTargetFolderId(item.targetFolderId);
    setSyncSeriesAll(true);
  }, [
    item.title,
    committedAuthorsText,
    committedNarratorsText,
    committedSeries,
    committedSeriesIndex,
    item.targetLibraryId,
    item.targetFolderId,
    locked,
  ]);

  const linkedSeriesIds = useMemo(
    () => findSeriesSyncItemIds(allItems, item.id, groupMode),
    [allItems, item.id, groupMode]
  );

  const parsedDraftAuthors = useMemo(
    () =>
      draftAuthors
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    [draftAuthors]
  );

  const parsedDraftNarrators = useMemo(
    () =>
      draftNarrators
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    [draftNarrators]
  );

  const normalizedDraftSeries = draftSeries || null;
  const normalizedDraftSeriesIndex = draftSeriesIndex || null;
  const authorsChanged =
    parsedDraftAuthors.length !== item.authors.length ||
    parsedDraftAuthors.some((author, idx) => author !== item.authors[idx]);
  const narratorsChanged =
    parsedDraftNarrators.length !== item.narrators.length ||
    parsedDraftNarrators.some((narrator, idx) => narrator !== item.narrators[idx]);
  const seriesChanged = normalizedDraftSeries !== (item.series ?? null);
  const libraryChanged = draftTargetLibraryId !== item.targetLibraryId;
  const folderChanged = draftTargetFolderId !== item.targetFolderId;
  const hasUnsavedChanges =
    draftTitle !== item.title ||
    authorsChanged ||
    narratorsChanged ||
    seriesChanged ||
    normalizedDraftSeriesIndex !== (item.seriesIndex ?? null) ||
    libraryChanged ||
    folderChanged;

  const resetDraft = () => {
    setDraftTitle(item.title);
    setDraftAuthors(committedAuthorsText);
    setDraftNarrators(committedNarratorsText);
    setDraftSeries(committedSeries);
    setDraftSeriesIndex(committedSeriesIndex);
    setDraftTargetLibraryId(item.targetLibraryId);
    setDraftTargetFolderId(item.targetFolderId);
    setSyncSeriesAll(true);
  };

  useEffect(() => {
    if (locked) {
      setMetadataExpanded(false);
      setFilesExpanded(false);
    }
  }, [locked]);

  const handleToggleMetadataExpanded = () => {
    if (locked) return;
    resetDraft();
    setMetadataExpanded((prev) => !prev);
  };

  const handleCancelMetadata = () => {
    resetDraft();
    setMetadataExpanded(false);
  };

  const handleSaveMetadata = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (locked) return;
    if (!hasUnsavedChanges) {
      setMetadataExpanded(false);
      return;
    }
    const targetSeriesIds =
      seriesChanged && syncSeriesAll && linkedSeriesIds.length > 1
        ? new Set(linkedSeriesIds)
        : new Set([item.id]);
    onUpdateItemsAndPreview((prev) => {
      const withItemUpdates = prev.map((cur) =>
        cur.id === item.id
          ? {
              ...cur,
              title: draftTitle,
              authors: parsedDraftAuthors,
              narrators: parsedDraftNarrators,
              series: normalizedDraftSeries,
              seriesIndex: normalizedDraftSeriesIndex,
              targetLibraryId: draftTargetLibraryId,
              targetFolderId: draftTargetFolderId,
            }
          : cur
      );
      return seriesChanged
        ? applySeriesEditToItems(withItemUpdates, targetSeriesIds, normalizedDraftSeries)
        : withItemUpdates;
    }, 0);
    setMetadataExpanded(false);
  };

  const isMetadataOpen = metadataExpanded && !locked;
  const isFilesOpen = filesExpanded && !locked;

  const targetLib = libraryById.get(item.targetLibraryId);
  const targetFolders = targetLib?.folders ?? [];
  const draftTargetLib = libraryById.get(draftTargetLibraryId);
  const draftTargetFolders = draftTargetLib?.folders ?? [];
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

  const actionRowRef = useRef<HTMLDivElement | null>(null);
  const linksSlotRef = useRef<HTMLDivElement | null>(null);
  const [compactLinks, setCompactLinks] = useState(false);
  const compactLinksRef = useRef(compactLinks);
  compactLinksRef.current = compactLinks;
  const expandedLinksWidthRef = useRef<number | null>(null);

  const evaluateCompactLinks = useCallback(() => {
    const row = actionRowRef.current;
    const linksSlot = linksSlotRef.current;
    if (!row || !linksSlot) return;

    const availableWidth = row.clientWidth;
    if (availableWidth <= 0) return;

    const children = Array.from(row.children) as HTMLElement[];
    if (children.length === 0) return;

    const style = window.getComputedStyle(row);
    const parsedGap = Number.parseFloat(style.columnGap || style.gap || '6');
    const gap = Number.isFinite(parsedGap) ? parsedGap : 6;
    const totalGaps = gap * Math.max(0, children.length - 1);

    let otherChildrenWidth = 0;
    let currentLinksWidth = 0;
    for (const child of children) {
      const width = child.getBoundingClientRect().width;
      if (child === linksSlot) {
        currentLinksWidth = width;
      } else {
        otherChildrenWidth += width;
      }
    }

    if (compactLinksRef.current) {
      const expandedLinksWidth = expandedLinksWidthRef.current ?? currentLinksWidth + 44;
      const projectedWidth = otherChildrenWidth + expandedLinksWidth + totalGaps;
      if (projectedWidth <= availableWidth - 2) {
        compactLinksRef.current = false;
        setCompactLinks(false);
      }
    } else {
      if (currentLinksWidth > 0) {
        expandedLinksWidthRef.current = currentLinksWidth;
      }
      const totalWidth = otherChildrenWidth + currentLinksWidth + totalGaps;
      if (totalWidth > availableWidth + 0.5) {
        compactLinksRef.current = true;
        setCompactLinks(true);
      }
    }
  }, []);

  const previewSizeKey = `${isThisPreview ? 1 : 0}:${isThisPlaying ? 1 : 0}:${isThisLoading ? 1 : 0}:${isThisPreview && previewTimeSec > 0 ? formatClock(previewTimeSec).length : 0}`;

  useLayoutEffect(() => {
    evaluateCompactLinks();
  }, [evaluateCompactLinks, previewSizeKey]);

  useEffect(() => {
    const row = actionRowRef.current;
    if (!row || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      evaluateCompactLinks();
    });
    observer.observe(row);
    return () => observer.disconnect();
  }, [evaluateCompactLinks]);

  const metadataSectionId = `inbox-metadata-panel-${item.id}`;
  const filesSectionId = `inbox-files-panel-${item.id}`;
  const displayTitle = item.title.trim() || item.sourceRelativePath;
  const displayAuthors = item.authors.join(', ');
  const displayNarrators = item.narrators.join(', ');
  const displaySeries = item.series
    ? item.seriesIndex
      ? `${item.series} #${item.seriesIndex}`
      : item.series
    : null;
  const formatLabel = useMemo(() => getInboxItemFormatLabel(item.tracks), [item.tracks]);

  const handleCardClick = (e: MouseEvent<HTMLDivElement>) => {
    if (locked || shouldIgnoreInboxCardClick(e.target)) return;
    onUpdateItemAndPreview(item.id, (cur) => ({ ...cur, selected: !cur.selected }), 250);
  };

  return (
    <div
      id={`inbox-item-${item.id}`}
      onClick={handleCardClick}
      className={`scroll-mt-24 rounded-2xl border p-3.5 transition sm:p-4 ${
        locked ? 'cursor-default' : 'cursor-pointer'
      } ${
        isHighlighted
          ? 'border-amber-400 bg-amber-950/20 ring-2 ring-amber-400/60'
          : item.status === 'conflict'
            ? 'border-rose-500/40 bg-rose-950/15 hover:border-rose-500/60'
            : item.selected
              ? 'border-stone-700 bg-stone-900/75 hover:border-stone-600'
              : 'border-stone-800/80 bg-stone-900/40 opacity-75 hover:border-stone-700 hover:opacity-90'
      }`}
    >
      <div className="space-y-3">
        {/* Compact Header: Checkbox + Cover + Summary */}
        <BookFileCardHeader
          checkbox={{
            id: `inbox-select-${item.id}`,
            name: `select-${item.id}`,
            checked: item.selected,
            disabled: locked,
            ariaLabel: `Select ${item.title}`,
            onChange: (checked) => {
              if (locked) return;
              onUpdateItemAndPreview(item.id, (cur) => ({ ...cur, selected: checked }), 250);
            },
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
          narrator={displayNarrators || null}
          series={displaySeries}
          badges={(() => {
            const matchProviderLabel = item.matchedSource
              ? formatMatchSourceLabel(item.matchedSource)
              : null;
            return (
              <>
                {item.matchStatus === 'matched' && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300 ring-1 ring-emerald-500/30">
                    <Sparkles className="h-3 w-3" />
                    {matchProviderLabel ? `${matchProviderLabel} Match` : 'Matched'}
                    {item.matchConfidence !== null ? ` • ${item.matchConfidence}%` : ''}
                  </span>
                )}
                {item.matchStatus === 'low_confidence' && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-300 ring-1 ring-amber-500/30">
                    <AlertTriangle className="h-3 w-3" />
                    Low Confidence
                    {matchProviderLabel ? ` • ${matchProviderLabel}` : ''}
                    {item.matchConfidence !== null ? ` • ${item.matchConfidence}%` : ''}
                  </span>
                )}
                {item.matchStatus === 'manual' && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300 ring-1 ring-emerald-500/30">
                    <CheckCircle2 className="h-3 w-3" />
                    {matchProviderLabel ? `Manual ${matchProviderLabel} Match` : 'Manual Match'}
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
                    {formatLabel ? ` (${formatLabel})` : ''}
                  </span>
                  {item.durationSec > 0 && <span>• {formatDuration(item.durationSec)}</span>}
                  <span>• {formatBytes(item.sizeBytes)}</span>
                </span>
              </>
            );
          })()}
        />

        {/* Target Library + Quick Actions */}
        <div className="flex flex-col gap-2 border-t border-stone-800/80 pt-2.5 lg:flex-row lg:items-center lg:justify-between">
          {/* Target Library Selector */}
          {(!libraryManagedByGroup || !hideSuggestionBadge) && (
            <div className="flex flex-wrap items-center gap-2">
              {!libraryManagedByGroup && (
                <>
                  <label htmlFor={`inbox-target-library-${item.id}`} className="sr-only">
                    Target Library
                  </label>
                  <Select
                    id={`inbox-target-library-${item.id}`}
                    value={item.targetLibraryId}
                    disabled={locked}
                    onChange={(nextLibId) => {
                      if (locked) return;
                      const nextFolderId = libraryById.get(nextLibId)?.folders[0]?.id ?? '';
                      onUpdateItemAndPreview(item.id, (cur) => ({
                        ...cur,
                        targetLibraryId: nextLibId,
                        targetFolderId: nextFolderId,
                      }));
                    }}
                    triggerClassName="py-1 font-medium"
                    options={libraries.map((lib) => ({ value: lib.id, label: lib.name }))}
                  />

                  {targetFolders.length > 1 && (
                    <Select
                      id={`inbox-target-folder-${item.id}`}
                      ariaLabel="Target library folder"
                      value={item.targetFolderId}
                      disabled={locked}
                      onChange={(nextFolderId) => {
                        if (locked) return;
                        onUpdateItemAndPreview(item.id, (cur) => ({
                          ...cur,
                          targetFolderId: nextFolderId,
                        }));
                      }}
                      size="xs"
                      className="max-w-full"
                      triggerClassName="rounded-lg font-mono text-stone-300"
                      options={targetFolders.map((f) => ({ value: f.id, label: f.fullPath }))}
                    />
                  )}
                </>
              )}

              {!hideSuggestionBadge && (
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${getSuggestionBadgeClass(
                    item.suggestionMatchType
                  )}`}
                  title={item.suggestionReason}
                >
                  {item.suggestionReason}
                </span>
              )}
            </div>
          )}

          {/* Action Buttons */}
          <div ref={actionRowRef} className="flex flex-wrap items-center gap-1.5">
            <div
              className={`inline-flex items-stretch divide-x overflow-hidden rounded-lg border transition ${
                isThisPlaying
                  ? 'divide-amber-500/30 border-amber-500/50 bg-amber-500/15 text-amber-300'
                  : hasThisError
                    ? 'divide-rose-500/25 border-rose-500/40 bg-rose-500/10 text-rose-300'
                    : 'divide-stone-800 border-stone-700 bg-stone-950 text-stone-200'
              }`}
            >
              <button
                type="button"
                onClick={() => onSeekItemPreview?.(item, -5)}
                disabled={!isThisPreview || !previewPath || locked || !onSeekItemPreview}
                title="Rewind 5 seconds"
                aria-label={`Rewind preview of ${displayTitle} 5 seconds`}
                className={`inline-flex items-center justify-center px-1.5 py-1 transition disabled:cursor-not-allowed disabled:opacity-40 ${
                  isThisPlaying
                    ? 'hover:bg-amber-500/25'
                    : hasThisError
                      ? 'hover:bg-rose-500/20'
                      : 'hover:bg-stone-800'
                }`}
              >
                <Rewind className="h-3 w-3 fill-current sm:h-3.5 sm:w-3.5" />
              </button>

              <button
                type="button"
                onClick={() => onToggleItemPreview(item)}
                disabled={!previewPath || locked}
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
                className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium whitespace-nowrap transition disabled:cursor-not-allowed disabled:opacity-40 sm:gap-1.5 sm:px-2.5 sm:text-xs ${
                  isThisPlaying
                    ? 'hover:bg-amber-500/25'
                    : hasThisError
                      ? 'hover:bg-rose-500/20'
                      : 'hover:bg-stone-800'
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
                onClick={() => onSeekItemPreview?.(item, 5)}
                disabled={!isThisPreview || !previewPath || locked || !onSeekItemPreview}
                title="Fast forward 5 seconds"
                aria-label={`Fast forward preview of ${displayTitle} 5 seconds`}
                className={`inline-flex items-center justify-center px-1.5 py-1 transition disabled:cursor-not-allowed disabled:opacity-40 ${
                  isThisPlaying
                    ? 'hover:bg-amber-500/25'
                    : hasThisError
                      ? 'hover:bg-rose-500/20'
                      : 'hover:bg-stone-800'
                }`}
              >
                <FastForward className="h-3 w-3 fill-current sm:h-3.5 sm:w-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => onOpenAudibleSearchModal(item)}
              disabled={locked}
              title="Match Audible"
              className="inline-flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-950 px-2 py-1 text-[11px] font-medium whitespace-nowrap text-stone-200 hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-50 sm:px-2.5 sm:text-xs"
            >
              <Search className="h-3 w-3 text-amber-400" />
              <span className="sm:hidden">Match</span>
              <span className="hidden sm:inline">Match Audible</span>
            </button>

            <div ref={linksSlotRef} className="inline-flex">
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
                searchLinksLayout={searchLinksLayout}
                onCustomSearchLinksChange={onCustomSearchLinksChange}
                align="right"
                size="xs"
                hideLabel={compactLinks}
                disabled={locked}
              />
            </div>

            <button
              type="button"
              onClick={() => onOpenDeleteModal(item)}
              disabled={disableDelete || locked}
              title="Delete from inbox"
              aria-label={`Delete ${displayTitle} from inbox`}
              className="inline-flex h-[26px] w-[26px] items-center justify-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 text-[11px] font-medium whitespace-nowrap text-rose-300 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-50 sm:h-auto sm:w-auto sm:px-2.5 sm:py-1 sm:text-xs"
            >
              <Trash2 className="h-3.5 w-3.5 sm:h-3 sm:w-3" />
              <span className="hidden sm:inline">Delete</span>
            </button>
          </div>
        </div>

        {/* Collapsible Section Toggles */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={locked}
            aria-expanded={isMetadataOpen}
            aria-controls={metadataSectionId}
            onClick={handleToggleMetadataExpanded}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${
              isMetadataOpen
                ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                : 'border-stone-800 bg-stone-950/70 text-stone-300 hover:border-stone-700 hover:text-stone-100'
            }`}
          >
            {isMetadataOpen ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" />
            )}
            <Pencil className="h-3 w-3" />
            <span>Edit metadata</span>
          </button>

          <button
            type="button"
            disabled={locked}
            aria-expanded={isFilesOpen}
            aria-controls={filesSectionId}
            onClick={() => {
              if (locked) return;
              setFilesExpanded((prev) => !prev);
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${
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
          </button>
        </div>

        {/* Collapsible 1: Editable Metadata Fields */}
        {isMetadataOpen && (
          <form
            id={metadataSectionId}
            onSubmit={handleSaveMetadata}
            className="cursor-default space-y-3 rounded-xl border border-stone-800/90 bg-stone-950/50 p-3"
          >
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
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
                  value={draftTitle}
                  disabled={locked}
                  onChange={(e) => setDraftTitle(e.target.value)}
                  className="w-full rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-sm text-stone-100 focus:border-amber-500 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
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
                  value={draftAuthors}
                  disabled={locked}
                  onChange={(e) => setDraftAuthors(e.target.value)}
                  placeholder="Author Name"
                  className="w-full rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-sm text-stone-100 placeholder-stone-600 focus:border-amber-500 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                />
              </div>
              <div>
                <label
                  htmlFor={`inbox-narrators-${item.id}`}
                  className="mb-1 block text-[11px] font-medium text-stone-400"
                >
                  Narrator(s)
                </label>
                <AutoExpandInput
                  id={`inbox-narrators-${item.id}`}
                  name="narrators"
                  type="text"
                  value={draftNarrators}
                  disabled={locked}
                  onChange={(e) => setDraftNarrators(e.target.value)}
                  placeholder="Narrator Name"
                  className="w-full rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-sm text-stone-100 placeholder-stone-600 focus:border-amber-500 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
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
                  {linkedSeriesIds.length > 1 && (
                    <button
                      type="button"
                      disabled={locked}
                      onClick={() => setSyncSeriesAll((prev) => !prev)}
                      title={
                        syncSeriesAll
                          ? groupMode === 'folder'
                            ? 'Editing all staged books in this folder together. Click to edit only this book.'
                            : groupMode === 'series_narrator'
                              ? 'Editing all staged books in this series and narrator group together. Click to edit only this book.'
                              : 'Editing all staged books in this series together. Click to edit only this book.'
                          : groupMode === 'folder'
                            ? 'Editing only this book. Click to sync all staged books in this folder.'
                            : groupMode === 'series_narrator'
                              ? 'Editing only this book. Click to sync all staged books in this series and narrator group.'
                              : 'Editing only this book. Click to sync all staged books in this series.'
                      }
                      className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${
                        syncSeriesAll
                          ? 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30 hover:bg-amber-500/25'
                          : 'bg-stone-800 text-stone-400 ring-1 ring-stone-700 hover:text-stone-200'
                      }`}
                    >
                      {syncSeriesAll ? `Syncing ${linkedSeriesIds.length} books` : 'This book only'}
                    </button>
                  )}
                </div>
                <AutoExpandInput
                  id={`inbox-series-${item.id}`}
                  name="series"
                  type="text"
                  value={draftSeries}
                  disabled={locked}
                  onChange={(e) => setDraftSeries(e.target.value)}
                  placeholder="Optional series"
                  className="w-full rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-sm text-stone-100 placeholder-stone-600 focus:border-amber-500 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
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
                  value={draftSeriesIndex}
                  disabled={locked}
                  onChange={(e) => setDraftSeriesIndex(e.target.value)}
                  placeholder="e.g. 1"
                  className="w-full rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-sm text-stone-100 placeholder-stone-600 focus:border-amber-500 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                />
              </div>
            </div>

            {libraryManagedByGroup && libraries.length > 0 && (
              <div className="flex flex-wrap items-end gap-2.5 border-t border-stone-800/70 pt-2.5">
                <div>
                  <label
                    htmlFor={`inbox-override-library-${item.id}`}
                    className="mb-1 block text-[11px] font-medium text-stone-400"
                  >
                    Library override (this book)
                  </label>
                  <Select
                    id={`inbox-override-library-${item.id}`}
                    ariaLabel={`Library override for ${displayTitle}`}
                    value={draftTargetLibraryId}
                    disabled={locked}
                    onChange={(nextLibId) => {
                      setDraftTargetLibraryId(nextLibId);
                      setDraftTargetFolderId(libraryById.get(nextLibId)?.folders[0]?.id ?? '');
                    }}
                    triggerClassName="py-1 font-medium"
                    options={libraries.map((lib) => ({ value: lib.id, label: lib.name }))}
                  />
                </div>
                {draftTargetFolders.length > 1 && (
                  <div className="min-w-0">
                    <label
                      htmlFor={`inbox-override-folder-${item.id}`}
                      className="mb-1 block text-[11px] font-medium text-stone-400"
                    >
                      Folder override
                    </label>
                    <Select
                      id={`inbox-override-folder-${item.id}`}
                      ariaLabel={`Folder override for ${displayTitle}`}
                      value={draftTargetFolderId}
                      disabled={locked}
                      onChange={setDraftTargetFolderId}
                      size="xs"
                      className="max-w-full"
                      triggerClassName="rounded-lg font-mono text-stone-300"
                      options={draftTargetFolders.map((f) => ({ value: f.id, label: f.fullPath }))}
                    />
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 border-t border-stone-800/80 pt-2.5">
              <button
                type="button"
                onClick={handleCancelMetadata}
                className="inline-flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-900 px-3 py-1.5 text-xs font-medium text-stone-300 transition hover:bg-stone-800 hover:text-stone-100"
              >
                <X className="h-3.5 w-3.5" />
                <span>{locked ? 'Close' : 'Cancel'}</span>
              </button>
              <button
                type="submit"
                disabled={locked || !hasUnsavedChanges}
                className="inline-flex items-center gap-1 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Check className="h-3.5 w-3.5" />
                <span>Save</span>
              </button>
            </div>
          </form>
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
              ) : item.duplicate.peerItemId && onJumpToItem ? (
                <button
                  type="button"
                  onClick={() => onJumpToItem(item.duplicate!.peerItemId!)}
                  className="font-semibold underline decoration-amber-400/50 underline-offset-2 transition hover:text-amber-100"
                >
                  {item.duplicate.title}
                </button>
              ) : (
                <strong>{item.duplicate.title}</strong>
              )}
              {item.duplicate.bookId && item.duplicate.libraryName
                ? ` in ${item.duplicate.libraryName}`
                : ''}{' '}
              — {item.duplicate.reason}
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
});
