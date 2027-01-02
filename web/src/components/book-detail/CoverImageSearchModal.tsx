import { ExternalLink, ImageOff, Loader2, Search, X } from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api } from '../../lib/api';
import { sanitizeHttpUrl } from '../../lib/external-links';
import type { BookDetail, BookSummary } from '../../types/api';
import { ClearableInput } from '../ui/ClearableInput';
import { Modal } from '../ui/Modal';

interface CoverImageResult {
  title: string;
  imageUrl: string;
  thumbnailUrl: string;
  width: number | null;
  height: number | null;
  sourceUrl: string | null;
}

interface CoverImageSearchModalProps {
  detail: BookDetail;
  onClose: () => void;
  onCoverUpdated: (
    updatedSummary: BookSummary,
    sidecarWritten: boolean,
    statusText: string
  ) => void;
  onStatusMsg: (msg: string | null) => void;
}

function buildDefaultCoverQuery(detail: BookDetail): string {
  const parts: string[] = [];
  const title = detail.title.trim();
  const author = detail.author?.trim() ?? '';
  if (title) parts.push(title);
  if (author && !title.toLowerCase().includes(author.toLowerCase())) {
    parts.push(author);
  }
  parts.push('audiobook cover');
  return parts.join(' ');
}

export function CoverImageSearchModal({
  detail,
  onClose,
  onCoverUpdated,
  onStatusMsg,
}: CoverImageSearchModalProps) {
  const [query, setQuery] = useState(() => buildDefaultCoverQuery(detail));
  const [results, setResults] = useState<CoverImageResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [importingUrl, setImportingUrl] = useState<string | null>(null);
  const [failedThumbs, setFailedThumbs] = useState<Record<string, boolean>>({});
  const searchIdRef = useRef(0);
  const searchAbortRef = useRef<AbortController | null>(null);
  const importingRef = useRef(false);

  const runSearch = useCallback(async (searchText: string) => {
    const trimmed = searchText.trim();
    if (!trimmed) return;
    searchAbortRef.current?.abort();
    const controller = new AbortController();
    searchAbortRef.current = controller;
    const reqId = ++searchIdRef.current;
    setLoading(true);
    setError(null);
    try {
      const res = await api.searchCoverImages(trimmed, controller.signal);
      if (reqId !== searchIdRef.current) return;
      setResults(res.results);
      setFailedThumbs({});
    } catch (err) {
      if (controller.signal.aborted || reqId !== searchIdRef.current) return;
      setError(err instanceof ApiError ? err.message : 'Image search failed');
      setResults([]);
    } finally {
      if (reqId === searchIdRef.current) {
        setLoading(false);
      }
    }
  }, []);

  const detailRef = useRef(detail);
  detailRef.current = detail;

  useEffect(() => {
    const defaultQuery = buildDefaultCoverQuery(detailRef.current);
    setQuery(defaultQuery);
    void runSearch(defaultQuery);
    return () => {
      searchIdRef.current += 1;
      searchAbortRef.current?.abort();
      searchAbortRef.current = null;
    };
  }, [detail.id, runSearch]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void runSearch(query);
  };

  const handleSelectImage = async (item: CoverImageResult) => {
    if (importingRef.current || importingUrl) return;
    importingRef.current = true;
    setImportingUrl(item.imageUrl);
    setError(null);
    onStatusMsg(null);
    try {
      const res = await api.importBookCoverFromUrl(detail.id, item.imageUrl, true);
      const updatedSummary: BookSummary = {
        ...detail,
        hasCover: true,
        coverUrl: res.coverUrl,
        coverPalette: res.coverPalette ?? null,
      };
      onCoverUpdated(
        updatedSummary,
        Boolean(res.sidecarWritten),
        res.sidecarWritten
          ? 'Cover updated from web search and saved alongside audiobook.'
          : 'Cover updated from web search into cache.'
      );
      onClose();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Failed to import that image. Try selecting another result.'
      );
    } finally {
      importingRef.current = false;
      setImportingUrl(null);
    }
  };

  return (
    <Modal
      onClose={onClose}
      disableClose={Boolean(importingUrl)}
      ariaLabelledBy="cover-image-search-title"
      panelClassName="theme-modal-shadow max-w-3xl rounded-2xl border border-stone-800 bg-stone-900 text-stone-100"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-3 border-b border-stone-800 px-4 py-3">
        <div className="min-w-0">
          <h2
            id="cover-image-search-title"
            className="truncate text-sm font-semibold text-stone-100"
          >
            Search Cover Images
          </h2>
          <p className="truncate text-xs text-stone-400">
            Tap any image to set it as the cover for {detail.title}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          disabled={Boolean(importingUrl)}
          aria-label="Close cover search"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-stone-800 bg-stone-950/70 text-stone-300 transition hover:border-stone-700 hover:text-stone-100 disabled:opacity-50"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Search bar */}
      <form onSubmit={handleSubmit} className="border-b border-stone-800 px-4 py-3">
        <div className="flex items-center gap-2">
          <ClearableInput
            id="cover-image-search-input"
            name="coverImageQuery"
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onClear={() => setQuery('')}
            clearLabel="Clear search query"
            placeholder="Search for cover art..."
            wrapperClassName="min-w-0 flex-1"
            className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 outline-none focus:border-amber-500"
          />
          <button
            type="submit"
            disabled={loading || !query.trim() || Boolean(importingUrl)}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-2 text-sm font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-50"
          >
            {loading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Search className="h-4 w-4" />
            )}
            <span>Search</span>
          </button>
        </div>

        {results.length > 0 && !loading && (
          <div className="mt-2 flex items-center justify-end text-xs text-stone-400">
            <span>{results.length} results</span>
          </div>
        )}

        {error && (
          <p className="mt-2 rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-xs text-red-300">
            {error}
          </p>
        )}
      </form>

      {/* Results grid */}
      <div className="min-h-[16rem] flex-1 overflow-y-auto p-4">
        {loading ? (
          <div className="flex h-64 flex-col items-center justify-center gap-2 text-stone-400">
            <Loader2 className="h-6 w-6 animate-spin text-amber-400" />
            <span className="text-xs">Searching for cover images...</span>
          </div>
        ) : results.length === 0 ? (
          <div className="flex h-64 flex-col items-center justify-center gap-2 text-center text-stone-400">
            <Search className="h-6 w-6 opacity-50" />
            <p className="text-sm font-medium text-stone-300">No images found</p>
            <p className="max-w-xs text-xs">
              Try shortening the query or removing &ldquo;audiobook cover&rdquo;.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
            {results.map((item) => {
              const isImporting = importingUrl === item.imageUrl;
              const thumbFailed = failedThumbs[item.imageUrl];
              return (
                <div
                  key={item.imageUrl}
                  className="group relative flex flex-col overflow-hidden rounded-xl border border-stone-800 bg-stone-950 transition hover:border-amber-500/70"
                >
                  <button
                    type="button"
                    disabled={Boolean(importingUrl)}
                    onClick={() => void handleSelectImage(item)}
                    className="relative aspect-square w-full overflow-hidden bg-stone-950 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 disabled:cursor-wait"
                  >
                    {thumbFailed ? (
                      <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-stone-500">
                        <ImageOff className="h-5 w-5" />
                        <span className="text-[11px]">Preview unavailable</span>
                      </div>
                    ) : (
                      <img
                        src={item.thumbnailUrl}
                        alt={item.title}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        onError={() =>
                          setFailedThumbs((prev) => ({ ...prev, [item.imageUrl]: true }))
                        }
                        className="h-full w-full object-cover transition duration-200 group-hover:scale-105"
                      />
                    )}

                    {item.width && item.height && (
                      <span className="pointer-events-none absolute bottom-1.5 left-1.5 rounded bg-stone-950/85 px-1.5 py-0.5 text-[10px] font-medium text-stone-200 backdrop-blur-sm">
                        {item.width}×{item.height}
                      </span>
                    )}

                    {isImporting && (
                      <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-stone-950/80 text-amber-400 backdrop-blur-xs">
                        <Loader2 className="h-6 w-6 animate-spin" />
                        <span className="text-xs font-medium text-stone-100">Importing...</span>
                      </div>
                    )}
                  </button>

                  <div className="flex items-center justify-between gap-1 border-t border-stone-800/80 px-2 py-1.5">
                    <span className="truncate text-[11px] text-stone-400" title={item.title}>
                      {item.title}
                    </span>
                    {sanitizeHttpUrl(item.sourceUrl) && (
                      <a
                        href={sanitizeHttpUrl(item.sourceUrl)!}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Open source page"
                        aria-label="Open source page"
                        onClick={(e) => e.stopPropagation()}
                        className="shrink-0 text-stone-500 transition hover:text-amber-400"
                      >
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );
}
