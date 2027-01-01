import { AlertCircle, Check, Loader2, Search, Sparkles, UserRound, X } from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api } from '../../lib/api';
import { readStoredAudibleRegion } from '../../lib/external-links';
import type { AudibleRegion, AudnexusAuthorMatch, AuthorDetail } from '../../types/api';
import { ClearableInput } from '../ui/ClearableInput';
import { RichText } from '../ui/RichText';
import { Select } from '../ui/Select';

const REGION_OPTIONS: Array<{ value: AudibleRegion; label: string }> = [
  { value: 'us', label: 'US (.com)' },
  { value: 'uk', label: 'UK (.co.uk)' },
  { value: 'ca', label: 'CA (.ca)' },
  { value: 'au', label: 'AU (.com.au)' },
  { value: 'de', label: 'DE (.de)' },
  { value: 'fr', label: 'FR (.fr)' },
  { value: 'es', label: 'ES (.es)' },
  { value: 'it', label: 'IT (.it)' },
  { value: 'in', label: 'IN (.in)' },
  { value: 'jp', label: 'JP (.co.jp)' },
];

interface AuthorMatchPanelProps {
  author: Pick<AuthorDetail, 'id' | 'name'>;
  stickyOffset?: 'page' | 'container';
  onClose: () => void;
  onApplied: (result: {
    author: {
      id: string;
      name: string;
      bio: string | null;
      imageUrl: string | null;
      updatedAt: string;
    };
    imageUpdated: boolean;
    imageError: string | null;
  }) => void;
}

