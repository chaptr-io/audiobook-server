import {
  AlertTriangle,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  FolderOpen,
  History,
  Loader2,
  Monitor,
  RefreshCw,
} from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api';
import { useTranslation } from 'react-i18next';
import {
  copyTextToClipboard,
  isCompatibleClientForPath,
  type ResolvedClientTarget,
  triggerOpenClientFolder,
} from '../../lib/client-paths';
import {
  AUDIBLE_REGION_TLD,
  buildAudibleAsinUrl,
  buildBookMatchedProviderLink,
} from '../../lib/external-links';
import {
  formatBytes,
  formatDurationLong,
  formatPublishedDate,
  splitFilePath,
} from '../../lib/format';
import { LibraryIcon } from '../../lib/library-icons';
import { libraryPaths } from '../../lib/library-routes';
import {
  formatMatchDateTime,
  formatMatchMethodLabel,
  formatMatchSourceLabel,
} from '../../lib/match-sources';
import { formatAudioCodecLabel } from '../../lib/series-metadata';
import { getBookOverallPositionSec } from '../../lib/progress';
import type {
  AudibleRegion,
  BookDetail,
  HardcoverBookMapping,
  LibrarySummary,
  Progress,
} from '../../types/api';
import { HardcoverBookRow } from '../books/HardcoverBookRow';
import { AdminStatusTerm } from '../shared/AdminStatusTerm';
import { ExpandableMetadataLinks } from '../shared/ExpandableMetadataLinks';
import { RatingBadge } from '../shared/RatingBadge';
import { DateInput } from '../ui/DateInput';

const LazyBookReviewsModal = lazy(() =>
  import('./BookReviewsModal').then((m) => ({ default: m.BookReviewsModal }))
);

