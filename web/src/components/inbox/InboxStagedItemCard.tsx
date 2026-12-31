import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FileCode2,
  Folder,
  Headphones,
  Loader2,
  Pencil,
  Scissors,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  type FormEvent,
  type MouseEvent,
  type ReactNode,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Link } from 'react-router-dom';
import { inboxApi } from '../../lib/api/inbox';
import { buildRemoteCoverThumbUrl } from '../../lib/cover-url';
import { buildBookMatchedProviderLink } from '../../lib/external-links';
import { formatBytes, formatClock, formatDuration } from '../../lib/format';
import { libraryPaths } from '../../lib/library-routes';
import { formatMatchSourceLabel } from '../../lib/match-sources';
import {
  type InboxGroupMode,
  applySeriesEditToItems,
  findSeriesSyncItemIds,
  getDefaultInboxCardExpansion,
  getInboxItemFormatLabel,
  getInboxPreviewEbookPath,
  getInboxPreviewTrackPath,
  getSourceDisplayInfo,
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
import { LibrarySuggestionBadge } from '../ui/LibrarySuggestionBadge';
import { FilePathsPreviewPanel } from '../shared/FilePathsPreviewPanel';
import { AutoExpandInput } from '../ui/AutoExpandInput';
import { Select } from '../ui/Select';
import { InboxAudioPreviewControls } from './InboxAudioPreviewControls';

function formatConflictRelationVerb(relation?: 'same' | 'ancestor' | 'descendant'): string {
  if (relation === 'ancestor') return 'is nested inside';
  if (relation === 'descendant') return 'would contain';
  if (relation === 'same') return 'matches';
  return 'conflicts with';
}

interface InboxStagedItemCardProps {
  item: InboxStagedItem;
  allItems?: InboxStagedItem[];
  getLinkedSeriesIds?: (itemId: string, groupMode: InboxGroupMode) => string[];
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
  isSplitting?: boolean;
  libraryManagedByGroup?: boolean;
  hideSuggestionBadge?: boolean;
  onJumpToItem?: (itemId: string) => void;
  onSplitItem?: (item: InboxStagedItem) => void;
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
  onOpenEmbeddedMetadataModal?: (item: InboxStagedItem) => void;
  onOpenEbookPreview?: (item: InboxStagedItem) => void;
  onOpenDeleteModal: (item: InboxStagedItem) => void;
  onOpenCoverLightbox: (cover: { src: string; title: string; subtitle?: string | null }) => void;
  onLinksRegionChange: (nextRegion: AudibleRegion) => void;
  onCustomSearchLinksChange: (links: CustomSearchLink[]) => void;
}

export const InboxStagedItemCard = memo(function InboxStagedItemCard({
  item,
  allItems,
  getLinkedSeriesIds,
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
  isSplitting = false,
  libraryManagedByGroup = false,
  hideSuggestionBadge = false,
  onJumpToItem,
  onSplitItem,
  onUpdateItemAndPreview,
  onUpdateItemsAndPreview,
  onToggleTracksExpanded,
  onToggleItemPreview,
  onSeekItemPreview,
  onOpenAudibleSearchModal,
  onOpenEmbeddedMetadataModal,
  onOpenEbookPreview,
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
    () =>
      metadataExpanded && !locked
        ? getLinkedSeriesIds
          ? getLinkedSeriesIds(item.id, groupMode)
          : findSeriesSyncItemIds(allItems ?? [], item.id, groupMode)
        : [],
    [allItems, getLinkedSeriesIds, groupMode, item.id, locked, metadataExpanded]
  );

  const librarySelectOptions = useMemo(
    () => libraries.map((lib) => ({ value: lib.id, label: lib.name })),
    [libraries]
  );

  const externalLinksBook = useMemo(
    () => ({
      id: item.id,
      title: item.title,
      author: item.authors[0] ?? null,
      authors: item.authors.map((name, idx) => ({
        id: `${item.id}-author-${idx}`,
        name,
      })),
      asin: item.asin,
    }),
    [item.asin, item.authors, item.id, item.title]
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
    const bibliographicChanged =
      draftTitle !== item.title ||
      JSON.stringify(parsedDraftAuthors) !== JSON.stringify(item.authors) ||
      JSON.stringify(parsedDraftNarrators) !== JSON.stringify(item.narrators) ||
      normalizedDraftSeries !== (item.series ?? null) ||
      normalizedDraftSeriesIndex !== (item.seriesIndex ?? null);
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
              ...(bibliographicChanged
                ? {
                    importAction: undefined,
                    forceCreateNew: false,
                    targetBookId: null,
                    replaceExistingEbook: false,
                  }
                : {}),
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
  const isEbookOnly = item.mediaKind === 'ebook';
  const firstTargetFilename = item.tracks[0]?.targetFilename ?? item.ebook?.targetFilename ?? null;
  const extraTargetFileCount = Math.max(0, item.tracks.length - 1);
  const audibleRegion = resolveInboxAudibleRegion(item.matchedSource, defaultAudibleRegion);
  const itemLinksRegion = linksRegionOverride ?? audibleRegion;

  const previewPath = getInboxPreviewTrackPath(item);
  const ebookPreviewPath = getInboxPreviewEbookPath(item);
  const isThisPreview = previewItemId === item.id;
  const isThisPlaying = isThisPreview && previewPlaying;
  const isThisLoading = isThisPreview && previewLoading;
  const hasThisError = previewError?.itemId === item.id;

  const controlsRowRef = useRef<HTMLDivElement | null>(null);
  const targetLibraryRowRef = useRef<HTMLDivElement | null>(null);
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

    const controlsRow = controlsRowRef.current;
    let availableWidth = row.getBoundingClientRect().width || row.clientWidth;

    if (controlsRow) {
      const containerWidth = controlsRow.getBoundingClientRect().width || controlsRow.clientWidth;
      if (containerWidth > 0) {
        const containerStyle = window.getComputedStyle(controlsRow);
        if (
          containerStyle.flexDirection === 'row' ||
          containerStyle.flexDirection === 'row-reverse'
        ) {
          const sibling = targetLibraryRowRef.current;
          if (sibling) {
            const parsedContainerGap = Number.parseFloat(
              containerStyle.columnGap || containerStyle.gap || '8'
            );
            const containerGap = Number.isFinite(parsedContainerGap) ? parsedContainerGap : 8;
            availableWidth = Math.max(
              0,
              containerWidth - sibling.getBoundingClientRect().width - containerGap
            );
          } else {
            availableWidth = containerWidth;
          }
        } else {
          availableWidth = containerWidth;
        }
      }
    }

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
    const controlsRow = controlsRowRef.current;
    const targetLibraryRow = targetLibraryRowRef.current;
    if (!row || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      evaluateCompactLinks();
    });
    observer.observe(row);
    if (controlsRow) observer.observe(controlsRow);
    if (targetLibraryRow) observer.observe(targetLibraryRow);
    return () => observer.disconnect();
  }, [evaluateCompactLinks, libraryManagedByGroup, hideSuggestionBadge]);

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
  const seriesTo = item.existingSeriesId
    ? libraryPaths(item.existingSeriesLibraryId ?? item.targetLibraryId ?? null).seriesDetail(
        item.existingSeriesId
      )
    : undefined;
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
            thumbSrc:
              buildRemoteCoverThumbUrl(item.coverUrl, 240) ??
              item.coverUrl ??
              (item.hasLocalCover
                ? inboxApi.getInboxCoverUrl(
                    item.sourceRelativePath,
                    item.tracks[0]?.sourceRelativePath
                  )
                : null),
            fullSrc:
              item.coverUrl ??
              (item.hasLocalCover
                ? inboxApi.getInboxCoverUrl(
                    item.sourceRelativePath,
                    item.tracks[0]?.sourceRelativePath
                  )
                : null),
            alt: displayTitle,
            subtitle: displayAuthors || null,
            fallbackLabel: item.hasLocalCover ? 'Local cover' : 'No cover',
            lazy: true,
            onOpenLightbox: onOpenCoverLightbox,
          }}
          title={displayTitle}
          author={displayAuthors || null}
          narrator={displayNarrators || null}
          series={displaySeries}
          seriesTo={seriesTo}
          topRight={
            isEbookOnly ? (
              <span
                title="Ebook (EPUB)"
                aria-label="Ebook (EPUB)"
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-sky-500/15 text-sky-300 ring-1 ring-sky-500/30"
              >
                <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
            ) : item.ebook ? (
              <div className="flex items-center gap-1">
                <span
                  title="Audiobook"
                  aria-label="Audiobook"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30"
                >
                  <Headphones className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <span
                  title="Includes companion EPUB"
                  aria-label="Includes companion EPUB"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-sky-500/15 text-sky-300 ring-1 ring-sky-500/30"
                >
                  <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
              </div>
            ) : (
              <span
                title="Audiobook"
                aria-label="Audiobook"
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30"
              >
                <Headphones className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
            )
          }
          details={(() => {
            const matchProviderLabel = item.matchedSource
              ? formatMatchSourceLabel(item.matchedSource)
              : null;
            const matchProviderLink =
              item.matchStatus !== 'unmatched'
                ? buildBookMatchedProviderLink(
                    {
                      isMatched: true,
                      matchedSource: item.matchedSource,
                      matchedSourceUrl: item.matchedSourceUrl,
                      asin: item.asin,
                    },
                    audibleRegion
                  )
                : null;
            const renderMatchPill = (tone: 'emerald' | 'amber', content: ReactNode) => {
              const baseClass =
                tone === 'emerald'
                  ? 'inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300 ring-1 ring-emerald-500/30'
                  : 'inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-300 ring-1 ring-amber-500/30';
              const interactiveClass =
                tone === 'emerald'
                  ? 'transition hover:bg-emerald-500/25 hover:text-emerald-200 hover:ring-emerald-400/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70'
                  : 'transition hover:bg-amber-500/25 hover:text-amber-200 hover:ring-amber-400/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70';
              if (matchProviderLink) {
                return (
                  <a
                    href={matchProviderLink.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={matchProviderLink.title}
                    aria-label={`${matchProviderLink.title} for ${displayTitle}`}
                    className={`${baseClass} ${interactiveClass}`}
                  >
                    {content}
                    <ExternalLink className="h-2.5 w-2.5 opacity-75" aria-hidden="true" />
                  </a>
                );
              }
              return <span className={baseClass}>{content}</span>;
            };
            const matchValue =
              item.matchStatus === 'matched' ? (
                renderMatchPill(
                  'emerald',
                  <>
                    <Sparkles className="h-3 w-3" />
                    {matchProviderLabel ?? 'Matched'}
                    {item.matchConfidence !== null ? ` • ${item.matchConfidence}%` : ''}
                  </>
                )
              ) : item.matchStatus === 'low_confidence' ? (
                renderMatchPill(
                  'amber',
                  <>
                    <AlertTriangle className="h-3 w-3" />
                    Low Confidence
                    {matchProviderLabel ? ` • ${matchProviderLabel}` : ''}
                    {item.matchConfidence !== null ? ` • ${item.matchConfidence}%` : ''}
                  </>
                )
              ) : item.matchStatus === 'manual' ? (
                renderMatchPill(
                  'emerald',
                  <>
                    <CheckCircle2 className="h-3 w-3" />
                    {matchProviderLabel && matchProviderLabel.toLowerCase() !== 'manual'
                      ? `Manual • ${matchProviderLabel}`
                      : 'Manual'}
                  </>
                )
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-stone-800 px-2 py-0.5 text-[11px] font-medium text-stone-400">
                  Unmatched
                </span>
              );

            const filesValue = (
              <span className="inline-flex flex-wrap items-center gap-1 text-[11px] text-stone-400">
                {isEbookOnly ? (
                  <span className="break-words">{item.ebook?.filename ?? 'Ebook (.epub)'}</span>
                ) : (
                  <>
                    <span>
                      {item.trackCount} track{item.trackCount === 1 ? '' : 's'}
                      {formatLabel ? ` (${formatLabel})` : ''}
                    </span>
                    {item.durationSec > 0 && <span>• {formatDuration(item.durationSec)}</span>}
                  </>
                )}
                <span>• {formatBytes(item.sizeBytes)}</span>
              </span>
            );

            return [
              { label: 'Match', value: matchValue },
              { label: 'Files', value: filesValue },
            ];
          })()}
        />

        {(item.importAction === 'attach_ebook' || item.importAction === 'merge_audio') &&
          item.targetBookSummary && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-500/30 bg-sky-950/20 px-3 py-2 text-xs text-sky-200">
              <div className="min-w-0">
                <span className="font-semibold">
                  {item.importAction === 'attach_ebook'
                    ? 'Attach EPUB to existing book: '
                    : 'Merge audio into existing ebook: '}
                </span>
                <span className="text-sky-100">{item.targetBookSummary.title}</span>
                {item.targetBookSummary.libraryName && (
                  <span className="text-sky-300/80"> ({item.targetBookSummary.libraryName})</span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {item.importAction === 'attach_ebook' && item.targetBookSummary.hasEbook && (
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-amber-200">
                    <input
                      id={`inbox-replace-epub-${item.id}`}
                      name={`replaceExistingEbook-${item.id}`}
                      type="checkbox"
                      checked={Boolean(item.replaceExistingEbook)}
                      disabled={locked}
                      onChange={(e) => {
                        if (locked) return;
                        onUpdateItemAndPreview(
                          item.id,
                          (cur) => ({ ...cur, replaceExistingEbook: e.target.checked }),
                          0
                        );
                      }}
                      className="h-3.5 w-3.5 rounded border-amber-500/50 bg-stone-900 accent-amber-500"
                    />
                    Replace existing EPUB
                  </label>
                )}
                <button
                  type="button"
                  disabled={locked}
                  onClick={() => {
                    if (locked) return;
                    onUpdateItemAndPreview(
                      item.id,
                      (cur) => ({
                        ...cur,
                        importAction: 'create',
                        forceCreateNew: true,
                        targetBookId: null,
                        replaceExistingEbook: false,
                      }),
                      0
                    );
                  }}
                  className="rounded-lg border border-sky-400/30 bg-sky-900/40 px-2 py-0.5 text-[11px] font-medium text-sky-100 transition hover:bg-sky-800/50 disabled:opacity-50"
                >
                  Create as new instead
                </button>
              </div>
            </div>
          )}

        {/* Target Library + Quick Actions */}
        <div
          ref={controlsRowRef}
          className="flex flex-col gap-2 border-t border-stone-800/80 pt-2.5 lg:flex-row lg:items-center lg:justify-between"
        >
          {/* Target Library Selector */}
          {!libraryManagedByGroup && (
            <div ref={targetLibraryRowRef} className="flex flex-wrap items-center gap-2">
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
                menuHeader={
                  !hideSuggestionBadge && item.suggestionReason.trim() ? (
                    <LibrarySuggestionBadge
                      matchType={item.suggestionMatchType}
                      reason={item.suggestionReason}
                    />
                  ) : undefined
                }
                options={librarySelectOptions}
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
            </div>
          )}

          {/* Action Buttons */}
          <div className={`flex flex-col gap-1.5${libraryManagedByGroup ? ' lg:flex-1' : ''}`}>
            {(!isEbookOnly || (ebookPreviewPath && onOpenEbookPreview)) && (
              <div className="flex flex-wrap items-center gap-1.5">
                {!isEbookOnly && (
                  <InboxAudioPreviewControls
                    displayTitle={displayTitle}
                    hasPreviewTrack={Boolean(previewPath)}
                    isThisPreview={isThisPreview}
                    isThisPlaying={isThisPlaying}
                    isThisLoading={isThisLoading}
                    previewTimeSec={previewTimeSec}
                    errorMessage={hasThisError ? previewError.message : null}
                    disabled={locked}
                    onToggle={() => onToggleItemPreview(item)}
                    onSeek={
                      onSeekItemPreview
                        ? (deltaSec) => onSeekItemPreview(item, deltaSec)
                        : undefined
                    }
                  />
                )}
                {ebookPreviewPath && onOpenEbookPreview && (
                  <button
                    type="button"
                    onClick={() => onOpenEbookPreview(item)}
                    disabled={locked}
                    title="Preview EPUB"
                    aria-label={`Read preview of ${displayTitle}`}
                    className="inline-flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1 text-[11px] font-medium whitespace-nowrap text-stone-200 transition hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-40 sm:gap-1.5 sm:px-3 sm:text-xs"
                  >
                    <BookOpen className="h-3 w-3 text-amber-400 sm:h-3.5 sm:w-3.5" />
                    <span>Read</span>
                  </button>
                )}
              </div>
            )}

            <div ref={actionRowRef} className="flex flex-wrap items-center gap-1.5">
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

              {onOpenEmbeddedMetadataModal && (
                <button
                  type="button"
                  onClick={() => onOpenEmbeddedMetadataModal(item)}
                  title="View embedded file metadata"
                  className="inline-flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-950 px-2 py-1 text-[11px] font-medium whitespace-nowrap text-stone-200 hover:bg-stone-800 sm:px-2.5 sm:text-xs"
                >
                  <FileCode2 className="h-3 w-3 text-stone-400" />
                  <span>File tags</span>
                </button>
              )}

              <div ref={linksSlotRef} className="ml-auto inline-flex">
                <BookExternalLinksMenu
                  book={externalLinksBook}
                  region={itemLinksRegion}
                  onRegionChange={onLinksRegionChange}
                  customSearchLinks={customSearchLinks}
                  searchLinksLayout={searchLinksLayout}
                  onCustomSearchLinksChange={onCustomSearchLinksChange}
                  align="right"
                  size="xs"
                  hideLabel={compactLinks}
                  hideLabelOnMobile
                  disabled={locked}
                />
              </div>

              <button
                type="button"
                onClick={() => onOpenDeleteModal(item)}
                disabled={disableDelete || locked}
                title="Delete from inbox"
                aria-label={`Delete ${displayTitle} from inbox`}
                className="inline-flex h-8 w-8 items-center justify-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 text-[11px] font-medium whitespace-nowrap text-rose-300 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-50 sm:h-auto sm:w-auto sm:px-2.5 sm:py-1 sm:text-xs"
              >
                <Trash2 className="h-3.5 w-3.5 sm:h-3 sm:w-3" />
                <span className="hidden sm:inline">Delete</span>
              </button>
            </div>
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

          {onSplitItem &&
            item.sourceKind === 'folder' &&
            item.tracks.length >= 2 &&
            !item.folderAnomaly && (
              <button
                type="button"
                disabled={locked || isSplitting}
                title={`Split into ${item.tracks.length} separate books`}
                onClick={(e) => {
                  e.stopPropagation();
                  onSplitItem(item);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-stone-800 bg-stone-950/70 px-2.5 py-1 text-xs font-medium text-stone-300 transition hover:border-stone-700 hover:text-stone-100 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isSplitting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Scissors className="h-3 w-3" />
                )}
                <span>{isSplitting ? 'Splitting…' : `Split into ${item.tracks.length} books`}</span>
              </button>
            )}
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
                    menuHeader={
                      item.suggestionReason.trim() ? (
                        <LibrarySuggestionBadge
                          matchType={item.suggestionMatchType}
                          reason={item.suggestionReason}
                        />
                      ) : undefined
                    }
                    options={librarySelectOptions}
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
            collapsiblePaths={false}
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
        {item.folderAnomaly && (
          <div className="flex flex-col gap-2 rounded-xl border border-amber-500/40 bg-amber-950/30 px-3 py-2 text-xs text-amber-200 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
              <span>{item.folderAnomaly.message}</span>
            </div>
            {onSplitItem && item.tracks.length >= 2 && (
              <button
                type="button"
                disabled={locked || isSplitting}
                onClick={(e) => {
                  e.stopPropagation();
                  onSplitItem(item);
                }}
                className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/25 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isSplitting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Scissors className="h-3.5 w-3.5" />
                )}
                <span>
                  {isSplitting
                    ? 'Splitting…'
                    : item.folderAnomaly.kind === 'duplicate_encodes'
                      ? `Split ${item.tracks.length} files`
                      : `Split into ${item.tracks.length} books`}
                </span>
              </button>
            )}
          </div>
        )}

        {item.status === 'conflict' &&
          item.conflictReason &&
          (() => {
            const target = item.conflictTarget;
            const relationVerb = formatConflictRelationVerb(target?.relation);
            const conflictPath = target?.relativePath?.trim() || null;
            const conflictGuidance =
              target?.kind === 'book'
                ? target.missing
                  ? 'Prune missing books first, or change this destination path.'
                  : target.relation === 'ancestor'
                    ? `Organize or move "${target.title}" into its own subfolder first, or edit this book's metadata/destination.`
                    : target.relation === 'descendant'
                      ? `Move "${target.title}" out of this folder first, or change this book's destination.`
                      : target.relation === 'same'
                        ? 'Check if this is a duplicate, or edit metadata/destination to use a distinct folder.'
                        : null
                : target?.kind === 'inbox_item' && target.relation
                  ? 'Edit metadata/destination on either item or uncheck one.'
                  : null;

            return (
              <div className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                <div className="min-w-0 space-y-1">
                  <div className="break-words">
                    {target?.kind === 'book' && target.bookId ? (
                      <>
                        Destination {relationVerb} {target.missing ? 'missing' : 'existing'} book{' '}
                        <Link
                          to={`/books/${encodeURIComponent(target.bookId)}`}
                          className="font-semibold underline decoration-rose-400/50 underline-offset-2 transition hover:text-rose-100"
                        >
                          {target.title}
                        </Link>
                        {target.libraryName ? ` in ${target.libraryName}` : ''}
                      </>
                    ) : target?.kind === 'inbox_item' && target.peerItemId && onJumpToItem ? (
                      <>
                        Destination {relationVerb}{' '}
                        <button
                          type="button"
                          onClick={() => onJumpToItem(target.peerItemId!)}
                          className="font-semibold underline decoration-rose-400/50 underline-offset-2 transition hover:text-rose-100"
                        >
                          {target.title}
                        </button>{' '}
                        in this batch
                      </>
                    ) : (
                      item.conflictReason
                    )}
                  </div>
                  {(conflictPath || conflictGuidance) && (
                    <div className="space-y-0.5 text-[11px] text-rose-200/80">
                      {conflictPath && (
                        <div className="break-all">
                          {target?.kind === 'inbox_item'
                            ? 'Conflicting destination: '
                            : 'Conflicting folder: '}
                          <span className="font-mono text-rose-100/90">{conflictPath}</span>
                        </div>
                      )}
                      {conflictGuidance && <div>{conflictGuidance}</div>}
                    </div>
                  )}
                </div>
              </div>
            );
          })()}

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

        {item.potentialConflictTargets && item.potentialConflictTargets.length > 0
          ? item.potentialConflictTargets.map((target, idx) => {
              const relationVerb = formatConflictRelationVerb(target.relation);
              const relPath = target.relativePath?.trim() || null;
              return (
                <div
                  key={`potential-conflict-${target.peerItemId ?? target.bookId ?? idx}`}
                  className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-950/30 px-3 py-2 text-xs text-amber-200"
                >
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                  <span className="break-words">
                    Potential conflict: destination {relationVerb}{' '}
                    {target.kind === 'book' && target.bookId ? (
                      <Link
                        to={`/books/${encodeURIComponent(target.bookId)}`}
                        className="font-semibold underline decoration-amber-400/50 underline-offset-2 transition hover:text-amber-100"
                      >
                        {target.title}
                      </Link>
                    ) : target.kind === 'inbox_item' && target.peerItemId && onJumpToItem ? (
                      <button
                        type="button"
                        onClick={() => onJumpToItem(target.peerItemId!)}
                        className="font-semibold underline decoration-amber-400/50 underline-offset-2 transition hover:text-amber-100"
                      >
                        {target.title}
                      </button>
                    ) : (
                      <strong>{target.title}</strong>
                    )}
                    &apos;s destination{relPath ? ` (${relPath})` : ''} in this inbox — selecting
                    both will cause a conflict
                  </span>
                </div>
              );
            })
          : item.warnings
              .filter((w) => w.startsWith('Potential conflict:'))
              .map((w, idx) => (
                <div
                  key={`potential-conflict-${idx}`}
                  className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-950/30 px-3 py-2 text-xs text-amber-200"
                >
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                  <span className="break-words">{w}</span>
                </div>
              ))}

        {item.warnings.some((w) => !w.startsWith('Potential conflict:')) && (
          <div className="flex flex-wrap gap-1.5">
            {item.warnings
              .filter((w) => !w.startsWith('Potential conflict:'))
              .map((w, idx) => (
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
