import {
  AlertTriangle,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Eye,
  EyeOff,
  FolderOpen,
  Loader2,
  Monitor,
  Save,
  X,
} from 'lucide-react';
import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ExpandableMetadataLinks } from '../shared/ExpandableMetadataLinks';
import { useHeaderBackAction } from '../../context/HeaderBackContext';
import {
  copyTextToClipboard,
  isCompatibleClientForPath,
  type ResolvedClientTarget,
  resolveClientTarget,
  triggerOpenClientFolder,
  useClientFolderPreferences,
} from '../../lib/client-paths';
import { formatBytes, formatDurationLong } from '../../lib/format';
import { computeSeriesRatingStats } from '../../lib/library-display';
import { LibraryIcon } from '../../lib/library-icons';
import { libraryPaths } from '../../lib/library-routes';
import type { SeriesDownloadSummary } from '../../lib/series-downloads';
import {
  formatAudioCodecLabel,
  formatSeriesBookRef,
  type SeriesBookStatusSummary,
} from '../../lib/series-metadata';
import type {
  MissingSeriesBookItem,
  SeriesBookFilter,
  SeriesGridFilterCounts,
} from '../../lib/series-missing';
import type {
  AudibleRegion,
  AuthorRef,
  BookSummary,
  CustomSearchLink,
  SearchLinkLayoutItem,
  LibrarySummary,
  SeriesDetail,
} from '../../types/api';
import { type SelectionBatchActions, SelectionManageMenu } from '../batch/SelectionManageMenu';
import { RatingBadge } from '../shared/RatingBadge';
import { AdminStatusTerm } from '../shared/AdminStatusTerm';
import { ClearableInput } from '../ui/ClearableInput';
import { PageHeader } from '../ui/PageHeader';
import { Select } from '../ui/Select';
import { SeriesExternalLinksMenu } from './BookExternalLinksMenu';
import { CollapsibleStatusBookList } from './SeriesBooksSection';
import { SeriesManageMenu } from './SeriesManageMenu';

export interface SeriesMetadataHeaderProps {
  detail: SeriesDetail;
  libraryId?: string;
  libraries: LibrarySummary[];
  isAdmin: boolean;
  canDownload: boolean;
  isOnline: boolean;
  seriesAuthors: AuthorRef[];
  seriesBookStatus: SeriesBookStatusSummary<SeriesDetail['books'][number]>;
  downloadSummary: SeriesDownloadSummary | null;
  missingSequences: number[];
  missingBooks: MissingSeriesBookItem[];
  missingCount: number;
  standardMissingCount?: number;
  standardItemCount?: number;
  dramatizedItemCount?: number;
  upcomingCount: number;
  unmonitoredCount: number;
  showUnmonitored: boolean;
  onToggleShowUnmonitored: () => void;
  activeFilter: SeriesBookFilter;
  onFilterChange: (filter: SeriesBookFilter) => void;
  filterCounts: SeriesGridFilterCounts;
  editionFilter?: 'all' | 'standard' | 'dramatized';
  onEditionFilterChange?: (edition: 'all' | 'standard' | 'dramatized') => void;
  standardBookCount?: number;
  dramatizedBookCount?: number;
  audibleRegion: AudibleRegion;
  onAudibleRegionChange: (region: AudibleRegion) => void;
  customSearchLinks: CustomSearchLink[];
  searchLinksLayout?: SearchLinkLayoutItem[] | null;
  onCustomSearchLinksChange: (links: CustomSearchLink[]) => void;
  audibleChecked: boolean;
  checkingAudible: boolean;
  audibleCheckError: string | null;
  onDismissAudibleCheckError: () => void;
  onCheckAudible: () => void;
  togglingIgnoreMissing: boolean;
  onToggleIgnoreMissing: () => void;
  selectionBatchActions?: SelectionBatchActions;
  isQuickMatching: boolean;
  isCancellingQuickMatch: boolean;
  onQuickMatchSeries?: (seriesId: string, seriesName: string, books: BookSummary[]) => void;
  onCancelQuickMatchSeries?: (seriesId: string) => void;
  onManualMatchSeries?: (seriesId: string, seriesName: string, books: BookSummary[]) => void;
  onEmbedSeries?: (seriesId: string, seriesName: string, books: BookSummary[]) => void;
  onOrganizeSeries?: (seriesId: string, seriesName: string) => void;
  onConvertSeries?: (seriesId: string, seriesName: string) => void;
  onOpenClientFolderSetup?: () => void;
  onOpenDownloadModal: () => void;
  onCancelDownloads: () => void;
  onRequestDelete: () => void;
  editing: boolean;
  onToggleEdit: () => void;
  name: string;
  onNameChange: (name: string) => void;
  trackedAuthorHint: string;
  onTrackedAuthorHintChange: (authorHint: string) => void;
  trackedLibraryId: string;
  onTrackedLibraryIdChange: (libraryId: string) => void;
  saving: boolean;
  error: string | null;
  onSave: (e: FormEvent) => void;
  viewMode: 'grid' | 'list';
  onViewModeChange: (mode: 'grid' | 'list') => void;
  cardSizePx: number;
  canShrinkCardSize: boolean;
  canGrowCardSize: boolean;
  onShrinkCardSize: () => void;
  onGrowCardSize: () => void;
}

