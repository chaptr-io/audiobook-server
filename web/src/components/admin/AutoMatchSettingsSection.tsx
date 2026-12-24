import { ArrowDown, ArrowUp, CheckCircle2, Info, Loader2, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, api } from '../../lib/api';
import { LockableSlider } from '../settings/LockableSlider';
import { SettingsPanel } from '../settings/SettingsPanel';

const AUTO_SAVE_DEBOUNCE_MS = 300;

type AutoMatchProviderId =
  | 'audible'
  | 'itunes'
  | 'google_books'
  | 'hardcover'
  | 'open_library'
  | 'librivox'
  | 'internet_archive';

interface AutoMatchProviderEntry {
  id: AutoMatchProviderId;
  enabled: boolean;
}

interface AutoMatchSettingsState {
  providers: AutoMatchProviderEntry[];
  enrichAudibleWithAudnexus: boolean;
  dramatizedInSeries: boolean;
  minConfidence: number;
  confidentMatchThreshold: number;
}

const DEFAULT_STATE: AutoMatchSettingsState = {
  providers: [
    { id: 'audible', enabled: true },
    { id: 'hardcover', enabled: true },
    { id: 'itunes', enabled: true },
    { id: 'google_books', enabled: true },
    { id: 'open_library', enabled: true },
    { id: 'librivox', enabled: false },
    { id: 'internet_archive', enabled: false },
  ],
  enrichAudibleWithAudnexus: true,
  dramatizedInSeries: false,
  minConfidence: 60,
  confidentMatchThreshold: 85,
};

const PROVIDER_META: Record<AutoMatchProviderId, { label: string; hint: string; details: string }> =
  {
    audible: {
      label: 'Audible',
      hint: 'Audiobook catalog with narrators, series, and ASIN matching',
      details:
        'Primary commercial audiobook catalog. Best overall for narrators, series order, descriptions, ratings, square covers, and ASIN matching (with optional Audnexus enrichment below).',
    },
    itunes: {
      label: 'Apple Books / iTunes',
      hint: 'Audiobook catalog with high-resolution square covers',
      details:
        'Apple Books audiobook catalog. Great fallback for commercial audiobooks not found on Audible and for crisp, high-resolution square covers.',
    },
    google_books: {
      label: 'Google Books',
      hint: 'Broad book catalog (uses Google Books API key below if configured)',
      details:
        'Broad catalog of print, ebook, and audiobook editions. Good for ISBNs, descriptions, and niche or non-Audible titles. Works anonymously, or with an optional API key to avoid rate limits (HTTP 429).',
    },
    hardcover: {
      label: 'Hardcover',
      hint: 'Requires a Hardcover API token in user settings; skipped if unconfigured',
      details:
        "Community-driven book database—great for indie, LitRPG, and modern sci-fi/fantasy titles, series, and ratings. Uses the personal API token of the signed-in user who triggers the match, scan, or batch job; if unconfigured, it does not fall back to another user's token and is automatically skipped.",
    },
    open_library: {
      label: 'Open Library',
      hint: 'Open catalog fallback for print and audiobook editions',
      details:
        'Free, open catalog maintained by the Internet Archive. Useful fallback for older, out-of-print, or print-first books and ISBN metadata when commercial catalogs miss.',
    },
    librivox: {
      label: 'LibriVox',
      hint: 'Free public domain audiobooks',
      details:
        'Volunteer-recorded public domain audiobooks. Best for classic literature and public domain releases, including reader credits and descriptions.',
    },
    internet_archive: {
      label: 'Internet Archive',
      hint: 'Public domain and archived audio collections',
      details:
        'Broad archive of public domain and community-uploaded audio. Best for rare, historical, radio drama, or out-of-print recordings not found in standard book catalogs.',
    },
  };

interface AutoMatchSettingsSectionProps {
  onOpenGoogleBooksSettings?: () => void;
}