export function AuthorMatchPanel({
  author,
  stickyOffset = 'page',
  onClose,
  onApplied,
}: AuthorMatchPanelProps) {
  const [query, setQuery] = useState(author.name);
  const [asin, setAsin] = useState('');
  const [region, setRegion] = useState<AudibleRegion>(() => readStoredAudibleRegion());
  const [searching, setSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [results, setResults] = useState<AudnexusAuthorMatch[]>([]);
  const [selectedAsin, setSelectedAsin] = useState<string | null>(null);
  const [applyImage, setApplyImage] = useState(true);
  const [applyBio, setApplyBio] = useState(true);
  const [applyName, setApplyName] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [applyError, setApplyError] = useState<string | null>(null);
  const searchSeqRef = useRef(0);
  const authorIdRef = useRef(author.id);
  authorIdRef.current = author.id;

  useEffect(() => {
    return () => {
      searchSeqRef.current += 1;
    };
  }, []);

  const runSearch = useCallback(
    async (params: { name?: string; asin?: string; region: AudibleRegion }) => {
      const seq = ++searchSeqRef.current;
      setSearching(true);
      setError(null);
      setApplyError(null);
      try {
        const res = await api.searchAudnexusAuthors(params);
        if (searchSeqRef.current !== seq) return;
        setResults(res.items);
        setHasSearched(true);
        const first = res.items[0] ?? null;
        setSelectedAsin(first?.asin ?? null);
        if (first) {
          setApplyImage(Boolean(first.imageUrl));
          setApplyBio(Boolean(first.description));
          setApplyName(false);
        }
      } catch (err) {
        if (searchSeqRef.current !== seq) return;
        setError(err instanceof ApiError ? err.message : 'Audnexus search failed');
      } finally {
        if (searchSeqRef.current === seq) {
          setSearching(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    const defaultRegion = readStoredAudibleRegion();
    setQuery(author.name);
    setAsin('');
    setRegion(defaultRegion);
    void runSearch({ name: author.name, region: defaultRegion });
  }, [author.id, author.name, runSearch]);

  const selectedMatch = results.find((r) => r.asin === selectedAsin) ?? null;

  const handleSelectCandidate = (match: AudnexusAuthorMatch) => {
    setSelectedAsin(match.asin);
    setApplyImage(Boolean(match.imageUrl));
    setApplyBio(Boolean(match.description));
    setApplyName(false);
    setApplyError(null);
  };

  const handleSubmitSearch = (e: FormEvent) => {
    e.preventDefault();
    const cleanedAsin = asin.trim();
    const cleanedName = query.trim();
    if (!cleanedAsin && !cleanedName) {
      setError('Enter an author name or ASIN to search.');
      return;
    }
    void runSearch({
      asin: cleanedAsin || undefined,
      name: cleanedAsin ? undefined : cleanedName,
      region,
    });
  };

  const handleApply = async () => {
    if (!selectedMatch) return;
    const payload: { name?: string; bio?: string | null; imageUrl?: string | null } = {};
    if (applyName && selectedMatch.name) {
      payload.name = selectedMatch.name;
    }
    if (applyBio && selectedMatch.description) {
      payload.bio = selectedMatch.description;
    }
    if (applyImage && selectedMatch.imageUrl) {
      payload.imageUrl = selectedMatch.imageUrl;
    }

    if (payload.name === undefined && payload.bio === undefined && payload.imageUrl === undefined) {
      setApplyError('Select at least one field to apply.');
      return;
    }

    const targetAuthorId = author.id;
    setApplying(true);
    setApplyError(null);
    try {
      const res = await api.applyAudnexusAuthor(targetAuthorId, payload);
      if (authorIdRef.current !== targetAuthorId) return;
      onApplied(res);
    } catch (err) {
      if (authorIdRef.current !== targetAuthorId) return;
      setApplyError(err instanceof ApiError ? err.message : 'Failed to apply author match');
    } finally {
      if (authorIdRef.current === targetAuthorId) {
        setApplying(false);
      }
    }
  };

  const canApply =
    Boolean(selectedMatch) &&
    ((applyImage && Boolean(selectedMatch?.imageUrl)) ||
      (applyBio && Boolean(selectedMatch?.description)) ||
      (applyName && Boolean(selectedMatch?.name)));

  return (
    <div className="space-y-4 rounded-2xl border border-amber-500/30 bg-stone-900/75 p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400">
            <Sparkles className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-stone-100">Match Author with Audnexus</h3>
            <p className="text-xs text-stone-400">
              Fetch an author portrait and biography from Audnexus.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close match panel"
          className="rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-200"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <form onSubmit={handleSubmitSearch} className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
        <div className="sm:col-span-5">
          <label
            htmlFor="author-match-name"
            className="mb-1 block text-[11px] font-medium text-stone-400"
          >
            Author Name
          </label>
          <ClearableInput
            id="author-match-name"
            name="authorName"
            type="text"
            clearSize="sm"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onClear={() => setQuery('')}
            clearLabel="Clear author name"
            placeholder="e.g. Dakota Krout"
            className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-1.5 text-sm text-stone-100 outline-none focus:border-amber-500"
          />
        </div>
        <div className="sm:col-span-3">
          <label
            htmlFor="author-match-asin"
            className="mb-1 block text-[11px] font-medium text-stone-400"
          >
            Author ASIN <span className="text-stone-400">(optional)</span>
          </label>
          <ClearableInput
            id="author-match-asin"
            name="authorAsin"
            type="text"
            clearSize="sm"
            value={asin}
            onChange={(e) => setAsin(e.target.value)}
            onClear={() => setAsin('')}
            clearLabel="Clear author ASIN"
            placeholder="B01M044I6E"
            className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-1.5 text-sm text-stone-100 outline-none focus:border-amber-500"
          />
        </div>
        <div className="sm:col-span-2">
          <label
            htmlFor="author-match-region"
            className="mb-1 block text-[11px] font-medium text-stone-400"
          >
            Region
          </label>
          <Select
            id="author-match-region"
            value={region}
            onChange={(v) => setRegion(v as AudibleRegion)}
            size="md"
            className="w-full"
            triggerClassName="rounded-lg px-2.5 py-1.5"
            options={REGION_OPTIONS}
          />
        </div>
        <div className="flex items-end sm:col-span-2">
          <button
            type="submit"
            disabled={searching}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-sm font-medium text-amber-300 transition hover:bg-amber-500/20 disabled:opacity-60"
          >
            {searching ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Search className="h-4 w-4" />
            )}
            Search
          </button>
        </div>
      </form>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {searching ? (
        <div className="flex items-center justify-center gap-2 py-8 text-xs text-stone-400">
          <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
          Searching Audnexus for &ldquo;{asin.trim() || query.trim()}&rdquo;...
        </div>
      ) : hasSearched && results.length === 0 ? (
        <div className="rounded-xl border border-dashed border-stone-800 bg-stone-950/50 px-4 py-6 text-center text-xs text-stone-400">
          No Audnexus author profiles found. Try another region, spelling, or Author ASIN.
        </div>
      ) : results.length > 0 ? (
        <div className="space-y-4">
          {/* Sticky Top Action Bar: Field Toggles & Apply CTA */}
          {selectedMatch && (
            <div
              className={`sticky ${
                stickyOffset === 'container'
                  ? 'top-2'
                  : 'top-[calc(var(--app-sticky-top,65px)+3.75rem)]'
              } z-20 space-y-2 rounded-xl border border-amber-500/25 bg-stone-950/95 px-3 py-2 shadow-lg shadow-black/40 backdrop-blur-md sm:px-3.5 sm:py-2.5`}
            >
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-stone-200">
                  <label
                    className={`inline-flex items-center gap-1.5 ${
                      selectedMatch.imageUrl ? 'cursor-pointer' : 'cursor-not-allowed opacity-45'
                    }`}
                  >
                    <input
                      id="author-match-apply-image"
                      name="applyImage"
                      type="checkbox"
                      checked={applyImage && Boolean(selectedMatch.imageUrl)}
                      disabled={!selectedMatch.imageUrl}
                      onChange={(e) => setApplyImage(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-stone-700 bg-stone-950 accent-amber-500"
                    />
                    Portrait photo
                  </label>
                  <label
                    className={`inline-flex items-center gap-1.5 ${
                      selectedMatch.description ? 'cursor-pointer' : 'cursor-not-allowed opacity-45'
                    }`}
                  >
                    <input
                      id="author-match-apply-bio"
                      name="applyBio"
                      type="checkbox"
                      checked={applyBio && Boolean(selectedMatch.description)}
                      disabled={!selectedMatch.description}
                      onChange={(e) => setApplyBio(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-stone-700 bg-stone-950 accent-amber-500"
                    />
                    Biography
                  </label>
                  {selectedMatch.name.trim().toLowerCase() !== author.name.trim().toLowerCase() && (
                    <label className="inline-flex cursor-pointer items-center gap-1.5">
                      <input
                        id="author-match-apply-name"
                        name="applyName"
                        type="checkbox"
                        checked={applyName}
                        onChange={(e) => setApplyName(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-stone-700 bg-stone-950 accent-amber-500"
                      />
                      Rename to &ldquo;{selectedMatch.name}&rdquo;
                    </label>
                  )}
                </div>

                <button
                  type="button"
                  disabled={applying || !canApply}
                  onClick={handleApply}
                  className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-50 sm:px-3.5"
                >
                  {applying ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Check className="h-3.5 w-3.5" />
                  )}
                  Apply Match
                </button>
              </div>

              {applyError && (
                <div className="flex items-center gap-2 border-t border-stone-800/80 pt-2 text-xs text-rose-300">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                  <span>{applyError}</span>
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
            {results.map((match) => {
              const isSelected = match.asin === selectedAsin;
              return (
                <button
                  key={match.asin}
                  type="button"
                  onClick={() => handleSelectCandidate(match)}
                  className={`flex items-start gap-3 rounded-xl border p-3 text-left transition ${
                    isSelected
                      ? 'border-amber-500/70 bg-amber-500/10'
                      : 'border-stone-800 bg-stone-950/60 hover:border-stone-700 hover:bg-stone-900'
                  }`}
                >
                  <div className="flex h-20 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-stone-900">
                    {match.imageUrl ? (
                      <img
                        src={match.imageUrl}
                        alt={match.name}
                        className="h-full w-full object-cover object-top"
                      />
                    ) : (
                      <UserRound className="h-7 w-7 text-stone-600" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-semibold text-stone-100">
                        {match.name}
                      </span>
                      <span className="shrink-0 rounded bg-stone-800 px-1.5 py-0.5 font-mono text-[10px] text-stone-400">
                        {match.asin}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5 text-[10px]">
                      <span
                        className={`rounded-full px-2 py-0.5 ${
                          match.imageUrl
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-stone-800 text-stone-500'
                        }`}
                      >
                        {match.imageUrl ? 'Has photo' : 'No photo'}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 ${
                          match.description
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-stone-800 text-stone-500'
                        }`}
                      >
                        {match.description ? 'Has bio' : 'No bio'}
                      </span>
                    </div>
                    {match.description && (
                      <RichText
                        content={match.description}
                        inline
                        className="line-clamp-2 text-xs leading-relaxed text-stone-400 [&_strong]:text-stone-200"
                      />
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}
