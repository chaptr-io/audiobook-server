import { BookOpen, ExternalLink, Headphones, Loader2, Search, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api } from '../../lib/api';
import { formatDurationLong } from '../../lib/format';
import type {
  HardcoverBookMapping,
  HardcoverEdition,
  HardcoverSearchCandidate,
} from '../../types/api';
import { ClearableInput } from '../ui/ClearableInput';
import { Modal } from '../ui/Modal';
import { Select } from '../ui/Select';

interface HardcoverMatchModalProps {
  isOpen: boolean;
  bookId: string;
  bookTitle: string;
  bookAuthor: string | null;
  currentMapping: HardcoverBookMapping | null;
  onClose: () => void;
  onMatched: (mapping: HardcoverBookMapping, syncMessage?: string) => void;
}

function formatEditionLabel(ed: HardcoverEdition): string {
  const parts: string[] = [];
  if (ed.editionFormat) {
    parts.push(ed.editionFormat);
  } else if (ed.audioSeconds && ed.audioSeconds > 0) {
    parts.push('Audiobook');
  } else if (ed.pages && ed.pages > 0) {
    parts.push('Print/Ebook');
  } else {
    parts.push('Edition');
  }

  if (ed.audioSeconds && ed.audioSeconds > 0) {
    parts.push(formatDurationLong(ed.audioSeconds));
  } else if (ed.pages && ed.pages > 0) {
    parts.push(`${ed.pages} pages`);
  }

  if (ed.asin) parts.push(`ASIN ${ed.asin}`);
  else if (ed.isbn13) parts.push(`ISBN ${ed.isbn13}`);
  else if (ed.isbn10) parts.push(`ISBN ${ed.isbn10}`);

  return parts.join(' • ');
}

function defaultEditionIdForCandidate(cand: HardcoverSearchCandidate): number | null {
  const audioWithLen = cand.editions.find((e) => e.audioSeconds && e.audioSeconds > 0);
  if (audioWithLen) return audioWithLen.id;
  const anyAudio = cand.editions.find((e) =>
    (e.editionFormat ?? '').toLowerCase().includes('audio')
  );
  if (anyAudio) return anyAudio.id;
  return cand.editions[0]?.id ?? null;
}

