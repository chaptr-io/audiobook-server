import { ArrowDown, ArrowUp, CheckCircle2, Info, Loader2, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, api } from '../../lib/api';
import { useAppQuery, useAppQueryClient } from '../../lib/query-client';
import { queryKeys } from '../../lib/query-keys';
import { LockableSlider } from '../settings/LockableSlider';
import { SettingsPanel } from '../settings/SettingsPanel';
import { SettingSwitch } from '../ui/SettingSwitch';
import {
  arrayMove,
  SortableDragHandle,
  SortableListContext,
  SortableRow,
} from '../ui/SortableList';

const AUTO_SAVE_DEBOUNCE_MS = 300;

type AutoMatchProviderId =
  | 'audible'
  | 'itunes'
  | 'google_books'
  | 'hardcover'
  | 'open_library'
  | 'librivox'
  | 'internet_archive';

type EbookAutoMatchProviderId = 'hardcover' | 'itunes' | 'google_books' | 'open_library';

interface AutoMatchProviderEntry {
  id: AutoMatchProviderId;
  enabled: boolean;
}

interface EbookAutoMatchProviderEntry {
  id: EbookAutoMatchProviderId;
  enabled: boolean;
}

interface AutoMatchSettingsState {
  providers: AutoMatchProviderEntry[];
  ebookProviders: EbookAutoMatchProviderEntry[];
  enrichAudibleWithAudnexus: boolean;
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
  ebookProviders: [
    { id: 'hardcover', enabled: true },
    { id: 'itunes', enabled: true },
    { id: 'google_books', enabled: true },
    { id: 'open_library', enabled: true },
  ],
  enrichAudibleWithAudnexus: true,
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
  const queryClient = useAppQueryClient();
  const minConfidenceId = useId();
  const confidentThresholdId = useId();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [state, setState] = useState<AutoMatchSettingsState>(DEFAULT_STATE);
  const [openInfoId, setOpenInfoId] = useState<string | null>(null);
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
        void api
          .updateAutoMatchSettings(payload)
          .then((saved) => {
            queryClient.setQueryData(queryKeys.inbox.autoMatchSettings(), saved);
          })
          .catch(() => {});
      }
    };
  }, [queryClient]);

  const settingsQuery = useAppQuery({
    queryKey: queryKeys.inbox.autoMatchSettings(),
    queryFn: () => api.getAutoMatchSettings(),
  });

  useEffect(() => {
    if (!settingsQuery.data) return;
    if (pendingPayloadRef.current || saving) return;
    const normalized: AutoMatchSettingsState = {
      ...settingsQuery.data,
      ebookProviders:
        settingsQuery.data.ebookProviders?.length > 0
          ? settingsQuery.data.ebookProviders
          : DEFAULT_STATE.ebookProviders,
    };
    stateRef.current = normalized;
    setState(normalized);
    setMinConfidenceInput(String(normalized.minConfidence));
    setConfidentThresholdInput(String(normalized.confidentMatchThreshold));
    setLoading(false);
  }, [settingsQuery.data, saving]);

  useEffect(() => {
    if (!settingsQuery.isError) return;
    setStatusMessage({
      kind: 'error',
      text:
        settingsQuery.error instanceof ApiError
          ? settingsQuery.error.message
          : 'Failed to load Auto Match settings',
    });
    setLoading(false);
  }, [settingsQuery.isError, settingsQuery.error]);

  const enabledCount = state.providers.filter((p) => p.enabled).length;
  const enabledEbookCount = state.ebookProviders.filter((p) => p.enabled).length;

  const persistSettings = useCallback(
    async (nextState: AutoMatchSettingsState, version: number, successText: string) => {
      setSaving(true);
      try {
        const saved = await api.updateAutoMatchSettings(nextState);
        queryClient.setQueryData(queryKeys.inbox.autoMatchSettings(), saved);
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
          setSaving(false);
        }
      }
    },
    [queryClient]
  );

  const scheduleAutoSave = useCallback(
    (nextState: AutoMatchSettingsState, options?: { immediate?: boolean }) => {
      stateRef.current = nextState;
      const version = ++saveVersionRef.current;
      clearDebounceTimer();
      setStatusMessage(null);

      if (options?.immediate) {
        pendingPayloadRef.current = null;
        void persistSettings(nextState, version, 'Saved');
        return;
      }

      pendingPayloadRef.current = nextState;
      debounceTimerRef.current = setTimeout(() => {
        debounceTimerRef.current = null;
        const payload = pendingPayloadRef.current;
        pendingPayloadRef.current = null;
        if (!payload) return;
        void persistSettings(payload, version, 'Saved');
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

  function reorderProvider(fromIndex: number, toIndex: number) {
    updateAndAutoSave((prev) => {
      if (
        fromIndex === toIndex ||
        fromIndex < 0 ||
        toIndex < 0 ||
        fromIndex >= prev.providers.length ||
        toIndex >= prev.providers.length
      ) {
        return null;
      }
      return { ...prev, providers: arrayMove(prev.providers, fromIndex, toIndex) };
    });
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

  function reorderEbookProvider(fromIndex: number, toIndex: number) {
    updateAndAutoSave((prev) => {
      if (
        fromIndex === toIndex ||
        fromIndex < 0 ||
        toIndex < 0 ||
        fromIndex >= prev.ebookProviders.length ||
        toIndex >= prev.ebookProviders.length
      ) {
        return null;
      }
      return { ...prev, ebookProviders: arrayMove(prev.ebookProviders, fromIndex, toIndex) };
    });
  }

  function moveEbookProvider(index: number, direction: -1 | 1) {
    updateAndAutoSave((prev) => {
      const target = index + direction;
      if (target < 0 || target >= prev.ebookProviders.length) return null;
      const next = [...prev.ebookProviders];
      const [item] = next.splice(index, 1);
      if (!item) return null;
      next.splice(target, 0, item);
      return { ...prev, ebookProviders: next };
    });
  }

  function toggleEbookProvider(id: EbookAutoMatchProviderId) {
    updateAndAutoSave((prev) => {
      const current = prev.ebookProviders.find((p) => p.id === id);
      if (!current) return null;
      if (current.enabled && prev.ebookProviders.filter((p) => p.enabled).length <= 1) {
        return null;
      }
      return {
        ...prev,
        ebookProviders: prev.ebookProviders.map((p) =>
          p.id === id ? { ...p, enabled: !p.enabled } : p
        ),
      };
    });
  }

  function commitMinConfidenceInput(raw: string) {
    const parsed = Number.parseInt(raw.trim(), 10);
    const current = stateRef.current.minConfidence;
    const maxAllowed = Math.min(95, stateRef.current.confidentMatchThreshold);
    const clamped = Number.isNaN(parsed) ? current : Math.max(40, Math.min(maxAllowed, parsed));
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
    const clampedMin = Math.min(stateRef.current.minConfidence, clamped);
    setConfidentThresholdInput(String(clamped));
    if (clampedMin !== stateRef.current.minConfidence) {
      setMinConfidenceInput(String(clampedMin));
    }
    if (clamped !== current || clampedMin !== stateRef.current.minConfidence) {
      const nextState = {
        ...stateRef.current,
        confidentMatchThreshold: clamped,
        minConfidence: clampedMin,
      };
      setState(nextState);
      scheduleAutoSave(nextState, { immediate: true });
    } else if (pendingPayloadRef.current) {
      scheduleAutoSave(stateRef.current, { immediate: true });
    }
  }

  function resetMinConfidence() {
    const defaultValue = DEFAULT_STATE.minConfidence;
    setMinConfidenceInput(String(defaultValue));
    updateAndAutoSave(
      (prev) =>
        prev.minConfidence === defaultValue ? null : { ...prev, minConfidence: defaultValue },
      { immediate: true }
    );
  }

  function resetConfidentThreshold() {
    const defaultValue = DEFAULT_STATE.confidentMatchThreshold;
    setConfidentThresholdInput(String(defaultValue));
    updateAndAutoSave(
      (prev) =>
        prev.confidentMatchThreshold === defaultValue
          ? null
          : { ...prev, confidentMatchThreshold: defaultValue },
      { immediate: true }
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

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-stone-300">
              Audiobook Providers
            </h4>
            <span className="text-[11px] text-stone-500">
              {enabledCount}/{state.providers.length} enabled
            </span>
          </div>
          <SortableListContext
            items={state.providers.map((p) => p.id)}
            disabled={loading}
            onReorder={reorderProvider}
          >
            <div className="space-y-1.5">
              {state.providers.map((entry, idx) => {
                const meta = PROVIDER_META[entry.id];
                const infoKey = `audiobook:${entry.id}`;
                const isLastEnabled = entry.enabled && enabledCount <= 1;
                const isInfoOpen = openInfoId === infoKey;
                return (
                  <SortableRow key={entry.id} id={entry.id} disabled={loading}>
                    {(row) => (
                      <div
                        ref={row.setNodeRef}
                        style={row.style}
                        className={`rounded-lg border px-3 py-2 transition ${
                          row.isDragging
                            ? 'border-amber-500/60 bg-stone-900 shadow-lg'
                            : entry.enabled
                              ? 'border-stone-800 bg-stone-900/60'
                              : 'border-stone-800/60 bg-stone-950/40 opacity-65'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex min-w-0 items-center gap-2">
                            <SortableDragHandle
                              label={`Drag to reorder ${meta.label}`}
                              disabled={loading}
                              activatorRef={row.setActivatorNodeRef}
                              handleProps={row.handleProps}
                            />
                            <span className="w-5 text-center font-mono text-xs text-stone-500">
                              {idx + 1}
                            </span>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="text-sm font-medium text-stone-200">
                                  {meta.label}
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setOpenInfoId((prev) => (prev === infoKey ? null : infoKey))
                                  }
                                  aria-expanded={isInfoOpen}
                                  aria-label={`${meta.label} info`}
                                  className={`rounded-full p-0.5 transition ${
                                    isInfoOpen
                                      ? 'text-amber-400'
                                      : 'text-stone-400 hover:text-stone-200'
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
                              disabled={loading || idx === 0}
                              aria-label={`Move ${meta.label} up`}
                              className="rounded-md border border-stone-800 bg-stone-900 p-1.5 text-stone-400 transition hover:border-stone-700 hover:text-stone-200 disabled:opacity-35"
                            >
                              <ArrowUp className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => moveProvider(idx, 1)}
                              disabled={loading || idx === state.providers.length - 1}
                              aria-label={`Move ${meta.label} down`}
                              className="rounded-md border border-stone-800 bg-stone-900 p-1.5 text-stone-400 transition hover:border-stone-700 hover:text-stone-200 disabled:opacity-35"
                            >
                              <ArrowDown className="h-3.5 w-3.5" />
                            </button>
                            <SettingSwitch
                              checked={entry.enabled}
                              label={`Toggle ${meta.label}`}
                              disabled={loading || isLastEnabled}
                              onToggle={() => toggleProvider(entry.id)}
                              title={
                                isLastEnabled
                                  ? 'At least one provider must remain enabled'
                                  : entry.enabled
                                    ? `Disable ${meta.label}`
                                    : `Enable ${meta.label}`
                              }
                              className="ml-1 mt-0"
                            />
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
                    )}
                  </SortableRow>
                );
              })}
            </div>
          </SortableListContext>
        </div>

        <div className="space-y-2 border-t border-stone-800/80 pt-4">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-stone-300">
              Ebook Providers
            </h4>
            <span className="text-[11px] text-stone-500">
              {enabledEbookCount}/{state.ebookProviders.length} enabled
            </span>
          </div>
          <p className="text-xs text-stone-400">
            Provider search order used for ebook-only items in Inbox and Book Detail when Provider
            is set to Auto.
          </p>
          <SortableListContext
            items={state.ebookProviders.map((p) => p.id)}
            disabled={loading}
            onReorder={reorderEbookProvider}
          >
            <div className="space-y-1.5">
              {state.ebookProviders.map((entry, idx) => {
                const meta = PROVIDER_META[entry.id];
                const infoKey = `ebook:${entry.id}`;
                const isLastEnabled = entry.enabled && enabledEbookCount <= 1;
                const isInfoOpen = openInfoId === infoKey;
                return (
                  <SortableRow key={entry.id} id={entry.id} disabled={loading}>
                    {(row) => (
                      <div
                        ref={row.setNodeRef}
                        style={row.style}
                        className={`rounded-lg border px-3 py-2 transition ${
                          row.isDragging
                            ? 'border-amber-500/60 bg-stone-900 shadow-lg'
                            : entry.enabled
                              ? 'border-stone-800 bg-stone-900/60'
                              : 'border-stone-800/60 bg-stone-950/40 opacity-65'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex min-w-0 items-center gap-2">
                            <SortableDragHandle
                              label={`Drag to reorder ebook provider ${meta.label}`}
                              disabled={loading}
                              activatorRef={row.setActivatorNodeRef}
                              handleProps={row.handleProps}
                            />
                            <span className="w-5 text-center font-mono text-xs text-stone-500">
                              {idx + 1}
                            </span>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="text-sm font-medium text-stone-200">
                                  {meta.label}
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setOpenInfoId((prev) => (prev === infoKey ? null : infoKey))
                                  }
                                  aria-expanded={isInfoOpen}
                                  aria-label={`Ebook ${meta.label} info`}
                                  className={`rounded-full p-0.5 transition ${
                                    isInfoOpen
                                      ? 'text-amber-400'
                                      : 'text-stone-400 hover:text-stone-200'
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
                              onClick={() => moveEbookProvider(idx, -1)}
                              disabled={loading || idx === 0}
                              aria-label={`Move ebook ${meta.label} up`}
                              className="rounded-md border border-stone-800 bg-stone-900 p-1.5 text-stone-400 transition hover:border-stone-700 hover:text-stone-200 disabled:opacity-35"
                            >
                              <ArrowUp className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => moveEbookProvider(idx, 1)}
                              disabled={loading || idx === state.ebookProviders.length - 1}
                              aria-label={`Move ebook ${meta.label} down`}
                              className="rounded-md border border-stone-800 bg-stone-900 p-1.5 text-stone-400 transition hover:border-stone-700 hover:text-stone-200 disabled:opacity-35"
                            >
                              <ArrowDown className="h-3.5 w-3.5" />
                            </button>
                            <SettingSwitch
                              checked={entry.enabled}
                              label={`Toggle ebook ${meta.label}`}
                              disabled={loading || isLastEnabled}
                              onToggle={() => toggleEbookProvider(entry.id)}
                              title={
                                isLastEnabled
                                  ? 'At least one ebook provider must remain enabled'
                                  : entry.enabled
                                    ? `Disable ebook ${meta.label}`
                                    : `Enable ebook ${meta.label}`
                              }
                              className="ml-1 mt-0"
                            />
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
                    )}
                  </SortableRow>
                );
              })}
            </div>
          </SortableListContext>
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
            <SettingSwitch
              checked={state.enrichAudibleWithAudnexus}
              label="Toggle Audnexus enrichment"
              disabled={loading}
              onToggle={() => {
                updateAndAutoSave((prev) => ({
                  ...prev,
                  enrichAudibleWithAudnexus: !prev.enrichAudibleWithAudnexus,
                }));
              }}
              className="mt-0"
            />
          </div>

          <div className="space-y-2 border-t border-stone-800/70 pt-3">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor={minConfidenceId} className="text-sm font-medium text-stone-200">
                Quick Match acceptance floor
              </label>
              <button
                type="button"
                disabled={loading || state.minConfidence === DEFAULT_STATE.minConfidence}
                onClick={resetMinConfidence}
                aria-label="Reset Quick Match acceptance floor to default"
                title={`Reset to default (${DEFAULT_STATE.minConfidence}%)`}
                className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-stone-800 bg-stone-900 px-2 py-1 text-[11px] font-medium text-stone-400 transition hover:border-stone-700 hover:text-stone-100 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <RotateCcw className="h-3 w-3" />
                Reset
              </button>
            </div>
            <p className="text-xs text-stone-400">
              Skips Quick Match results below this score (default 60%), except exact ASIN matches.
              Quick Match continues searching your enabled providers in order until it finds a match
              at or above the confident threshold, falling back to the highest-scoring match above
              this floor. Does not filter Manual Match results.
            </p>
            <div className="flex w-full items-center gap-3 sm:w-auto">
              <LockableSlider
                id={`${minConfidenceId}-slider`}
                min={40}
                max={95}
                step={5}
                lockLabel="Quick Match acceptance floor"
                aria-label="Quick Match acceptance floor slider"
                disabled={loading}
                value={state.minConfidence}
                onChange={(e) => {
                  const next = Math.min(
                    Number.parseInt(e.target.value, 10),
                    stateRef.current.confidentMatchThreshold
                  );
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
                  disabled={loading}
                  value={minConfidenceInput}
                  onChange={(e) => {
                    const digits = e.target.value.replace(/[^0-9]/g, '').slice(0, 3);
                    setMinConfidenceInput(digits);
                    const parsed = Number.parseInt(digits, 10);
                    if (
                      !Number.isNaN(parsed) &&
                      parsed >= 40 &&
                      parsed <= Math.min(95, stateRef.current.confidentMatchThreshold)
                    ) {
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

          <div className="space-y-2 border-t border-stone-800/70 pt-3">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor={confidentThresholdId} className="text-sm font-medium text-stone-200">
                Confident match threshold
              </label>
              <button
                type="button"
                disabled={
                  loading || state.confidentMatchThreshold === DEFAULT_STATE.confidentMatchThreshold
                }
                onClick={resetConfidentThreshold}
                aria-label="Reset Confident match threshold to default"
                title={`Reset to default (${DEFAULT_STATE.confidentMatchThreshold}%)`}
                className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-stone-800 bg-stone-900 px-2 py-1 text-[11px] font-medium text-stone-400 transition hover:border-stone-700 hover:text-stone-100 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <RotateCcw className="h-3 w-3" />
                Reset
              </button>
            </div>
            <p className="text-xs text-stone-400">
              Stop checking remaining providers once a match reaches this score (default 85%), for
              both Quick Match and Manual Match. If all Quick Match results fall between the
              acceptance floor and confident threshold, every enabled provider is checked and the
              highest-scoring match is applied.
            </p>
            <div className="flex w-full items-center gap-3 sm:w-auto">
              <LockableSlider
                id={`${confidentThresholdId}-slider`}
                min={50}
                max={95}
                step={5}
                lockLabel="Confident match threshold"
                aria-label="Confident match threshold slider"
                disabled={loading}
                value={state.confidentMatchThreshold}
                onChange={(e) => {
                  const next = Number.parseInt(e.target.value, 10);
                  const nextMin = Math.min(stateRef.current.minConfidence, next);
                  setConfidentThresholdInput(String(next));
                  if (nextMin !== stateRef.current.minConfidence) {
                    setMinConfidenceInput(String(nextMin));
                  }
                  updateAndAutoSave((prev) => ({
                    ...prev,
                    confidentMatchThreshold: next,
                    minConfidence: Math.min(prev.minConfidence, next),
                  }));
                }}
                wrapperClassName="sm:w-44 sm:flex-none"
              />
              <div className="flex shrink-0 items-center gap-1.5">
                <input
                  id={confidentThresholdId}
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  disabled={loading}
                  value={confidentThresholdInput}
                  onChange={(e) => {
                    const digits = e.target.value.replace(/[^0-9]/g, '').slice(0, 3);
                    setConfidentThresholdInput(digits);
                    const parsed = Number.parseInt(digits, 10);
                    if (!Number.isNaN(parsed) && parsed >= 50 && parsed <= 95) {
                      const nextMin = Math.min(stateRef.current.minConfidence, parsed);
                      if (nextMin !== stateRef.current.minConfidence) {
                        setMinConfidenceInput(String(nextMin));
                      }
                      updateAndAutoSave((prev) =>
                        prev.confidentMatchThreshold === parsed && prev.minConfidence === nextMin
                          ? null
                          : {
                              ...prev,
                              confidentMatchThreshold: parsed,
                              minConfidence: Math.min(prev.minConfidence, parsed),
                            }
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

        {(saving || statusMessage) && (
          <div className="flex items-center justify-end" aria-live="polite">
            {saving ? (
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
        )}
      </div>
    </SettingsPanel>
  );
}
