import { BookOpen } from 'lucide-react';
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useBookLocalCoverUrl, useIsOnline } from '../../context/DownloadsContext';
import { ensureFreshSessionDetailed } from '../../lib/api/client';
import { buildCoverUrl, type CoverSize } from '../../lib/cover-url';

export { buildCoverUrl };

const COVER_BOOK_ID_RE = /\/api\/books\/([^/?#]+)\/cover(?:$|[?#])/;

function extractCoverBookId(coverUrl: string | null): string | null {
  if (!coverUrl) return null;
  const match = COVER_BOOK_ID_RE.exec(coverUrl);
  return match?.[1] ? decodeURIComponent(match[1]) : null;
}

interface BookCoverProps {
  bookId?: string;
  title: string;
  author?: string | null;
  coverUrl: string | null;
  coverVersion?: number;
  size?: CoverSize;
  srcSet?: string;
  sizes?: string;
  priority?: boolean;
  decoding?: 'async' | 'sync' | 'auto';
  className?: string;
  objectFit?: 'cover' | 'fill';
  decorative?: boolean;
  disableFade?: boolean;
  onImageLoad?: () => void;
  onImageError?: () => void;
}

const PALETTES = [
  'from-amber-900/80 via-stone-900 to-stone-950',
  'from-emerald-900/80 via-stone-900 to-stone-950',
  'from-sky-900/80 via-stone-900 to-stone-950',
  'from-rose-900/80 via-stone-900 to-stone-950',
  'from-indigo-900/80 via-stone-900 to-stone-950',
  'from-teal-900/80 via-stone-900 to-stone-950',
];

function pickPalette(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return PALETTES[Math.abs(hash) % PALETTES.length]!;
}

export const BookCover = memo(function BookCover({
  bookId,
  title,
  author,
  coverUrl,
  coverVersion = 0,
  size = 'thumb',
  srcSet,
  sizes,
  priority = false,
  decoding,
  className = '',
  objectFit = 'cover',
  decorative = false,
  disableFade = false,
  onImageLoad,
  onImageError,
}: BookCoverProps) {
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [imgFailed, setImgFailed] = useState(false);
  const [localImgFailed, setLocalImgFailed] = useState(false);
  const [retryAttempt, setRetryAttempt] = useState(0);
  const skipFade = disableFade || priority;
  const [loaded, setLoaded] = useState(false);
  const [isRectangular, setIsRectangular] = useState(false);
  const isOnline = useIsOnline();
  const resolvedBookId = bookId ?? extractCoverBookId(coverUrl);
  const localCoverUrl = useBookLocalCoverUrl(resolvedBookId);

  const networkSrc = buildCoverUrl(coverUrl, { version: coverVersion, size });
  const preferLocal = Boolean(localCoverUrl && !localImgFailed && (!isOnline || imgFailed));
  const src = preferLocal ? localCoverUrl : !imgFailed ? networkSrc : null;

  useEffect(() => {
    setImgFailed(false);
    setLocalImgFailed(false);
    setRetryAttempt(0);
  }, [networkSrc, localCoverUrl]);

  // Recover automatically when connectivity returns after an offline/transient failure.
  useEffect(() => {
    if (isOnline) {
      setImgFailed(false);
      setRetryAttempt(0);
    }
  }, [isOnline]);

  // Single retry for transient network errors or expired auth cookies on /api/ covers
  // so covers don't stay stuck on placeholders when the access_token cookie expires.
  // Skip when a working localCoverUrl is already being served so we don't flash it away.
  useEffect(() => {
    if (!imgFailed || !isOnline || !networkSrc || retryAttempt >= 1 || preferLocal) return;
    let cancelled = false;
    let timer: number | undefined;

    const scheduleRetry = (delayMs: number) => {
      timer = window.setTimeout(() => {
        if (cancelled) return;
        setRetryAttempt((n) => n + 1);
        setImgFailed(false);
      }, delayMs);
    };

    if (networkSrc.startsWith('/api/')) {
      void ensureFreshSessionDetailed(30_000).then((result) => {
        if (cancelled) return;
        if (result === 'ok') {
          scheduleRetry(0);
        } else if (result === 'transient_error') {
          scheduleRetry(1500);
        } else {
          if (!localCoverUrl || localImgFailed) {
            onImageError?.();
          }
        }
      });
    } else {
      scheduleRetry(1500);
    }

    return () => {
      cancelled = true;
      if (timer !== undefined) {
        window.clearTimeout(timer);
      }
    };
  }, [
    imgFailed,
    isOnline,
    networkSrc,
    preferLocal,
    retryAttempt,
    localCoverUrl,
    localImgFailed,
    onImageError,
  ]);

  const checkAspect = (el: HTMLImageElement | null) => {
    if (!el || el.naturalWidth <= 0 || el.naturalHeight <= 0) {
      setIsRectangular(false);
      return;
    }
    const maxDim = Math.max(el.naturalWidth, el.naturalHeight);
    setIsRectangular(Math.abs(el.naturalWidth - el.naturalHeight) / maxDim > 0.1);
  };

  // Synchronously check browser cache before paint so cached covers appear on frame 1 with zero flash
  useLayoutEffect(() => {
    if (!src) {
      setLoaded(false);
      setIsRectangular(false);
      return;
    }
    const el = imgRef.current;
    if (el?.complete && el.naturalWidth > 0) {
      setLoaded(true);
      checkAspect(el);
      return;
    }
    setLoaded(false);
    setIsRectangular(false);
  }, [src]);

  const resolvedDecoding = decoding ?? (priority ? 'sync' : 'async');
  const fadeClass = skipFade
    ? loaded
      ? 'opacity-100'
      : 'opacity-0'
    : `transition-opacity duration-150 ${loaded ? 'opacity-100' : 'opacity-0'}`;

  if (src) {
    const useBlurredBackdrop = isRectangular && objectFit === 'cover' && !decorative;
    const effectiveSrcSet = src !== localCoverUrl ? srcSet : undefined;
    const effectiveSizes = effectiveSrcSet ? sizes : undefined;
    const imgEl = (
      <img
        key={retryAttempt > 0 ? retryAttempt : undefined}
        ref={imgRef}
        src={src}
        srcSet={effectiveSrcSet}
        sizes={effectiveSizes}
        alt={decorative ? '' : title}
        aria-hidden={decorative || undefined}
        loading={priority ? 'eager' : 'lazy'}
        decoding={resolvedDecoding}
        fetchPriority={priority ? 'high' : 'auto'}
        onLoad={(e) => {
          setLoaded(true);
          checkAspect(e.currentTarget);
          onImageLoad?.();
        }}
        onError={() => {
          if (src === localCoverUrl) {
            setLocalImgFailed(true);
            onImageError?.();
            return;
          }
          setImgFailed(true);
          const hasWorkingLocalFallback = Boolean(localCoverUrl && !localImgFailed);
          const willRetryCover =
            isOnline && retryAttempt < 1 && Boolean(networkSrc) && !hasWorkingLocalFallback;
          if (!willRetryCover && !hasWorkingLocalFallback) {
            onImageError?.();
          }
        }}
        className={
          useBlurredBackdrop
            ? `relative h-full w-full object-contain ${fadeClass}`
            : `h-full w-full ${objectFit === 'fill' ? 'object-fill' : 'object-cover'} ${fadeClass}`
        }
      />
    );

    return (
      <div
        className={`relative isolate h-full w-full overflow-hidden ${useBlurredBackdrop ? 'bg-stone-950' : ''} ${className}`}
      >
        {useBlurredBackdrop && (
          <img
            src={src}
            srcSet={effectiveSrcSet}
            sizes={effectiveSizes}
            alt=""
            aria-hidden="true"
            decoding="async"
            className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover opacity-60 blur-md"
          />
        )}
        {imgEl}
      </div>
    );
  }

  if (decorative) {
    return (
      <div
        aria-hidden="true"
        className={`h-full w-full bg-gradient-to-br ${pickPalette(title)} ${className}`}
      />
    );
  }

  return (
    <div
      className={`flex h-full w-full flex-col justify-between bg-gradient-to-br p-4 text-left ${pickPalette(
        title
      )} ${className}`}
    >
      <BookOpen className="h-6 w-6 text-amber-400/70" />
      <div className="space-y-1">
        <p className="line-clamp-3 text-sm font-semibold leading-snug text-stone-100">{title}</p>
        {author && <p className="line-clamp-1 text-xs text-stone-400">{author}</p>}
      </div>
    </div>
  );
});