export function HardcoverMatchModal({
  isOpen,
  bookId,
  bookTitle,
  bookAuthor,
  currentMapping,
  onClose,
  onMatched,
}: HardcoverMatchModalProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<HardcoverSearchCandidate[]>([]);
  const [selectedEditions, setSelectedEditions] = useState<Record<number, number | null>>({});
  const [searching, setSearching] = useState(false);
  const [savingBookId, setSavingBookId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const searchSeqRef = useRef(0);
  const searchAbortRef = useRef<AbortController | null>(null);
  const savingRef = useRef(false);

  const runSearch = useCallback(async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed) return;
    searchAbortRef.current?.abort();
    const controller = new AbortController();
    searchAbortRef.current = controller;
    const seq = ++searchSeqRef.current;
    setSearching(true);
    setError(null);
    try {
      const res = await api.searchHardcoverBooks(trimmed, 8, controller.signal);
      if (seq !== searchSeqRef.current) return;
      setResults(res.items);
      const defaults: Record<number, number | null> = {};
      for (const item of res.items) {
        defaults[item.id] = defaultEditionIdForCandidate(item);
      }
      setSelectedEditions(defaults);
    } catch (err) {
      if (controller.signal.aborted || seq !== searchSeqRef.current) return;
      setResults([]);
      setSelectedEditions({});
      setError(err instanceof ApiError ? err.message : 'Hardcover search failed');
    } finally {
      if (seq === searchSeqRef.current) {
        setSearching(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!isOpen) {
      searchAbortRef.current?.abort();
      searchAbortRef.current = null;
      searchSeqRef.current += 1;
      setResults([]);
      setSelectedEditions({});
      setError(null);
      setSearching(false);
      return;
    }
    const initial = [bookTitle, bookAuthor].filter(Boolean).join(' ').trim();
    setQuery(initial);
    setResults([]);
    setSelectedEditions({});
    setError(null);
    if (initial) {
      void runSearch(initial);
    }
    return () => {
      searchAbortRef.current?.abort();
      searchAbortRef.current = null;
    };
  }, [isOpen, bookId, bookTitle, bookAuthor, runSearch]);

  if (!isOpen) return null;

  const handleSelect = async (cand: HardcoverSearchCandidate, syncNow: boolean) => {
    if (savingRef.current || searching) return;
    savingRef.current = true;
    setSavingBookId(cand.id);
    setError(null);
    try {
      const editionId = selectedEditions[cand.id] ?? defaultEditionIdForCandidate(cand);
      const edition = cand.editions.find((e) => e.id === editionId) ?? null;
      const res = await api.setBookHardcoverMatch(bookId, {
        hardcoverBookId: cand.id,
        hardcoverEditionId: edition?.id ?? null,
        hardcoverSlug: cand.slug,
        hardcoverTitle: cand.title,
        editionAudioSeconds: edition?.audioSeconds ?? null,
        editionPages: edition?.pages ?? null,
        syncNow,
      });
      onMatched(res.mapping, res.syncMessage);
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save Hardcover match');
    } finally {
      savingRef.current = false;
      setSavingBookId(null);
    }
  };

  return (
    <Modal
      onClose={onClose}
      disableClose={savingBookId !== null}
      ariaLabelledBy="hardcover-match-modal-title"
      panelClassName="max-w-2xl rounded-2xl border border-stone-800 bg-stone-900 shadow-2xl"
    >
      <div className="flex shrink-0 items-center justify-between border-b border-stone-800 px-4 py-3">
        <div className="flex items-center gap-2">
          <BookOpen className="h-4 w-4 text-amber-400" />
          <h2 id="hardcover-match-modal-title" className="text-sm font-semibold text-stone-100">
            Match on Hardcover
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          disabled={savingBookId !== null}
          aria-label="Close modal"
          className="rounded-lg p-1 text-stone-400 transition hover:bg-stone-800 hover:text-stone-200 disabled:opacity-50"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void runSearch(query);
        }}
        className="flex shrink-0 items-center gap-2 border-b border-stone-800 px-4 py-3"
      >
        <label htmlFor="hardcover-search-input" className="sr-only">
          Search Hardcover
        </label>
        <ClearableInput
          id="hardcover-search-input"
          name="hardcoverSearch"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onClear={() => setQuery('')}
          placeholder="Search by title or author…"
          leftAdornment={
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
          }
          wrapperClassName="min-w-0 flex-1"
          className="w-full rounded-lg border border-stone-700 bg-stone-950 py-2 pl-9 text-sm text-stone-100 placeholder-stone-500 focus:border-amber-500 focus:outline-none"
        />
        <button
          type="submit"
          disabled={searching || !query.trim()}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-50"
        >
          {searching && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          Search
        </button>
      </form>

      <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-4">
        {error && (
          <div className="rounded-lg border border-rose-500/30 bg-rose-950/30 px-3 py-2 text-xs text-rose-300">
            {error}
          </div>
        )}

        {searching ? (
          <div className="flex items-center justify-center py-10 text-sm text-stone-400">
            <Loader2 className="mr-2 h-4 w-4 animate-spin text-amber-400" />
            Searching Hardcover…
          </div>
        ) : results.length === 0 ? (
          <p className="py-8 text-center text-sm text-stone-400">
            No Hardcover matches found. Try searching with just the book title.
          </p>
        ) : (
          results.map((cand) => {
            const isCurrent = currentMapping?.hardcoverBookId === cand.id;
            const isSaving = savingBookId === cand.id;
            const selectedEdId = selectedEditions[cand.id] ?? '';
            const hasAudioEdition = cand.editions.some(
              (e) =>
                (e.audioSeconds && e.audioSeconds > 0) ||
                (e.editionFormat ?? '').toLowerCase().includes('audio')
            );
            const hcUrl = cand.slug
              ? `https://hardcover.app/books/${encodeURIComponent(cand.slug)}`
              : `https://hardcover.app/books/${cand.id}`;

            return (
              <div
                key={cand.id}
                className={`grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2.5 rounded-xl border p-3 ${
                  isCurrent
                    ? 'border-amber-500/50 bg-amber-500/5'
                    : 'border-stone-800 bg-stone-950/60'
                }`}
              >
                <div className="sm:row-span-2">
                  {cand.coverUrl ? (
                    <img
                      src={cand.coverUrl}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      className="h-20 w-14 shrink-0 rounded-md bg-stone-800 object-cover"
                    />
                  ) : (
                    <div className="flex h-20 w-14 shrink-0 items-center justify-center rounded-md bg-stone-800 text-stone-500">
                      <BookOpen className="h-5 w-5" />
                    </div>
                  )}
                </div>

                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <a
                      href={hcUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-w-0 max-w-full items-center gap-1 text-sm font-semibold text-stone-100 hover:text-amber-300"
                    >
                      <span className="truncate">{cand.title}</span>
                      <ExternalLink className="h-3 w-3 shrink-0 text-stone-400" />
                    </a>
                    {cand.releaseYear && (
                      <span className="text-xs text-stone-400">({cand.releaseYear})</span>
                    )}
                    {hasAudioEdition && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                        <Headphones className="h-2.5 w-2.5" />
                        Audio edition
                      </span>
                    )}
                  </div>
                  {cand.authors.length > 0 && (
                    <p className="mt-0.5 text-xs text-stone-400">{cand.authors.join(', ')}</p>
                  )}
                </div>

                <div className="col-span-2 min-w-0 space-y-2 sm:col-span-1">
                  {cand.editions.length > 0 && (
                    <div>
                      <label htmlFor={`hardcover-edition-${cand.id}`} className="sr-only">
                        Edition for {cand.title}
                      </label>
                      <Select
                        id={`hardcover-edition-${cand.id}`}
                        value={
                          selectedEdId !== null && selectedEdId !== undefined
                            ? String(selectedEdId)
                            : ''
                        }
                        onChange={(v) => {
                          const val = v ? Number.parseInt(v, 10) : null;
                          setSelectedEditions((prev) => ({ ...prev, [cand.id]: val }));
                        }}
                        variant="surface"
                        className="w-full"
                        triggerClassName="border-stone-700"
                        options={cand.editions.map((ed) => ({
                          value: String(ed.id),
                          label: formatEditionLabel(ed),
                        }))}
                      />
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <button
                      type="button"
                      disabled={savingBookId !== null || searching}
                      onClick={() => void handleSelect(cand, true)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-50"
                    >
                      {isSaving && <Loader2 className="h-3 w-3 animate-spin" />}
                      Link &amp; Sync
                    </button>
                    <button
                      type="button"
                      disabled={savingBookId !== null}
                      onClick={() => void handleSelect(cand, false)}
                      className="rounded-lg border border-stone-700 bg-stone-800 px-3 py-1.5 text-xs font-medium text-stone-200 transition hover:bg-stone-700 disabled:opacity-50"
                    >
                      Link Only
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </Modal>
  );
}
