import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronRight,
  Ear,
  Loader2,
  RefreshCw,
  Search,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, api } from '../../lib/api';
import {
  hasDetectedAudioDetails,
  parseSavedAudioTranscript,
} from '../../lib/audio-transcript-parser';
import type { AudioIdentifyResult, BatchJob } from '../../types/api';

export type DetectedAudioFieldKey =
  | 'title'
  | 'authors'
  | 'narrators'
  | 'series'
  | 'publisher'
  | 'publishedYear'
  | 'dramatized'
  | 'abridged';

export interface SelectedAudioMetadata {
  fields: DetectedAudioFieldKey[];
  title?: string;
  authors?: string[];
  narrators?: string[];
  series?: { name: string; sequence: string | null };
  publisher?: string;
  publishedYear?: number;
  dramatized?: boolean;
  abridged?: boolean;
  transcript?: string | null;
}

export interface CurrentAudioMetadata {
  title?: string | null;
  authors?: string[];
  narrators?: string[];
  series?: string | null;
  seriesIndex?: string | null;
  publisher?: string | null;
  publishedYear?: number | null;
  dramatized?: boolean | null;
  abridged?: boolean | null;
}

export type DetectedFieldDiffStatus = 'new' | 'differs' | 'same';

interface DetectedFieldRow {
  key: DetectedAudioFieldKey;
  label: string;
  value: string;
  diffStatus?: DetectedFieldDiffStatus;
  currentValue?: string;
}

interface AudioIdentifyPanelProps {
  initialTranscript?: string | null;
  currentMetadata?: CurrentAudioMetadata;
  onIdentify?: (signal: AbortSignal) => Promise<AudioIdentifyResult>;
  onStartIdentifyJob?: () => Promise<BatchJob>;
  onBatchJobStarted?: (job: BatchJob) => void;
  onUseForSearch: (result: AudioIdentifyResult) => void;
  onApplySelected?: (selection: SelectedAudioMetadata) => void | Promise<void>;
  applyingSelected?: boolean;
  onResultChange?: (result: AudioIdentifyResult | null) => void;
  disabled?: boolean;
}

const MAX_POLL_RETRIES = 6;

