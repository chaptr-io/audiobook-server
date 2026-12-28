import { ExternalLink, Loader2, MessageSquare, Search, Star, ThumbsUp, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../lib/api';
import type {
  AudibleRegion,
  BookReviewItem,
  BookReviewsProvider,
  BookReviewsResponse,
} from '../../types/api';
import { formatRatingCount } from '../shared/RatingBadge';
import { ClearableInput } from '../ui/ClearableInput';
import { LoadMoreSentinel } from '../ui/LoadMoreSentinel';
import { Modal } from '../ui/Modal';

interface BookReviewsModalProps {
  isOpen: boolean;
  bookId: string;
  bookTitle: string;
  seriesName?: string | null;
  seriesIndex?: string | null;
  region: AudibleRegion;
  onClose: () => void;
}

export function formatReviewHeaderSubtitle(
  bookTitle: string,
  seriesName?: string | null,
  seriesIndex?: string | null
): string {
  const title = bookTitle.trim();
  const series = seriesName?.trim() || null;
  const seq = seriesIndex?.trim() || null;
  if (!seq) return title;
  if (series) {
    if (title.toLowerCase() === series.toLowerCase()) {
      return `${title} #${seq}`;
    }
    return `${title} · ${series} #${seq}`;
  }
  return `${title} #${seq}`;
}

type ReviewSort = 'helpful' | 'recent';
type StarFilter = 0 | 1 | 2 | 3 | 4 | 5;
type ReviewFontSize = 'sm' | 'md' | 'lg' | 'xl';

const REVIEW_FONT_SIZE_STORAGE_KEY = 'audiobook_review_font_size';

const REVIEW_FONT_SIZE_ORDER: readonly ReviewFontSize[] = ['sm', 'md', 'lg', 'xl'] as const;

const REVIEW_FONT_SIZES: Record<
  ReviewFontSize,
  {
    label: string;
    titleClass: string;
    bodyClass: string;
    metaClass: string;
    badgeClass: string;
  }
> = {
  sm: {
    label: 'S',
    titleClass: 'text-sm',
    bodyClass: 'text-xs',
    metaClass: 'text-[11px]',
    badgeClass: 'text-xs',
  },
  md: {
    label: 'M',
    titleClass: 'text-base',
    bodyClass: 'text-sm',
    metaClass: 'text-xs',
    badgeClass: 'text-xs',
  },
  lg: {
    label: 'L',
    titleClass: 'text-lg',
    bodyClass: 'text-base',
    metaClass: 'text-xs',
    badgeClass: 'text-sm',
  },
  xl: {
    label: 'XL',
    titleClass: 'text-xl',
    bodyClass: 'text-lg',
    metaClass: 'text-sm',
    badgeClass: 'text-sm',
  },
};

function readStoredReviewFontSize(): ReviewFontSize {
  try {
    const saved = window.localStorage.getItem(REVIEW_FONT_SIZE_STORAGE_KEY);
    if (saved && saved in REVIEW_FONT_SIZES) {
      return saved as ReviewFontSize;
    }
  } catch {
    // Ignore storage access errors (private browsing / restricted WebView)
  }
  return 'sm';
}

function writeStoredReviewFontSize(size: ReviewFontSize): void {
  try {
    window.localStorage.setItem(REVIEW_FONT_SIZE_STORAGE_KEY, size);
  } catch {
    // Ignore storage access errors
  }
}

function formatReviewDate(raw: string | null): string | null {
  if (!raw) return null;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return raw;
  return parsed.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function SubRatingPill({ label, value }: { label: string; value: number | null }) {
  if (value == null || value <= 0) return null;
  return (
    <div className="flex items-center gap-1.5 rounded-lg border border-stone-800 bg-stone-950/60 px-2.5 py-1.5 text-xs">
      <span className="text-stone-400">{label}</span>
      <span className="inline-flex items-center gap-1 font-semibold tabular-nums text-stone-100">
        <Star className="h-3 w-3 fill-amber-400 text-amber-400" aria-hidden="true" />
        {value.toFixed(1)}
      </span>
    </div>
  );
}

export function BookReviewsModal({
  isOpen,
  bookId,
  bookTitle,
  seriesName,
  seriesIndex,
  region,
  onClose,
}: BookReviewsModalProps) {
  const [loadedBookId, setLoadedBookId] = useState(bookId);
  const [provider, setProvider] = useState<BookReviewsProvider | undefined>(undefined);
  const [sort, setSort] = useState<ReviewSort>('helpful');
  const [starFilter, setStarFilter] = useState<StarFilter>(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [fontSize, setFontSize] = useState<ReviewFontSize>(readStoredReviewFontSize);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [autoScanning, setAutoScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [meta, setMeta] = useState<Omit<BookReviewsResponse, 'reviews'> | null>(null);
  const [reviews, setReviews] = useState<BookReviewItem[]>([]);
  const requestGenRef = useRef(0);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  if (loadedBookId !== bookId) {
    setLoadedBookId(bookId);
    setProvider(undefined);
    setSort('helpful');
    setStarFilter(0);
    setSearchQuery('');
    setMeta(null);
    setReviews([]);
    setError(null);
  }

  const activeProvider: BookReviewsProvider | undefined =
    provider ??
    (meta?.source === 'audible' || meta?.source === 'hardcover' ? meta.source : undefined);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    const gen = ++requestGenRef.current;
    setLoading(true);
    setLoadingMore(false);
    setAutoScanning(false);
    setError(null);

    const run = async () => {
      try {
        const res = await api.getBookReviews(bookId, {
          region,
          page: 1,
          sort,
          provider,
          star: starFilter > 0 ? starFilter : undefined,
        });
        if (cancelled || requestGenRef.current !== gen) return;
        const { reviews: firstItems, ...rest } = res;
        setMeta(rest);
        setReviews(firstItems);
        setLoading(false);

        const resolvedProvider =
          provider ?? (res.source === 'audible' || res.source === 'hardcover' ? res.source : null);

        // For Audible star filters, progressively scan additional batches until we have ~15 matches
        if (
          resolvedProvider === 'audible' &&
          starFilter > 0 &&
          res.hasMore &&
          firstItems.length < 15
        ) {
          setAutoScanning(true);
          let currentPage = res.page;
          let hasMore: boolean = res.hasMore;
          const seen = new Set(firstItems.map((r) => r.id));
          let collectedCount = firstItems.length;
          const maxFollowUpBatches = 4;

          for (let batch = 0; batch < maxFollowUpBatches; batch++) {
            if (cancelled || requestGenRef.current !== gen || !hasMore || collectedCount >= 15)
              break;
            const nextRes = await api.getBookReviews(bookId, {
              region,
              page: currentPage + 1,
              sort,
              provider: 'audible',
              star: starFilter,
            });
            if (cancelled || requestGenRef.current !== gen) return;
            currentPage = nextRes.page;
            hasMore = nextRes.hasMore;

            const fresh: BookReviewItem[] = [];
            for (const item of nextRes.reviews) {
              if (!seen.has(item.id)) {
                seen.add(item.id);
                fresh.push(item);
              }
            }
            if (fresh.length > 0) {
              collectedCount += fresh.length;
              setReviews((prev) => [...prev, ...fresh]);
            }
            setMeta((prev) => (prev ? { ...prev, page: currentPage, hasMore } : prev));
          }
        }
      } catch (err) {
        if (!cancelled && requestGenRef.current === gen) {
          setError(err instanceof Error ? err.message : 'Failed to load reviews');
        }
      } finally {
        if (!cancelled && requestGenRef.current === gen) {
          setLoading(false);
          setAutoScanning(false);
        }
      }
    };

    void run();
    return () => {
      cancelled = true;
      requestGenRef.current += 1;
    };
  }, [isOpen, bookId, region, sort, provider, starFilter]);

  const handleLoadMore = useCallback(async () => {
    if (!meta?.hasMore || loadingMore) return;
    const gen = ++requestGenRef.current;
    setLoadingMore(true);
    setError(null);
    try {
      const nextPage = meta.page + 1;
      const res = await api.getBookReviews(bookId, {
        region,
        page: nextPage,
        sort,
        provider: activeProvider,
        star: starFilter > 0 ? starFilter : undefined,
      });
      if (requestGenRef.current !== gen) return;
      setMeta((prev) =>
        prev
          ? { ...prev, page: res.page, hasMore: res.hasMore }
          : {
              source: res.source,
              availableProviders: res.availableProviders,
              region: res.region,
              sourceUrl: res.sourceUrl,
              overallRating: res.overallRating,
              performanceRating: res.performanceRating,
              storyRating: res.storyRating,
              ratingCount: res.ratingCount,
              starCounts: res.starCounts,
              page: res.page,
              hasMore: res.hasMore,
            }
      );
      setReviews((prev) => {
        const seen = new Set(prev.map((r) => r.id));
        const merged = [...prev];
        for (const item of res.reviews) {
          if (!seen.has(item.id)) {
            seen.add(item.id);
            merged.push(item);
          }
        }
        return merged;
      });
    } catch (err) {
      if (requestGenRef.current !== gen) return;
      setError(err instanceof Error ? err.message : 'Failed to load more reviews');
    } finally {
      if (requestGenRef.current === gen) {
        setLoadingMore(false);
      }
    }
  }, [activeProvider, bookId, loadingMore, meta, region, sort, starFilter]);

  const filteredReviews = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return reviews.filter((r) => {
      if (starFilter > 0) {
        const rounded = r.overallRating != null ? Math.round(r.overallRating) : 0;
        if (rounded !== starFilter) return false;
      }
      if (q) {
        const inTitle = r.title?.toLowerCase().includes(q) ?? false;
        const inBody = r.body.toLowerCase().includes(q);
        const inAuthor = r.authorName.toLowerCase().includes(q);
        if (!inTitle && !inBody && !inAuthor) return false;
      }
      return true;
    });
  }, [reviews, starFilter, searchQuery]);

  const fontSizeIndex = REVIEW_FONT_SIZE_ORDER.indexOf(fontSize);
  const resolvedFontSizeIndex = fontSizeIndex >= 0 ? fontSizeIndex : 0;
  const activeFontSize = REVIEW_FONT_SIZES[fontSize];
  const canDecreaseFontSize = resolvedFontSizeIndex > 0;
  const canIncreaseFontSize = resolvedFontSizeIndex < REVIEW_FONT_SIZE_ORDER.length - 1;

  const updateFontSize = useCallback((nextIndex: number) => {
    const clamped = Math.max(0, Math.min(REVIEW_FONT_SIZE_ORDER.length - 1, nextIndex));
    const next = REVIEW_FONT_SIZE_ORDER[clamped];
    if (!next) return;
    setFontSize(next);
    writeStoredReviewFontSize(next);
  }, []);

  if (!isOpen) return null;

  const isSwitchingProvider =
    loading && provider != null && meta != null && meta.source !== provider;
  const showFullBodyLoading = (!meta && !error) || isSwitchingProvider;

  return (
    <Modal
      onClose={onClose}
      variant="dialog"
      ariaLabel={`Customer reviews for ${bookTitle}`}
      panelClassName="h-full max-w-2xl rounded-2xl border border-stone-800 bg-stone-900 text-stone-100 shadow-2xl"
    >
      <div className="flex items-center justify-between gap-3 border-b border-stone-800 px-5 py-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <MessageSquare className="h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
            <h2 className="truncate text-base font-semibold text-stone-100">Customer Reviews</h2>
          </div>
          <p className="mt-0.5 truncate text-xs text-stone-400">
            {formatReviewHeaderSubtitle(bookTitle, seriesName, seriesIndex)}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {meta?.availableProviders && meta.availableProviders.length > 1 && (
            <div className="inline-flex rounded-xl border border-stone-800 bg-stone-950/70 p-0.5 text-xs">
              {meta.availableProviders.map((p) => {
                const active = activeProvider === p;
                return (
                  <button
                    key={p}
                    type="button"
                    onClick={() => {
                      if (p === activeProvider) return;
                      setProvider(p);
                      setStarFilter(0);
                    }}
                    className={`rounded-lg px-2.5 py-1 font-medium capitalize transition ${
                      active ? 'bg-amber-500 text-stone-950' : 'text-stone-400 hover:text-stone-200'
                    }`}
                  >
                    {p === 'audible' ? 'Audible' : 'Hardcover'}
                  </button>
                );
              })}
            </div>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close reviews"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-stone-400 transition hover:bg-stone-800 hover:text-stone-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div ref={scrollContainerRef} className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        {showFullBodyLoading ? (
          <div className="flex h-full items-center justify-center gap-2 py-12 text-sm text-stone-400">
            <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
            <span>Loading reviews…</span>
          </div>
        ) : error && !meta ? (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
            {error}
          </div>
        ) : meta ? (
          <div className="space-y-4">
            {(meta.overallRating != null ||
              meta.performanceRating != null ||
              meta.storyRating != null) && (
              <div className="flex flex-wrap items-center gap-2">
                {meta.overallRating != null && (
                  <div className="flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs">
                    <Star
                      className="h-3.5 w-3.5 fill-amber-400 text-amber-400"
                      aria-hidden="true"
                    />
                    <span className="font-semibold tabular-nums text-stone-100">
                      {meta.overallRating.toFixed(1)}
                    </span>
                    <span className="text-stone-400">Overall</span>
                    {meta.ratingCount != null && meta.ratingCount > 0 && (
                      <span className="text-stone-400">
                        ({formatRatingCount(meta.ratingCount)})
                      </span>
                    )}
                  </div>
                )}
                <SubRatingPill label="Performance" value={meta.performanceRating} />
                <SubRatingPill label="Story" value={meta.storyRating} />
              </div>
            )}

            <div className="space-y-2.5">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <div className="relative min-w-0 flex-1">
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-stone-500"
                    aria-hidden="true"
                  />
                  <ClearableInput
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onClear={() => setSearchQuery('')}
                    placeholder="Search loaded reviews…"
                    aria-label="Search reviews"
                    className="w-full rounded-xl border border-stone-800 bg-stone-950/70 py-1.5 pl-8 pr-8 text-xs text-stone-100 placeholder:text-stone-500 focus:border-amber-500 focus:outline-none"
                  />
                </div>
                <div className="flex items-center justify-between gap-2 sm:justify-end">
                  <div className="inline-flex shrink-0 rounded-xl border border-stone-800 bg-stone-950/70 p-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setSort('helpful')}
                      className={`rounded-lg px-2.5 py-1 font-medium transition ${
                        sort === 'helpful'
                          ? 'bg-amber-500 text-stone-950'
                          : 'text-stone-400 hover:text-stone-200'
                      }`}
                    >
                      Most Helpful
                    </button>
                    <button
                      type="button"
                      onClick={() => setSort('recent')}
                      className={`rounded-lg px-2.5 py-1 font-medium transition ${
                        sort === 'recent'
                          ? 'bg-amber-500 text-stone-950'
                          : 'text-stone-400 hover:text-stone-200'
                      }`}
                    >
                      Most Recent
                    </button>
                  </div>
                  <div
                    role="group"
                    aria-label="Review text size"
                    className="inline-flex shrink-0 items-center rounded-xl border border-stone-800 bg-stone-950/70 p-0.5 text-xs"
                  >
                    <button
                      type="button"
                      disabled={!canDecreaseFontSize}
                      onClick={() => updateFontSize(resolvedFontSizeIndex - 1)}
                      aria-label="Decrease review font size"
                      title="Smaller text"
                      className="inline-flex items-center justify-center rounded-lg px-2 py-1 font-medium text-stone-400 transition hover:bg-stone-800/80 hover:text-stone-100 disabled:cursor-not-allowed disabled:opacity-35"
                    >
                      A−
                    </button>
                    <span
                      aria-live="polite"
                      className="min-w-[1.75rem] text-center text-[11px] font-medium text-stone-300"
                    >
                      {activeFontSize.label}
                    </span>
                    <button
                      type="button"
                      disabled={!canIncreaseFontSize}
                      onClick={() => updateFontSize(resolvedFontSizeIndex + 1)}
                      aria-label="Increase review font size"
                      title="Larger text"
                      className="inline-flex items-center justify-center rounded-lg px-2 py-1 font-medium text-stone-400 transition hover:bg-stone-800/80 hover:text-stone-100 disabled:cursor-not-allowed disabled:opacity-35"
                    >
                      A+
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {([0, 5, 4, 3, 2, 1] as const).map((star) => {
                  const active = starFilter === star;
                  const count = star === 0 ? null : meta.starCounts?.[star];
                  return (
                    <button
                      key={star}
                      type="button"
                      onClick={() => setStarFilter(star)}
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium tabular-nums transition ${
                        active
                          ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                          : 'border-stone-800 bg-stone-950/50 text-stone-400 hover:border-stone-700 hover:text-stone-200'
                      }`}
                    >
                      {star === 0 ? (
                        <span>All</span>
                      ) : (
                        <>
                          <span>{star}</span>
                          <Star
                            className="h-2.5 w-2.5 fill-amber-400 text-amber-400"
                            aria-hidden="true"
                          />
                          {count != null && count > 0 && (
                            <span className="text-stone-500">({formatRatingCount(count)})</span>
                          )}
                        </>
                      )}
                    </button>
                  );
                })}
                <span className="ml-auto text-[11px] tabular-nums text-stone-500">
                  Showing {filteredReviews.length} of {reviews.length} loaded
                </span>
              </div>
            </div>

            {error && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                {error}
              </div>
            )}

            {loading ? (
              <div className="flex items-center justify-center gap-2 py-12 text-sm text-stone-400">
                <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
                <span>Loading reviews…</span>
              </div>
            ) : filteredReviews.length === 0 ? (
              <div className="rounded-xl border border-stone-800 bg-stone-950/40 px-4 py-8 text-center text-xs text-stone-400">
                {reviews.length === 0
                  ? 'No customer reviews were returned for this edition.'
                  : 'No loaded reviews match your filter. Try loading more reviews below.'}
              </div>
            ) : (
              <ul className="space-y-3">
                {filteredReviews.map((review) => {
                  const dateLabel = formatReviewDate(review.submissionDate);
                  return (
                    <li
                      key={review.id}
                      className="rounded-xl border border-stone-800/90 bg-stone-950/50 p-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          {review.overallRating != null && (
                            <span
                              className={`inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-1.5 py-0.5 font-semibold tabular-nums text-amber-300 ${activeFontSize.badgeClass}`}
                            >
                              <Star
                                className="h-3 w-3 fill-amber-400 text-amber-400"
                                aria-hidden="true"
                              />
                              {review.overallRating.toFixed(1)}
                            </span>
                          )}
                          {review.title && (
                            <h3
                              className={`font-semibold text-stone-100 ${activeFontSize.titleClass}`}
                            >
                              {review.title}
                            </h3>
                          )}
                        </div>
                        {dateLabel && (
                          <span className={`text-stone-500 ${activeFontSize.metaClass}`}>
                            {dateLabel}
                          </span>
                        )}
                      </div>

                      <div
                        className={`mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-stone-400 ${activeFontSize.metaClass}`}
                      >
                        <span>By {review.authorName}</span>
                        {review.performanceRating != null && (
                          <span>Performance {review.performanceRating.toFixed(1)}★</span>
                        )}
                        {review.storyRating != null && (
                          <span>Story {review.storyRating.toFixed(1)}★</span>
                        )}
                      </div>

                      <p
                        className={`mt-2.5 whitespace-pre-line leading-relaxed text-stone-300 ${activeFontSize.bodyClass}`}
                      >
                        {review.body}
                      </p>

                      {review.helpfulCount != null && review.helpfulCount > 0 && (
                        <div
                          className={`mt-2.5 inline-flex items-center gap-1 text-stone-500 ${activeFontSize.metaClass}`}
                        >
                          <ThumbsUp className="h-3 w-3" aria-hidden="true" />
                          <span>
                            {review.helpfulCount.toLocaleString()}{' '}
                            {review.helpfulCount === 1 ? 'person' : 'people'} found this helpful
                          </span>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}

            {loading ? null : autoScanning ? (
              <div className="flex items-center justify-center gap-2 pt-1 text-xs text-stone-400">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
                <span>Scanning more Audible reviews…</span>
              </div>
            ) : meta.hasMore ? (
              <LoadMoreSentinel
                hasMore={meta.hasMore}
                loading={loadingMore}
                onLoadMore={() => void handleLoadMore()}
                scrollRootRef={scrollContainerRef}
                label="Load more reviews"
                loadingLabel="Loading more…"
                className="flex justify-center pt-1"
                buttonClassName="inline-flex items-center gap-2 rounded-xl border border-stone-700 bg-stone-800/80 px-4 py-2 text-xs font-medium text-stone-200 transition hover:border-stone-600 hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-50"
                spinnerClassName="h-3.5 w-3.5 animate-spin text-amber-400"
              />
            ) : reviews.length > 0 ? (
              <p className="pt-1 text-center text-[11px] text-stone-500">
                All {reviews.length.toLocaleString()} written{' '}
                {reviews.length === 1 ? 'review' : 'reviews'} loaded
              </p>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="flex items-center justify-between gap-3 border-t border-stone-800 px-5 py-3">
        {!isSwitchingProvider && meta?.sourceUrl ? (
          <a
            href={meta.sourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-400 transition hover:text-amber-300"
          >
            <span>View all on {meta.source === 'hardcover' ? 'Hardcover' : 'Audible'}</span>
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        ) : (
          <span />
        )}
        <button
          type="button"
          onClick={onClose}
          className="rounded-xl border border-stone-700 bg-stone-800 px-3.5 py-1.5 text-xs font-medium text-stone-200 transition hover:bg-stone-700"
        >
          Close
        </button>
      </div>
    </Modal>
  );
}