function toLocalDateInputValue(iso: string | null | undefined): string {
  const dt = iso ? new Date(iso) : new Date();
  if (Number.isNaN(dt.getTime())) return '';
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

interface BookMetadataGridProps {
  displayBook: BookDetail;
  detail: BookDetail | null;
  hasFullDetail: boolean;
  isAdmin: boolean;
  userId?: string | null;
  isFinished: boolean;
  progressPct: number;
  assignedLibrary: LibrarySummary | null;
  paths: ReturnType<typeof libraryPaths>;
  audibleRegion: AudibleRegion;
  resolvedClientTarget: ResolvedClientTarget | null;
  protocolHandlerEnabled: boolean;
  onOpenPathHistory: () => void;
  onOpenClientFolderSetup?: () => void;
  onCheckFileMetadata?: () => Promise<void> | void;
  onFinishedDateSaved: (progress: Progress) => void;
  onHardcoverMappingChanged?: (mapping: HardcoverBookMapping | null) => void;
}

export function BookMetadataGrid({
  displayBook,
  detail,
  hasFullDetail,
  isAdmin,
  userId,
  isFinished,
  progressPct,
  assignedLibrary,
  paths,
  audibleRegion,
  resolvedClientTarget,
  protocolHandlerEnabled,
  onOpenPathHistory,
  onOpenClientFolderSetup,
  onCheckFileMetadata,
  onFinishedDateSaved,
  onHardcoverMappingChanged,
}: BookMetadataGridProps) {
  const { t } = useTranslation('book');
  const [showFilePath, setShowFilePath] = useState(false);
  const [revealedStatusDates, setRevealedStatusDates] = useState<{
    matched: boolean;
    organized: boolean;
    loudness: boolean;
  }>({ matched: false, organized: false, loudness: false });
  const [copiedServerPath, setCopiedServerPath] = useState(false);
  const copyFilePathTimeoutRef = useRef<number | null>(null);

  const [editingFinishedDate, setEditingFinishedDate] = useState(false);
  const [finishedDateInput, setFinishedDateInput] = useState('');
  const [savingFinishedDate, setSavingFinishedDate] = useState(false);
  const [reviewsModalOpen, setReviewsModalOpen] = useState(false);
  const [checkingFileMetadata, setCheckingFileMetadata] = useState(false);
  const [fileMetadataCheckError, setFileMetadataCheckError] = useState<string | null>(null);

  useEffect(() => {
    setCheckingFileMetadata(false);
    setFileMetadataCheckError(null);
  }, [displayBook.id]);

  const handleCheckFileMetadata = useCallback(async () => {
    if (!onCheckFileMetadata || checkingFileMetadata) return;
    setCheckingFileMetadata(true);
    setFileMetadataCheckError(null);
    try {
      await onCheckFileMetadata();
    } catch (err) {
      setFileMetadataCheckError(
        err instanceof Error ? err.message : 'Failed to check file metadata'
      );
    } finally {
      setCheckingFileMetadata(false);
    }
  }, [onCheckFileMetadata, checkingFileMetadata]);

  const toggleStatusDate = useCallback((field: 'matched' | 'organized' | 'loudness') => {
    setRevealedStatusDates((prev) => ({ ...prev, [field]: !prev[field] }));
  }, []);

  useEffect(() => {
    setShowFilePath(false);
    setRevealedStatusDates({ matched: false, organized: false, loudness: false });
    setCopiedServerPath(false);
    setEditingFinishedDate(false);
    setReviewsModalOpen(false);
    if (copyFilePathTimeoutRef.current !== null) {
      window.clearTimeout(copyFilePathTimeoutRef.current);
      copyFilePathTimeoutRef.current = null;
    }
  }, [displayBook.id]);

  useEffect(() => {
    if (!isFinished) {
      setEditingFinishedDate(false);
    }
  }, [isFinished]);

  useEffect(() => {
    return () => {
      if (copyFilePathTimeoutRef.current !== null) {
        window.clearTimeout(copyFilePathTimeoutRef.current);
      }
    };
  }, []);

  const handleCopyServerPath = async (text: string | null) => {
    if (!text) return;
    const copied = await copyTextToClipboard(text);
    if (copied) {
      setCopiedServerPath(true);
      if (copyFilePathTimeoutRef.current !== null) {
        window.clearTimeout(copyFilePathTimeoutRef.current);
      }
      copyFilePathTimeoutRef.current = window.setTimeout(() => {
        setCopiedServerPath(false);
        copyFilePathTimeoutRef.current = null;
      }, 1500);
    }
  };

  const handleSaveFinishedDate = async () => {
    if (!detail || !finishedDateInput) return;
    const match = finishedDateInput.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return;
    const localMidday = new Date(
      Number(match[1]),
      Number(match[2]) - 1,
      Number(match[3]),
      12,
      0,
      0
    );
    const lastTrack = detail.tracks[detail.tracks.length - 1];
    setSavingFinishedDate(true);
    try {
      const res = await api.putProgress(detail.id, {
        trackId: detail.progress?.trackId ?? lastTrack?.id ?? null,
        positionSec: detail.progress?.positionSec ?? lastTrack?.durationSec ?? 0,
        isFinished: true,
        finishedAt: localMidday.toISOString(),
        updatedAt: new Date().toISOString(),
      });
      setEditingFinishedDate(false);
      onFinishedDateSaved(res.progress);
    } catch {
      // ignore
    } finally {
      setSavingFinishedDate(false);
    }
  };

  const hasAudio = detail ? detail.tracks.length > 0 : displayBook.hasAudio !== false;
  const totalSizeBytes = detail
    ? detail.tracks.reduce((sum, t) => sum + (t.sizeBytes ?? 0), 0) +
      (detail.ebooks ?? []).reduce((sum, e) => sum + (e.sizeBytes ?? 0), 0)
    : displayBook.sizeBytes;
  const audioCodecLabel = (() => {
    if (!detail) return null;
    const activeVersion =
      (detail.activeVersionId
        ? detail.versions?.find((v) => v.id === detail.activeVersionId)
        : undefined) ?? detail.versions?.find((v) => v.isPrimary);
    const versionCodec = activeVersion?.codec?.trim();
    if (versionCodec) return formatAudioCodecLabel(versionCodec);

    const trackCodecs = new Set<string>();
    for (const track of detail.tracks) {
      const normalized = track.codec?.trim().toLowerCase();
      if (normalized) trackCodecs.add(normalized);
    }
    if (trackCodecs.size === 0) return null;
    return Array.from(trackCodecs)
      .map((codec) => formatAudioCodecLabel(codec))
      .join(', ');
  })();
  const publishedDisplay = formatPublishedDate(
    displayBook.publishedDate,
    displayBook.publishedYear
  );
  const matchedDateLabel = formatMatchDateTime(displayBook.matchedAt);
  const organizedDateLabel = formatMatchDateTime(displayBook.organizedAt);
  const loudnessDateLabel = formatMatchDateTime(displayBook.loudness?.analyzedAt);
  const audibleAsinUrl = displayBook.asin
    ? buildAudibleAsinUrl(displayBook.asin, audibleRegion)
    : null;
  const matchedProviderLink = buildBookMatchedProviderLink(displayBook, audibleRegion);
  const primaryFilePath = detail ? (detail.tracks[0]?.fullPath ?? detail.fullPath ?? null) : null;
  const extraTrackCount = detail && detail.tracks.length > 1 ? detail.tracks.length - 1 : 0;
  const splitPath = primaryFilePath ? splitFilePath(primaryFilePath) : null;
  const splitClientPath = resolvedClientTarget
    ? splitFilePath(resolvedClientTarget.clientPath)
    : null;
  const showClientPath = Boolean(
    resolvedClientTarget &&
    splitClientPath &&
    isCompatibleClientForPath(resolvedClientTarget.clientPath)
  );

  return (
    <dl className="order-3 grid min-w-0 grid-cols-[8rem_1fr] items-baseline gap-x-4 gap-y-1.5 text-sm sm:grid-cols-[9rem_1fr] md:order-none md:col-start-2 md:row-start-2 md:mt-5 md:self-start">
      {displayBook.title && (
        <>
          <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">Title</dt>
          <dd className="min-w-0 text-stone-200">{displayBook.title}</dd>
        </>
      )}

      {displayBook.subtitle && (
        <>
          <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">Subtitle</dt>
          <dd className="min-w-0 text-stone-200">{displayBook.subtitle}</dd>
        </>
      )}

      {(displayBook.authors.length > 0 || displayBook.author) && (
        <>
          <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
            {displayBook.authors.length > 1 ? 'Authors' : 'Author'}
          </dt>
          <dd className="min-w-0 text-stone-200">
            {displayBook.authors.length > 0 ? (
              <ExpandableMetadataLinks
                items={displayBook.authors.map((a) => ({
                  key: a.id,
                  label: a.name,
                  href: paths.authorDetail(a.id),
                }))}
                singularLabel="author"
                pluralLabel="authors"
                initialVisibleCount={1}
                resetKey={displayBook.id}
              />
            ) : (
              displayBook.author
            )}
          </dd>
        </>
      )}

      {(displayBook.narrators.length > 0 || displayBook.narrator) && (
        <>
          <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
            {displayBook.narrators.length > 1 ? 'Narrators' : 'Narrator'}
          </dt>
          <dd className="min-w-0 text-stone-200">
            {displayBook.narrators.length > 0 ? (
              <ExpandableMetadataLinks
                items={displayBook.narrators.map((n) => ({
                  key: n.id,
                  label: n.name,
                  href: paths.narratorDetail(n.id),
                }))}
                singularLabel="narrator"
                pluralLabel="narrators"
                initialVisibleCount={1}
                resetKey={displayBook.id}
              />
            ) : (
              displayBook.narrator
            )}
          </dd>
        </>
      )}

      {(displayBook.seriesList.length > 0 || displayBook.series) && (
        <>
          <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
            {t('sections.series')}
          </dt>
          <dd className="min-w-0 text-stone-200">
            {displayBook.seriesList.length > 0
              ? displayBook.seriesList.map((s, idx) => (
                  <span key={s.id}>
                    <Link
                      to={paths.seriesDetail(s.id)}
                      className="text-amber-300/90 transition hover:text-amber-200"
                    >
                      {s.name}
                      {s.sequence ? ` #${s.sequence}` : ''}
                    </Link>
                    {idx < displayBook.seriesList.length - 1 && (
                      <span className="text-stone-500">, </span>
                    )}
                  </span>
                ))
              : `${displayBook.series}${displayBook.seriesIndex ? ` #${displayBook.seriesIndex}` : ''}`}
          </dd>
        </>
      )}

      {publishedDisplay && (
        <>
          <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
            {displayBook.publishedDate ? 'Published' : 'Publish Year'}
          </dt>
          <dd className="min-w-0 text-stone-200">{publishedDisplay}</dd>
        </>
      )}

      {displayBook.publisher && (
        <>
          <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
            {t('fields.publisher')}
          </dt>
          <dd className="min-w-0 text-stone-200">{displayBook.publisher}</dd>
        </>
      )}

      {displayBook.rating != null && displayBook.rating > 0 && (
        <>
          <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">Rating</dt>
          <dd className="min-w-0 text-stone-200">
            {displayBook.asin || displayBook.ratingSource === 'hardcover' ? (
              <button
                type="button"
                onClick={() => setReviewsModalOpen(true)}
                title="View customer reviews"
                className="inline-flex items-center gap-1 rounded-lg px-1.5 py-0.5 -mx-1.5 -my-0.5 transition hover:bg-stone-800/80 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
              >
                <RatingBadge
                  rating={displayBook.rating}
                  ratingCount={displayBook.ratingCount}
                  ratingSource={displayBook.ratingSource}
                  showSource
                />
              </button>
            ) : (
              <RatingBadge
                rating={displayBook.rating}
                ratingCount={displayBook.ratingCount}
                ratingSource={displayBook.ratingSource}
                showSource
              />
            )}
            {reviewsModalOpen && (displayBook.asin || displayBook.ratingSource === 'hardcover') && (
              <Suspense fallback={null}>
                <LazyBookReviewsModal
                  isOpen={reviewsModalOpen}
                  bookId={displayBook.id}
                  bookTitle={displayBook.title}
                  seriesName={displayBook.seriesList[0]?.name ?? displayBook.series}
                  seriesIndex={displayBook.seriesList[0]?.sequence ?? displayBook.seriesIndex}
                  region={audibleRegion}
                  onClose={() => setReviewsModalOpen(false)}
                />
              </Suspense>
            )}
          </dd>
        </>
      )}

      {displayBook.genres.length > 0 && (
        <>
          <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">Genres</dt>
          <dd className="min-w-0 text-stone-200">
            <ExpandableMetadataLinks
              items={displayBook.genres}
              singularLabel="genre"
              pluralLabel="genres"
              getHref={(genre) => `${paths.books}?genre=${encodeURIComponent(genre)}`}
              resetKey={displayBook.id}
            />
          </dd>
        </>
      )}

      {displayBook.tags.length > 0 && (
        <>
          <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">Tags</dt>
          <dd className="min-w-0 text-stone-200">
            <ExpandableMetadataLinks
              items={displayBook.tags}
              singularLabel="tag"
              pluralLabel="tags"
              getHref={(tag) => `${paths.books}?tag=${encodeURIComponent(tag)}`}
              resetKey={displayBook.id}
            />
          </dd>
        </>
      )}

      {displayBook.language && (
        <>
          <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
            {t('fields.language')}
          </dt>
          <dd className="min-w-0 text-stone-200">{displayBook.language}</dd>
        </>
      )}

      {displayBook.asin && (
        <>
          <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">ASIN</dt>
          <dd className="min-w-0 text-stone-200">
            {audibleAsinUrl ? (
              <a
                href={audibleAsinUrl}
                target="_blank"
                rel="noopener noreferrer"
                title={`Open on audible.${AUDIBLE_REGION_TLD[audibleRegion]} in a new tab`}
                className="group/asin inline-flex items-center gap-1.5 text-amber-300/90 transition hover:text-amber-200"
              >
                <span>{displayBook.asin}</span>
                <ExternalLink
                  aria-hidden="true"
                  className="h-3 w-3 text-amber-400/70 transition group-hover/asin:text-amber-200"
                />
              </a>
            ) : (
              displayBook.asin
            )}
          </dd>
        </>
      )}

      {displayBook.isbn && (
        <>
          <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">ISBN</dt>
          <dd className="min-w-0 text-stone-200">{displayBook.isbn}</dd>
        </>
      )}

      <HardcoverBookRow
        bookId={displayBook.id}
        bookTitle={displayBook.title}
        bookAuthor={displayBook.author ?? null}
        userId={userId}
        isFinished={isFinished}
        overallPositionSec={getBookOverallPositionSec(detail ?? displayBook)}
        durationSec={displayBook.durationSec}
        initialStatus={detail?.hardcover ?? displayBook.hardcover ?? null}
        loadingDetail={!hasFullDetail}
        onMappingChanged={onHardcoverMappingChanged}
      />

      {displayBook.explicit && (
        <>
          <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">Explicit</dt>
          <dd className="min-w-0 text-stone-200">Yes</dd>
        </>
      )}

      {displayBook.abridged && (
        <>
          <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">Abridged</dt>
          <dd className="min-w-0 text-stone-200">Yes</dd>
        </>
      )}

      {displayBook.dramatized && (
        <>
          <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
            Dramatized
          </dt>
          <dd className="min-w-0 text-stone-200">Yes</dd>
        </>
      )}

      {hasAudio && (
        <>
          <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
            {t('fields.duration')}
          </dt>
          <dd className="min-w-0 text-stone-200">
            <span>{formatDurationLong(displayBook.durationSec)}</span>
            {progressPct > 0 && (
              <span
                className={`ml-2.5 text-xs font-medium ${
                  isFinished ? 'theme-accent-2-text' : 'text-amber-300'
                }`}
              >
                • {isFinished ? 'Completed' : `${progressPct}% listened`}
              </span>
            )}
          </dd>
        </>
      )}

      {totalSizeBytes > 0 && (
        <>
          <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
            {t('fields.size')}
          </dt>
          <dd className="min-w-0 text-stone-200">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span>{formatBytes(totalSizeBytes)}</span>
              {audioCodecLabel && (
                <>
                  <span className="text-stone-500" aria-hidden="true">
                    •
                  </span>
                  <span className="text-stone-400">{audioCodecLabel}</span>
                </>
              )}
            </div>
          </dd>
        </>
      )}

      {assignedLibrary && (
        <>
          <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">Library</dt>
          <dd className="min-w-0 text-stone-200">
            <Link
              to={libraryPaths(assignedLibrary.id).books}
              className="inline-flex items-center gap-1.5 text-amber-300/90 transition hover:text-amber-200"
            >
              <LibraryIcon
                name={assignedLibrary.icon}
                className="h-3.5 w-3.5 shrink-0 text-amber-400/80"
              />
              <span>{assignedLibrary.name}</span>
            </Link>
          </dd>
        </>
      )}

      {isAdmin && (
        <>
          <AdminStatusTerm scope="book" status="matched" />
          <dd className="min-w-0 text-stone-200">
            {displayBook.isMatched ? (
              matchedProviderLink ? (
                <div className="inline-flex flex-wrap items-center gap-1.5">
                  <a
                    href={matchedProviderLink.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={`${matchedProviderLink.title} in a new tab`}
                    className="theme-accent-2-text group inline-flex items-center gap-1.5 rounded-md transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    <span className="underline decoration-current/40 underline-offset-2 group-hover:decoration-current">
                      {formatMatchSourceLabel(displayBook.matchedSource)}
                    </span>
                    <ExternalLink
                      aria-hidden="true"
                      className="h-3 w-3 shrink-0 opacity-70 transition group-hover:opacity-100"
                    />
                  </a>
                  {formatMatchMethodLabel(displayBook.matchedMethod) && (
                    <span className="text-xs text-stone-400">
                      ({formatMatchMethodLabel(displayBook.matchedMethod)})
                    </span>
                  )}
                  {matchedDateLabel && (
                    <button
                      type="button"
                      onClick={() => toggleStatusDate('matched')}
                      aria-expanded={revealedStatusDates.matched}
                      aria-label={
                        revealedStatusDates.matched ? 'Hide match date' : 'Show match date'
                      }
                      title={
                        displayBook.matchedAt
                          ? `${revealedStatusDates.matched ? 'Hide' : 'Show'} match date • ${new Date(displayBook.matchedAt).toLocaleString()}`
                          : undefined
                      }
                      className="inline-flex items-center gap-1 rounded-md text-xs text-stone-400 transition hover:text-stone-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60"
                    >
                      {revealedStatusDates.matched ? (
                        <span>• {matchedDateLabel}</span>
                      ) : (
                        <Clock aria-hidden="true" className="h-3 w-3 shrink-0 text-stone-500" />
                      )}
                    </button>
                  )}
                </div>
              ) : matchedDateLabel ? (
                <button
                  type="button"
                  onClick={() => toggleStatusDate('matched')}
                  aria-expanded={revealedStatusDates.matched}
                  title={
                    displayBook.matchedAt
                      ? `${revealedStatusDates.matched ? 'Hide' : 'Show'} match date • ${new Date(displayBook.matchedAt).toLocaleString()}`
                      : undefined
                  }
                  className="theme-accent-2-text group inline-flex flex-wrap items-center gap-1.5 rounded-md text-left transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60"
                >
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span>{formatMatchSourceLabel(displayBook.matchedSource)}</span>
                  {formatMatchMethodLabel(displayBook.matchedMethod) && (
                    <span className="text-xs text-stone-400">
                      ({formatMatchMethodLabel(displayBook.matchedMethod)})
                    </span>
                  )}
                  {revealedStatusDates.matched ? (
                    <span className="text-xs text-stone-400">• {matchedDateLabel}</span>
                  ) : (
                    <Clock
                      aria-hidden="true"
                      className="h-3 w-3 shrink-0 text-stone-500 transition group-hover:text-stone-300"
                    />
                  )}
                </button>
              ) : (
                <span className="theme-accent-2-text inline-flex flex-wrap items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span>{formatMatchSourceLabel(displayBook.matchedSource)}</span>
                  {formatMatchMethodLabel(displayBook.matchedMethod) && (
                    <span className="text-xs text-stone-400">
                      ({formatMatchMethodLabel(displayBook.matchedMethod)})
                    </span>
                  )}
                </span>
              )
            ) : (
              <span className="text-stone-500">Not matched</span>
            )}
          </dd>

          <AdminStatusTerm scope="book" status="organized" />
          <dd className="min-w-0 text-stone-200">
            <div className="inline-flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={onOpenPathHistory}
                title={
                  displayBook.organizedAt
                    ? `View path & filename history • ${new Date(displayBook.organizedAt).toLocaleString()}`
                    : 'View path & filename history'
                }
                className="group inline-flex flex-wrap items-center gap-1.5 rounded-md text-left transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60"
              >
                {displayBook.isOrganized === true ? (
                  <>
                    <CheckCircle2 className="theme-accent-2-text h-3.5 w-3.5 shrink-0" />
                    <span className="theme-accent-2-text transition group-hover:opacity-90">
                      Organized
                    </span>
                  </>
                ) : displayBook.isOrganized === false ? (
                  <>
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                    <span className="text-amber-300 transition group-hover:text-amber-200">
                      Needs organization
                    </span>
                  </>
                ) : !hasFullDetail ? (
                  <span
                    aria-hidden="true"
                    className="inline-block h-4 w-24 animate-pulse rounded bg-stone-800/70"
                  />
                ) : (
                  <span className="text-stone-400 transition group-hover:text-stone-300">
                    Not configured
                  </span>
                )}
                <History className="h-3 w-3 shrink-0 text-stone-500 transition group-hover:text-stone-300" />
              </button>
              {typeof displayBook.isOrganized === 'boolean' && organizedDateLabel && (
                <button
                  type="button"
                  onClick={() => toggleStatusDate('organized')}
                  aria-expanded={revealedStatusDates.organized}
                  aria-label={
                    revealedStatusDates.organized ? 'Hide organized date' : 'Show organized date'
                  }
                  title={
                    displayBook.organizedAt
                      ? `${revealedStatusDates.organized ? 'Hide' : 'Show'} organized date • ${new Date(displayBook.organizedAt).toLocaleString()}`
                      : undefined
                  }
                  className="inline-flex items-center gap-1 rounded-md text-xs text-stone-400 transition hover:text-stone-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60"
                >
                  {revealedStatusDates.organized ? (
                    <span>• {organizedDateLabel}</span>
                  ) : (
                    <Clock aria-hidden="true" className="h-3 w-3 shrink-0 text-stone-500" />
                  )}
                </button>
              )}
            </div>
          </dd>

          {hasAudio && (
            <>
              <AdminStatusTerm scope="book" status="loudness" />
              <dd className="min-w-0 text-stone-200">
                {displayBook.loudness ? (
                  loudnessDateLabel ? (
                    <button
                      type="button"
                      onClick={() => toggleStatusDate('loudness')}
                      aria-expanded={revealedStatusDates.loudness}
                      title={[
                        `True peak: ${displayBook.loudness.truePeakDb.toFixed(1)} dBTP`,
                        displayBook.loudness.analyzedAt
                          ? `${revealedStatusDates.loudness ? 'Hide' : 'Show'} analyzed date • ${new Date(displayBook.loudness.analyzedAt).toLocaleString()}`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(' • ')}
                      className="theme-accent-2-text group inline-flex flex-wrap items-center gap-1.5 rounded-md text-left transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                      <span>Analyzed</span>
                      <span className="text-xs text-stone-400">
                        ({displayBook.loudness.integratedLufs.toFixed(1)} LUFS)
                      </span>
                      {revealedStatusDates.loudness ? (
                        <span className="text-xs text-stone-400">• {loudnessDateLabel}</span>
                      ) : (
                        <Clock
                          aria-hidden="true"
                          className="h-3 w-3 shrink-0 text-stone-500 transition group-hover:text-stone-300"
                        />
                      )}
                    </button>
                  ) : (
                    <span
                      title={`True peak: ${displayBook.loudness.truePeakDb.toFixed(1)} dBTP`}
                      className="theme-accent-2-text inline-flex flex-wrap items-center gap-1.5"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                      <span>Analyzed</span>
                      <span className="text-xs text-stone-400">
                        ({displayBook.loudness.integratedLufs.toFixed(1)} LUFS)
                      </span>
                    </span>
                  )
                ) : (
                  <span className="text-stone-400">Not analyzed</span>
                )}
              </dd>

              <AdminStatusTerm scope="book" status="fileMetadata" />
              <dd className="min-w-0 text-stone-200">
                {displayBook.fileMetadataSynced === true ? (
                  <span className="theme-accent-2-text inline-flex items-center gap-1.5">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    <span>Synced</span>
                  </span>
                ) : displayBook.fileMetadataSynced === false ? (
                  <span className="inline-flex flex-wrap items-center gap-1.5 text-amber-300">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                    <span>Out of sync</span>
                    {typeof displayBook.fileMetadataDiffCount === 'number' &&
                      displayBook.fileMetadataDiffCount > 0 && (
                        <span className="text-xs text-stone-400">
                          ({displayBook.fileMetadataDiffCount}{' '}
                          {displayBook.fileMetadataDiffCount === 1 ? 'field' : 'fields'})
                        </span>
                      )}
                  </span>
                ) : onCheckFileMetadata ? (
                  <div className="inline-flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={checkingFileMetadata}
                      onClick={() => void handleCheckFileMetadata()}
                      title="Check embedded audio file metadata against database"
                      className="inline-flex items-center gap-1.5 rounded-md border border-stone-800 bg-stone-900/70 px-2.5 py-0.5 text-xs font-medium text-stone-300 transition hover:border-amber-500/40 hover:bg-stone-800 hover:text-amber-200 disabled:opacity-60"
                    >
                      {checkingFileMetadata ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5 text-stone-400" />
                      )}
                      <span>{checkingFileMetadata ? 'Checking…' : 'Not checked'}</span>
                    </button>
                    {fileMetadataCheckError && (
                      <span className="text-xs text-red-400">{fileMetadataCheckError}</span>
                    )}
                  </div>
                ) : (
                  <span className="text-stone-500">Not checked</span>
                )}
              </dd>
            </>
          )}
        </>
      )}

      {isFinished && (
        <>
          <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">Finished</dt>
          <dd className="min-w-0 text-stone-200">
            {editingFinishedDate ? (
              <div className="flex flex-wrap items-center gap-2">
                <DateInput
                  id="book-finished-date"
                  name="finishedDate"
                  iconSize="sm"
                  value={finishedDateInput}
                  onChange={(e) => setFinishedDateInput(e.target.value)}
                  className="min-h-[26px] rounded-lg border border-stone-700 bg-stone-900 py-1 pl-2.5 text-xs text-stone-100 focus:border-amber-500 focus:outline-none"
                />
                <button
                  type="button"
                  disabled={
                    savingFinishedDate ||
                    !finishedDateInput ||
                    finishedDateInput ===
                      (displayBook.progress?.finishedAt
                        ? toLocalDateInputValue(displayBook.progress.finishedAt)
                        : '')
                  }
                  onClick={() => void handleSaveFinishedDate()}
                  className="rounded-lg bg-amber-500 px-2.5 py-1 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {savingFinishedDate ? 'Saving...' : 'Save'}
                </button>
                <button
                  type="button"
                  onClick={() => setEditingFinishedDate(false)}
                  className="rounded-lg border border-stone-800 px-2 py-1 text-xs text-stone-400 transition hover:bg-stone-800 hover:text-stone-200"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <span className="theme-accent-2-text inline-flex items-center gap-1.5">
                  <Calendar className="h-3.5 w-3.5" />
                  {displayBook.progress?.finishedAt
                    ? new Date(displayBook.progress.finishedAt).toLocaleDateString(undefined, {
                        year: 'numeric',
                        month: 'short',
                        day: 'numeric',
                      })
                    : 'Date not set'}
                </span>
                <button
                  type="button"
                  disabled={!hasFullDetail}
                  onClick={() => {
                    setFinishedDateInput(toLocalDateInputValue(displayBook.progress?.finishedAt));
                    setEditingFinishedDate(true);
                  }}
                  className="rounded-md border border-stone-800 bg-stone-900/70 px-2 py-0.5 text-[11px] font-medium text-stone-400 transition hover:border-stone-700 hover:text-stone-200 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Edit date
                </button>
              </div>
            )}
          </dd>
        </>
      )}

      {isAdmin &&
        ((primaryFilePath && splitPath) || (!hasFullDetail && !displayBook.missingAt)) && (
          <>
            <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
              File Path
            </dt>
            <dd className="min-w-0 text-stone-200">
              {showFilePath && primaryFilePath && splitPath ? (
                <div className="space-y-1.5">
                  {showClientPath && splitClientPath ? (
                    <div className="flex items-start gap-2 rounded-lg border border-amber-500/25 bg-stone-950/75 px-2.5 py-1.5">
                      <Monitor
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400/90"
                        aria-hidden="true"
                      />
                      <code className="min-w-0 flex-1 break-all font-mono text-xs leading-relaxed">
                        <span className="text-stone-400">{splitClientPath.dir}</span>
                        <span className="font-semibold text-stone-100">{splitClientPath.file}</span>
                      </code>
                      {extraTrackCount > 0 && (
                        <span className="mt-0.5 shrink-0 rounded bg-stone-800 px-1.5 py-0.5 text-[10px] font-medium text-stone-300">
                          +{extraTrackCount} more {extraTrackCount === 1 ? 'file' : 'files'}
                        </span>
                      )}
                    </div>
                  ) : (
                    <div className="flex items-start gap-2 rounded-lg border border-stone-800/90 bg-stone-950/70 px-2.5 py-1.5">
                      <FolderOpen
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400/80"
                        aria-hidden="true"
                      />
                      <code className="min-w-0 flex-1 break-all font-mono text-xs leading-relaxed">
                        <span className="text-stone-400">{splitPath.dir}</span>
                        <span className="font-semibold text-stone-100">{splitPath.file}</span>
                      </code>
                      {extraTrackCount > 0 && (
                        <span className="mt-0.5 shrink-0 rounded bg-stone-800 px-1.5 py-0.5 text-[10px] font-medium text-stone-300">
                          +{extraTrackCount} more {extraTrackCount === 1 ? 'file' : 'files'}
                        </span>
                      )}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-1.5">
                    {showClientPath && resolvedClientTarget && protocolHandlerEnabled && (
                      <button
                        type="button"
                        onClick={() => triggerOpenClientFolder(resolvedClientTarget.protocolUri)}
                        title={
                          resolvedClientTarget.pathKind === 'file'
                            ? `Reveal file in Explorer: ${resolvedClientTarget.clientPath}`
                            : `Open in Explorer: ${resolvedClientTarget.clientPath}`
                        }
                        className="inline-flex items-center gap-1 rounded-md border border-amber-500/35 bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-200 transition hover:bg-amber-500/25"
                      >
                        <FolderOpen className="h-3 w-3" />
                        {resolvedClientTarget.pathKind === 'file' ? 'Reveal File' : 'Open Folder'}
                      </button>
                    )}

                    {!showClientPath && (
                      <button
                        type="button"
                        onClick={() => void handleCopyServerPath(primaryFilePath)}
                        className="inline-flex items-center gap-1 rounded-md border border-stone-800 bg-stone-900/70 px-2 py-0.5 text-[11px] font-medium text-stone-400 transition hover:border-stone-700 hover:text-stone-200"
                      >
                        {copiedServerPath ? (
                          <>
                            <Check className="h-3 w-3 text-emerald-400" />
                            <span className="text-emerald-300">Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" />
                            Copy
                          </>
                        )}
                      </button>
                    )}

                    {onOpenClientFolderSetup && (
                      <button
                        type="button"
                        onClick={onOpenClientFolderSetup}
                        className="inline-flex items-center gap-1 rounded-md border border-stone-800 bg-stone-900/70 px-2 py-0.5 text-[11px] font-medium text-stone-400 transition hover:border-amber-500/40 hover:text-amber-300"
                      >
                        <Monitor className="h-3 w-3" />
                        {resolvedClientTarget ? 'Configure' : 'Set up client folder'}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setShowFilePath(false);
                        setCopiedServerPath(false);
                      }}
                      aria-expanded={true}
                      className="inline-flex items-center gap-1 rounded-md border border-stone-800 bg-stone-900/70 px-2 py-0.5 text-[11px] font-medium text-stone-400 transition hover:border-stone-700 hover:text-stone-200"
                    >
                      <EyeOff className="h-3 w-3" />
                      Hide
                    </button>
                  </div>
                </div>
              ) : showFilePath ? (
                <span className="text-xs text-stone-400">Loading file path…</span>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowFilePath(true)}
                    aria-expanded={false}
                    className="inline-flex items-center gap-1.5 rounded-md border border-stone-800 bg-stone-900/70 px-2.5 py-0.5 text-xs font-medium text-stone-300 transition hover:border-amber-500/40 hover:bg-stone-800 hover:text-amber-200"
                  >
                    <Eye className="h-3.5 w-3.5 text-stone-400" />
                    Show file path
                  </button>
                </div>
              )}
            </dd>
          </>
        )}
    </dl>
  );
}
