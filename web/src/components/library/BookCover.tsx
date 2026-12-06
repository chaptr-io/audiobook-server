import { BookOpen } from 'lucide-react';
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useDownloadsOptional } from '../../context/DownloadsContext';
import { buildCoverUrl, type CoverSize } from '../../lib/cover-url';

export { buildCoverUrl, type CoverSize };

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
  const skipFade = disableFade || priority;
  const [loaded, setLoaded] = useState(skipFade);
  const downloads = useDownloadsOptional();
  const resolvedBookId = bookId ?? extractCoverBookId(coverUrl);
  const localCoverUrl = resolvedBookId
    ? (downloads?.getDownload(resolvedBookId)?.localCoverObjectUrl ?? null)
    : null;

  const networkSrc = buildCoverUrl(coverUrl, { version: coverVersion, size });
  const preferLocal = Boolean(
    localCoverUrl && !localImgFailed && (!downloads?.isOnline || imgFailed)
  );
  const src = preferLocal ? localCoverUrl : !imgFailed ? networkSrc : null;

  useEffect(() => {
    setImgFailed(false);
    setLocalImgFailed(false);
  }, [networkSrc, localCoverUrl]);

  // Synchronously check browser cache before paint so cached covers appear on frame 1 with zero flash
  useLayoutEffect(() => {
    if (skipFade || !src) {
      setLoaded(true);
      return;
    }
    const el = imgRef.current;
    if (el?.complete && el.naturalWidth > 0) {
      setLoaded(true);
      return;
    }
    setLoaded(false);
  }, [src, skipFade]);

  useEffect(() => {
    if (loaded || skipFade || !src) return;
    const timer = window.setTimeout(() => setLoaded(true), 450);
    return () => window.clearTimeout(timer);
  }, [loaded, skipFade, src]);

  const resolvedDecoding = decoding ?? (priority ? 'sync' : 'async');
  const fadeClass = skipFade
    ? ''
    : `transition-opacity duration-150 ${loaded ? 'opacity-100' : 'opacity-0'}`;

  if (src) {
    return (
      <img
        ref={imgRef}
        src={src}
        alt={decorative ? '' : title}
        aria-hidden={decorative || undefined}
        loading={priority ? 'eager' : 'lazy'}
        decoding={resolvedDecoding}
        fetchPriority={priority ? 'high' : 'auto'}
        onLoad={() => {
          setLoaded(true);
          onImageLoad?.();
        }}
        onError={() => {
          if (src === localCoverUrl) {
            setLocalImgFailed(true);
            onImageError?.();
            return;
          }
          setImgFailed(true);
          if (!localCoverUrl || localImgFailed) {
            onImageError?.();
          }
        }}
        className={`h-full w-full ${objectFit === 'fill' ? 'object-fill' : 'object-cover'} ${fadeClass} ${className}`}
      />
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
