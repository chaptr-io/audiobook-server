import { ArrowRightLeft, FileAudio, Loader2, Play, Square, Volume2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { usePlayerState } from '../../context/PlayerContext';
import { releasePlayerIfTargetingBooks } from '../../context/player/release-audio-handle';
import { apiRequest } from '../../lib/api';
import { formatBytes } from '../../lib/format';
import type { BatchJob } from '../../types/api';
import { Modal } from '../ui/Modal';

export type ConvertTargetFormat = 'm4b' | 'opus';
export type M4bBitratePreset = 'auto' | '64k' | '96k' | '128k';
export type OpusBitratePreset = '32k' | '48k' | '64k';

interface ConvertBookModalProps {
  open: boolean;
  bookIds: string[];
  bookTitle?: string;
  onClose: () => void;
  onStarted?: (job: BatchJob) => void;
}

interface PreviewState {
  convertedUrl: string;
  startOffsetSec: number;
  trackId: string;
  trackOffsetSec: number;
  previewDurationSec: number;
  originalTotalBytes: number;
  estimatedTotalBytes: number;
  estimatedSavingsBytes: number;
}

interface ConvertSourceInfo {
  fileCount: number;
  totalBytes: number;
  totalDurationSec: number;
  extensions: string[];
  codecs: string[];
  effectiveBitrateKbps: number | null;
  minBitrateKbps: number | null;
  maxBitrateKbps: number | null;
  channels: number | null;
  channelLayout: string | null;
  sampleRate: number | null;
}

function formatChannelLabel(channels: number | null, channelLayout: string | null): string | null {
  if (channels === 1) return 'Mono';
  if (channels === 2) return 'Stereo';
  if (channels && channels > 2) {
    return channelLayout ? `${channelLayout} (${channels} ch)` : `${channels} ch`;
  }
  return channelLayout || null;
}

function formatSampleRate(sampleRate: number | null): string | null {
  if (!sampleRate || sampleRate <= 0) return null;
  const khz = sampleRate / 1000;
  return `${Number.isInteger(khz) ? khz.toFixed(0) : khz.toFixed(1)} kHz`;
}

function formatSourceBitrate(info: ConvertSourceInfo): string | null {
  if (
    info.minBitrateKbps != null &&
    info.maxBitrateKbps != null &&
    info.minBitrateKbps !== info.maxBitrateKbps
  ) {
    return `${info.minBitrateKbps}–${info.maxBitrateKbps} kbps`;
  }
  const kbps = info.effectiveBitrateKbps ?? info.minBitrateKbps;
  return kbps != null ? `${kbps} kbps` : null;
}

function parsePresetKbps(preset: M4bBitratePreset | OpusBitratePreset): number | null {
  if (preset === 'auto') return null;
  const parsed = Number.parseInt(preset.replace(/k$/i, ''), 10);
  return Number.isFinite(parsed) ? parsed : null;
}

interface OpusRecommendation {
  bitrate: OpusBitratePreset;
  mono: boolean;
  reason: string;
}

function getOpusRecommendation(info: ConvertSourceInfo | null): OpusRecommendation | null {
  if (!info) return null;
  const isMono = info.channels === 1;
  const isLowSampleRate = info.sampleRate != null && info.sampleRate <= 24000;
  const isLowBitrate = info.effectiveBitrateKbps != null && info.effectiveBitrateKbps <= 72;

  if (isMono && (isLowSampleRate || isLowBitrate)) {
    return {
      bitrate: '32k',
      mono: true,
      reason: 'Best for this book: 32 kbps Mono (great for mono speech, ~50% smaller)',
    };
  }
  if (info.effectiveBitrateKbps != null && info.effectiveBitrateKbps <= 56) {
    return {
      bitrate: '32k',
      mono: true,
      reason: 'Best for this book: 32 kbps Mono (source is already low-bitrate)',
    };
  }
  return {
    bitrate: '48k',
    mono: isMono,
    reason: isMono
      ? 'Best for this book: 48 kbps Mono (balanced speech quality & size)'
      : 'Best for this book: 48 kbps (balanced quality & size)',
  };
}

const M4B_BITRATES: Array<{ value: M4bBitratePreset; label: string; hint: string }> = [
  { value: 'auto', label: 'Auto', hint: 'Copy AAC, or 64k' },
  { value: '64k', label: '64 kbps', hint: 'Compact speech' },
  { value: '96k', label: '96 kbps', hint: 'Balanced' },
  { value: '128k', label: '128 kbps', hint: 'High quality' },
];

const OPUS_BITRATES: Array<{ value: OpusBitratePreset; label: string; hint: string }> = [
  { value: '32k', label: '32 kbps', hint: 'Smallest (great for speech)' },
  { value: '48k', label: '48 kbps', hint: 'Recommended balance' },
  { value: '64k', label: '64 kbps', hint: 'High quality Opus' },
];

export function ConvertBookModal({
  open,
  bookIds,
  bookTitle,
  onClose,
  onStarted,
}: ConvertBookModalProps) {
  const player = usePlayerState();
  const [format, setFormat] = useState<ConvertTargetFormat>('m4b');
  const [m4bBitrate, setM4bBitrate] = useState<M4bBitratePreset>('auto');
  const [opusBitrate, setOpusBitrate] = useState<OpusBitratePreset>('48k');
  const [mono, setMono] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Original audio metadata (single book)
  const [sourceInfo, setSourceInfo] = useState<ConvertSourceInfo | null>(null);
  const [sourceInfoLoading, setSourceInfoLoading] = useState(false);

  // 30-second A/B quality preview state (single book)
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [abMode, setAbMode] = useState<'converted' | 'original'>('converted');
  const [isPlayingPreview, setIsPlayingPreview] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const singleBookId = bookIds.length === 1 ? bookIds[0]! : null;
  const activeBitrate = format === 'm4b' ? m4bBitrate : opusBitrate;
  const opusRec = getOpusRecommendation(sourceInfo);

  useEffect(() => {
    if (!open) {
      if (audioRef.current) {
        audioRef.current.pause();
      }
      setIsPlayingPreview(false);
      setError(null);
      setPreviewError(null);
    }
  }, [open]);

  useEffect(() => {
    return () => {
      if (preview?.convertedUrl) {
        URL.revokeObjectURL(preview.convertedUrl);
      }
    };
  }, [preview?.convertedUrl]);

  useEffect(() => {
    if (!open || !singleBookId) {
      setSourceInfo(null);
      setSourceInfoLoading(false);
      return;
    }
    const controller = new AbortController();
    setSourceInfoLoading(true);
    apiRequest<ConvertSourceInfo>(`/api/books/${encodeURIComponent(singleBookId)}/convert-info`, {
      signal: controller.signal,
    })
      .then((data) => {
        if (!controller.signal.aborted) {
          setSourceInfo(data);
          const rec = getOpusRecommendation(data);
          if (rec) {
            setOpusBitrate(rec.bitrate);
            setMono(rec.mono);
          }
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setSourceInfo(null);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setSourceInfoLoading(false);
        }
      });
    return () => controller.abort();
  }, [open, singleBookId]);

  // Clear stale preview when encoding settings change
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.pause();
    }
    setIsPlayingPreview(false);
    setPreview((prev) => {
      if (prev?.convertedUrl) URL.revokeObjectURL(prev.convertedUrl);
      return null;
    });
    setPreviewError(null);
  }, [format, m4bBitrate, opusBitrate, mono, singleBookId]);

  if (!open) return null;

  async function handleGeneratePreview() {
    if (!singleBookId) return;
    setPreviewLoading(true);
    setPreviewError(null);
    try {
      const res = await fetch(`/api/books/${encodeURIComponent(singleBookId)}/convert-preview`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          format,
          bitrate: activeBitrate,
          mono: format === 'opus' ? mono : false,
        }),
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(errBody?.error || `Preview failed (${res.status})`);
      }
      const blob = await res.blob();
      const convertedUrl = URL.createObjectURL(blob);
      setPreview({
        convertedUrl,
        startOffsetSec: Number(res.headers.get('X-Preview-Start-Sec') || '0'),
        trackId: res.headers.get('X-Preview-Track-Id') || '',
        trackOffsetSec: Number(res.headers.get('X-Preview-Track-Offset-Sec') || '0'),
        previewDurationSec: Number(res.headers.get('X-Preview-Duration-Sec') || '30'),
        originalTotalBytes: Number(res.headers.get('X-Original-Total-Bytes') || '0'),
        estimatedTotalBytes: Number(res.headers.get('X-Estimated-Total-Bytes') || '0'),
        estimatedSavingsBytes: Number(res.headers.get('X-Estimated-Savings-Bytes') || '0'),
      });
      setAbMode('converted');
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : 'Failed to generate preview');
    } finally {
      setPreviewLoading(false);
    }
  }

  function loadAndSeekAudio(
    audio: HTMLAudioElement,
    src: string,
    seekSec: number,
    autoPlay: boolean
  ) {
    const applySeekAndPlay = () => {
      try {
        audio.currentTime = seekSec;
      } catch {
        // Ignore seek errors on unbuffered streams
      }
      if (autoPlay) {
        void audio
          .play()
          .then(() => setIsPlayingPreview(true))
          .catch(() => setIsPlayingPreview(false));
      }
    };

    if (audio.src !== src && !audio.src.endsWith(src)) {
      audio.src = src;
      const onLoaded = () => {
        audio.removeEventListener('loadedmetadata', onLoaded);
        applySeekAndPlay();
      };
      audio.addEventListener('loadedmetadata', onLoaded, { once: true });
      audio.load();
    } else if (audio.readyState >= 1) {
      applySeekAndPlay();
    } else {
      const onLoaded = () => {
        audio.removeEventListener('loadedmetadata', onLoaded);
        applySeekAndPlay();
      };
      audio.addEventListener('loadedmetadata', onLoaded, { once: true });
    }
  }

  function handleTogglePreviewPlay(nextMode?: 'converted' | 'original') {
    if (!preview || !singleBookId || !audioRef.current) return;
    const targetMode = nextMode ?? abMode;
    const audio = audioRef.current;
    const originalUrl = preview.trackId
      ? `/api/tracks/${encodeURIComponent(preview.trackId)}/stream`
      : '';

    if (nextMode && nextMode !== abMode) {
      setAbMode(nextMode);
      const wasPlaying = !audio.paused;
      const offsetInClip =
        abMode === 'original'
          ? Math.max(0, audio.currentTime - preview.trackOffsetSec)
          : audio.currentTime;
      const clampedOffset = Math.min(offsetInClip, Math.max(0, preview.previewDurationSec - 0.5));
      const desiredSrc = targetMode === 'converted' ? preview.convertedUrl : originalUrl;
      if (!desiredSrc) return;
      const seekSec =
        targetMode === 'original' ? preview.trackOffsetSec + clampedOffset : clampedOffset;
      loadAndSeekAudio(audio, desiredSrc, seekSec, wasPlaying);
      return;
    }

    if (!audio.paused) {
      audio.pause();
      try {
        audio.currentTime = targetMode === 'original' ? preview.trackOffsetSec : 0;
      } catch {
        // Ignore seek errors on unbuffered streams
      }
      setIsPlayingPreview(false);
      return;
    }

    const desiredSrc = targetMode === 'converted' ? preview.convertedUrl : originalUrl;
    if (!desiredSrc) return;
    const seekSec = targetMode === 'original' ? preview.trackOffsetSec : 0;
    const isDifferentSrc = audio.src !== desiredSrc && !audio.src.endsWith(desiredSrc);
    if (isDifferentSrc) {
      loadAndSeekAudio(audio, desiredSrc, seekSec, true);
    } else {
      if (
        targetMode === 'original' &&
        (audio.currentTime < preview.trackOffsetSec ||
          audio.currentTime >= preview.trackOffsetSec + preview.previewDurationSec)
      ) {
        audio.currentTime = preview.trackOffsetSec;
      }
      void audio
        .play()
        .then(() => setIsPlayingPreview(true))
        .catch(() => setIsPlayingPreview(false));
    }
  }

  async function handleStartConvert() {
    if (bookIds.length === 0) return;
    setSubmitting(true);
    setError(null);
    try {
      if (audioRef.current) {
        audioRef.current.pause();
      }
      releasePlayerIfTargetingBooks(player, bookIds);
      const job = await apiRequest<BatchJob>('/batch/convert', {
        method: 'POST',
        body: JSON.stringify({
          bookIds,
          format,
          bitrate: activeBitrate,
          mono: format === 'opus' ? mono : false,
        }),
      });
      onStarted?.(job);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start conversion');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      onClose={onClose}
      disableClose={submitting}
      ariaLabelledBy="convert-modal-title"
      panelClassName="max-w-lg rounded-2xl border border-stone-800 bg-stone-900 shadow-2xl"
    >
      <div className="flex shrink-0 items-center justify-between border-b border-stone-800 px-5 py-4">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
            <ArrowRightLeft className="h-4 w-4" />
          </span>
          <div>
            <h2 id="convert-modal-title" className="text-sm font-semibold text-stone-100">
              Merge / Convert Audio
            </h2>
            <p className="text-xs text-stone-400">
              {bookIds.length === 1
                ? bookTitle || '1 audiobook'
                : `${bookIds.length} audiobooks selected`}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-200"
          aria-label="Close"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
        {/* Original audio info (single book) */}
        {singleBookId && (sourceInfoLoading || sourceInfo) && (
          <div className="rounded-xl border border-stone-800 bg-stone-950/60 px-3.5 py-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium uppercase tracking-wider text-stone-400">
                Original Audio
              </span>
              {sourceInfo && (
                <span className="text-[11px] text-stone-400">
                  {sourceInfo.fileCount === 1 ? '1 file' : `${sourceInfo.fileCount} files`} ·{' '}
                  {formatBytes(sourceInfo.totalBytes)}
                </span>
              )}
            </div>
            {sourceInfoLoading && !sourceInfo ? (
              <div className="mt-1.5 flex items-center gap-1.5 text-xs text-stone-400">
                <Loader2 className="h-3 w-3 animate-spin" />
                <span>Inspecting audio…</span>
              </div>
            ) : sourceInfo ? (
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
                {(sourceInfo.codecs.length > 0 || sourceInfo.extensions.length > 0) && (
                  <span className="rounded-md border border-stone-800 bg-stone-900 px-2 py-0.5 font-medium text-stone-200">
                    {sourceInfo.codecs.map((c) => c.toUpperCase()).join(' / ') || 'Audio'}
                    {sourceInfo.extensions.length > 0
                      ? ` (${sourceInfo.extensions.join(', ')})`
                      : ''}
                  </span>
                )}
                {formatSourceBitrate(sourceInfo) && (
                  <span className="rounded-md border border-stone-800 bg-stone-900 px-2 py-0.5 font-medium text-stone-200">
                    {formatSourceBitrate(sourceInfo)}
                  </span>
                )}
                {formatChannelLabel(sourceInfo.channels, sourceInfo.channelLayout) && (
                  <span className="rounded-md border border-stone-800 bg-stone-900 px-2 py-0.5 font-medium text-stone-200">
                    {formatChannelLabel(sourceInfo.channels, sourceInfo.channelLayout)}
                  </span>
                )}
                {formatSampleRate(sourceInfo.sampleRate) && (
                  <span className="rounded-md border border-stone-800 bg-stone-900 px-2 py-0.5 text-stone-300">
                    {formatSampleRate(sourceInfo.sampleRate)}
                  </span>
                )}
              </div>
            ) : null}
          </div>
        )}

        {/* Target format */}
        <div>
          <p className="mb-2 text-xs font-medium text-stone-300">Target Format</p>
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setFormat('m4b')}
              className={`rounded-xl border p-3 text-left transition ${
                format === 'm4b'
                  ? 'border-amber-500/70 bg-amber-500/10 text-stone-100'
                  : 'border-stone-800 bg-stone-950/60 text-stone-300 hover:border-stone-700'
              }`}
            >
              <div className="flex items-center gap-2 text-sm font-semibold">
                <FileAudio className="h-4 w-4 text-amber-400" />
                <span>.m4b (AAC)</span>
              </div>
              <p className="mt-1 text-[11px] text-stone-400">
                Universal audiobook format with embedded chapters
              </p>
            </button>

            <button
              type="button"
              onClick={() => setFormat('opus')}
              className={`rounded-xl border p-3 text-left transition ${
                format === 'opus'
                  ? 'border-amber-500/70 bg-amber-500/10 text-stone-100'
                  : 'border-stone-800 bg-stone-950/60 text-stone-300 hover:border-stone-700'
              }`}
            >
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Volume2 className="h-4 w-4 text-amber-400" />
                <span>.opus (Space Saver)</span>
              </div>
              <p className="mt-1 text-[11px] text-stone-400">
                50–75% smaller speech files with chapters &amp; metadata
              </p>
            </button>
          </div>
        </div>

        {/* Bitrate presets */}
        <div>
          <p className="mb-2 text-xs font-medium text-stone-300">Bitrate</p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {(format === 'm4b' ? M4B_BITRATES : OPUS_BITRATES).map((opt) => {
              const selected = activeBitrate === opt.value;
              const isRecommended = format === 'opus' && opusRec?.bitrate === opt.value;
              let hint = opt.hint;
              if (format === 'm4b' && opt.value === 'auto' && sourceInfo) {
                const isUniformAac =
                  sourceInfo.codecs.length > 0 && sourceInfo.codecs.every((c) => c === 'aac');
                hint = isUniformAac ? 'Keep original (no re-encode)' : 'Re-encode to 64 kbps';
              }
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() =>
                    format === 'm4b'
                      ? setM4bBitrate(opt.value as M4bBitratePreset)
                      : setOpusBitrate(opt.value as OpusBitratePreset)
                  }
                  className={`rounded-xl border px-3 py-2 text-left transition ${
                    selected
                      ? 'border-amber-500/70 bg-amber-500/15 text-amber-200'
                      : 'border-stone-800 bg-stone-950/50 text-stone-300 hover:border-stone-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 text-xs font-semibold">
                    <span>{opt.label}</span>
                    {isRecommended && (
                      <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-300">
                        Best
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 text-[10px] text-stone-400">{hint}</div>
                </button>
              );
            })}
          </div>
          {format === 'opus' && opusRec && (
            <p className="mt-2 text-[11px] text-emerald-300/90">{opusRec.reason}</p>
          )}
          {sourceInfo?.effectiveBitrateKbps != null &&
            parsePresetKbps(activeBitrate) != null &&
            parsePresetKbps(activeBitrate)! >= sourceInfo.effectiveBitrateKbps && (
              <p className="mt-2 text-[11px] text-amber-300/90">
                Target bitrate ({parsePresetKbps(activeBitrate)} kbps) is at or above the original
                (~{sourceInfo.effectiveBitrateKbps} kbps), so the output file may be larger.
              </p>
            )}
        </div>

        {/* Mono option for Opus */}
        {format === 'opus' && (
          <label className="flex cursor-pointer items-center justify-between rounded-xl border border-stone-800 bg-stone-950/50 px-3.5 py-2.5">
            <div>
              <span className="block text-xs font-medium text-stone-200">Downmix to Mono</span>
              <span className="block text-[11px] text-stone-400">
                {sourceInfo?.channels === 1
                  ? 'Source is already Mono — keeping Mono preserves clarity at low bitrates'
                  : 'Recommended for single-narrator audiobooks to maximize clarity at low bitrates'}
              </span>
            </div>
            <input
              id="convert-mono-downmix"
              name="mono"
              type="checkbox"
              checked={mono}
              onChange={(e) => setMono(e.target.checked)}
              className="h-4 w-4 accent-amber-500"
            />
          </label>
        )}

        {/* 30-second A/B Quality Preview (single book) */}
        {singleBookId && (
          <div className="rounded-xl border border-stone-800 bg-stone-950/60 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-xs font-medium text-stone-200">Compare Quality (30s Preview)</p>
                <p className="text-[11px] text-stone-400">
                  Listen to Original vs. Converted side by side before converting
                </p>
              </div>
              <button
                type="button"
                disabled={previewLoading}
                onClick={() => void handleGeneratePreview()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-800 px-3 py-1.5 text-xs font-medium text-stone-200 transition hover:bg-stone-700 disabled:opacity-50"
              >
                {previewLoading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Volume2 className="h-3.5 w-3.5 text-amber-400" />
                )}
                <span>{preview ? 'Refresh Preview' : 'Generate Preview'}</span>
              </button>
            </div>

            {previewError && <p className="mt-2 text-xs text-rose-400">{previewError}</p>}

            {preview && (
              <div className="mt-3 space-y-2.5 border-t border-stone-800/80 pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-stone-400">
                    Est. size:{' '}
                    <strong className="text-stone-200">
                      {formatBytes(preview.estimatedTotalBytes)}
                    </strong>{' '}
                    (from {formatBytes(preview.originalTotalBytes)})
                  </span>
                  {preview.estimatedSavingsBytes > 0 && (
                    <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                      Save ~{formatBytes(preview.estimatedSavingsBytes)}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleTogglePreviewPlay()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400"
                  >
                    {isPlayingPreview ? (
                      <>
                        <Square className="h-3 w-3 fill-current" />
                        <span>Stop</span>
                      </>
                    ) : (
                      <>
                        <Play className="h-3 w-3 fill-current" />
                        <span>Play 30s</span>
                      </>
                    )}
                  </button>

                  <div className="inline-flex rounded-lg border border-stone-800 bg-stone-900 p-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() => handleTogglePreviewPlay('converted')}
                      className={`rounded-md px-2.5 py-1 font-medium transition ${
                        abMode === 'converted'
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'text-stone-400 hover:text-stone-200'
                      }`}
                    >
                      Converted (.{format})
                    </button>
                    <button
                      type="button"
                      onClick={() => handleTogglePreviewPlay('original')}
                      className={`rounded-md px-2.5 py-1 font-medium transition ${
                        abMode === 'original'
                          ? 'bg-stone-700 text-stone-100'
                          : 'text-stone-400 hover:text-stone-200'
                      }`}
                    >
                      Original
                    </button>
                  </div>
                </div>
              </div>
            )}

            <audio
              ref={audioRef}
              onTimeUpdate={(e) => {
                if (
                  abMode === 'original' &&
                  preview &&
                  e.currentTarget.currentTime >= preview.trackOffsetSec + preview.previewDurationSec
                ) {
                  e.currentTarget.pause();
                  e.currentTarget.currentTime = preview.trackOffsetSec;
                  setIsPlayingPreview(false);
                }
              }}
              onEnded={() => setIsPlayingPreview(false)}
              onPause={() => setIsPlayingPreview(false)}
              className="hidden"
            />
          </div>
        )}

        <p className="text-[11px] text-stone-400">
          Original audio files are safely moved to the <strong>Recycle Bin</strong> (never
          permanently deleted), and your listening progress &amp; bookmarks are preserved.
        </p>

        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-950/40 px-3 py-2 text-xs text-rose-300">
            {error}
          </div>
        )}
      </div>

      <div className="flex shrink-0 items-center justify-end gap-2 border-t border-stone-800 px-5 py-3.5">
        <button
          type="button"
          onClick={onClose}
          className="rounded-xl border border-stone-700 px-4 py-2 text-xs font-medium text-stone-300 transition hover:bg-stone-800"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={submitting || bookIds.length === 0}
          onClick={() => void handleStartConvert()}
          className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-50"
        >
          {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          <span>
            {bookIds.length === 1
              ? `Convert to .${format}`
              : `Convert ${bookIds.length} Books to .${format}`}
          </span>
        </button>
      </div>
    </Modal>
  );
}
