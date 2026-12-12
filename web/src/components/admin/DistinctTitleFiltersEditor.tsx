import { Check, FlaskConical, Pencil, Plus, Search, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  normalizeDistinctTitleFiltersClient,
  resolveDistinctTitleClient,
} from '../../lib/organizer-preview';
import type { DistinctTitleFilters } from '../../types/api';
import { ClearableInput } from '../ui/ClearableInput';

export interface DistinctTitleTestSample {
  title?: string | null;
  series?: string | null;
  bookNumber?: string | null;
}

interface DistinctTitleFiltersEditorProps {
  value: DistinctTitleFilters;
  onChange: (next: DistinctTitleFilters) => void;
  compact?: boolean;
  initialTestSample?: DistinctTitleTestSample;
}

export function DistinctTitleFiltersEditor({
  value,
  onChange,
  compact = false,
  initialTestSample,
}: DistinctTitleFiltersEditorProps) {
  const normalized = useMemo(() => normalizeDistinctTitleFiltersClient(value), [value]);
  const [phraseDraft, setPhraseDraft] = useState('');
  const [phraseError, setPhraseError] = useState<string | null>(null);
  const [phraseFilter, setPhraseFilter] = useState('');
  const [editingPhrase, setEditingPhrase] = useState<string | null>(null);
  const [editingPhraseDraft, setEditingPhraseDraft] = useState('');
  const [keywordDraft, setKeywordDraft] = useState('');
  const [keywordError, setKeywordError] = useState<string | null>(null);

  const showPhraseFilter = normalized.ignoredPhrases.length >= 6;
  const trimmedPhraseFilter = phraseFilter.trim().toLowerCase();
  const visiblePhrases = useMemo(() => {
    if (!showPhraseFilter || !trimmedPhraseFilter) return normalized.ignoredPhrases;
    return normalized.ignoredPhrases.filter((p) => p.toLowerCase().includes(trimmedPhraseFilter));
  }, [normalized.ignoredPhrases, showPhraseFilter, trimmedPhraseFilter]);

  // Live "Test a Title" playground
  const hasInitialSample = Boolean(initialTestSample?.title?.trim());
  const [testSeries, setTestSeries] = useState(() =>
    hasInitialSample ? (initialTestSample?.series?.trim() ?? '') : 'Path of the Deathless'
  );
  const [testBookNumber, setTestBookNumber] = useState(() =>
    hasInitialSample ? (initialTestSample?.bookNumber?.trim() ?? '') : '4'
  );
  const [testTitle, setTestTitle] = useState(() =>
    hasInitialSample
      ? initialTestSample!.title!.trim()
      : 'Path of the Deathless Book 4: A Deckbuilding LitRPG'
  );

  const testDistinctResult = useMemo(
    () => resolveDistinctTitleClient(testTitle, testSeries, testBookNumber, normalized),
    [normalized, testBookNumber, testSeries, testTitle]
  );

  const testLeafPreview = useMemo(() => {
    const num = testBookNumber.trim() ? testBookNumber.trim().padStart(2, '0') : '';
    const prefix = testSeries.trim() && num ? `${testSeries.trim()} ${num}` : '';
    if (prefix && testDistinctResult) return `${prefix} - ${testDistinctResult}`;
    return prefix || testDistinctResult || testTitle.trim() || 'Untitled';
  }, [testBookNumber, testDistinctResult, testSeries, testTitle]);

  const handleAddPhrase = () => {
    const cleaned = phraseDraft.trim().replace(/\s+/g, ' ');
    if (!cleaned) return;
    if (cleaned.length > 120) {
      setPhraseError('Phrase must be 120 characters or fewer');
      return;
    }
    if (normalized.ignoredPhrases.length >= 200) {
      setPhraseError('Maximum of 200 ignored phrases reached');
      return;
    }
    if (normalized.ignoredPhrases.some((p) => p.toLowerCase() === cleaned.toLowerCase())) {
      setPhraseError('That phrase is already in the list');
      return;
    }
    setPhraseError(null);
    setPhraseDraft('');
    onChange({
      ...normalized,
      ignoredPhrases: [...normalized.ignoredPhrases, cleaned],
    });
  };

  const handleStartEditPhrase = (phrase: string) => {
    setEditingPhrase(phrase);
    setEditingPhraseDraft(phrase);
    setPhraseError(null);
  };

  const handleCancelEditPhrase = () => {
    setEditingPhrase(null);
    setEditingPhraseDraft('');
    setPhraseError(null);
  };

  const handleSaveEditPhrase = () => {
    if (editingPhrase === null) return;
    const cleaned = editingPhraseDraft.trim().replace(/\s+/g, ' ');
    if (!cleaned) {
      setPhraseError('Phrase cannot be empty');
      return;
    }
    if (cleaned.length > 120) {
      setPhraseError('Phrase must be 120 characters or fewer');
      return;
    }
    const isDuplicate = normalized.ignoredPhrases.some(
      (p) => p !== editingPhrase && p.toLowerCase() === cleaned.toLowerCase()
    );
    if (isDuplicate) {
      setPhraseError('That phrase is already in the list');
      return;
    }
    setPhraseError(null);
    setEditingPhrase(null);
    setEditingPhraseDraft('');
    onChange({
      ...normalized,
      ignoredPhrases: normalized.ignoredPhrases.map((p) => (p === editingPhrase ? cleaned : p)),
    });
  };

  const handleRemovePhrase = (phrase: string) => {
    if (editingPhrase === phrase) {
      setEditingPhrase(null);
      setEditingPhraseDraft('');
      setPhraseError(null);
    }
    onChange({
      ...normalized,
      ignoredPhrases: normalized.ignoredPhrases.filter((p) => p !== phrase),
    });
  };

  const handleAddKeyword = () => {
    const cleaned = keywordDraft
      .trim()
      .toLowerCase()
      .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '');
    if (!cleaned) return;
    if (cleaned.length > 40) {
      setKeywordError('Keyword must be 40 characters or fewer');
      return;
    }
    if (!/^[a-z0-9-]+$/.test(cleaned)) {
      setKeywordError('Use a single word (letters, numbers, or hyphens — no spaces)');
      return;
    }
    if (normalized.extraGenreKeywords.length >= 200) {
      setKeywordError('Maximum of 200 genre keywords reached');
      return;
    }
    if (normalized.extraGenreKeywords.includes(cleaned)) {
      setKeywordError('That keyword is already in the list');
      return;
    }
    setKeywordError(null);
    setKeywordDraft('');
    onChange({
      ...normalized,
      extraGenreKeywords: [...normalized.extraGenreKeywords, cleaned],
    });
  };

  const handleRemoveKeyword = (kw: string) => {
    onChange({
      ...normalized,
      extraGenreKeywords: normalized.extraGenreKeywords.filter((k) => k !== kw),
    });
  };

  return (
    <div className={compact ? 'space-y-3' : 'space-y-4'}>
      {/* Ignored Phrases */}
      <div className="space-y-1.5">
        <div>
          <label className="flex flex-wrap items-center gap-1.5 text-[11px] font-medium text-stone-200">
            <span>Ignored Phrases</span>
            {normalized.ignoredPhrases.length > 0 && (
              <span className="rounded-full bg-stone-800 px-1.5 py-0.25 text-[10px] font-medium text-stone-400">
                {normalized.ignoredPhrases.length}
              </span>
            )}
            <span className="font-normal text-stone-500">
              (case-insensitive, supports * wildcards)
            </span>
          </label>
          <p className="mt-0.5 text-[11px] text-stone-500">
            Stripped when left over as a subtitle, trailing{' '}
            <code className="text-stone-400">: ...</code> /{' '}
            <code className="text-stone-400">- ...</code>, or{' '}
            <code className="text-stone-400">(...)</code> tag. Examples:{' '}
            <code className="text-stone-400">Dramatized Adaptation</code>,{' '}
            <code className="text-stone-400">A * LitRPG</code>,{' '}
            <code className="text-stone-400">* Edition</code>.
          </p>
        </div>
        <div className="flex gap-1.5">
          <ClearableInput
            id="distinct-title-phrase-draft"
            name="phraseDraft"
            type="text"
            value={phraseDraft}
            clearSize="sm"
            wrapperClassName="min-w-0 flex-1"
            onChange={(e) => {
              setPhraseDraft(e.target.value);
              if (phraseError) setPhraseError(null);
            }}
            onClear={() => {
              setPhraseDraft('');
              if (phraseError) setPhraseError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAddPhrase();
              }
            }}
            placeholder='e.g. "Dramatized Adaptation" or "A * LitRPG"'
            className="w-full rounded-lg border border-stone-800 bg-stone-950 px-2.5 py-1.5 font-mono text-xs text-stone-100 placeholder:text-stone-600 outline-none focus:border-amber-500/60"
          />
          <button
            type="button"
            onClick={handleAddPhrase}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1.5 text-xs font-medium text-stone-200 transition hover:border-amber-500/50 hover:text-amber-300"
          >
            <Plus className="h-3.5 w-3.5" />
            Add
          </button>
        </div>
        {phraseError && <p className="text-[11px] text-rose-400">{phraseError}</p>}
        {normalized.ignoredPhrases.length > 0 ? (
          <div className="overflow-hidden rounded-xl border border-stone-800 bg-stone-950/60">
            {showPhraseFilter && (
              <div className="flex items-center gap-2 border-b border-stone-800/80 bg-stone-900/40 px-2.5 py-1.5">
                <Search className="h-3.5 w-3.5 shrink-0 text-stone-500" />
                <input
                  id="distinct-title-phrase-filter"
                  name="phraseFilter"
                  type="text"
                  value={phraseFilter}
                  onChange={(e) => setPhraseFilter(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape' && phraseFilter) {
                      e.preventDefault();
                      e.stopPropagation();
                      e.nativeEvent.stopPropagation();
                      setPhraseFilter('');
                    }
                  }}
                  placeholder="Filter phrases…"
                  aria-label="Filter ignored phrases"
                  className="min-w-0 flex-1 bg-transparent text-xs text-stone-200 placeholder:text-stone-600 outline-none"
                />
                {trimmedPhraseFilter && (
                  <span className="shrink-0 text-[10px] text-stone-500">
                    {visiblePhrases.length} of {normalized.ignoredPhrases.length}
                  </span>
                )}
                {phraseFilter && (
                  <button
                    type="button"
                    onClick={() => setPhraseFilter('')}
                    aria-label="Clear phrase filter"
                    title="Clear filter"
                    className="rounded p-0.5 text-stone-500 transition hover:bg-stone-800 hover:text-stone-300"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            )}
            <div
              className={`${compact ? 'max-h-40' : 'max-h-52'} divide-y divide-stone-800/60 overflow-y-auto`}
            >
              {visiblePhrases.length > 0 ? (
                visiblePhrases.map((phrase) =>
                  editingPhrase === phrase ? (
                    <div
                      key={phrase}
                      className="flex items-center gap-1.5 bg-amber-500/5 px-2.5 py-1.5"
                    >
                      <ClearableInput
                        id="distinct-title-edit-phrase"
                        name="editingPhraseDraft"
                        type="text"
                        autoFocus
                        clearSize="sm"
                        wrapperClassName="min-w-0 flex-1"
                        value={editingPhraseDraft}
                        onChange={(e) => {
                          setEditingPhraseDraft(e.target.value);
                          if (phraseError) setPhraseError(null);
                        }}
                        onClear={() => {
                          setEditingPhraseDraft('');
                          if (phraseError) setPhraseError(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleSaveEditPhrase();
                          } else if (e.key === 'Escape') {
                            e.preventDefault();
                            e.stopPropagation();
                            e.nativeEvent.stopPropagation();
                            handleCancelEditPhrase();
                          }
                        }}
                        aria-label={`Edit ignored phrase ${phrase}`}
                        className="min-w-0 flex-1 rounded-md border border-amber-500/60 bg-stone-950 px-2 py-1 font-mono text-[11px] text-stone-100 outline-none"
                      />
                      <button
                        type="button"
                        onClick={handleSaveEditPhrase}
                        aria-label="Save edited phrase"
                        title="Save"
                        className="shrink-0 rounded-md p-1.5 text-emerald-400 transition hover:bg-stone-800 hover:text-emerald-300"
                      >
                        <Check className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={handleCancelEditPhrase}
                        aria-label="Cancel editing phrase"
                        title="Cancel"
                        className="shrink-0 rounded-md p-1.5 text-stone-500 transition hover:bg-stone-800 hover:text-stone-300"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div
                      key={phrase}
                      className="group flex items-center justify-between gap-2 px-2.5 py-1.5 transition hover:bg-stone-900/70"
                    >
                      <span className="min-w-0 break-words font-mono text-[11px] leading-snug text-stone-200">
                        {phrase}
                      </span>
                      <div className="flex shrink-0 items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => handleStartEditPhrase(phrase)}
                          aria-label={`Edit phrase ${phrase}`}
                          title="Edit phrase"
                          className="rounded-md p-1.5 text-stone-500 transition hover:bg-stone-800 hover:text-amber-300"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemovePhrase(phrase)}
                          aria-label={`Remove phrase ${phrase}`}
                          title="Remove phrase"
                          className="rounded-md p-1.5 text-stone-500 transition hover:bg-stone-800 hover:text-rose-400"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  )
                )
              ) : (
                <p className="px-3 py-4 text-center text-[11px] italic text-stone-500">
                  No phrases match &ldquo;{phraseFilter.trim()}&rdquo;.
                </p>
              )}
            </div>
          </div>
        ) : (
          <p className="text-[11px] italic text-stone-600">No custom ignored phrases added.</p>
        )}
      </div>

      {/* Extra Genre Keywords */}
      <div className="space-y-1.5">
        <div>
          <label className="flex flex-wrap items-center gap-1.5 text-[11px] font-medium text-stone-200">
            <span>Extra Genre Keywords</span>
            {normalized.extraGenreKeywords.length > 0 && (
              <span className="rounded-full bg-stone-800 px-1.5 py-0.25 text-[10px] font-medium text-stone-400">
                {normalized.extraGenreKeywords.length}
              </span>
            )}
            <span className="font-normal text-stone-500">(single words for A/An ... taglines)</span>
          </label>
          <p className="mt-0.5 text-[11px] text-stone-500">
            Extends the built-in{' '}
            <code className="text-stone-400">A/An &lt;genre&gt; &lt;noun&gt;</code> detector. Adding{' '}
            <code className="text-stone-400">deckbuilding</code> automatically strips{' '}
            <code className="text-stone-400">A Deckbuilding LitRPG</code>,{' '}
            <code className="text-stone-400">A Deckbuilding Fantasy</code>, etc.
          </p>
        </div>
        <div className="flex gap-1.5">
          <ClearableInput
            id="distinct-title-keyword-draft"
            name="keywordDraft"
            type="text"
            value={keywordDraft}
            clearSize="sm"
            wrapperClassName="min-w-0 flex-1"
            onChange={(e) => {
              setKeywordDraft(e.target.value);
              if (keywordError) setKeywordError(null);
            }}
            onClear={() => {
              setKeywordDraft('');
              if (keywordError) setKeywordError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAddKeyword();
              }
            }}
            placeholder='e.g. "deckbuilding", "regressor", "vrmmo"'
            className="w-full rounded-lg border border-stone-800 bg-stone-950 px-2.5 py-1.5 font-mono text-xs text-stone-100 placeholder:text-stone-600 outline-none focus:border-amber-500/60"
          />
          <button
            type="button"
            onClick={handleAddKeyword}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1.5 text-xs font-medium text-stone-200 transition hover:border-amber-500/50 hover:text-amber-300"
          >
            <Plus className="h-3.5 w-3.5" />
            Add
          </button>
        </div>
        {keywordError && <p className="text-[11px] text-rose-400">{keywordError}</p>}
        {normalized.extraGenreKeywords.length > 0 ? (
          <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto pt-0.5">
            {normalized.extraGenreKeywords.map((kw) => (
              <span
                key={kw}
                className="inline-flex items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 font-mono text-[11px] text-amber-200"
              >
                {kw}
                <button
                  type="button"
                  onClick={() => handleRemoveKeyword(kw)}
                  aria-label={`Remove keyword ${kw}`}
                  className="text-amber-300/60 transition hover:text-rose-400"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
        ) : (
          <p className="text-[11px] italic text-stone-600">No extra genre keywords added.</p>
        )}
      </div>

      {/* Live Title Tester */}
      <div className="space-y-2 rounded-xl border border-stone-800 bg-stone-950/70 p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-stone-400">
            <FlaskConical className="h-3.5 w-3.5 text-amber-400" />
            Test a Title
          </span>
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <ClearableInput
            id="distinct-title-test-series"
            name="testSeries"
            type="text"
            value={testSeries}
            clearSize="sm"
            wrapperClassName="w-full sm:col-span-2"
            onChange={(e) => setTestSeries(e.target.value)}
            onClear={() => setTestSeries('')}
            placeholder="Series"
            aria-label="Test series name"
            className="w-full rounded-lg border border-stone-800 bg-stone-900/80 px-2.5 py-1.5 text-xs text-stone-200 outline-none focus:border-amber-500/50"
          />
          <ClearableInput
            id="distinct-title-test-book-number"
            name="testBookNumber"
            type="text"
            value={testBookNumber}
            clearSize="sm"
            onChange={(e) => setTestBookNumber(e.target.value)}
            onClear={() => setTestBookNumber('')}
            placeholder="Book #"
            aria-label="Test book number"
            className="w-full rounded-lg border border-stone-800 bg-stone-900/80 px-2.5 py-1.5 font-mono text-xs text-stone-200 outline-none focus:border-amber-500/50"
          />
        </div>
        <ClearableInput
          id="distinct-title-test-title"
          name="testTitle"
          type="text"
          value={testTitle}
          clearSize="sm"
          onChange={(e) => setTestTitle(e.target.value)}
          onClear={() => setTestTitle('')}
          placeholder="Full book title to test..."
          aria-label="Test book title"
          className="w-full rounded-lg border border-stone-800 bg-stone-900/80 px-2.5 py-1.5 text-xs text-stone-200 outline-none focus:border-amber-500/50"
        />
        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5 rounded-lg border border-stone-800/80 bg-stone-950 px-2.5 py-2 text-[11px]">
          <div className="min-w-0 break-words">
            <span className="text-stone-500">{'{distinct_title}'}: </span>
            {testDistinctResult ? (
              <span className="font-mono text-emerald-300">{testDistinctResult}</span>
            ) : (
              <span className="font-mono italic text-stone-500">(omitted)</span>
            )}
          </div>
          <div className="min-w-0 break-words">
            <span className="text-stone-500">Folder: </span>
            <span className="font-mono text-amber-300">{testLeafPreview}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
