import {
  AlertCircle,
  ChevronDown,
  ChevronRight,
  Ear,
  Loader2,
  RefreshCw,
  Search,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from '../../lib/api';
import { parseSavedAudioTranscript } from '../../lib/audio-transcript-parser';
import type { AudioIdentifyResult } from '../../types/api';
import { hasDetectedAudioDetails } from './AudioTranscriptMatchCard';

interface AudioIdentifyPanelProps {
  initialTranscript?: string | null;
  onIdentify: (signal: AbortSignal) => Promise<AudioIdentifyResult>;
  onUseForSearch: (result: AudioIdentifyResult) => void;
  onResultChange?: (result: AudioIdentifyResult | null) => void;
  preserveEditionCredits?: boolean;
  onPreserveEditionCreditsChange?: (preserve: boolean) => void;
  disabled?: boolean;
}

export function AudioIdentifyPanel({
  initialTranscript,
  onIdentify,
  onUseForSearch,
  onResultChange,
  preserveEditionCredits = true,
  onPreserveEditionCreditsChange,
  disabled = false,
}: AudioIdentifyPanelProps) {
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AudioIdentifyResult | null>(null);
  const [fromSaved, setFromSaved] = useState(false);
  const [showTranscript, setShowTranscript] = useState(false);
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
    };
  }, []);

  const savedTranscript = initialTranscript?.trim() || null;

  const handleRun = async (forceApi = false) => {
    if (!forceApi && savedTranscript) {
      if (result && fromSaved) {
        setResult(null);
        setFromSaved(false);
        onResultChange?.(null);
        return;
      }
      const parsed = parseSavedAudioTranscript(savedTranscript);
      setResult(parsed);
      setFromSaved(true);
      setShowTranscript(true);
      setError(null);
      onResultChange?.(parsed);
      return;
    }
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    setRunning(true);
    setError(null);
    try {
      const res = await onIdentify(controller.signal);
      if (controller.signal.aborted || abortControllerRef.current !== controller) return;
      setResult(res);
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

  const hasAnyDetails = hasDetectedAudioDetails(result);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={disabled || running}
          onClick={() => void handleRun(false)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1.5 text-xs font-medium text-stone-200 transition hover:border-amber-500/50 hover:bg-stone-800 hover:text-amber-300 disabled:opacity-50"
          title={
            savedTranscript && !result
              ? 'Show the saved intro transcript (no API call)'
              : 'Slice intro/outro audio clips and identify spoken title, author, and narrator credits'
          }
        >
          {running ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
          ) : (
            <Ear className="h-3.5 w-3.5 text-amber-400" />
          )}
          <span>
            {running
              ? 'Listening to intro…'
              : savedTranscript
                ? result && fromSaved
                  ? 'Hide Saved Transcript'
                  : 'Identify from Audio (Saved)'
                : 'Identify from Audio'}
          </span>
        </button>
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

      {result && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-medium text-amber-200">
              {fromSaved
                ? 'Saved audio transcript (cached)'
                : `Detected from audio (${result.provider === 'gemini' ? 'Gemini' : 'Whisper'} · ${(result.elapsedMs / 1000).toFixed(1)}s)`}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {fromSaved && (
                <button
                  type="button"
                  disabled={disabled || running}
                  onClick={() => void handleRun(true)}
                  className="inline-flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1 text-[11px] font-medium text-stone-200 transition hover:border-amber-500/50 hover:bg-stone-800 hover:text-amber-300 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3 w-3 ${running ? 'animate-spin' : ''}`} />
                  Re-listen via API
                </button>
              )}
              {hasAnyDetails && (
                <button
                  type="button"
                  onClick={() => onUseForSearch(result)}
                  className="inline-flex items-center gap-1 rounded-lg bg-amber-500 px-2.5 py-1 text-[11px] font-semibold text-stone-950 transition hover:bg-amber-400"
                >
                  <Search className="h-3 w-3" />
                  Search with detected details
                </button>
              )}
            </div>
          </div>

          {hasAnyDetails ? (
            <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
              {result.title && (
                <span className="rounded-md bg-stone-900/90 px-2 py-0.5 text-stone-100 ring-1 ring-stone-700/80">
                  <strong className="text-stone-400">Title:</strong> {result.title}
                </span>
              )}
              {result.authors.length > 0 && (
                <span className="rounded-md bg-stone-900/90 px-2 py-0.5 text-stone-100 ring-1 ring-stone-700/80">
                  <strong className="text-stone-400">Author:</strong> {result.authors.join(', ')}
                </span>
              )}
              {result.narrators.length > 0 && (
                <span className="rounded-md bg-stone-900/90 px-2 py-0.5 text-emerald-200 ring-1 ring-emerald-500/30">
                  <strong className="text-emerald-400">Narrator:</strong>{' '}
                  {result.narrators.join(', ')}
                </span>
              )}
              {result.series && (
                <span className="rounded-md bg-stone-900/90 px-2 py-0.5 text-amber-200 ring-1 ring-amber-500/30">
                  <strong className="text-amber-400">Series:</strong> {result.series}
                  {result.seriesIndex ? ` #${result.seriesIndex}` : ''}
                </span>
              )}
              {result.publisher && (
                <span className="rounded-md bg-stone-900/90 px-2 py-0.5 text-stone-200 ring-1 ring-stone-700/80">
                  <strong className="text-stone-400">Publisher:</strong> {result.publisher}
                </span>
              )}
              {result.publishedYear && (
                <span className="rounded-md bg-stone-900/90 px-2 py-0.5 text-stone-200 ring-1 ring-stone-700/80">
                  {result.publishedYear}
                </span>
              )}
              {result.dramatized && (
                <span className="rounded-md bg-purple-500/20 px-2 py-0.5 font-medium text-purple-200 ring-1 ring-purple-500/30">
                  Dramatized / GraphicAudio
                </span>
              )}
              {result.abridged === true && (
                <span className="rounded-md bg-amber-500/20 px-2 py-0.5 font-medium text-amber-200 ring-1 ring-amber-500/30">
                  Abridged
                </span>
              )}
            </div>
          ) : (
            <p className="mt-1.5 text-stone-400">
              No spoken credits were detected in the intro/outro clips.
            </p>
          )}

          {onPreserveEditionCreditsChange &&
            (result.narrators.length > 0 || Boolean(result.publisher)) && (
              <label className="mt-2.5 flex cursor-pointer items-center gap-2 text-[11px] text-stone-300">
                <input
                  type="checkbox"
                  name="preserveEditionCredits"
                  checked={preserveEditionCredits}
                  onChange={(e) => onPreserveEditionCreditsChange(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-stone-600 bg-stone-900 accent-amber-500"
                />
                <span>
                  Keep detected{' '}
                  {[
                    result.narrators.length > 0 ? 'narrator' : null,
                    result.publisher ? 'publisher' : null,
                  ]
                    .filter(Boolean)
                    .join(' & ')}{' '}
                  when applying a store match
                </span>
              </label>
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
  );
}