function normalizeComparable(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

function normalizeSeriesIndex(value: string | null | undefined): string {
  const trimmed = value?.trim() ?? '';
  return trimmed.replace(/^#\s*/, '').toLowerCase();
}

function compareTextField(
  detected: string,
  current: string | null | undefined
): { diffStatus: DetectedFieldDiffStatus; currentValue?: string } {
  const currentTrimmed = current?.trim() ?? '';
  if (!currentTrimmed) {
    return { diffStatus: 'new' };
  }
  if (normalizeComparable(detected) === normalizeComparable(currentTrimmed)) {
    return { diffStatus: 'same' };
  }
  return { diffStatus: 'differs', currentValue: currentTrimmed };
}

function normalizeComparablePerson(value: string): string {
  return value.replace(/\./g, ' ').trim().replace(/\s+/g, ' ').toLowerCase();
}

function compareListField(
  detected: string[],
  current: string[] | undefined
): { diffStatus: DetectedFieldDiffStatus; currentValue?: string } {
  const currentClean = (current ?? []).map((item) => item.trim()).filter(Boolean);
  if (currentClean.length === 0) {
    return { diffStatus: 'new' };
  }
  const detectedNorm = detected.map(normalizeComparablePerson).filter(Boolean).sort();
  const currentNorm = currentClean.map(normalizeComparablePerson).sort();
  if (
    detectedNorm.length === currentNorm.length &&
    detectedNorm.every((item, idx) => item === currentNorm[idx])
  ) {
    return { diffStatus: 'same' };
  }
  return { diffStatus: 'differs', currentValue: currentClean.join(', ') };
}

function formatSeriesDisplay(name: string, index: string | null | undefined): string {
  const trimmedIndex = index?.trim();
  return trimmedIndex ? `${name.trim()} #${trimmedIndex.replace(/^#\s*/, '')}` : name.trim();
}

function compareSeriesField(
  detectedName: string,
  detectedIndex: string | null | undefined,
  currentName: string | null | undefined,
  currentIndex: string | null | undefined
): { diffStatus: DetectedFieldDiffStatus; currentValue?: string } {
  const currentTrimmed = currentName?.trim() ?? '';
  if (!currentTrimmed) {
    return { diffStatus: 'new' };
  }
  const sameName = normalizeComparable(detectedName) === normalizeComparable(currentTrimmed);
  const sameIndex = normalizeSeriesIndex(detectedIndex) === normalizeSeriesIndex(currentIndex);
  if (sameName && sameIndex) {
    return { diffStatus: 'same' };
  }
  return {
    diffStatus: 'differs',
    currentValue: formatSeriesDisplay(currentTrimmed, currentIndex),
  };
}

function compareYearField(
  detected: number,
  current: number | null | undefined
): { diffStatus: DetectedFieldDiffStatus; currentValue?: string } {
  if (current == null || current <= 0) {
    return { diffStatus: 'new' };
  }
  if (detected === current) {
    return { diffStatus: 'same' };
  }
  return { diffStatus: 'differs', currentValue: String(current) };
}

function compareFlagField(current: boolean | null | undefined): {
  diffStatus: DetectedFieldDiffStatus;
} {
  return { diffStatus: current === true ? 'same' : 'new' };
}

const DIFF_ROW_STYLES: Record<DetectedFieldDiffStatus, string> = {
  new: 'bg-emerald-500/10 text-stone-100 ring-emerald-500/40 hover:ring-emerald-400/60',
  differs: 'bg-amber-500/10 text-stone-100 ring-amber-500/40 hover:ring-amber-400/60',
  same: 'bg-stone-900/60 text-stone-300 ring-stone-700/70 hover:ring-stone-600',
};

const DIFF_BADGE_STYLES: Record<DetectedFieldDiffStatus, { label: string; className: string }> = {
  new: {
    label: 'New',
    className: 'bg-emerald-500/15 text-emerald-400 ring-emerald-500/30',
  },
  differs: {
    label: 'Differs',
    className: 'bg-amber-500/15 text-amber-400 ring-amber-500/30',
  },
  same: {
    label: 'Same',
    className: 'bg-stone-800/80 text-stone-400 ring-stone-700/60',
  },
};
const LIBRARY_NAMES_CACHE_TTL_MS = 60_000;

interface CachedLibraryNames {
  fetchedAt: number;
  narrators: string[];
  authors: string[];
}

let cachedLibraryNames: CachedLibraryNames | null = null;
let inflightLibraryNamesPromise: Promise<CachedLibraryNames | null> | null = null;

function loadCachedLibraryNames(): Promise<CachedLibraryNames | null> {
  if (
    cachedLibraryNames &&
    Date.now() - cachedLibraryNames.fetchedAt < LIBRARY_NAMES_CACHE_TTL_MS
  ) {
    return Promise.resolve(cachedLibraryNames);
  }
  if (inflightLibraryNamesPromise) {
    return inflightLibraryNamesPromise;
  }
  inflightLibraryNamesPromise = Promise.all([api.listNarrators(), api.listAuthors()])
    .then(([narratorsRes, authorsRes]) => {
      const next: CachedLibraryNames = {
        fetchedAt: Date.now(),
        narrators: (narratorsRes.items ?? []).map((n) => n.name),
        authors: (authorsRes.items ?? []).map((a) => a.name),
      };
      cachedLibraryNames = next;
      return next;
    })
    .catch(() => cachedLibraryNames)
    .finally(() => {
      inflightLibraryNamesPromise = null;
    });
  return inflightLibraryNamesPromise;
}

function isRetryablePollError(err: unknown): boolean {
  if (err instanceof ApiError) {
    return err.status === 0 || err.status === 408 || err.status === 429 || err.status >= 500;
  }
  return true;
}

const SEARCHABLE_AUDIO_FIELDS: ReadonlySet<DetectedAudioFieldKey> = new Set([
  'title',
  'authors',
  'narrators',
  'series',
  'publisher',
  'dramatized',
]);

export interface AudioSearchParams {
  title: string;
  author: string;
  narrator: string;
  publisher: string;
  series: string;
  seriesIndex: string;
}

export function buildAudioSearchParams(detected: AudioIdentifyResult): AudioSearchParams {
  const series = detected.series?.trim() ?? '';
  const seriesIndex = series ? (detected.seriesIndex?.trim() ?? '') : '';
  const detectedTitle = detected.title?.trim() ?? '';
  const title = detected.dramatized
    ? detectedTitle
      ? /dramatized|graphic\s*audio/i.test(detectedTitle)
        ? detectedTitle
        : `${detectedTitle} (GraphicAudio)`
      : 'GraphicAudio'
    : detectedTitle;

  return {
    title,
    author: detected.authors[0]?.trim() ?? '',
    narrator: detected.narrators[0]?.trim() ?? '',
    publisher: detected.publisher?.trim() ?? '',
    series,
    seriesIndex,
  };
}

export function buildSelectedAudioSearchResult(
  result: AudioIdentifyResult,
  selectedKeys: ReadonlySet<DetectedAudioFieldKey>
): AudioIdentifyResult {
  return {
    ...result,
    title: selectedKeys.has('title') ? result.title : null,
    subtitle: selectedKeys.has('title') ? result.subtitle : null,
    authors: selectedKeys.has('authors') ? result.authors : [],
    narrators: selectedKeys.has('narrators') ? result.narrators : [],
    series: selectedKeys.has('series') ? result.series : null,
    seriesIndex: selectedKeys.has('series') ? result.seriesIndex : null,
    publisher: selectedKeys.has('publisher') ? result.publisher : null,
    publishedYear: selectedKeys.has('publishedYear') ? result.publishedYear : null,
    dramatized: selectedKeys.has('dramatized') ? result.dramatized : false,
    abridged: selectedKeys.has('abridged') ? result.abridged : false,
  };
}

export function buildSelectedAudioMetadata(
  result: AudioIdentifyResult,
  selectedKeys: ReadonlySet<DetectedAudioFieldKey>
): SelectedAudioMetadata {
  const fields: DetectedAudioFieldKey[] = [];
  const payload: SelectedAudioMetadata = {
    fields,
    transcript: result.transcript?.trim() || null,
  };

  if (selectedKeys.has('title') && result.title) {
    fields.push('title');
    payload.title = result.title;
  }
  if (selectedKeys.has('authors') && result.authors.length > 0) {
    fields.push('authors');
    payload.authors = result.authors;
  }
  if (selectedKeys.has('narrators') && result.narrators.length > 0) {
    fields.push('narrators');
    payload.narrators = result.narrators;
  }
  if (selectedKeys.has('series') && result.series) {
    fields.push('series');
    payload.series = {
      name: result.series,
      sequence: result.seriesIndex ?? null,
    };
  }
  if (selectedKeys.has('publisher') && result.publisher) {
    fields.push('publisher');
    payload.publisher = result.publisher;
  }
  if (selectedKeys.has('publishedYear') && result.publishedYear) {
    fields.push('publishedYear');
    payload.publishedYear = result.publishedYear;
  }
  if (selectedKeys.has('dramatized') && result.dramatized === true) {
    fields.push('dramatized');
    payload.dramatized = true;
  }
  if (selectedKeys.has('abridged') && result.abridged === true) {
    fields.push('abridged');
    payload.abridged = true;
  }

  return payload;
}

export function AudioIdentifyPanel({
  initialTranscript,
  currentMetadata,
  onIdentify,
  onStartIdentifyJob,
  onBatchJobStarted,
  onUseForSearch,
  onApplySelected,
  applyingSelected = false,
  onResultChange,
  disabled = false,
}: AudioIdentifyPanelProps) {
  const [running, setRunning] = useState(false);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [liveStage, setLiveStage] = useState<string | null>(null);
  const [livePercent, setLivePercent] = useState<number>(0);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AudioIdentifyResult | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [fromSaved, setFromSaved] = useState(false);
  const [showTranscript, setShowTranscript] = useState(false);
  const [selectedFields, setSelectedFields] = useState<Set<DetectedAudioFieldKey>>(() => new Set());
  const abortControllerRef = useRef<AbortController | null>(null);
  const onBatchJobStartedRef = useRef(onBatchJobStarted);
  onBatchJobStartedRef.current = onBatchJobStarted;
  const onResultChangeRef = useRef(onResultChange);
  onResultChangeRef.current = onResultChange;

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
    };
  }, []);

  useEffect(() => {
    setSelectedFields(new Set());
  }, [result]);

  useEffect(() => {
    if (!activeJobId) return;
    let cancelled = false;
    let timer: number | null = null;
    let consecutiveFailures = 0;

    const poll = async () => {
      try {
        const job = await api.getBatchJob(activeJobId);
        if (cancelled) return;
        consecutiveFailures = 0;
        onBatchJobStartedRef.current?.(job);
        setLiveStage(job.stage ?? null);
        setLivePercent(job.percent ?? 0);

        if (job.status === 'queued' || job.status === 'running' || job.status === 'cancelling') {
          timer = window.setTimeout(() => void poll(), 400);
          return;
        }

        if (job.status === 'completed') {
          const res = await api.getAudioIdentifyJobResult(job.jobId);
          if (cancelled) return;
          setActiveJobId(null);
          setRunning(false);
          setLiveStage(null);
          setLivePercent(0);
          setError(null);
          setResult(res);
          setExpanded(true);
          setFromSaved(false);
          onResultChangeRef.current?.(res);
          return;
        }

        setActiveJobId(null);
        setRunning(false);
        setLiveStage(null);
        setLivePercent(0);

        if (job.status === 'cancelled') {
          setError(null);
        } else {
          setError(job.error || 'Audio identification failed');
        }
      } catch (err) {
        if (cancelled) return;
        if (isRetryablePollError(err) && consecutiveFailures < MAX_POLL_RETRIES) {
          consecutiveFailures += 1;
          timer = window.setTimeout(() => void poll(), Math.min(4000, 500 * consecutiveFailures));
          return;
        }
        setActiveJobId(null);
        setRunning(false);
        setLiveStage(null);
        setLivePercent(0);
        setError(
          err instanceof ApiError
            ? err.message
            : err instanceof Error
              ? err.message
              : 'Audio identification failed'
        );
      }
    };

    timer = window.setTimeout(() => void poll(), 250);
    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [activeJobId]);

  const savedTranscript = initialTranscript?.trim() || null;

  const handleRun = async (forceApi = false) => {
    if (!forceApi && savedTranscript) {
      const parsed = parseSavedAudioTranscript(
        savedTranscript,
        cachedLibraryNames
          ? {
              knownNarrators: cachedLibraryNames.narrators,
              knownAuthors: cachedLibraryNames.authors,
            }
          : undefined
      );
      setResult(parsed);
      setExpanded(true);
      setFromSaved(true);
      setShowTranscript(false);
      setError(null);
      onResultChange?.(parsed);

      if (
        (!cachedLibraryNames ||
          Date.now() - cachedLibraryNames.fetchedAt >= LIBRARY_NAMES_CACHE_TTL_MS) &&
        (parsed.narrators.length > 0 || parsed.authors.length > 0)
      ) {
        void loadCachedLibraryNames().then((names) => {
          if (!names) return;
          const refined = parseSavedAudioTranscript(savedTranscript, {
            knownNarrators: names.narrators,
            knownAuthors: names.authors,
          });
          const changed =
            refined.narrators.join('|') !== parsed.narrators.join('|') ||
            refined.authors.join('|') !== parsed.authors.join('|');
          if (!changed) return;
          setResult((cur) => (cur?.transcript === parsed.transcript ? refined : cur));
          onResultChangeRef.current?.(refined);
        });
      }
      return;
    }

    if (onStartIdentifyJob) {
      setRunning(true);
      setError(null);
      setLiveStage('Starting audio identification…');
      setLivePercent(0);
      try {
        const job = await onStartIdentifyJob();
        onBatchJobStarted?.(job);
        setLiveStage(job.stage ?? 'Starting audio identification…');
        setLivePercent(job.percent ?? 0);
        setActiveJobId(job.jobId);
      } catch (err) {
        setRunning(false);
        setLiveStage(null);
        setLivePercent(0);
        setError(
          err instanceof ApiError
            ? err.message
            : err instanceof Error
              ? err.message
              : 'Audio identification failed'
        );
      }
      return;
    }

    if (!onIdentify) return;
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    setRunning(true);
    setError(null);
    try {
      const res = await onIdentify(controller.signal);
      if (controller.signal.aborted || abortControllerRef.current !== controller) return;
      setResult(res);
      setExpanded(true);
      setFromSaved(false);
      onResultChange?.(res);
    } catch (err) {
      if (controller.signal.aborted || abortControllerRef.current !== controller) return;
      setError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Audio identification failed'
      );
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
        setRunning(false);
      }
    }
  };

  const detectedRows = useMemo<DetectedFieldRow[]>(() => {
    if (!result) return [];
    const rows: DetectedFieldRow[] = [];
    if (result.title) {
      rows.push({
        key: 'title',
        label: 'Title',
        value: result.title,
        ...(currentMetadata ? compareTextField(result.title, currentMetadata.title) : {}),
      });
    }
    if (result.authors.length > 0) {
      rows.push({
        key: 'authors',
        label: 'Author',
        value: result.authors.join(', '),
        ...(currentMetadata ? compareListField(result.authors, currentMetadata.authors) : {}),
      });
    }
    if (result.narrators.length > 0) {
      rows.push({
        key: 'narrators',
        label: 'Narrator',
        value: result.narrators.join(', '),
        ...(currentMetadata ? compareListField(result.narrators, currentMetadata.narrators) : {}),
      });
    }
    if (result.series) {
      rows.push({
        key: 'series',
        label: 'Series',
        value: formatSeriesDisplay(result.series, result.seriesIndex),
        ...(currentMetadata
          ? compareSeriesField(
              result.series,
              result.seriesIndex,
              currentMetadata.series,
              currentMetadata.seriesIndex
            )
          : {}),
      });
    }
    if (result.publisher) {
      rows.push({
        key: 'publisher',
        label: 'Publisher',
        value: result.publisher,
        ...(currentMetadata ? compareTextField(result.publisher, currentMetadata.publisher) : {}),
      });
    }
    if (result.publishedYear) {
      rows.push({
        key: 'publishedYear',
        label: 'Published Year',
        value: String(result.publishedYear),
        ...(currentMetadata
          ? compareYearField(result.publishedYear, currentMetadata.publishedYear)
          : {}),
      });
    }
    if (result.dramatized === true) {
      rows.push({
        key: 'dramatized',
        label: 'Edition',
        value: 'Dramatized / GraphicAudio',
        ...(currentMetadata ? compareFlagField(currentMetadata.dramatized) : {}),
      });
    }
    if (result.abridged === true) {
      rows.push({
        key: 'abridged',
        label: 'Format',
        value: 'Abridged',
        ...(currentMetadata ? compareFlagField(currentMetadata.abridged) : {}),
      });
    }
    return rows;
  }, [result, currentMetadata]);

  const toggleField = (key: DetectedAudioFieldKey) => {
    setSelectedFields((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  const handleApplySelected = async () => {
    if (!result || !onApplySelected || selectedFields.size === 0) return;
    const selection = buildSelectedAudioMetadata(result, selectedFields);
    if (selection.fields.length === 0) return;
    await onApplySelected(selection);
    setSelectedFields(new Set());
  };

  const hasSelectedSearchableField = useMemo(
    () => Array.from(selectedFields).some((key) => SEARCHABLE_AUDIO_FIELDS.has(key)),
    [selectedFields]
  );

  const handleSearchSelected = () => {
    if (!result || !hasSelectedSearchableField) return;
    onUseForSearch(buildSelectedAudioSearchResult(result, selectedFields));
  };

  const hasAnyDetails = hasDetectedAudioDetails(result) && detectedRows.length > 0;
  const isExpanded = Boolean(expanded && result);
  const canRunApi = Boolean(onStartIdentifyJob || onIdentify);
  const runningLabel = liveStage
    ? livePercent > 0
      ? `${liveStage} (${livePercent}%)`
      : liveStage
    : 'Listening to intro…';
  const headerLabel = running
    ? runningLabel
    : savedTranscript
      ? 'Identify from Audio (Saved)'
      : 'Identify from Audio';

  return (
    <div className="min-w-0 space-y-2">
      <div
        className="overflow-hidden rounded-xl border border-stone-800/90 bg-stone-950/70"
        data-testid="audio-identify-panel"
      >
        <button
          type="button"
          aria-expanded={isExpanded}
          disabled={disabled || running}
          onClick={() => {
            if (result) {
              setExpanded((prev) => !prev);
            } else {
              void handleRun(false);
            }
          }}
          className="flex w-full cursor-pointer items-center gap-1.5 px-3 py-2 text-left text-xs text-stone-300 transition hover:bg-stone-900/70 disabled:cursor-not-allowed disabled:opacity-50"
          title={
            running
              ? runningLabel
              : savedTranscript && !result
                ? 'Show the saved intro transcript (no API call)'
                : 'Slice intro/outro audio clips and identify spoken title, author, and narrator credits'
          }
        >
          {isExpanded ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-stone-400" aria-hidden="true" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-stone-400" aria-hidden="true" />
          )}
          {running ? (
            <Loader2
              className="h-3.5 w-3.5 shrink-0 animate-spin text-amber-400"
              aria-hidden="true"
            />
          ) : (
            <Ear className="h-3.5 w-3.5 shrink-0 text-amber-400/80" aria-hidden="true" />
          )}
          <span className="min-w-0 truncate font-medium text-stone-200">{headerLabel}</span>
        </button>

        {isExpanded && result && (
          <div
            className="border-t border-stone-800/80 bg-amber-500/[0.04] p-3 text-xs"
            data-testid="audio-identify-panel-body"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-medium text-amber-200">
                {fromSaved
                  ? 'Saved audio transcript (cached)'
                  : `Detected from audio (${result.provider === 'gemini' ? 'Gemini' : 'Whisper'} · ${(result.elapsedMs / 1000).toFixed(1)}s)`}
              </div>
              {canRunApi && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={disabled || running}
                    onClick={() => void handleRun(true)}
                    className="inline-flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1 text-[11px] font-medium text-stone-200 transition hover:border-amber-500/50 hover:bg-stone-800 hover:text-amber-300 disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3 w-3 ${running ? 'animate-spin' : ''}`} />
                    Re-listen via API
                  </button>
                </div>
              )}
            </div>

            {hasAnyDetails ? (
              <div className="mt-2.5 space-y-1.5 text-[11px]" data-testid="detected-audio-fields">
                {detectedRows.map((row) => {
                  const checked = selectedFields.has(row.key);
                  const badge = row.diffStatus ? DIFF_BADGE_STYLES[row.diffStatus] : null;
                  const rowToneClass = row.diffStatus
                    ? DIFF_ROW_STYLES[row.diffStatus]
                    : 'bg-stone-900/90 text-stone-100 ring-stone-700/80 hover:ring-stone-600';
                  return (
                    <label
                      key={row.key}
                      data-diff-status={row.diffStatus}
                      className={`flex cursor-pointer items-start gap-2 rounded-lg px-2.5 py-1.5 ring-1 transition ${rowToneClass} ${
                        checked ? 'ring-2 ring-amber-400/80' : ''
                      }`}
                    >
                      <input
                        type="checkbox"
                        name={`detected-audio-${row.key}`}
                        checked={checked}
                        disabled={applyingSelected || disabled}
                        onChange={() => toggleField(row.key)}
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-stone-600 bg-stone-900 accent-amber-500"
                      />
                      <span className="min-w-0 flex-1 break-words">
                        <span className="flex flex-wrap items-center justify-between gap-1.5">
                          <span className="min-w-0 break-words">
                            <strong className="text-stone-400">{row.label}:</strong> {row.value}
                          </span>
                          {badge && (
                            <span
                              className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ring-1 ${badge.className}`}
                            >
                              {badge.label}
                            </span>
                          )}
                        </span>
                        {row.diffStatus === 'differs' && row.currentValue && (
                          <span className="mt-0.5 block text-[10px] text-stone-400">
                            Current: {row.currentValue}
                          </span>
                        )}
                      </span>
                    </label>
                  );
                })}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {onApplySelected && (
                    <button
                      type="button"
                      disabled={disabled || applyingSelected || selectedFields.size === 0}
                      onClick={() => void handleApplySelected()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-[11px] font-semibold text-stone-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {applyingSelected ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Check className="h-3 w-3" />
                      )}
                      {applyingSelected
                        ? 'Applying…'
                        : selectedFields.size > 0
                          ? `Apply selected (${selectedFields.size})`
                          : 'Apply selected'}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={disabled || applyingSelected || !hasSelectedSearchableField}
                    onClick={handleSearchSelected}
                    title={
                      !hasSelectedSearchableField && selectedFields.size > 0
                        ? 'Select at least one searchable field (Title, Author, Narrator, Series, Publisher, or Edition)'
                        : 'Search using only the checked fields'
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/50 bg-amber-500/15 px-3 py-1.5 text-[11px] font-semibold text-amber-200 transition hover:border-amber-400 hover:bg-amber-500/25 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <Search className="h-3 w-3" />
                    Search selected
                  </button>
                </div>
              </div>
            ) : (
              <p className="mt-1.5 text-stone-400">
                No spoken credits were detected in the intro/outro clips.
              </p>
            )}

            {result.transcript && (
              <div className="mt-2">
                <button
                  type="button"
                  onClick={() => setShowTranscript((v) => !v)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-stone-400 hover:text-stone-200"
                >
                  {showTranscript ? (
                    <ChevronDown className="h-3 w-3" />
                  ) : (
                    <ChevronRight className="h-3 w-3" />
                  )}
                  {showTranscript ? 'Hide transcript' : 'Show transcript'}
                </button>
                {showTranscript && (
                  <p className="mt-1.5 whitespace-pre-wrap rounded-lg border border-stone-800 bg-stone-950/70 p-2 text-[11px] leading-relaxed text-stone-300">
                    {result.transcript}
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {error && (
        <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-rose-500/35 bg-rose-950/30 px-3 py-2 text-xs text-rose-200">
          <AlertCircle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
          <span>{error}</span>
          {error.toLowerCase().includes('admin') && (
            <Link
              to="/admin?tab=integrations"
              className="ml-1 font-medium text-amber-400 hover:underline"
            >
              Open Admin → Integrations
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