export function AutoMatchSettingsSection({
  onOpenGoogleBooksSettings,
}: AutoMatchSettingsSectionProps = {}) {
  const minConfidenceId = useId();
  const confidentThresholdId = useId();
  const [loading, setLoading] = useState(true);
  const [activeSaveAction, setActiveSaveAction] = useState<'autosave' | 'reset' | null>(null);
  const resetting = activeSaveAction === 'reset';
  const [state, setState] = useState<AutoMatchSettingsState>(DEFAULT_STATE);
  const [openInfoId, setOpenInfoId] = useState<AutoMatchProviderId | null>(null);
  const [minConfidenceInput, setMinConfidenceInput] = useState<string>(
    String(DEFAULT_STATE.minConfidence)
  );
  const [confidentThresholdInput, setConfidentThresholdInput] = useState<string>(
    String(DEFAULT_STATE.confidentMatchThreshold)
  );
  const [statusMessage, setStatusMessage] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);

  const mountedRef = useRef(true);
  const stateRef = useRef<AutoMatchSettingsState>(DEFAULT_STATE);
  const saveVersionRef = useRef(0);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingPayloadRef = useRef<AutoMatchSettingsState | null>(null);

  const clearDebounceTimer = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (debounceTimerRef.current !== null) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (pendingPayloadRef.current) {
        const payload = pendingPayloadRef.current;
        pendingPayloadRef.current = null;
        void api.updateAutoMatchSettings(payload).catch(() => {});
      }
    };
  }, []);

  useEffect(() => {
    let active = true;
    void api
      .getAutoMatchSettings()
      .then((res) => {
        if (!active) return;
        stateRef.current = res;
        setState(res);
        setMinConfidenceInput(String(res.minConfidence));
        setConfidentThresholdInput(String(res.confidentMatchThreshold));
      })
      .catch((err) => {
        if (!active) return;
        setStatusMessage({
          kind: 'error',
          text: err instanceof ApiError ? err.message : 'Failed to load Auto Match settings',
        });
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const enabledCount = state.providers.filter((p) => p.enabled).length;

  const persistSettings = useCallback(
    async (
      nextState: AutoMatchSettingsState,
      version: number,
      successText: string,
      mode: 'autosave' | 'reset'
    ) => {
      setActiveSaveAction(mode);
      try {
        const saved = await api.updateAutoMatchSettings(nextState);
        if (!mountedRef.current) return;
        if (saveVersionRef.current === version) {
          stateRef.current = saved;
          setState(saved);
          setMinConfidenceInput(String(saved.minConfidence));
          setConfidentThresholdInput(String(saved.confidentMatchThreshold));
          setStatusMessage({ kind: 'success', text: successText });
        }
      } catch (err) {
        if (!mountedRef.current) return;
        if (saveVersionRef.current === version) {
          setStatusMessage({
            kind: 'error',
            text: err instanceof ApiError ? err.message : 'Failed to save Auto Match settings',
          });
        }
      } finally {
        if (mountedRef.current && saveVersionRef.current === version) {
          setActiveSaveAction(null);
        }
      }
    },
    []
  );

  const scheduleAutoSave = useCallback(
    (nextState: AutoMatchSettingsState, options?: { immediate?: boolean }) => {
      stateRef.current = nextState;
      const version = ++saveVersionRef.current;
      clearDebounceTimer();
      setStatusMessage(null);

      if (options?.immediate) {
        pendingPayloadRef.current = null;
        void persistSettings(nextState, version, 'Saved', 'autosave');
        return;
      }

      pendingPayloadRef.current = nextState;
      debounceTimerRef.current = setTimeout(() => {
        debounceTimerRef.current = null;
        const payload = pendingPayloadRef.current;
        pendingPayloadRef.current = null;
        if (!payload) return;
        void persistSettings(payload, version, 'Saved', 'autosave');
      }, AUTO_SAVE_DEBOUNCE_MS);
    },
    [clearDebounceTimer, persistSettings]
  );

  function updateAndAutoSave(
    updater: (prev: AutoMatchSettingsState) => AutoMatchSettingsState | null,
    options?: { immediate?: boolean }
  ) {
    const nextState = updater(stateRef.current);
    if (!nextState) return;
    setState(nextState);
    scheduleAutoSave(nextState, options);
  }

  function moveProvider(index: number, direction: -1 | 1) {
    updateAndAutoSave((prev) => {
      const target = index + direction;
      if (target < 0 || target >= prev.providers.length) return null;
      const next = [...prev.providers];
      const [item] = next.splice(index, 1);
      if (!item) return null;
      next.splice(target, 0, item);
      return { ...prev, providers: next };
    });
  }

  function toggleProvider(id: AutoMatchProviderId) {
    updateAndAutoSave((prev) => {
      const current = prev.providers.find((p) => p.id === id);
      if (!current) return null;
      if (current.enabled && prev.providers.filter((p) => p.enabled).length <= 1) {
        return null;
      }
      return {
        ...prev,
        providers: prev.providers.map((p) => (p.id === id ? { ...p, enabled: !p.enabled } : p)),
      };
    });
  }

  function commitMinConfidenceInput(raw: string) {
    const parsed = Number.parseInt(raw.trim(), 10);
    const current = stateRef.current.minConfidence;
    const clamped = Number.isNaN(parsed) ? current : Math.max(40, Math.min(95, parsed));
    setMinConfidenceInput(String(clamped));
    if (clamped !== current) {
      const nextState = { ...stateRef.current, minConfidence: clamped };
      setState(nextState);
      scheduleAutoSave(nextState, { immediate: true });
    } else if (pendingPayloadRef.current) {
      scheduleAutoSave(stateRef.current, { immediate: true });
    }
  }

  function commitConfidentThresholdInput(raw: string) {
    const parsed = Number.parseInt(raw.trim(), 10);
    const current = stateRef.current.confidentMatchThreshold;
    const clamped = Number.isNaN(parsed) ? current : Math.max(50, Math.min(95, parsed));
    setConfidentThresholdInput(String(clamped));
    if (clamped !== current) {
      const nextState = { ...stateRef.current, confidentMatchThreshold: clamped };
      setState(nextState);
      scheduleAutoSave(nextState, { immediate: true });
    } else if (pendingPayloadRef.current) {
      scheduleAutoSave(stateRef.current, { immediate: true });
    }
  }

  async function handleReset() {
    clearDebounceTimer();
    pendingPayloadRef.current = null;
    const version = ++saveVersionRef.current;
    setStatusMessage(null);
    await persistSettings(
      DEFAULT_STATE,
      version,
      'Auto Match settings reset to defaults.',
      'reset'
    );
  }

  const summary = loading
    ? 'Loading...'
    : `${enabledCount}/${state.providers.length} providers enabled`;

  return (
    <SettingsPanel title="Auto Match Providers & Rules" summary={summary} bodyClassName="p-4">
      <div className="space-y-4">
        <p className="text-xs text-stone-400">
          Configure the provider search order and options used by Quick Match, Manual Match (Auto),
          and Inbox Auto Quick Match. Providers are tried from top to bottom until a confident match
          is found.
        </p>

        <div className="space-y-1.5">
          {state.providers.map((entry, idx) => {
            const meta = PROVIDER_META[entry.id];
            const isLastEnabled = entry.enabled && enabledCount <= 1;
            const isInfoOpen = openInfoId === entry.id;
            return (
              <div
                key={entry.id}
                className={`rounded-lg border px-3 py-2 transition ${
                  entry.enabled
                    ? 'border-stone-800 bg-stone-900/60'
                    : 'border-stone-800/60 bg-stone-950/40 opacity-65'
                }`}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="w-5 text-center font-mono text-xs text-stone-500">
                      {idx + 1}
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-sm font-medium text-stone-200">{meta.label}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setOpenInfoId((prev) => (prev === entry.id ? null : entry.id))
                          }
                          aria-expanded={isInfoOpen}
                          aria-label={`${meta.label} info`}
                          className={`rounded-full p-0.5 transition ${
                            isInfoOpen ? 'text-amber-400' : 'text-stone-400 hover:text-stone-200'
                          }`}
                        >
                          <Info className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div className="truncate text-xs text-stone-500">{meta.hint}</div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => moveProvider(idx, -1)}
                      disabled={loading || resetting || idx === 0}
                      aria-label={`Move ${meta.label} up`}
                      className="rounded-md border border-stone-800 bg-stone-900 p-1.5 text-stone-400 transition hover:border-stone-700 hover:text-stone-200 disabled:opacity-35"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveProvider(idx, 1)}
                      disabled={loading || resetting || idx === state.providers.length - 1}
                      aria-label={`Move ${meta.label} down`}
                      className="rounded-md border border-stone-800 bg-stone-900 p-1.5 text-stone-400 transition hover:border-stone-700 hover:text-stone-200 disabled:opacity-35"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={entry.enabled}
                      aria-label={`Toggle ${meta.label}`}
                      disabled={loading || resetting || isLastEnabled}
                      onClick={() => toggleProvider(entry.id)}
                      title={
                        isLastEnabled
                          ? 'At least one provider must remain enabled'
                          : entry.enabled
                            ? `Disable ${meta.label}`
                            : `Enable ${meta.label}`
                      }
                      className={`relative ml-1 inline-flex h-6 w-10 shrink-0 items-center rounded-full border transition disabled:opacity-50 ${
                        entry.enabled
                          ? 'border-amber-500/60 bg-amber-500'
                          : 'border-stone-700 bg-stone-800'
                      }`}
                    >
                      <span
                        className={`inline-block h-4 w-4 transform rounded-full bg-stone-950 shadow transition ${
                          entry.enabled ? 'translate-x-5' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>
                </div>

                {isInfoOpen && (
                  <div className="mt-2 rounded-md border border-stone-800 bg-stone-950/70 px-3 py-2 text-xs text-stone-300">
                    <p>{meta.details}</p>
                    {entry.id === 'hardcover' && (
                      <Link
                        to="/settings?tab=hardcover"
                        className="mt-1.5 inline-flex items-center font-medium text-amber-400 hover:text-amber-300 hover:underline"
                      >
                        Configure Hardcover API token →
                      </Link>
                    )}
                    {entry.id === 'google_books' && (
                      <button
                        type="button"
                        onClick={() => {
                          setOpenInfoId(null);
                          onOpenGoogleBooksSettings?.();
                        }}
                        className="mt-1.5 inline-flex items-center font-medium text-amber-400 hover:text-amber-300 hover:underline"
                      >
                        Configure Google Books API key →
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="space-y-3 rounded-lg border border-stone-800/80 bg-stone-900/40 p-3">
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-sm font-medium text-stone-200">
                Enrich Audible matches with Audnexus
              </div>
              <p className="text-xs text-stone-400">
                Fetch extended genres, narrators, and descriptions from Audnexus after Quick Match
                (Auto) matches on Audible. Disable for faster large batch runs.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={state.enrichAudibleWithAudnexus}
              aria-label="Toggle Audnexus enrichment"
              disabled={loading || resetting}
              onClick={() => {
                updateAndAutoSave((prev) => ({
                  ...prev,
                  enrichAudibleWithAudnexus: !prev.enrichAudibleWithAudnexus,
                }));
              }}
              className={`relative inline-flex h-6 w-10 shrink-0 items-center rounded-full border transition disabled:opacity-50 ${
                state.enrichAudibleWithAudnexus
                  ? 'border-amber-500/60 bg-amber-500'
                  : 'border-stone-700 bg-stone-800'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-stone-950 shadow transition ${
                  state.enrichAudibleWithAudnexus ? 'translate-x-5' : 'translate-x-1'
                }`}
              />
            </button>
          </div>

          <div className="flex items-center justify-between gap-4 border-t border-stone-800/70 pt-3">
            <div>
              <div className="text-sm font-medium text-stone-200">
                Move dramatized tag to series name
              </div>
              <p className="text-xs text-stone-400">
                Strip dramatized tags (e.g. [Dramatized Adaptation]) from matched titles and append
                &ldquo;(Dramatized)&rdquo; to the series name so dramatized editions stay separated
                from standard narrations. Standalones without a series are left unchanged.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={state.dramatizedInSeries}
              aria-label="Toggle moving dramatized tag to series name"
              disabled={loading || resetting}
              onClick={() => {
                updateAndAutoSave((prev) => ({
                  ...prev,
                  dramatizedInSeries: !prev.dramatizedInSeries,
                }));
              }}
              className={`relative inline-flex h-6 w-10 shrink-0 items-center rounded-full border transition disabled:opacity-50 ${
                state.dramatizedInSeries
                  ? 'border-amber-500/60 bg-amber-500'
                  : 'border-stone-700 bg-stone-800'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-stone-950 shadow transition ${
                  state.dramatizedInSeries ? 'translate-x-5' : 'translate-x-1'
                }`}
              />
            </button>
          </div>

          <div className="border-t border-stone-800/70 pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <label htmlFor={minConfidenceId} className="text-sm font-medium text-stone-200">
                  Quick Match acceptance floor
                </label>
                <p className="text-xs text-stone-400">
                  Skips Quick Match results below this score (default 60%), except exact ASIN
                  matches. Quick Match continues searching your enabled providers in order until it
                  finds a match at or above the confident threshold, falling back to the
                  highest-scoring match above this floor. Does not filter Manual Match results.
                </p>
              </div>
              <div className="flex w-full items-center gap-3 sm:w-auto">
                <LockableSlider
                  id={`${minConfidenceId}-slider`}
                  min={40}
                  max={95}
                  step={5}
                  lockLabel="Quick Match acceptance floor"
                  aria-label="Quick Match acceptance floor slider"
                  disabled={loading || resetting}
                  value={state.minConfidence}
                  onChange={(e) => {
                    const next = Number.parseInt(e.target.value, 10);
                    setMinConfidenceInput(String(next));
                    updateAndAutoSave((prev) => ({ ...prev, minConfidence: next }));
                  }}
                  wrapperClassName="sm:w-44 sm:flex-none"
                />
                <div className="flex shrink-0 items-center gap-1.5">
                  <input
                    id={minConfidenceId}
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    disabled={loading || resetting}
                    value={minConfidenceInput}
                    onChange={(e) => {
                      const digits = e.target.value.replace(/[^0-9]/g, '').slice(0, 3);
                      setMinConfidenceInput(digits);
                      const parsed = Number.parseInt(digits, 10);
                      if (!Number.isNaN(parsed) && parsed >= 40 && parsed <= 95) {
                        updateAndAutoSave((prev) =>
                          prev.minConfidence === parsed ? null : { ...prev, minConfidence: parsed }
                        );
                      }
                    }}
                    onBlur={() => {
                      commitMinConfidenceInput(minConfidenceInput);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        commitMinConfidenceInput(minConfidenceInput);
                      }
                    }}
                    className="w-16 rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-right text-sm text-stone-100 focus:border-amber-500 focus:outline-none"
                  />
                  <span className="text-xs text-stone-400">%</span>
                </div>
              </div>
            </div>
          </div>

          <div className="border-t border-stone-800/70 pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <label
                  htmlFor={confidentThresholdId}
                  className="text-sm font-medium text-stone-200"
                >
                  Confident match threshold
                </label>
                <p className="text-xs text-stone-400">
                  Stop checking remaining providers once a match reaches this score (default 85%),
                  for both Quick Match and Manual Match. If all Quick Match results fall between the
                  acceptance floor and confident threshold, every enabled provider is checked and
                  the highest-scoring match is applied.
                </p>
              </div>
              <div className="flex w-full items-center gap-3 sm:w-auto">
                <LockableSlider
                  id={`${confidentThresholdId}-slider`}
                  min={50}
                  max={95}
                  step={5}
                  lockLabel="Confident match threshold"
                  aria-label="Confident match threshold slider"
                  disabled={loading || resetting}
                  value={state.confidentMatchThreshold}
                  onChange={(e) => {
                    const next = Number.parseInt(e.target.value, 10);
                    setConfidentThresholdInput(String(next));
                    updateAndAutoSave((prev) => ({ ...prev, confidentMatchThreshold: next }));
                  }}
                  wrapperClassName="sm:w-44 sm:flex-none"
                />
                <div className="flex shrink-0 items-center gap-1.5">
                  <input
                    id={confidentThresholdId}
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    disabled={loading || resetting}
                    value={confidentThresholdInput}
                    onChange={(e) => {
                      const digits = e.target.value.replace(/[^0-9]/g, '').slice(0, 3);
                      setConfidentThresholdInput(digits);
                      const parsed = Number.parseInt(digits, 10);
                      if (!Number.isNaN(parsed) && parsed >= 50 && parsed <= 95) {
                        updateAndAutoSave((prev) =>
                          prev.confidentMatchThreshold === parsed
                            ? null
                            : { ...prev, confidentMatchThreshold: parsed }
                        );
                      }
                    }}
                    onBlur={() => {
                      commitConfidentThresholdInput(confidentThresholdInput);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        commitConfidentThresholdInput(confidentThresholdInput);
                      }
                    }}
                    className="w-16 rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-right text-sm text-stone-100 focus:border-amber-500 focus:outline-none"
                  />
                  <span className="text-xs text-stone-400">%</span>
                </div>
              </div>
            </div>
          </div>

          <details className="border-t border-stone-800/70 pt-3.5 text-xs text-stone-400">
            <summary className="cursor-pointer select-none font-medium text-stone-300 transition hover:text-stone-100">
              How match confidence is calculated
            </summary>
            <div className="mt-3 space-y-2 leading-relaxed">
              <p>
                <span className="font-medium text-stone-200">Exact ASIN match:</span> Immediately
                scores <span className="text-stone-200">100%</span> if the candidate&apos;s ASIN
                matches the book&apos;s metadata or folder/filename.
              </p>
              <p>
                <span className="font-medium text-stone-200">Weighted signals:</span> Only fields
                present on both your book and the candidate are averaged (missing fields do not
                penalize the score):
              </p>
              <ul className="list-disc space-y-0.5 pl-4">
                <li>
                  <span className="text-stone-200">Title (40%)</span> — compares title, subtitle,
                  filename, and folder cues; below 45% similarity is disqualified.
                </li>
                <li>
                  <span className="text-stone-200">Duration (25%)</span> — stepped by closeness:
                  &le; 1.5 min (100%), &le; 5 min or 1% (92%), &le; 15 min or 3% (75%), &le; 8%
                  (50%), &le; 20% (20%), &gt; 20% (0%). Ignored if missing or under 1 min.
                </li>
                <li>
                  <span className="text-stone-200">Author (12%–20%)</span> — 20% from metadata, 18%
                  from filename, 12% from folder name.
                </li>
                <li>
                  <span className="text-stone-200">Narrator (10%)</span> &amp;{' '}
                  <span className="text-stone-200">Series name (5%)</span>.
                </li>
              </ul>
              <p>
                <span className="font-medium text-stone-200">Bonuses &amp; penalties:</span> Same
                book number adds <span className="text-emerald-400">+12%</span>; conflicting book
                number subtracts <span className="text-red-400">−40%</span> (capped at 50% max);
                omnibus vs. single-book mismatch subtracts{' '}
                <span className="text-red-400">−30%</span>. Final score is clamped to 0%–100%.
              </p>
              <p>
                <span className="font-medium text-stone-200">Typical score ranges:</span>{' '}
                <span className="text-stone-200">95%–100%</span> for clean title, author, and
                duration matches (or a book # bonus);{' '}
                <span className="text-stone-200">83%–92%</span> for a correct match with a minor
                narrator, subtitle, or 5–15 min duration difference;{' '}
                <span className="text-stone-200">70%–82%</span> for partial title/author matches or
                larger duration gaps. Around <span className="text-stone-200">85%</span> is a good
                strict confident threshold without triggering unnecessary fallback searches.
              </p>
            </div>
          </details>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            disabled={loading || resetting}
            onClick={() => void handleReset()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-900 px-3 py-2 text-xs font-medium text-stone-300 transition hover:border-stone-600 hover:text-stone-100 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RotateCcw className={`h-3.5 w-3.5 ${resetting ? 'animate-spin' : ''}`} />
            Reset to Defaults
          </button>

          <div className="min-h-5" aria-live="polite">
            {activeSaveAction === 'autosave' ? (
              <div className="flex items-center gap-1.5 text-xs text-stone-400">
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                <span>Saving…</span>
              </div>
            ) : (
              statusMessage && (
                <div
                  className={`flex items-center gap-1.5 text-xs ${
                    statusMessage.kind === 'success' ? 'text-emerald-400' : 'text-red-400'
                  }`}
                >
                  {statusMessage.kind === 'success' && (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span>{statusMessage.text}</span>
                </div>
              )
            )}
          </div>
        </div>
      </div>
    </SettingsPanel>
  );
}
