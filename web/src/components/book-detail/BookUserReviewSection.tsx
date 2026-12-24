import { Check, ChevronDown, ChevronUp, Lock, Star, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { booksApi } from '../../lib/api/books';
import { ConfirmModal } from '../ui/ConfirmModal';
import { StarRatingInput } from '../ui/StarRatingInput';

interface BookUserReviewSectionProps {
  bookId: string;
  initialRating: number | null;
  initialReview: string | null;
  updatedAt: string | null;
  hardcoverLinked?: boolean;
  hardcoverSyncReviews?: boolean;
  defaultOpen?: boolean;
  onUpdated?: (next: {
    rating: number | null;
    review: string | null;
    updatedAt: string | null;
  }) => void;
}

export function BookUserReviewSection({
  bookId,
  initialRating,
  initialReview,
  updatedAt,
  hardcoverLinked = false,
  hardcoverSyncReviews = false,
  defaultOpen = false,
  onUpdated,
}: BookUserReviewSectionProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [rating, setRating] = useState<number | null>(initialRating);
  const [review, setReview] = useState<string>(initialReview ?? '');
  const [savedReview, setSavedReview] = useState<string>(initialReview ?? '');
  const [saving, setSaving] = useState(false);
  const [savedToast, setSavedToast] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isEditingReview, setIsEditingReview] = useState(Boolean(initialReview));
  const [confirmAction, setConfirmAction] = useState<'all' | 'rating' | null>(null);

  const bookIdRef = useRef(bookId);
  bookIdRef.current = bookId;
  const prevBookIdRef = useRef(bookId);
  const reviewRef = useRef(review);
  reviewRef.current = review;
  const savedReviewRef = useRef(savedReview);
  savedReviewRef.current = savedReview;
  const savedToastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setRating(initialRating);
  }, [bookId, initialRating]);

  useEffect(() => {
    const nextInitial = initialReview ?? '';
    if (prevBookIdRef.current !== bookId) {
      prevBookIdRef.current = bookId;
      setReview(nextInitial);
      setSavedReview(nextInitial);
      setIsEditingReview(Boolean(initialReview));
      setConfirmAction(null);
      setError(null);
      setSaving(false);
      setSavedToast(false);
      if (savedToastTimerRef.current !== null) {
        window.clearTimeout(savedToastTimerRef.current);
        savedToastTimerRef.current = null;
      }
      return;
    }
    if (reviewRef.current === savedReviewRef.current) {
      setReview(nextInitial);
      setSavedReview(nextInitial);
      if (nextInitial) {
        setIsEditingReview(true);
      }
    } else {
      setSavedReview(nextInitial);
    }
  }, [bookId, initialReview]);

  useEffect(() => {
    return () => {
      if (savedToastTimerRef.current !== null) {
        window.clearTimeout(savedToastTimerRef.current);
      }
    };
  }, []);

  const showSavedFeedback = () => {
    setSavedToast(true);
    if (savedToastTimerRef.current !== null) {
      window.clearTimeout(savedToastTimerRef.current);
    }
    savedToastTimerRef.current = window.setTimeout(() => {
      setSavedToast(false);
      savedToastTimerRef.current = null;
    }, 1800);
  };

  const applyRatingChange = async (nextRating: number | null) => {
    const targetBookId = bookId;
    const prevRating = rating;
    setRating(nextRating);
    setError(null);
    setSaving(true);
    try {
      const res = await booksApi.saveBookUserRating(targetBookId, { rating: nextRating });
      if (bookIdRef.current !== targetBookId) return;
      setRating(res.rating);
      setConfirmAction(null);
      onUpdated?.({ rating: res.rating, review: res.review, updatedAt: res.updatedAt });
      showSavedFeedback();
    } catch (err) {
      if (bookIdRef.current !== targetBookId) return;
      setRating(prevRating);
      setError(err instanceof Error ? err.message : 'Failed to save rating');
    } finally {
      if (bookIdRef.current === targetBookId) {
        setSaving(false);
      }
    }
  };

  const handleRatingChange = (nextRating: number | null) => {
    if (nextRating === null && rating !== null) {
      setConfirmAction('rating');
      return;
    }
    void applyRatingChange(nextRating);
  };

  const handleSaveReview = async () => {
    const targetBookId = bookId;
    setError(null);
    setSaving(true);
    try {
      const trimmed = review.trim();
      const res = await booksApi.saveBookUserRating(targetBookId, {
        review: trimmed.length > 0 ? trimmed : null,
      });
      if (bookIdRef.current !== targetBookId) return;
      setReview(res.review ?? '');
      setSavedReview(res.review ?? '');
      if (!res.review) setIsEditingReview(false);
      onUpdated?.({ rating: res.rating, review: res.review, updatedAt: res.updatedAt });
      showSavedFeedback();
    } catch (err) {
      if (bookIdRef.current !== targetBookId) return;
      setError(err instanceof Error ? err.message : 'Failed to save review');
    } finally {
      if (bookIdRef.current === targetBookId) {
        setSaving(false);
      }
    }
  };

  const handleClearAll = async () => {
    const targetBookId = bookId;
    setError(null);
    setSaving(true);
    try {
      await booksApi.deleteBookUserRating(targetBookId);
      if (bookIdRef.current !== targetBookId) return;
      setRating(null);
      setReview('');
      setSavedReview('');
      setIsEditingReview(false);
      setConfirmAction(null);
      onUpdated?.({ rating: null, review: null, updatedAt: null });
    } catch (err) {
      if (bookIdRef.current !== targetBookId) return;
      setError(err instanceof Error ? err.message : 'Failed to clear rating');
    } finally {
      if (bookIdRef.current === targetBookId) {
        setSaving(false);
      }
    }
  };

  const reviewDirty = review.trim() !== savedReview.trim();

  return (
    <div className="rounded-xl border border-stone-800/90 bg-stone-900/70">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-stone-800/40 ${
          open ? 'rounded-t-xl' : 'rounded-xl'
        }`}
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <Star className="h-4 w-4 shrink-0 text-amber-400" />
          <span className="text-sm font-semibold text-stone-100">My Rating &amp; Review</span>
          {rating !== null && (
            <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-medium text-amber-300">
              {rating} ★
            </span>
          )}
          <span
            className="inline-flex items-center gap-1 rounded-full bg-stone-800 px-2.5 py-0.5 text-xs font-medium text-stone-300"
            title="Only visible to your account"
          >
            <Lock className="h-3 w-3" />
            Private
          </span>
        </div>
        {open ? (
          <ChevronUp className="h-4 w-4 shrink-0 text-stone-400" />
        ) : (
          <ChevronDown className="h-4 w-4 shrink-0 text-stone-400" />
        )}
      </button>

      {open && (
        <div className="border-t border-stone-800/80 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <StarRatingInput
              value={rating}
              onChange={handleRatingChange}
              disabled={saving}
              size="lg"
            />
            <div className="flex items-center gap-2">
              {savedToast && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-500">
                  <Check className="h-3.5 w-3.5" />
                  Saved
                </span>
              )}
              {(rating !== null || savedReview.length > 0) && (
                <button
                  type="button"
                  onClick={() => setConfirmAction('all')}
                  disabled={saving}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-destructive disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Clear
                </button>
              )}
            </div>
          </div>

          {hardcoverLinked && (
            <p className="mt-2 text-[11px] text-muted-foreground">
              {hardcoverSyncReviews
                ? 'Star rating and written review sync to Hardcover (Hardcover reviews are public).'
                : 'Star rating syncs to Hardcover; written review stays private.'}
            </p>
          )}

          {!isEditingReview ? (
            <div className="mt-3">
              <button
                type="button"
                onClick={() => setIsEditingReview(true)}
                className="text-xs font-medium text-primary hover:underline"
              >
                + Add a private review
              </button>
            </div>
          ) : (
            <div className="mt-3 space-y-2">
              <textarea
                id={`book-user-review-${bookId}`}
                name="bookUserReview"
                value={review}
                onChange={(e) => setReview(e.target.value)}
                placeholder="Write your thoughts about this audiobook..."
                rows={3}
                maxLength={10000}
                disabled={saving}
                className="w-full rounded-lg border border-border/70 bg-background/80 px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground/70 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary/50"
              />
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-muted-foreground">
                  {updatedAt
                    ? `Updated ${new Date(updatedAt).toLocaleDateString()}`
                    : 'Only visible to you'}
                </span>
                <div className="flex items-center gap-2">
                  {reviewDirty && (
                    <button
                      type="button"
                      onClick={() => {
                        setReview(savedReview);
                        if (!savedReview) setIsEditingReview(false);
                      }}
                      disabled={saving}
                      className="rounded-lg border border-border/70 px-3 py-1.5 text-xs font-medium text-muted-foreground hover:bg-muted/50 hover:text-foreground disabled:opacity-50"
                    >
                      Cancel
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleSaveReview}
                    disabled={saving || !reviewDirty}
                    className="rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
                  >
                    {saving ? 'Saving…' : 'Save Review'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {error && <p className="mt-2 text-xs text-destructive">{error}</p>}
        </div>
      )}

      {confirmAction !== null && (
        <ConfirmModal
          title={
            confirmAction === 'rating'
              ? 'Clear star rating?'
              : savedReview.length > 0 && rating !== null
                ? 'Clear rating & review?'
                : savedReview.length > 0
                  ? 'Clear private review?'
                  : 'Clear rating?'
          }
          message={
            confirmAction === 'rating'
              ? 'This will remove your star rating for this book.'
              : savedReview.length > 0
                ? 'This will permanently remove your rating and private review for this book.'
                : 'This will remove your star rating for this book.'
          }
          confirmLabel="Clear"
          confirmingLabel="Clearing…"
          tone="danger"
          busy={saving}
          onConfirm={confirmAction === 'rating' ? () => applyRatingChange(null) : handleClearAll}
          onClose={() => setConfirmAction(null)}
        />
      )}
    </div>
  );
}
