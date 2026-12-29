import { AlertCircle, ArrowLeft, Loader2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { BookMatchPanel } from '../components/library/BookMatchPanel';
import { showFeedbackSonnerToast } from '../components/ui/AppToaster';
import { PageHeader } from '../components/ui/PageHeader';
import { useHeaderBackAction } from '../context/HeaderBackContext';
import { usePlayerActions } from '../context/PlayerContext';
import { ApiError, api } from '../lib/api';
import { readStoredAudibleRegion, writeStoredAudibleRegion } from '../lib/external-links';
import type { AudibleRegion, BatchJob, BookDetail, BookSummary, EmbedJob } from '../types/api';

interface BookMatchPageProps {
  isAdmin: boolean;
  coverVersions: Record<string, number>;
  onBookUpdated: (updated: BookSummary, coverChanged?: boolean) => void;
  onEmbedJobUpdate: (job: EmbedJob) => void;
  onBatchJobStarted: (job: BatchJob) => void;
}

export function BookMatchPage({
  isAdmin,
  coverVersions,
  onBookUpdated,
  onEmbedJobUpdate,
  onBatchJobStarted,
}: BookMatchPageProps) {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const player = usePlayerActions();

  const [detail, setDetail] = useState<BookDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [audibleRegion, setAudibleRegion] = useState<AudibleRegion>(() =>
    readStoredAudibleRegion()
  );

  const bookPath = id ? `/books/${id}` : '/';

  useHeaderBackAction(
    !detail
      ? {
          label: 'Back to book',
          to: bookPath,
        }
      : null
  );

  useEffect(() => {
    if (!id || !isAdmin) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setDetail(null);

    void api
      .getBook(id)
      .then((fresh) => {
        if (cancelled) return;
        setDetail(fresh);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(
          err instanceof ApiError
            ? err.message
            : err instanceof Error
              ? err.message
              : 'Failed to load book details'
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [id, isAdmin]);

  const handleRegionChange = useCallback((nextRegion: AudibleRegion) => {
    setAudibleRegion(nextRegion);
    writeStoredAudibleRegion(nextRegion);
  }, []);

  if (!id) {
    return <Navigate to="/" replace />;
  }

  if (!isAdmin) {
    return <Navigate to={bookPath} replace />;
  }

  if (loading) {
    return (
      <div className="space-y-5 pb-6">
        <PageHeader
          singleRow
          innerClassName="mx-auto max-w-6xl"
          left={
            <div className="flex min-w-0 items-center gap-2.5">
              <Link
                to={bookPath}
                aria-label="Back to book"
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-stone-800 bg-stone-900 text-stone-400 transition hover:border-stone-700 hover:bg-stone-800 hover:text-amber-300"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
              <h1 className="truncate text-lg font-bold text-stone-100">Match Metadata</h1>
            </div>
          }
        />
        <div className="mx-auto flex max-w-6xl items-center justify-center gap-2 py-16 text-xs text-stone-400">
          <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
          Loading book details…
        </div>
      </div>
    );
  }

  if (error || !detail) {
    return (
      <div className="space-y-5 pb-6">
        <PageHeader
          singleRow
          innerClassName="mx-auto max-w-6xl"
          left={
            <div className="flex min-w-0 items-center gap-2.5">
              <Link
                to={bookPath}
                aria-label="Back to book"
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-stone-800 bg-stone-900 text-stone-400 transition hover:border-stone-700 hover:bg-stone-800 hover:text-amber-300"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
              <h1 className="truncate text-lg font-bold text-stone-100">Match Metadata</h1>
            </div>
          }
        />
        <div className="mx-auto max-w-6xl space-y-3">
          <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
            <span>{error ?? 'Book not found'}</span>
          </div>
          <Link
            to={bookPath}
            className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-900 px-3 py-1.5 text-xs font-medium text-stone-200 transition hover:border-amber-500/50 hover:text-amber-300"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to book
          </Link>
        </div>
      </div>
    );
  }

  return (
    <BookMatchPanel
      detail={detail}
      coverVersion={coverVersions[detail.id]}
      initialRegion={audibleRegion}
      onRegionChange={handleRegionChange}
      onBatchJobStarted={onBatchJobStarted}
      onClose={() => {
        void navigate(bookPath);
      }}
      onApplied={(res) => {
        onBookUpdated(res.book, res.coverUpdated);
        player.updateActiveBookMetadata(res.book, res.coverUpdated);
        if (res.embedJob) {
          onEmbedJobUpdate(res.embedJob);
        }
        if (!res.statusLabel) {
          const details: string[] = [];
          if (res.coverUpdated) details.push('updated cover');
          if (res.sidecarWritten) details.push('wrote metadata.json');
          if (res.embedJob) details.push('started metadata embed');
          if (res.coverError) details.push(`cover warning: ${res.coverError}`);
          showFeedbackSonnerToast({
            title: 'Applied matched metadata',
            description: details.length > 0 ? details.join(' • ') : undefined,
            tone: 'success',
          });
        }
        void navigate(`/books/${res.book.id}`);
      }}
    />
  );
}