export function SeriesMetadataHeader({
  detail,
  libraryId,
  libraries,
  isAdmin,
  canDownload,
  isOnline,
  seriesAuthors,
  seriesBookStatus,
  downloadSummary,
  missingSequences,
  missingBooks,
  missingCount,
  standardMissingCount,
  standardItemCount,
  dramatizedItemCount,
  upcomingCount,
  unmonitoredCount,
  showUnmonitored,
  onToggleShowUnmonitored,
  activeFilter,
  onFilterChange,
  filterCounts,
  editionFilter = 'all',
  onEditionFilterChange,
  standardBookCount = 0,
  dramatizedBookCount = 0,
  audibleRegion,
  onAudibleRegionChange,
  customSearchLinks,
  searchLinksLayout,
  onCustomSearchLinksChange,
  audibleChecked,
  checkingAudible,
  audibleCheckError,
  onDismissAudibleCheckError,
  onCheckAudible,
  togglingIgnoreMissing,
  onToggleIgnoreMissing,
  selectionBatchActions,
  isQuickMatching,
  isCancellingQuickMatch,
  onQuickMatchSeries,
  onCancelQuickMatchSeries,
  onManualMatchSeries,
  onEmbedSeries,
  onOrganizeSeries,
  onConvertSeries,
  onOpenClientFolderSetup,
  onOpenDownloadModal,
  onCancelDownloads,
  onRequestDelete,
  editing,
  onToggleEdit,
  name,
  onNameChange,
  trackedAuthorHint,
  onTrackedAuthorHintChange,
  trackedLibraryId,
  onTrackedLibraryIdChange,
  saving,
  error,
  onSave,
  viewMode,
  onViewModeChange,
  cardSizePx,
  canShrinkCardSize,
  canGrowCardSize,
  onShrinkCardSize,
  onGrowCardSize,
}: SeriesMetadataHeaderProps) {
  const paths = libraryPaths(libraryId);
  const { prefs: clientFolderPrefs } = useClientFolderPreferences();
  const [copiedFolderPath, setCopiedFolderPath] = useState<string | null>(null);
  const [showSeriesPath, setShowSeriesPath] = useState(false);
  const [showCodecBooks, setShowCodecBooks] = useState(false);
  const copyFolderTimerRef = useRef<number | null>(null);

  const resolvedCommonFolder = useMemo(() => {
    if (!isAdmin || !detail.commonFolder) return null;
    return resolveClientTarget(
      {
        folderId: detail.commonFolder.folderId,
        folderFullPath: detail.commonFolder.folderFullPath,
        relativePath: detail.commonFolder.relativePath,
        pathKind: 'folder',
      },
      libraries
    );
  }, [isAdmin, detail.commonFolder, libraries]);

  const resolvedDistinctFolders = useMemo(() => {
    if (!isAdmin || !detail.distinctFolders?.length) return [];
    const items: Array<{ target: ResolvedClientTarget; bookCount: number }> = [];
    for (const loc of detail.distinctFolders) {
      const target = resolveClientTarget(
        {
          folderId: loc.folderId,
          folderFullPath: loc.folderFullPath,
          relativePath: loc.relativePath,
          pathKind: 'folder',
        },
        libraries
      );
      if (target) {
        items.push({ target, bookCount: loc.bookCount });
      }
    }
    return items;
  }, [isAdmin, detail.distinctFolders, libraries]);

  const seriesLibraries = useMemo(() => {
    const ids = new Set<string>();
    for (const book of detail.books) {
      if (book.libraryId) ids.add(book.libraryId);
    }
    if (ids.size === 0) {
      if (detail.trackedLibraryId) {
        ids.add(detail.trackedLibraryId);
      } else if (libraryId && (detail.books.length > 0 || libraries.length <= 1)) {
        ids.add(libraryId);
      }
    }
    return libraries.filter((lib) => ids.has(lib.id));
  }, [libraryId, libraries, detail.books, detail.trackedLibraryId]);

  const isUnassignedEmptySeries =
    detail.books.length === 0 && !detail.trackedLibraryId && libraries.length > 1;

  const distinctTrackedLibrary = useMemo(() => {
    if (
      detail.books.length === 0 ||
      !detail.tracked ||
      libraries.length <= 1 ||
      !detail.trackedLibraryId
    ) {
      return null;
    }
    const ownedIds = new Set<string>();
    for (const book of detail.books) {
      if (book.libraryId) ownedIds.add(book.libraryId);
    }
    if (ownedIds.has(detail.trackedLibraryId)) {
      return null;
    }
    return libraries.find((lib) => lib.id === detail.trackedLibraryId) ?? null;
  }, [detail.books, detail.tracked, detail.trackedLibraryId, libraries]);

  const bookById = useMemo(() => {
    const map = new Map<string, SeriesDetail['books'][number]>();
    for (const book of detail.books) {
      map.set(book.id, book);
    }
    return map;
  }, [detail.books]);

  useEffect(() => {
    setCopiedFolderPath(null);
    setShowSeriesPath(false);
    setShowCodecBooks(false);
  }, [detail.id]);

  useEffect(() => {
    setShowSeriesPath(false);
  }, [audibleRegion]);

  useEffect(() => {
    return () => {
      if (copyFolderTimerRef.current !== null) {
        window.clearTimeout(copyFolderTimerRef.current);
      }
    };
  }, []);

  const handleCopySeriesFolder = async (clientPath: string) => {
    const ok = await copyTextToClipboard(clientPath);
    if (ok) {
      setCopiedFolderPath(clientPath);
      if (copyFolderTimerRef.current !== null) {
        window.clearTimeout(copyFolderTimerRef.current);
      }
      copyFolderTimerRef.current = window.setTimeout(() => {
        setCopiedFolderPath(null);
        copyFolderTimerRef.current = null;
      }, 1500);
    }
  };

  useHeaderBackAction({ to: paths.series, label: 'Back to Series' });

  return (
    <>
      <PageHeader
        singleRow
        left={
          <div className="flex min-w-0 items-center gap-2">
            <h1 className="line-clamp-2 min-w-0 text-base font-bold leading-snug text-stone-100 sm:text-lg lg:line-clamp-1">
              {detail.name}
            </h1>
            {detail.tracked && (
              <span className="shrink-0 rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-300">
                Tracked
              </span>
            )}
          </div>
        }
        controlsClassName="flex shrink-0 items-center gap-1.5 sm:gap-2"
        controls={
          <>
            <SeriesExternalLinksMenu
              series={{ id: detail.id, name: detail.name, authors: seriesAuthors }}
              missingSequences={missingSequences}
              missingBooks={missingBooks}
              region={audibleRegion}
              onRegionChange={onAudibleRegionChange}
              customSearchLinks={customSearchLinks}
              searchLinksLayout={searchLinksLayout}
              onCustomSearchLinksChange={onCustomSearchLinksChange}
              align="right"
              size="sm"
              iconOnlyOnMobile
            />
            {selectionBatchActions && selectionBatchActions.selectedCount > 0 ? (
              <SelectionManageMenu actions={selectionBatchActions} size="sm" />
            ) : (
              <SeriesManageMenu
                seriesId={detail.id}
                seriesName={detail.name}
                bookCount={detail.books.length}
                viewMode={viewMode}
                onViewModeChange={onViewModeChange}
                cardSizePx={cardSizePx}
                canShrinkCardSize={canShrinkCardSize}
                canGrowCardSize={canGrowCardSize}
                onShrinkCardSize={onShrinkCardSize}
                onGrowCardSize={onGrowCardSize}
                editing={editing}
                downloadSummary={downloadSummary}
                canDownload={canDownload}
                onOpenDownloadModal={onOpenDownloadModal}
                onCancelDownloads={onCancelDownloads}
                onToggleEdit={isAdmin ? onToggleEdit : undefined}
                onDelete={isAdmin ? onRequestDelete : undefined}
                isQuickMatching={isAdmin ? isQuickMatching : false}
                isCancellingQuickMatch={isAdmin ? isCancellingQuickMatch : false}
                onQuickMatch={
                  isAdmin && onQuickMatchSeries
                    ? () => onQuickMatchSeries(detail.id, detail.name, detail.books)
                    : undefined
                }
                onCancelQuickMatch={
                  isAdmin && onCancelQuickMatchSeries
                    ? () => onCancelQuickMatchSeries(detail.id)
                    : undefined
                }
                onManualMatch={
                  isAdmin && onManualMatchSeries && detail.books.length > 0
                    ? () => onManualMatchSeries(detail.id, detail.name, detail.books)
                    : undefined
                }
                checkingAudible={isAdmin ? checkingAudible : false}
                audibleChecked={isAdmin ? audibleChecked : false}
                isOnline={isOnline}
                onCheckAudible={isAdmin ? onCheckAudible : undefined}
                ignoreMissingReleased={isAdmin ? Boolean(detail.ignoreMissingReleased) : false}
                togglingIgnoreMissing={isAdmin ? togglingIgnoreMissing : false}
                onToggleIgnoreMissing={isAdmin ? onToggleIgnoreMissing : undefined}
                onEmbedMetadata={
                  isAdmin && onEmbedSeries
                    ? () => onEmbedSeries(detail.id, detail.name, detail.books)
                    : undefined
                }
                onOrganize={
                  isAdmin && onOrganizeSeries
                    ? () => onOrganizeSeries(detail.id, detail.name)
                    : undefined
                }
                onConvert={
                  isAdmin && onConvertSeries
                    ? () => onConvertSeries(detail.id, detail.name)
                    : undefined
                }
                protocolHandlerEnabled={isAdmin ? clientFolderPrefs.protocolHandlerEnabled : false}
                commonFolder={isAdmin ? resolvedCommonFolder : null}
                distinctFolders={isAdmin ? resolvedDistinctFolders : []}
                copiedFolderPath={copiedFolderPath}
                onOpenFolder={triggerOpenClientFolder}
                onCopyFolderPath={(clientPath) => void handleCopySeriesFolder(clientPath)}
                onOpenClientFolderSetup={isAdmin ? onOpenClientFolderSetup : undefined}
              />
            )}
          </>
        }
      />

      {/* Structured series metadata grid (matching BookDetailPage) */}
      <dl className="grid min-w-0 grid-cols-[8rem_1fr] items-baseline gap-x-4 gap-y-1.5 text-sm sm:grid-cols-[9rem_1fr]">
        <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">Series</dt>
        <dd className="min-w-0 text-stone-200">{detail.name}</dd>

        {seriesAuthors.length > 0 ? (
          <>
            <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
              {seriesAuthors.length > 1 ? 'Authors' : 'Author'}
            </dt>
            <dd className="min-w-0 text-stone-200">
              <ExpandableMetadataLinks
                items={seriesAuthors.map((author) => ({
                  key: author.id,
                  label: author.name,
                  href: paths.authorDetail(author.id),
                }))}
                singularLabel="author"
                pluralLabel="authors"
                initialVisibleCount={1}
                resetKey={detail.name}
              />
            </dd>
          </>
        ) : detail.trackedAuthorHint ? (
          <>
            <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">Author</dt>
            <dd className="min-w-0 text-stone-200">{detail.trackedAuthorHint}</dd>
          </>
        ) : null}

        {seriesBookStatus.narrators.length > 0 && (
          <>
            <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
              {seriesBookStatus.narrators.length > 1 ? 'Narrators' : 'Narrator'}
            </dt>
            <dd className="min-w-0 text-stone-200">
              <ExpandableMetadataLinks
                items={seriesBookStatus.narrators.map((narrator) => ({
                  key: narrator.id,
                  label: narrator.name,
                  href: paths.narratorDetail(narrator.id),
                }))}
                singularLabel="narrator"
                pluralLabel="narrators"
                initialVisibleCount={1}
                resetKey={detail.name}
              />
            </dd>
          </>
        )}

        {seriesBookStatus.publishedRange && (
          <>
            <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
              Published
            </dt>
            <dd className="min-w-0 text-stone-200">{seriesBookStatus.publishedRange}</dd>
          </>
        )}

        {seriesBookStatus.genres.length > 0 && (
          <>
            <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">Genres</dt>
            <dd className="min-w-0 text-stone-200">
              <ExpandableMetadataLinks
                items={seriesBookStatus.genres}
                singularLabel="genre"
                pluralLabel="genres"
                getHref={(genre) => `${paths.books}?genre=${encodeURIComponent(genre)}`}
                resetKey={detail.name}
              />
            </dd>
          </>
        )}

        <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">Books</dt>
        <dd className="min-w-0 text-stone-200">
          <span>
            {detail.bookCount} {detail.bookCount === 1 ? 'Book' : 'Books'}
          </span>
          {dramatizedBookCount > 0 && (
            <span className="ml-2 text-xs text-stone-400">
              {standardBookCount > 0
                ? `(${standardBookCount} standard · ${dramatizedBookCount} dramatized)`
                : '(dramatized)'}
            </span>
          )}
          {detail.completedCount > 0 && (
            <span
              className={`ml-2.5 text-xs font-medium ${
                detail.bookCount > 0 && detail.completedCount >= detail.bookCount
                  ? 'theme-accent-2-text'
                  : 'text-amber-300'
              }`}
            >
              •{' '}
              {detail.bookCount > 0 && detail.completedCount >= detail.bookCount
                ? 'Completed'
                : `${detail.completedCount} finished`}
            </span>
          )}
        </dd>

        {detail.bookCount > 0 && (
          <>
            <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
              Total Duration
            </dt>
            <dd className="min-w-0 text-stone-200">
              {formatDurationLong(detail.totalDurationSec)}
            </dd>
          </>
        )}

        {(() => {
          const monitoredMissing = missingBooks.filter((m) => !m.isUnmonitored);
          const { avgRating, ratedCount, totalRatingCount } = computeSeriesRatingStats(
            detail.books,
            monitoredMissing
          );
          if (avgRating === null || ratedCount === 0) return null;
          return (
            <>
              <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
                Avg Rating
              </dt>
              <dd className="min-w-0 text-stone-200">
                <RatingBadge
                  rating={avgRating}
                  ratingCount={totalRatingCount > 0 ? totalRatingCount : null}
                  suffix={`across ${ratedCount} ${ratedCount === 1 ? 'book' : 'books'}`}
                  countAfterSuffix
                  countUnit={['review', 'reviews']}
                  className="flex-wrap"
                />
              </dd>
            </>
          );
        })()}

        {seriesBookStatus.totalSizeBytes > 0 && (
          <>
            <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
              Total Size
            </dt>
            <dd className="min-w-0 text-stone-200">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span>{formatBytes(seriesBookStatus.totalSizeBytes)}</span>
                {seriesBookStatus.audioCodecSummary.hasCodecData && (
                  <>
                    <span className="text-stone-500" aria-hidden="true">
                      •
                    </span>
                    {seriesBookStatus.audioCodecSummary.uniformCodec ? (
                      <span className="text-stone-400">
                        {seriesBookStatus.audioCodecSummary.uniformCodec}
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setShowCodecBooks((prev) => !prev)}
                        aria-expanded={showCodecBooks}
                        className="inline-flex items-center gap-1 rounded-md text-left text-stone-400 transition hover:text-stone-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stone-400/60"
                      >
                        <span>
                          {seriesBookStatus.audioCodecSummary.groups
                            .map((group) => `${group.books.length} ${group.label}`)
                            .join(', ')}
                        </span>
                        {showCodecBooks ? (
                          <ChevronUp className="h-3.5 w-3.5 shrink-0 text-stone-400" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-stone-400" />
                        )}
                      </button>
                    )}
                  </>
                )}
              </div>
              {showCodecBooks &&
                seriesBookStatus.audioCodecSummary.hasCodecData &&
                !seriesBookStatus.audioCodecSummary.uniformCodec &&
                seriesBookStatus.audioCodecSummary.nonOpusBooks.length > 0 && (
                  <div className="mt-1 text-xs leading-relaxed text-stone-300">
                    <span className="mr-1.5 text-stone-400">Not Opus:</span>
                    {(() => {
                      const nonOpusLabels = new Set(
                        seriesBookStatus.audioCodecSummary.nonOpusBooks.map((book) =>
                          formatAudioCodecLabel(book.audioCodec ?? '')
                        )
                      );
                      const showPerBookCodec = nonOpusLabels.size > 1;
                      return seriesBookStatus.audioCodecSummary.nonOpusBooks.map((book, idx) => (
                        <span key={book.id}>
                          <Link
                            to={`/books/${book.id}`}
                            className="text-amber-300/90 transition hover:text-amber-200"
                          >
                            {formatSeriesBookRef(book)}
                          </Link>
                          {showPerBookCodec && (
                            <span className="text-stone-400">
                              {' '}
                              ({formatAudioCodecLabel(book.audioCodec ?? '')})
                            </span>
                          )}
                          {idx < seriesBookStatus.audioCodecSummary.nonOpusBooks.length - 1 && (
                            <span className="text-stone-500">, </span>
                          )}
                        </span>
                      ));
                    })()}
                  </div>
                )}
            </dd>
          </>
        )}

        {(seriesLibraries.length > 0 || isUnassignedEmptySeries) && (
          <>
            <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
              {seriesLibraries.length > 1 ? 'Libraries' : 'Library'}
            </dt>
            <dd className="min-w-0 text-stone-200">
              {seriesLibraries.length > 0 ? (
                seriesLibraries.map((lib, idx) => (
                  <span key={lib.id}>
                    <Link
                      to={libraryPaths(lib.id).books}
                      className="inline-flex items-center gap-1.5 text-amber-300/90 transition hover:text-amber-200"
                    >
                      <LibraryIcon
                        name={lib.icon}
                        className="h-3.5 w-3.5 shrink-0 text-amber-400/80"
                      />
                      <span>{lib.name}</span>
                    </Link>
                    {idx < seriesLibraries.length - 1 && <span className="text-stone-500">, </span>}
                  </span>
                ))
              ) : (
                <span className="text-stone-400">Unassigned</span>
              )}
            </dd>
          </>
        )}

        {distinctTrackedLibrary && (
          <>
            <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
              Tracked Library
            </dt>
            <dd className="min-w-0 text-stone-200">
              <Link
                to={libraryPaths(distinctTrackedLibrary.id).books}
                className="inline-flex items-center gap-1.5 text-amber-300/90 transition hover:text-amber-200"
              >
                <LibraryIcon
                  name={distinctTrackedLibrary.icon}
                  className="h-3.5 w-3.5 shrink-0 text-amber-400/80"
                />
                <span>{distinctTrackedLibrary.name}</span>
              </Link>
            </dd>
          </>
        )}

        {detail.tracked &&
          (() => {
            const providers: Array<{
              key: 'audible' | 'hardcover' | 'manual';
              label: string;
              className: string;
            }> = [];
            const hasAudible =
              (detail.audibleMissingBooks?.length ?? 0) > 0 ||
              (detail.trackedBooks?.some((b) => b.source === 'audible') ?? false);
            const hasHardcover =
              detail.trackedBooks?.some((b) => b.source === 'hardcover') ?? false;
            const hasManual = detail.trackedBooks?.some((b) => b.source === 'manual') ?? false;

            if (hasAudible) {
              providers.push({
                key: 'audible',
                label: detail.audibleCheckedRegion
                  ? `Audible (${detail.audibleCheckedRegion.toUpperCase()})`
                  : 'Audible',
                className: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
              });
            }
            if (hasHardcover) {
              providers.push({
                key: 'hardcover',
                label: 'Hardcover',
                className: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
              });
            }
            if (hasManual) {
              providers.push({
                key: 'manual',
                label: 'Manual',
                className: 'border-stone-700 bg-stone-800/80 text-stone-300',
              });
            }
            if (providers.length === 0) return null;

            return (
              <>
                <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
                  {providers.length > 1 ? 'Providers' : 'Provider'}
                </dt>
                <dd className="min-w-0 text-stone-200">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {providers.map((provider) => (
                      <span
                        key={provider.key}
                        className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${provider.className}`}
                      >
                        {provider.label}
                      </span>
                    ))}
                  </div>
                </dd>
              </>
            );
          })()}

        {isAdmin && detail.books.length > 0 && (
          <>
            <AdminStatusTerm scope="series" status="matched" />
            <dd className="min-w-0 text-stone-200">
              {seriesBookStatus.unmatchedBooks.length === 0 ? (
                <span className="inline-flex items-center gap-1.5 theme-accent-2-text">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span>All matched</span>
                </span>
              ) : (
                <CollapsibleStatusBookList
                  key={`matched-${detail.id}`}
                  label={`${seriesBookStatus.unmatchedBooks.length} unmatched`}
                  books={seriesBookStatus.unmatchedBooks}
                />
              )}
            </dd>

            <AdminStatusTerm scope="series" status="organized" />
            <dd className="min-w-0 text-stone-200">
              {!seriesBookStatus.organizationConfigured ? (
                <span className="text-stone-400">Not configured</span>
              ) : seriesBookStatus.unorganizedBooks.length === 0 ? (
                <span className="inline-flex items-center gap-1.5 theme-accent-2-text">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span>All organized</span>
                </span>
              ) : (
                <CollapsibleStatusBookList
                  key={`organized-${detail.id}`}
                  label={`${seriesBookStatus.unorganizedBooks.length} unorganized`}
                  books={seriesBookStatus.unorganizedBooks}
                />
              )}
            </dd>

            <AdminStatusTerm scope="series" status="loudness" />
            <dd className="min-w-0 text-stone-200">
              {seriesBookStatus.unanalyzedLoudnessBooks.length === 0 ? (
                <span className="inline-flex items-center gap-1.5 theme-accent-2-text">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span>All analyzed</span>
                </span>
              ) : (
                <CollapsibleStatusBookList
                  key={`loudness-${detail.id}`}
                  label={`${seriesBookStatus.unanalyzedLoudnessBooks.length} not analyzed`}
                  books={seriesBookStatus.unanalyzedLoudnessBooks}
                />
              )}
            </dd>

            <AdminStatusTerm scope="series" status="fileMetadata" />
            <dd className="min-w-0 text-stone-200">
              {seriesBookStatus.unsyncedFileMetadataBooks.length === 0 ? (
                <span className="inline-flex items-center gap-1.5 theme-accent-2-text">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span>All synced</span>
                </span>
              ) : (
                <CollapsibleStatusBookList
                  key={`file-metadata-${detail.id}`}
                  label={`${seriesBookStatus.unsyncedFileMetadataBooks.length} out of sync`}
                  books={seriesBookStatus.unsyncedFileMetadataBooks}
                />
              )}
            </dd>

            <AdminStatusTerm scope="series" status="audibleCheck" />
            <dd className="min-w-0 text-stone-200">
              {detail.audibleCheckedAt ? (
                <span
                  title={new Date(detail.audibleCheckedAt).toLocaleString()}
                  className="inline-flex flex-wrap items-center gap-1.5 theme-accent-2-text"
                >
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span>Checked</span>
                  <span className="text-xs text-stone-400">
                    •{' '}
                    {new Date(detail.audibleCheckedAt).toLocaleDateString(undefined, {
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                    })}
                    {detail.audibleCheckedRegion
                      ? ` (${detail.audibleCheckedRegion.toUpperCase()})`
                      : ''}
                  </span>
                </span>
              ) : (
                <span className="text-stone-500">Not checked</span>
              )}
            </dd>

            {(detail.commonFolder ||
              (detail.distinctFolders && detail.distinctFolders.length > 0)) && (
              <>
                <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
                  Path
                </dt>
                <dd className="min-w-0 text-stone-200">
                  {detail.commonFolder ? (
                    !showSeriesPath ? (
                      <button
                        type="button"
                        onClick={() => setShowSeriesPath(true)}
                        aria-expanded={false}
                        className="inline-flex items-center gap-1.5 rounded-md border border-stone-800 bg-stone-900/70 px-2.5 py-0.5 text-xs font-medium text-stone-300 transition hover:border-amber-500/40 hover:bg-stone-800 hover:text-amber-200"
                      >
                        <Eye className="h-3.5 w-3.5 text-stone-400" />
                        <span>Show path</span>
                      </button>
                    ) : (
                      (() => {
                        const showCommonClientPath = Boolean(
                          resolvedCommonFolder &&
                          isCompatibleClientForPath(resolvedCommonFolder.clientPath)
                        );
                        const commonDisplayPath =
                          showCommonClientPath && resolvedCommonFolder
                            ? resolvedCommonFolder.clientPath
                            : detail.commonFolder.relativePath
                              ? `${detail.commonFolder.folderFullPath}/${detail.commonFolder.relativePath}`
                              : detail.commonFolder.folderFullPath;
                        return (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <div className="flex min-w-0 max-w-full items-start gap-1.5 rounded-lg border border-stone-800/90 bg-stone-950/70 px-2 py-1">
                              {showCommonClientPath ? (
                                <Monitor
                                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400/90"
                                  aria-hidden="true"
                                />
                              ) : (
                                <FolderOpen
                                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400/80"
                                  aria-hidden="true"
                                />
                              )}
                              <code className="min-w-0 break-all font-mono text-xs leading-relaxed text-stone-200">
                                {commonDisplayPath}
                              </code>
                            </div>
                            <button
                              type="button"
                              onClick={() => void handleCopySeriesFolder(commonDisplayPath)}
                              title="Copy folder path"
                              className="inline-flex items-center gap-1 rounded-lg border border-stone-800 bg-stone-900 px-2 py-1 text-xs text-stone-300 transition hover:border-stone-700 hover:bg-stone-800 hover:text-stone-100"
                            >
                              {copiedFolderPath === commonDisplayPath ? (
                                <>
                                  <Check className="h-3 w-3 text-emerald-400" />
                                  <span className="text-emerald-300">Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3 w-3" />
                                  <span>Copy</span>
                                </>
                              )}
                            </button>
                            {showCommonClientPath &&
                              resolvedCommonFolder &&
                              clientFolderPrefs.protocolHandlerEnabled && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    triggerOpenClientFolder(resolvedCommonFolder.protocolUri)
                                  }
                                  title="Open folder on this computer"
                                  className="inline-flex items-center gap-1 rounded-lg border border-stone-800 bg-stone-900 px-2 py-1 text-xs text-stone-300 transition hover:border-stone-700 hover:bg-stone-800 hover:text-stone-100"
                                >
                                  <FolderOpen className="h-3 w-3" />
                                  <span>Open</span>
                                </button>
                              )}
                            <button
                              type="button"
                              onClick={() => setShowSeriesPath(false)}
                              aria-expanded={true}
                              className="inline-flex items-center gap-1 rounded-md border border-stone-800 bg-stone-900/70 px-2 py-1 text-xs font-medium text-stone-400 transition hover:border-stone-700 hover:text-stone-200"
                            >
                              <EyeOff className="h-3 w-3" />
                              <span>Hide</span>
                            </button>
                          </div>
                        );
                      })()
                    )
                  ) : (
                    <div>
                      <button
                        type="button"
                        onClick={() => setShowSeriesPath((prev) => !prev)}
                        aria-expanded={showSeriesPath}
                        className="group inline-flex items-center gap-1.5 rounded-md text-left text-amber-300 transition hover:text-amber-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60"
                      >
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                        <span>Split across {detail.distinctFolders!.length} folders</span>
                        {showSeriesPath ? (
                          <ChevronUp className="h-3.5 w-3.5 shrink-0 text-amber-400/80" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-amber-400/80" />
                        )}
                      </button>
                      {showSeriesPath && (
                        <div className="mt-2 space-y-2.5">
                          {detail.distinctFolders!.map((loc) => {
                            const resolved = resolveClientTarget(
                              {
                                folderId: loc.folderId,
                                folderFullPath: loc.folderFullPath,
                                relativePath: loc.relativePath,
                                pathKind: 'folder',
                              },
                              libraries
                            );
                            const showResolvedClientPath = Boolean(
                              resolved && isCompatibleClientForPath(resolved.clientPath)
                            );
                            const displayPath =
                              showResolvedClientPath && resolved
                                ? resolved.clientPath
                                : loc.relativePath
                                  ? `${loc.folderFullPath}/${loc.relativePath}`
                                  : loc.folderFullPath;
                            const folderBooks = (loc.bookIds ?? [])
                              .map((bookId) => bookById.get(bookId))
                              .filter((b): b is SeriesDetail['books'][number] => Boolean(b));
                            return (
                              <div
                                key={`${loc.folderId ?? 'default'}:${loc.relativePath}`}
                                className="space-y-1"
                              >
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <div className="flex min-w-0 max-w-full items-start gap-1.5 rounded-lg border border-stone-800/90 bg-stone-950/70 px-2 py-1">
                                    {showResolvedClientPath ? (
                                      <Monitor
                                        className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400/90"
                                        aria-hidden="true"
                                      />
                                    ) : (
                                      <FolderOpen
                                        className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400/80"
                                        aria-hidden="true"
                                      />
                                    )}
                                    <code className="min-w-0 break-all font-mono text-xs leading-relaxed text-stone-200">
                                      {displayPath}
                                    </code>
                                  </div>
                                  <span className="text-xs text-stone-500">
                                    ({loc.bookCount} {loc.bookCount === 1 ? 'book' : 'books'})
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => void handleCopySeriesFolder(displayPath)}
                                    title="Copy folder path"
                                    className="inline-flex items-center gap-1 rounded-lg border border-stone-800 bg-stone-900 px-2 py-1 text-xs text-stone-300 transition hover:border-stone-700 hover:bg-stone-800 hover:text-stone-100"
                                  >
                                    {copiedFolderPath === displayPath ? (
                                      <>
                                        <Check className="h-3 w-3 text-emerald-400" />
                                        <span className="text-emerald-300">Copied</span>
                                      </>
                                    ) : (
                                      <>
                                        <Copy className="h-3 w-3" />
                                        <span>Copy</span>
                                      </>
                                    )}
                                  </button>
                                  {showResolvedClientPath &&
                                    resolved &&
                                    clientFolderPrefs.protocolHandlerEnabled && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          triggerOpenClientFolder(resolved.protocolUri)
                                        }
                                        title="Open folder on this computer"
                                        className="inline-flex items-center gap-1 rounded-lg border border-stone-800 bg-stone-900 px-2 py-1 text-xs text-stone-300 transition hover:border-stone-700 hover:bg-stone-800 hover:text-stone-100"
                                      >
                                        <FolderOpen className="h-3 w-3" />
                                        <span>Open</span>
                                      </button>
                                    )}
                                </div>
                                {folderBooks.length > 0 && (
                                  <div className="pl-2 text-xs leading-relaxed text-stone-300">
                                    {folderBooks.map((book, bIdx) => (
                                      <span key={book.id}>
                                        <Link
                                          to={`/books/${book.id}`}
                                          className="text-amber-300/90 transition hover:text-amber-200"
                                        >
                                          {formatSeriesBookRef(book)}
                                        </Link>
                                        {bIdx < folderBooks.length - 1 && (
                                          <span className="text-stone-500">, </span>
                                        )}
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </dd>
              </>
            )}
          </>
        )}
      </dl>

      {(() => {
        const ownedCount = filterCounts.all - filterCounts.missing - filterCounts.upcoming;
        const nonEmptyCategoryCount = [
          ownedCount > 0,
          !detail.ignoreMissingReleased && filterCounts.missing > 0,
          filterCounts.upcoming > 0,
        ].filter(Boolean).length;
        const showFilterBar = nonEmptyCategoryCount >= 2;
        const fallbackAudibleMissingCount =
          detail.audibleMissingBooks == null ? (detail.audibleMissingCount ?? 0) : 0;
        const effectiveStandardMissingCount =
          editionFilter === 'dramatized'
            ? filterCounts.missing
            : (standardMissingCount ?? filterCounts.missing);
        const displayedMissingCount = Math.max(
          effectiveStandardMissingCount,
          fallbackAudibleMissingCount
        );
        const missingBookDetailsUnavailable =
          effectiveStandardMissingCount === 0 && fallbackAudibleMissingCount > 0;
        const effectiveStandardCount = standardItemCount ?? standardBookCount;
        const effectiveDramatizedCount = dramatizedItemCount ?? dramatizedBookCount;
        const hasMixedEditions = effectiveStandardCount > 0 && effectiveDramatizedCount > 0;
        const hasStatusOrFilterPills =
          showFilterBar ||
          hasMixedEditions ||
          detail.ignoreMissingReleased ||
          missingCount > 0 ||
          upcomingCount > 0 ||
          unmonitoredCount > 0 ||
          fallbackAudibleMissingCount > 0;

        if (!hasStatusOrFilterPills) return null;

        const handleFilterClick = (filter: SeriesBookFilter) => {
          onFilterChange(filter !== 'all' && activeFilter === filter ? 'all' : filter);
        };

        const neutralPillClass = (isActive: boolean) =>
          `inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium transition ${
            isActive
              ? 'border-amber-400/60 bg-amber-400/20 text-amber-200 font-semibold'
              : 'border-stone-700/80 bg-stone-900/80 text-stone-300 hover:border-stone-600 hover:text-stone-100'
          }`;

        return (
          <div
            className="flex flex-wrap items-center gap-2"
            role="group"
            aria-label="Filter series books"
          >
            {showFilterBar && (
              <button
                type="button"
                aria-pressed={activeFilter === 'all'}
                onClick={() => handleFilterClick('all')}
                className={neutralPillClass(activeFilter === 'all')}
              >
                <span>All</span>
                <span className="opacity-75">{filterCounts.all}</span>
              </button>
            )}

            {hasMixedEditions && onEditionFilterChange && (
              <div
                className="inline-flex items-center rounded-full border border-stone-700/80 bg-stone-900/80 p-0.5 text-xs"
                role="group"
                aria-label="Filter by edition"
              >
                {(
                  [
                    { id: 'all', label: 'All Editions' },
                    { id: 'standard', label: `Standard (${effectiveStandardCount})` },
                    { id: 'dramatized', label: `Dramatized (${effectiveDramatizedCount})` },
                  ] as const
                ).map((opt) => {
                  const active = editionFilter === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => onEditionFilterChange(opt.id)}
                      className={`rounded-full px-2 py-0.5 font-medium transition ${
                        active
                          ? opt.id === 'dramatized'
                            ? 'bg-violet-500/25 text-violet-200'
                            : 'bg-amber-400/20 text-amber-200'
                          : 'text-stone-400 hover:text-stone-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            )}

            {detail.ignoreMissingReleased ? (
              <span
                title="This series is excluded from missing released books lists and filters"
                className="inline-flex items-center gap-1 rounded-full border border-stone-700/80 bg-stone-800/80 px-2.5 py-0.5 text-xs font-medium text-stone-400"
              >
                <EyeOff className="h-3 w-3 shrink-0" />
                <span>Ignoring missing</span>
              </span>
            ) : (
              displayedMissingCount > 0 &&
              (showFilterBar && !missingBookDetailsUnavailable ? (
                <button
                  type="button"
                  aria-pressed={activeFilter === 'missing'}
                  onClick={() => handleFilterClick('missing')}
                  title={
                    audibleChecked
                      ? `${displayedMissingCount} missing ${displayedMissingCount === 1 ? 'book' : 'books'} (including Audible lookup)`
                      : `${displayedMissingCount} missing ${displayedMissingCount === 1 ? 'book' : 'books'} detected from sequence gaps`
                  }
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold transition ${
                    activeFilter === 'missing'
                      ? 'border-amber-400 bg-amber-500/30 text-amber-100 ring-1 ring-amber-400/50'
                      : 'border-amber-500/40 bg-amber-500/15 text-amber-300 hover:border-amber-400/60 hover:bg-amber-500/25'
                  }`}
                >
                  <AlertTriangle className="h-3 w-3 shrink-0" />
                  <span>Missing</span>
                  <span className="opacity-80">{displayedMissingCount}</span>
                </button>
              ) : (
                <span
                  title={
                    missingBookDetailsUnavailable
                      ? `${displayedMissingCount} missing ${displayedMissingCount === 1 ? 'book' : 'books'} (re-check Audible to load book details)`
                      : audibleChecked
                        ? `${displayedMissingCount} missing ${displayedMissingCount === 1 ? 'book' : 'books'} (including Audible lookup)`
                        : `${displayedMissingCount} missing ${displayedMissingCount === 1 ? 'book' : 'books'} detected from sequence gaps`
                  }
                  className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-xs font-semibold text-amber-300"
                >
                  <AlertTriangle className="h-3 w-3 shrink-0" />
                  <span>{displayedMissingCount} missing</span>
                </span>
              ))
            )}

            {filterCounts.upcoming > 0 &&
              (showFilterBar ? (
                <button
                  type="button"
                  aria-pressed={activeFilter === 'upcoming'}
                  onClick={() => handleFilterClick('upcoming')}
                  title={`${filterCounts.upcoming} upcoming ${filterCounts.upcoming === 1 ? 'release' : 'releases'} on Audible`}
                  className={`inline-flex items-center gap-1 rounded-full theme-accent-2-pill px-2.5 py-0.5 text-xs font-semibold transition ${
                    activeFilter === 'upcoming'
                      ? 'ring-1 ring-current brightness-110'
                      : 'opacity-90 hover:opacity-100'
                  }`}
                >
                  <CalendarClock className="h-3 w-3 shrink-0" />
                  <span>Upcoming</span>
                  <span className="opacity-80">{filterCounts.upcoming}</span>
                </button>
              ) : (
                <span
                  title={`${filterCounts.upcoming} upcoming ${filterCounts.upcoming === 1 ? 'release' : 'releases'} on Audible`}
                  className="inline-flex items-center gap-1 rounded-full theme-accent-2-pill px-2.5 py-0.5 text-xs font-semibold"
                >
                  <CalendarClock className="h-3 w-3 shrink-0" />
                  <span>{filterCounts.upcoming} upcoming</span>
                </span>
              ))}

            {unmonitoredCount > 0 && (
              <button
                type="button"
                onClick={onToggleShowUnmonitored}
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium transition ${
                  showUnmonitored
                    ? 'border-stone-500 bg-stone-800 text-stone-100'
                    : 'border-stone-700/80 bg-stone-900/80 text-stone-400 hover:border-stone-600 hover:text-stone-200'
                }`}
              >
                <EyeOff className="h-3 w-3 shrink-0" />
                <span>
                  {showUnmonitored ? 'Hide' : 'Show'} unmonitored ({unmonitoredCount})
                </span>
              </button>
            )}
          </div>
        );
      })()}

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
          {error}
        </div>
      )}

      {audibleCheckError && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
          <span>{audibleCheckError}</span>
          <button
            type="button"
            onClick={onDismissAudibleCheckError}
            aria-label="Dismiss Audible lookup error"
            className="rounded p-0.5 text-amber-300/80 hover:text-amber-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {isAdmin && editing && (
        <form
          onSubmit={onSave}
          className="space-y-3 rounded-2xl border border-stone-800 bg-stone-900/60 p-4"
        >
          <div>
            <label htmlFor="series-edit-name" className="mb-1 block text-xs text-stone-400">
              Series Name
            </label>
            <ClearableInput
              id="series-edit-name"
              name="seriesName"
              type="text"
              required
              value={name}
              onChange={(e) => onNameChange(e.target.value)}
              onClear={() => onNameChange('')}
              clearLabel="Clear series name"
              className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 outline-none focus:border-amber-500"
            />
          </div>
          {(detail.tracked || detail.bookCount === 0) && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="series-edit-author-hint"
                  className="mb-1 block text-xs text-stone-400"
                >
                  Author
                </label>
                <ClearableInput
                  id="series-edit-author-hint"
                  name="trackedAuthorHint"
                  type="text"
                  value={trackedAuthorHint}
                  onChange={(e) => onTrackedAuthorHintChange(e.target.value)}
                  onClear={() => onTrackedAuthorHintChange('')}
                  clearLabel="Clear author hint"
                  placeholder="Optional primary author name"
                  className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 outline-none focus:border-amber-500"
                />
              </div>
              {libraries.length > 1 && (
                <div>
                  <label
                    htmlFor="series-edit-tracked-library"
                    className="mb-1 block text-xs text-stone-400"
                  >
                    Library
                  </label>
                  <Select
                    id="series-edit-tracked-library"
                    ariaLabel="Library"
                    size="md"
                    placeholder="Select library..."
                    options={libraries.map((lib) => ({ value: lib.id, label: lib.name }))}
                    value={trackedLibraryId}
                    onChange={onTrackedLibraryIdChange}
                    className="w-full"
                    triggerClassName="w-full justify-between"
                  />
                </div>
              )}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onToggleEdit}
              disabled={saving}
              className="rounded-lg border border-stone-700 bg-stone-900 px-3.5 py-2 text-xs font-medium text-stone-300 hover:bg-stone-800 disabled:opacity-60"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={
                saving ||
                !name.trim() ||
                (name.trim() === detail.name.trim() &&
                  (!(detail.tracked || detail.bookCount === 0) ||
                    (trackedAuthorHint.trim() === (detail.trackedAuthorHint ?? '').trim() &&
                      (libraries.length <= 1 ||
                        trackedLibraryId === (detail.trackedLibraryId ?? '')))))
              }
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              Save Series
            </button>
          </div>
        </form>
      )}
    </>
  );
}
