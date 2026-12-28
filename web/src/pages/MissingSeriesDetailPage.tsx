import {
  ArrowLeft,
  ArrowRight,
  BookCheck,
  Bookmark,
  BookOpen,
  Building2,
  CalendarClock,
  ChevronDown,
  ChevronUp,
  Layers,
  Loader2,
  Mic,
  Plus,
  Sparkles,
  User,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { MissingSeriesBookCard } from '../components/library/MissingSeriesBookCard';
import { PageHeader } from '../components/ui/PageHeader';
import { useAuth } from '../context/AuthContext';
import { usePlayerShallow } from '../context/PlayerContext';
import { api } from '../lib/api';
import {
  AUDIBLE_REGION_TLD,
  buildAudibleBookUrl,
  buildCustomSearchUrl,
  cleanSeriesSearchName,
  cleanShortBookTitle,
} from '../lib/external-links';
import { libraryPaths } from '../lib/library-routes';
import { missingSeriesDetailQueryOptions } from '../lib/queries/detail-queries';
import { useAppQuery, useAppQueryClient } from '../lib/query-client';
import { queryKeys } from '../lib/query-keys';
import type {
  AudibleRegion,
  LibrarySummary,
  MissingSeriesDetail,
  MissingSeriesDetailBook,
  MissingSeriesDetailPreview,
} from '../types/api';

interface MissingSeriesDetailPageProps {
  activeLibraryId: string | null;
  libraries: LibrarySummary[];
  onEntityUpdated?: () => void | Promise<void>;
}

const VALID_REGIONS = new Set<AudibleRegion>([
  'us',
  'uk',
  'ca',
  'au',
  'de',
  'fr',
  'es',
  'it',
  'jp',
]);

function parseRegion(raw: string | null): AudibleRegion | undefined {
  if (!raw) return undefined;
  const lower = raw.toLowerCase() as AudibleRegion;
  return VALID_REGIONS.has(lower) ? lower : undefined;
}

export function MissingSeriesDetailPage({
  activeLibraryId,
  libraries,
  onEntityUpdated,
}: MissingSeriesDetailPageProps) {
  const { seriesName: rawSeriesName, libraryId: routeLibraryId } = useParams<{
    seriesName: string;
    libraryId?: string;
  }>();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const { customSearchLinks } = usePlayerShallow((s) => ({
    customSearchLinks: s.customSearchLinks,
  }));

  const seriesName = rawSeriesName ?? '';
  const authorParam = searchParams.get('author')?.trim() || null;
  const regionParam = parseRegion(searchParams.get('region'));
  const effectiveLibraryId = routeLibraryId ?? activeLibraryId ?? null;
  const paths = libraryPaths(effectiveLibraryId);

  const preview =
    (location.state as { missingSeriesPreview?: MissingSeriesDetailPreview } | null)
      ?.missingSeriesPreview ?? null;

  const queryClient = useAppQueryClient();
  const querySpec = useMemo(
    () =>
      missingSeriesDetailQueryOptions(seriesName, {
        author: authorParam,
        region: regionParam,
      }),
    [seriesName, authorParam, regionParam]
  );

  const canFetch = Boolean(seriesName.trim());
  const detailQuery = useAppQuery({
    ...querySpec,
    enabled: canFetch,
  });

  const detail = detailQuery.data ?? null;
  const loading = canFetch && detailQuery.isLoading && !detail;
  const [actionError, setActionError] = useState<string | null>(null);
  const error =
    actionError ??
    (!canFetch
      ? 'Missing series name.'
      : detailQuery.isError && !detail
        ? detailQuery.error instanceof Error
          ? detailQuery.error.message
          : 'Failed to load series details.'
        : null);
  const [descExpanded, setDescExpanded] = useState(false);
  const [tracking, setTracking] = useState(false);
  const [togglingKey, setTogglingKey] = useState<string | null>(null);
  const activeQueryKeyRef = useRef(querySpec.queryKey);
  activeQueryKeyRef.current = querySpec.queryKey;
  const pendingRemovedKeyRef = useRef<readonly unknown[] | null>(null);

  useEffect(() => {
    return () => {
      if (pendingRemovedKeyRef.current) {
        queryClient.removeQueries({ queryKey: pendingRemovedKeyRef.current });
      }
    };
  }, [queryClient]);

  useEffect(() => {
    setActionError(null);
    setDescExpanded(false);
    setTogglingKey(null);
  }, [querySpec.queryKey]);

  useEffect(() => {
    if (detail?.existingSeriesId) {
      pendingRemovedKeyRef.current = querySpec.queryKey;
      const targetPaths = libraryPaths(detail.existingSeriesLibraryId ?? effectiveLibraryId);
      void navigate(targetPaths.seriesDetail(detail.existingSeriesId), { replace: true });
    }
  }, [
    detail?.existingSeriesId,
    detail?.existingSeriesLibraryId,
    effectiveLibraryId,
    navigate,
    querySpec.queryKey,
  ]);

  const handleTrackSeries = async () => {
    if (!isAdmin || tracking) return;
    const targetName = detail?.name ?? preview?.name ?? seriesName;
    if (!targetName.trim()) return;
    const targetQueryKey = querySpec.queryKey;
    setTracking(true);
    setActionError(null);
    try {
      const targetLibraryId = effectiveLibraryId ?? libraries[0]?.id ?? undefined;
      const res = await api.trackSeries({
        name: targetName,
        libraryId: targetLibraryId,
        authorHint: detail?.primaryAuthor ?? authorParam ?? undefined,
        region: detail?.region ?? regionParam ?? 'us',
        description: detail?.description ?? undefined,
      });
      await onEntityUpdated?.();
      pendingRemovedKeyRef.current = targetQueryKey;
      const targetPaths = libraryPaths(targetLibraryId ?? null);
      void navigate(targetPaths.seriesDetail(res.series.id), { replace: true });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to track series');
    } finally {
      setTracking(false);
    }
  };

  const handleToggleUnmonitor = async (book: MissingSeriesDetailBook) => {
    if (!isAdmin || !book.unmonitorKey || togglingKey !== null) return;
    const targetQueryKey = querySpec.queryKey;
    const targetKey = book.unmonitorKey;
    setTogglingKey(targetKey);
    setActionError(null);
    try {
      if (book.isUnmonitored) {
        await api.remonitorMissingBook(targetKey);
      } else {
        await api.unmonitorMissingBook({
          key: targetKey,
          title: book.title,
          asin: book.asin ?? undefined,
          seriesName: detail?.name ?? seriesName,
        });
      }
      queryClient.setQueryData<MissingSeriesDetail>(targetQueryKey, (prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          books: prev.books.map((b) =>
            b.unmonitorKey === targetKey ? { ...b, isUnmonitored: !b.isUnmonitored } : b
          ),
        };
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.missing.unmonitored() });
    } catch (err) {
      if (activeQueryKeyRef.current === targetQueryKey) {
        setActionError(err instanceof Error ? err.message : 'Failed to update monitoring status');
      }
    } finally {
      if (activeQueryKeyRef.current === targetQueryKey) {
        setTogglingKey(null);
      }
    }
  };

  const displayName = detail?.name ?? preview?.name ?? seriesName;
  const displayAuthors =
    detail?.authors ??
    (
      preview?.authors ??
      (preview?.primaryAuthor ? [preview.primaryAuthor] : authorParam ? [authorParam] : [])
    ).map((name) => ({ id: null, name }));
  const displayNarrators = detail?.narrators ?? preview?.narrators ?? [];
  const displayDescription = detail?.description ?? preview?.description ?? null;
  const displayPublisher = detail?.publisher ?? preview?.publisher ?? null;
  const displayGenres = detail?.genres ?? preview?.genres ?? [];
  const displayCoverUrls = detail?.coverUrls ?? preview?.coverUrls ?? [];
  const displayBookCount = detail?.bookCount ?? preview?.bookCount ?? 0;
  const displayReleasedCount = detail?.releasedCount ?? preview?.releasedCount ?? 0;
  const displayUpcomingCount = detail?.upcomingCount ?? preview?.upcomingCount ?? 0;

  return (
    <div className="space-y-6 pb-12">
      <PageHeader
        singleRow
        innerClassName="mx-auto max-w-6xl"
        left={
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                const idx = (window.history.state as { idx?: number } | null)?.idx;
                if (window.history.length > 1 && idx !== 0) {
                  void navigate(-1);
                } else {
                  void navigate(paths.series);
                }
              }}
              aria-label="Go back"
              title="Back"
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-stone-800 bg-stone-900 text-stone-400 transition hover:border-stone-700 hover:bg-stone-800 hover:text-amber-300"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            </button>
            <h1 className="truncate text-lg font-bold text-stone-100">{displayName}</h1>
          </div>
        }
        controls={
          isAdmin ? (
            <button
              type="button"
              disabled={tracking}
              onClick={() => void handleTrackSeries()}
              className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-stone-950 shadow-sm transition hover:bg-amber-400 disabled:opacity-60 sm:text-sm"
            >
              {tracking ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Plus className="h-4 w-4" aria-hidden="true" />
              )}
              <span>{tracking ? 'Tracking…' : 'Track Series'}</span>
            </button>
          ) : undefined
        }
      />

      <div className="mx-auto max-w-6xl space-y-6">
        {/* Hero card */}
        <div className="rounded-3xl border border-stone-800/90 bg-stone-900/60 p-5 sm:p-7">
          <div className="flex flex-col gap-6 sm:flex-row">
            {/* Collage cover */}
            <div className="relative h-44 w-44 shrink-0 self-center overflow-hidden rounded-2xl border border-dashed border-amber-500/40 bg-stone-950 sm:h-52 sm:w-52 sm:self-start">
              {displayCoverUrls.length >= 2 ? (
                <div className="grid h-full w-full grid-cols-2 grid-rows-2 gap-0.5 bg-stone-900">
                  {displayCoverUrls.slice(0, 4).map((url, idx) => (
                    <img
                      key={`${url}-${idx}`}
                      src={url}
                      alt=""
                      loading="eager"
                      fetchPriority={idx === 0 ? 'high' : undefined}
                      className="h-full w-full object-cover"
                    />
                  ))}
                </div>
              ) : displayCoverUrls.length === 1 ? (
                <img
                  src={displayCoverUrls[0]}
                  alt={displayName}
                  loading="eager"
                  fetchPriority="high"
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center">
                  <Layers className="h-12 w-12 text-amber-400/50" aria-hidden="true" />
                </div>
              )}
              <div className="pointer-events-none absolute left-2 top-2 rounded-full border border-amber-500/40 bg-stone-950/90 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-300 shadow">
                Not in Library
              </div>
            </div>

            {/* Metadata */}
            <div className="min-w-0 flex-1 space-y-3">
              <div className="space-y-1">
                <p className="text-2xl font-bold tracking-tight text-stone-100 sm:text-3xl">
                  {displayName}
                </p>
                {displayAuthors.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 text-sm text-stone-300">
                    <User className="h-4 w-4 shrink-0 text-stone-500" aria-hidden="true" />
                    <span>
                      {displayAuthors.map((author, idx) => (
                        <span key={`${author.name}-${idx}`}>
                          {idx > 0 && ', '}
                          {author.id ? (
                            <Link
                              to={paths.authorDetail(author.id)}
                              className="font-medium text-amber-300 transition hover:text-amber-200 hover:underline"
                            >
                              {author.name}
                            </Link>
                          ) : (
                            <span>{author.name}</span>
                          )}
                        </span>
                      ))}
                    </span>
                  </div>
                )}
                {displayNarrators.length > 0 && (
                  <div className="flex items-center gap-2 text-sm text-stone-400">
                    <Mic className="h-4 w-4 shrink-0 text-stone-500" aria-hidden="true" />
                    <span className="line-clamp-2">Narrated by {displayNarrators.join(', ')}</span>
                  </div>
                )}
                {displayPublisher && (
                  <div className="flex items-center gap-2 text-xs text-stone-400">
                    <Building2 className="h-3.5 w-3.5 shrink-0 text-stone-500" aria-hidden="true" />
                    <span>{displayPublisher}</span>
                  </div>
                )}
              </div>

              {/* Stats pills */}
              <div className="flex flex-wrap items-center gap-2 text-xs text-stone-300">
                <span className="inline-flex items-center gap-1.5 rounded-xl border border-stone-800 bg-stone-950/60 px-3 py-1.5">
                  <BookOpen className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                  <span>
                    {displayBookCount} {displayBookCount === 1 ? 'book' : 'books'} on Audible
                  </span>
                </span>
                {displayReleasedCount > 0 && (
                  <span className="inline-flex items-center gap-1.5 rounded-xl border border-stone-800 bg-stone-950/60 px-3 py-1.5">
                    <Sparkles className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                    <span>{displayReleasedCount} released</span>
                  </span>
                )}
                {displayUpcomingCount > 0 && (
                  <span className="inline-flex items-center gap-1.5 rounded-xl border border-stone-800 bg-stone-950/60 px-3 py-1.5">
                    <CalendarClock className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                    <span>{displayUpcomingCount} upcoming</span>
                  </span>
                )}
              </div>

              {displayGenres.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {displayGenres.slice(0, 8).map((g) => (
                    <span
                      key={g}
                      className="rounded-full border border-stone-800 bg-stone-950/70 px-2.5 py-0.5 text-[11px] text-stone-400"
                    >
                      {g}
                    </span>
                  ))}
                </div>
              )}

              {displayDescription && (
                <div className="pt-1">
                  <p
                    className={`whitespace-pre-line text-sm leading-relaxed text-stone-300 ${
                      descExpanded ? '' : 'line-clamp-4'
                    }`}
                  >
                    {displayDescription}
                  </p>
                  {displayDescription.length > 260 && (
                    <button
                      type="button"
                      onClick={() => setDescExpanded((v) => !v)}
                      className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-amber-400 hover:text-amber-300"
                    >
                      {descExpanded ? (
                        <>
                          <span>Show less</span>
                          <ChevronUp className="h-3.5 w-3.5" />
                        </>
                      ) : (
                        <>
                          <span>Read more</span>
                          <ChevronDown className="h-3.5 w-3.5" />
                        </>
                      )}
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Books section */}
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-lg font-semibold text-stone-100">Books in Series</h2>
            {loading && (
              <span className="inline-flex items-center gap-1.5 text-xs text-stone-400">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
                <span>Loading Audible catalog…</span>
              </span>
            )}
          </div>

          {error && !detail && (
            <div className="rounded-2xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-200">
              {error}
            </div>
          )}

          {!loading && detail && detail.books.length === 0 && (
            <div className="rounded-2xl border border-stone-800 bg-stone-900/40 p-8 text-center text-sm text-stone-400">
              No books found on Audible for &ldquo;{displayName}&rdquo;.
            </div>
          )}

          {detail && detail.books.length > 0 && (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
              {detail.books.map((book, idx) => {
                if (book.ownedBookId) {
                  return (
                    <Link
                      key={book.asin ?? `${book.title}-${idx}`}
                      to={`/books/${book.ownedBookId}`}
                      className="group flex flex-col overflow-hidden rounded-2xl border border-emerald-500/35 bg-stone-900/70 transition hover:border-emerald-400/60 hover:bg-stone-900"
                    >
                      <div className="relative aspect-square w-full bg-stone-950">
                        {book.coverUrl ? (
                          <img
                            src={book.coverUrl}
                            alt={book.title}
                            loading="lazy"
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center">
                            <BookCheck className="h-8 w-8 text-emerald-400/60" />
                          </div>
                        )}
                        {book.sequence && (
                          <span className="absolute left-2 top-2 rounded-full bg-stone-950/85 px-2 py-0.5 text-[10px] font-semibold text-stone-200">
                            #{book.sequence}
                          </span>
                        )}
                        <span className="absolute bottom-2 left-2 rounded-full border border-emerald-500/40 bg-stone-950/90 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-300">
                          In Library
                        </span>
                      </div>
                      <div className="flex flex-1 flex-col gap-0.5 p-2.5">
                        <p className="line-clamp-2 text-xs font-semibold text-stone-100 group-hover:text-emerald-200">
                          {book.title}
                        </p>
                        <p className="inline-flex items-center gap-1 text-[11px] text-emerald-400">
                          <span>Open book</span>
                          <ArrowRight className="h-3 w-3" />
                        </p>
                      </div>
                    </Link>
                  );
                }

                if (book.trackedBookId) {
                  return (
                    <Link
                      key={book.asin ?? `${book.title}-${idx}`}
                      to={paths.trackedBookDetail(book.trackedBookId)}
                      className="group flex flex-col overflow-hidden rounded-2xl border border-sky-500/35 bg-stone-900/70 transition hover:border-sky-400/60 hover:bg-stone-900"
                    >
                      <div className="relative aspect-square w-full bg-stone-950">
                        {book.coverUrl ? (
                          <img
                            src={book.coverUrl}
                            alt={book.title}
                            loading="lazy"
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center">
                            <Bookmark className="h-8 w-8 text-sky-400/60" />
                          </div>
                        )}
                        {book.sequence && (
                          <span className="absolute left-2 top-2 rounded-full bg-stone-950/85 px-2 py-0.5 text-[10px] font-semibold text-stone-200">
                            #{book.sequence}
                          </span>
                        )}
                        <span className="absolute bottom-2 left-2 rounded-full border border-sky-500/40 bg-stone-950/90 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-sky-300">
                          Tracked
                        </span>
                      </div>
                      <div className="flex flex-1 flex-col gap-0.5 p-2.5">
                        <p className="line-clamp-2 text-xs font-semibold text-stone-100 group-hover:text-sky-200">
                          {book.title}
                        </p>
                        <p className="inline-flex items-center gap-1 text-[11px] text-sky-400">
                          <span>View tracked</span>
                          <ArrowRight className="h-3 w-3" />
                        </p>
                      </div>
                    </Link>
                  );
                }

                const effectiveRegion: AudibleRegion = detail.region ?? regionParam ?? 'us';
                const audibleTld = AUDIBLE_REGION_TLD[effectiveRegion];
                const audibleUrl =
                  book.audibleUrl?.trim() ||
                  buildAudibleBookUrl(
                    {
                      title: book.title,
                      author: book.authors[0] ?? null,
                      asin: book.asin,
                    },
                    effectiveRegion
                  ).href;
                const shortTitle = cleanShortBookTitle(book.title);
                const cleanedSeries = cleanSeriesSearchName(detail.name);
                const resolvedCustomLinks = customSearchLinks.map((custom) => ({
                  id: custom.id,
                  label: custom.label,
                  href: buildCustomSearchUrl(custom.urlTemplate, {
                    title: shortTitle,
                    author: book.authors[0] ?? '',
                    series: cleanedSeries,
                    sequence: book.sequence ?? '',
                  }),
                }));

                return (
                  <MissingSeriesBookCard
                    key={book.asin ?? `${book.title}-${idx}`}
                    item={{
                      key: book.asin ?? `missing-${idx}`,
                      asin: book.asin,
                      title: book.title,
                      authorLabel: book.authors.join(', ') || null,
                      narrators: book.narrators,
                      sequence: book.sequence,
                      sequenceSort: book.sequence ? Number.parseFloat(book.sequence) || idx : idx,
                      coverUrl: book.coverUrl,
                      publishedDate: book.publishedDate,
                      publishedYear: book.publishedDate
                        ? Number.parseInt(book.publishedDate.slice(0, 4), 10) || null
                        : null,
                      durationSec: null,
                      rating: null,
                      ratingCount: null,
                      audibleUrl,
                      audibleTld,
                      customSearchLinks: resolvedCustomLinks,
                      source: 'audible',
                      isUpcoming: book.isUpcoming,
                      isUnmonitored: book.isUnmonitored,
                    }}
                    seriesId={null}
                    seriesName={detail.name}
                    isUnmonitored={book.isUnmonitored}
                    togglingUnmonitor={Boolean(
                      book.unmonitorKey && togglingKey === book.unmonitorKey
                    )}
                    onToggleUnmonitor={
                      isAdmin && book.unmonitorKey
                        ? () => void handleToggleUnmonitor(book)
                        : undefined
                    }
                  />
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
