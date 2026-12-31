import { ArrowLeft, BookmarkPlus, CheckCircle2, Eye, EyeOff, Loader2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { MissingBookDetailShell } from '../components/book-detail/MissingBookDetailShell';
import { PageLoadingPlaceholder } from '../components/layout/PageLoadingBar';
import { ToolbarMenu, ToolbarMenuSection } from '../components/ui/ToolbarMenu';
import { useAuth } from '../context/AuthContext';
import { useIsOnline } from '../context/DownloadsContext';
import { usePlayerShallow } from '../context/PlayerContext';
import { ApiError, api } from '../lib/api';
import {
  buildCustomSearchUrl,
  buildMissingBookExternalLinks,
  cleanSeriesSearchName,
  cleanShortBookTitle,
  getAudibleTldForRegion,
  readStoredAudibleRegion,
  writeStoredAudibleRegion,
} from '../lib/external-links';
import { libraryPaths } from '../lib/library-routes';
import {
  missingAudibleBookQueryOptions,
  missingGapBookQueryOptions,
} from '../lib/queries/detail-queries';
import { useAppQuery, useAppQueryClient } from '../lib/query-client';
import { queryKeys } from '../lib/query-keys';
import type { MissingSeriesBookItem } from '../lib/series-missing';
import type {
  AudibleRegion,
  LibrarySummary,
  MissingBookDetail,
  MissingBookDetailPreview,
} from '../types/api';

interface MissingBookDetailPageProps {
  mode: 'audible' | 'gap';
  activeLibraryId: string | null;
  libraries: LibrarySummary[];
  onEntityUpdated?: () => void;
}

export function MissingBookDetailPage({
  mode,
  activeLibraryId,
  libraries,
  onEntityUpdated,
}: MissingBookDetailPageProps) {
  const {
    asin,
    seriesId: gapSeriesId,
    sequence: gapSequence,
  } = useParams<{
    asin?: string;
    seriesId?: string;
    sequence?: string;
  }>();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const isOnline = useIsOnline();
  const { customSearchLinks, searchLinksLayout } = usePlayerShallow((s) => ({
    customSearchLinks: s.customSearchLinks,
    searchLinksLayout: s.searchLinksLayout,
  }));
  const isAdmin = user?.role === 'admin';

  const querySeriesId = searchParams.get('seriesId');
  const queryAuthorId = searchParams.get('authorId');
  const navState = location.state as { missingPreview?: MissingBookDetailPreview } | null;
  const preview = navState?.missingPreview ?? null;

  const queryClient = useAppQueryClient();
  const [audibleRegion, setAudibleRegion] = useState<AudibleRegion>(() =>
    readStoredAudibleRegion()
  );
  const handleAudibleRegionChange = useCallback((nextRegion: AudibleRegion) => {
    setAudibleRegion(nextRegion);
    writeStoredAudibleRegion(nextRegion);
  }, []);
  const querySpec = useMemo(
    () =>
      mode === 'audible'
        ? missingAudibleBookQueryOptions(asin ?? '', {
            seriesId: querySeriesId,
            authorId: queryAuthorId,
            region: audibleRegion,
          })
        : missingGapBookQueryOptions(gapSeriesId ?? '', gapSequence ?? ''),
    [asin, audibleRegion, gapSequence, gapSeriesId, mode, queryAuthorId, querySeriesId]
  );
  const canFetch = mode === 'audible' ? Boolean(asin) : Boolean(gapSeriesId && gapSequence);

  const detailQuery = useAppQuery({
    ...querySpec,
    enabled: canFetch,
  });

  const detail = detailQuery.data ?? null;
  const loading = canFetch && detailQuery.isLoading && !detail;
  const error = !canFetch
    ? mode === 'audible'
      ? 'Missing ASIN'
      : 'Missing series gap parameters'
    : detailQuery.isError && !detail && !preview
      ? detailQuery.error instanceof ApiError
        ? detailQuery.error.message
        : 'Missing book not found'
      : null;

  const [manageMenuOpen, setManageMenuOpen] = useState(false);
  const [togglingUnmonitor, setTogglingUnmonitor] = useState(false);
  const [trackingBook, setTrackingBook] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const activeQueryKeyRef = useRef(querySpec.queryKey);
  activeQueryKeyRef.current = querySpec.queryKey;
  const pendingRemovedKeyRef = useRef<readonly unknown[] | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (pendingRemovedKeyRef.current) {
        queryClient.removeQueries({ queryKey: pendingRemovedKeyRef.current });
      }
    };
  }, [queryClient]);

  useEffect(() => {
    setManageMenuOpen(false);
    setActionError(null);
    setTogglingUnmonitor(false);
    setTrackingBook(false);
  }, [querySpec.queryKey]);

  useEffect(() => {
    if (detail?.trackedBookId) {
      pendingRemovedKeyRef.current = querySpec.queryKey;
      void navigate(`/tracked-books/${detail.trackedBookId}`, { replace: true });
    }
  }, [detail?.trackedBookId, navigate, querySpec.queryKey]);

  const effectiveTitle = detail?.title ?? preview?.title ?? '';
  const effectiveRegion: AudibleRegion = detail?.region ?? audibleRegion;
  const effectiveSeriesName = detail?.series[0]?.name ?? preview?.seriesName ?? null;
  const effectiveSeriesId = detail?.series[0]?.id ?? preview?.seriesId ?? querySeriesId ?? null;
  const effectiveSequence = detail?.series[0]?.sequence ?? preview?.sequence ?? gapSequence ?? null;
  const effectiveAuthors = useMemo(() => {
    if (detail) return detail.authors;
    if (!preview?.authorLabel) return [];
    return preview.authorLabel
      .split(/,\s*/)
      .map((name) => name.trim())
      .filter(Boolean)
      .map((name) => ({ id: null, name }));
  }, [detail, preview]);

  const effectiveNarrators = detail?.narrators ?? preview?.narrators ?? [];
  const effectiveSeries = useMemo(() => {
    if (detail) return detail.series;
    if (preview?.seriesName) {
      return [
        {
          id: preview.seriesId ?? querySeriesId ?? null,
          name: preview.seriesName,
          sequence: preview.sequence ?? null,
          libraryId: activeLibraryId,
        },
      ];
    }
    return [];
  }, [activeLibraryId, detail, preview, querySeriesId]);

  const effectiveAsin =
    detail?.asin ?? preview?.asin ?? (mode === 'audible' ? (asin ?? null) : null);
  const effectiveAudibleUrl =
    detail?.audibleUrl ??
    preview?.audibleUrl ??
    (effectiveAsin
      ? `https://www.audible.${getAudibleTldForRegion(effectiveRegion)}/pd/${encodeURIComponent(effectiveAsin)}`
      : `https://www.audible.${getAudibleTldForRegion(effectiveRegion)}/search?keywords=${encodeURIComponent(effectiveTitle)}`);

  const isUpcoming = detail?.isUpcoming ?? Boolean(preview?.isUpcoming);
  const isUnmonitored = detail?.isUnmonitored ?? Boolean(preview?.isUnmonitored);

  const missingItemForLinks = useMemo<MissingSeriesBookItem>(() => {
    const shortTitle = cleanShortBookTitle(effectiveTitle);
    const cleanedSeries = effectiveSeriesName ? cleanSeriesSearchName(effectiveSeriesName) : '';
    const primaryAuthor = effectiveAuthors[0]?.name ?? '';
    return {
      key: detail?.unmonitorKey ?? `missing-${effectiveAsin ?? effectiveTitle}`,
      sequence: effectiveSequence,
      sequenceSort: Number.POSITIVE_INFINITY,
      title: effectiveTitle,
      authorLabel: effectiveAuthors.map((a) => a.name).join(', ') || null,
      narrators: effectiveNarrators,
      coverUrl: detail?.coverUrl ?? preview?.coverUrl ?? null,
      publishedDate: detail?.publishedDate ?? preview?.publishedDate ?? null,
      publishedYear: detail?.publishedYear ?? preview?.publishedYear ?? null,
      durationSec: detail?.durationSec ?? preview?.durationSec ?? null,
      rating: detail?.rating ?? preview?.rating ?? null,
      ratingCount: detail?.ratingCount ?? preview?.ratingCount ?? null,
      audibleUrl: effectiveAudibleUrl,
      audibleTld: getAudibleTldForRegion(effectiveRegion),
      customSearchLinks: customSearchLinks.map((custom) => ({
        id: custom.id,
        label: custom.label,
        href: buildCustomSearchUrl(custom.urlTemplate, {
          title: shortTitle,
          author: primaryAuthor,
          series: cleanedSeries,
          sequence: effectiveSequence ?? '',
        }),
      })),
      source: detail?.source ?? preview?.source ?? (mode === 'gap' ? 'gap' : 'audible'),
      asin: effectiveAsin,
      isUpcoming,
      isUnmonitored,
    };
  }, [
    customSearchLinks,
    detail,
    effectiveAsin,
    effectiveAudibleUrl,
    effectiveAuthors,
    effectiveNarrators,
    effectiveRegion,
    effectiveSequence,
    effectiveSeriesName,
    effectiveTitle,
    isUnmonitored,
    isUpcoming,
    mode,
    preview,
  ]);

  const externalLinks = useMemo(
    () =>
      buildMissingBookExternalLinks(missingItemForLinks, {
        region: effectiveRegion,
        seriesName: effectiveSeriesName,
        searchLinksLayout,
      }),
    [effectiveRegion, effectiveSeriesName, missingItemForLinks, searchLinksLayout]
  );

  const targetLibraryId = detail?.libraries[0]?.id ?? activeLibraryId;
  const paths = useMemo(() => libraryPaths(targetLibraryId), [targetLibraryId]);
  const libraryById = useMemo(() => new Map(libraries.map((l) => [l.id, l])), [libraries]);
  const resolvedLibraries = useMemo(
    () =>
      (detail?.libraries ?? []).map((l) => ({
        id: l.id,
        name: l.name,
        icon: libraryById.get(l.id)?.icon ?? null,
      })),
    [detail?.libraries, libraryById]
  );

  const backTo = effectiveSeriesId
    ? paths.seriesDetail(effectiveSeriesId)
    : isUpcoming
      ? `${paths.books}?issue=recent_upcoming`
      : `${paths.books}?issue=missing_released`;
  const backLabel = effectiveSeriesId
    ? `Back to ${effectiveSeriesName ?? 'Series'}`
    : isUpcoming
      ? 'Back to Releases'
      : 'Back to Missing Books';

  const handleToggleUnmonitor = async () => {
    if (!detail || !isAdmin || togglingUnmonitor || !isOnline) return;
    const targetQueryKey = querySpec.queryKey;
    const targetDetail = detail;
    setTogglingUnmonitor(true);
    setActionError(null);
    try {
      if (targetDetail.isUnmonitored) {
        await api.remonitorMissingBook(targetDetail.unmonitorKey);
      } else {
        await api.unmonitorMissingBook({
          key: targetDetail.unmonitorKey,
          asin: targetDetail.asin,
          seriesId: targetDetail.series[0]?.id ?? null,
          sequence: targetDetail.series[0]?.sequence ?? null,
          title: targetDetail.title,
          authorLabel: targetDetail.authors.map((a) => a.name).join(', ') || null,
          seriesName: targetDetail.series[0]?.name ?? null,
        });
      }
      const next = { ...targetDetail, isUnmonitored: !targetDetail.isUnmonitored };
      queryClient.setQueryData<MissingBookDetail>(targetQueryKey, next);
      void queryClient.invalidateQueries({ queryKey: queryKeys.missing.unmonitored() });
      onEntityUpdated?.();
    } catch (err) {
      if (mountedRef.current && activeQueryKeyRef.current === targetQueryKey) {
        setActionError(
          err instanceof ApiError ? err.message : 'Failed to update monitoring status'
        );
      }
    } finally {
      if (mountedRef.current && activeQueryKeyRef.current === targetQueryKey) {
        setTogglingUnmonitor(false);
      }
    }
  };

  const canTrackStandalone = Boolean(
    isAdmin &&
    detail &&
    detail.origin === 'author' &&
    !detail.trackedBookId &&
    !detail.ownedBookId &&
    detail.series.every((s) => !s.id)
  );

  const handleTrackBook = async () => {
    if (!detail || !canTrackStandalone || trackingBook || !isOnline) return;
    const targetQueryKey = querySpec.queryKey;
    setTrackingBook(true);
    setActionError(null);
    try {
      const res = await api.createTrackedBook({
        libraryId: activeLibraryId ?? libraries[0]?.id ?? null,
        title: detail.title,
        subtitle: detail.subtitle,
        authors: detail.authors.map((a) => a.name),
        narrators: detail.narrators,
        seriesName: detail.series[0]?.name ?? null,
        seriesSequence: detail.series[0]?.sequence ?? null,
        description: detail.description,
        publishedDate: detail.publishedDate,
        publishedYear: detail.publishedYear,
        durationSec: detail.durationSec,
        coverUrl: detail.coverUrl,
        asin: detail.asin,
        isbn: detail.isbn,
        audibleUrl: detail.audibleUrl,
        region: detail.region,
        source: detail.asin?.toLowerCase().startsWith('hc:') ? 'hardcover' : 'audible',
        externalId: detail.asin,
        rating: detail.rating,
        ratingCount: detail.ratingCount,
      });
      onEntityUpdated?.();
      if (!mountedRef.current || activeQueryKeyRef.current !== targetQueryKey) return;
      pendingRemovedKeyRef.current = targetQueryKey;
      void navigate(`/tracked-books/${res.book.id}`, { replace: true });
    } catch (err) {
      if (mountedRef.current && activeQueryKeyRef.current === targetQueryKey) {
        setActionError(err instanceof ApiError ? err.message : 'Failed to track book');
      }
    } finally {
      if (mountedRef.current && activeQueryKeyRef.current === targetQueryKey) {
        setTrackingBook(false);
      }
    }
  };

  if (loading && !detail && !preview) {
    return <PageLoadingPlaceholder active={true} variant="detail" />;
  }

  if (error || (!detail && !preview)) {
    return (
      <div className="mx-auto max-w-6xl space-y-4">
        <button
          type="button"
          onClick={() => navigate(paths.books)}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-stone-400 hover:text-amber-300"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Back to Library</span>
        </button>
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-5 text-sm text-rose-300">
          {error ?? 'Missing book not found'}
        </div>
      </div>
    );
  }

  const coverBadgeLabel = isUnmonitored ? 'Unmonitored' : isUpcoming ? 'Upcoming' : 'Missing';
  const coverBadgeTone = isUnmonitored ? 'muted' : isUpcoming ? 'accent2' : 'amber';
  const sourceLabel =
    (detail?.source ?? preview?.source ?? mode) === 'gap' ? 'Sequence Gap' : 'Audible';

  return (
    <MissingBookDetailShell
      backTo={backTo}
      backLabel={backLabel}
      manageMenu={
        isAdmin && detail ? (
          <ToolbarMenu
            open={manageMenuOpen}
            onOpenChange={setManageMenuOpen}
            label="Manage"
            ariaLabel="Manage missing book"
            menuAriaLabel={`Manage ${effectiveTitle}`}
            title="Manage missing book"
            busy={trackingBook || togglingUnmonitor}
            panelClassName="w-64 max-w-[90vw]"
          >
            <ToolbarMenuSection label="Tracking" first />
            {canTrackStandalone && (
              <button
                type="button"
                role="menuitem"
                disabled={!isOnline || trackingBook}
                onClick={() => {
                  setManageMenuOpen(false);
                  void handleTrackBook();
                }}
                className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
              >
                <span
                  aria-hidden="true"
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/25"
                >
                  {trackingBook ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <BookmarkPlus className="h-3.5 w-3.5" />
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200">
                    Track Book
                  </span>
                  <span className="block truncate text-[11px] text-stone-400">
                    Add to tracked missing &amp; upcoming books
                  </span>
                </span>
              </button>
            )}
            <button
              type="button"
              role="menuitem"
              disabled={!isOnline || togglingUnmonitor}
              onClick={() => {
                setManageMenuOpen(false);
                void handleToggleUnmonitor();
              }}
              className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span
                aria-hidden="true"
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ring-1 ${
                  detail.isUnmonitored
                    ? 'bg-amber-500/15 text-amber-300 ring-amber-500/30'
                    : 'bg-stone-800 text-stone-300 ring-stone-700/80'
                }`}
              >
                {togglingUnmonitor ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : detail.isUnmonitored ? (
                  <Eye className="h-3.5 w-3.5" />
                ) : (
                  <EyeOff className="h-3.5 w-3.5" />
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200">
                  {detail.isUnmonitored ? 'Re-monitor' : 'Unmonitor'}
                </span>
                <span className="block truncate text-[11px] text-stone-400">
                  {detail.isUnmonitored
                    ? 'Show again in missing & upcoming lists'
                    : 'Hide from missing & upcoming lists'}
                </span>
              </span>
            </button>
          </ToolbarMenu>
        ) : undefined
      }
      heroActions={
        isAdmin && detail && canTrackStandalone ? (
          <button
            type="button"
            disabled={!isOnline || trackingBook}
            onClick={() => void handleTrackBook()}
            className="m3-btn-morph inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full border border-amber-500/35 bg-amber-500/15 px-4 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/25 disabled:cursor-not-allowed disabled:opacity-50 sm:h-12"
          >
            {trackingBook ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
            ) : (
              <BookmarkPlus className="h-4 w-4 shrink-0" aria-hidden="true" />
            )}
            <span>Track Book</span>
          </button>
        ) : undefined
      }
      banner={
        detail?.ownedBookId ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200">
            <span className="inline-flex items-center gap-2 font-medium">
              <CheckCircle2 className="h-4 w-4 text-emerald-400" aria-hidden="true" />
              <span>This audiobook is already in your library.</span>
            </span>
            <Link
              to={`/books/${detail.ownedBookId}`}
              className="rounded-lg bg-emerald-500/20 px-3 py-1 font-semibold text-emerald-200 transition hover:bg-emerald-500/30"
            >
              Open in Library →
            </Link>
          </div>
        ) : undefined
      }
      title={effectiveTitle}
      subtitle={detail?.subtitle ?? null}
      coverUrl={detail?.coverUrl ?? preview?.coverUrl ?? null}
      coverBadgeLabel={coverBadgeLabel}
      coverBadgeTone={coverBadgeTone}
      coverFallbackLabel={isUpcoming ? 'Upcoming release' : 'Not in library'}
      isUpcoming={isUpcoming}
      sourceLabel={sourceLabel}
      libraries={resolvedLibraries}
      authors={effectiveAuthors}
      narrators={effectiveNarrators}
      series={effectiveSeries}
      publishedDate={detail?.publishedDate ?? preview?.publishedDate ?? null}
      publishedYear={detail?.publishedYear ?? preview?.publishedYear ?? null}
      publisher={detail?.publisher ?? null}
      language={detail?.language ?? null}
      genres={detail?.genres ?? []}
      durationSec={detail?.durationSec ?? preview?.durationSec ?? null}
      rating={detail?.rating ?? preview?.rating ?? null}
      ratingCount={detail?.ratingCount ?? preview?.ratingCount ?? null}
      asin={effectiveAsin}
      isbn={detail?.isbn ?? null}
      region={effectiveRegion}
      onRegionChange={handleAudibleRegionChange}
      externalLinks={externalLinks}
      customSearchLinks={customSearchLinks}
      description={detail?.description ?? null}
      descriptionResetKey={querySpec.queryKey.join(':')}
      descriptionLoading={loading && mode === 'audible'}
      activeLibraryId={activeLibraryId}
      isAdmin={isAdmin}
    >
      {actionError && (
        <div className="rounded-xl border border-rose-500/35 bg-rose-950/40 px-4 py-3 text-xs text-rose-200">
          {actionError}
        </div>
      )}
    </MissingBookDetailShell>
  );
}
