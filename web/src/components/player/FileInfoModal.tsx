import { FileAudio, HardDrive, Info, Layers, Radio, Volume2, X } from 'lucide-react';
import { useDownloads } from '../../context/DownloadsContext';
import { formatClock, formatDuration } from '../../lib/format';
import type { BookDetail, Track } from '../../types/api';
import { Modal } from '../ui/Modal';

export function formatBitrate(bitrate: number | null | undefined): string | null {
  if (bitrate == null || !Number.isFinite(bitrate) || bitrate <= 0) return null;
  // Server ffprobe stores bitrate in bits/sec (e.g. 128000) or occasionally kbps
  const kbps = bitrate >= 1000 ? Math.round(bitrate / 1000) : Math.round(bitrate);
  return `${kbps} kbps`;
}

export function formatSampleRate(sampleRate: number | null | undefined): string | null {
  if (sampleRate == null || !Number.isFinite(sampleRate) || sampleRate <= 0) return null;
  const khz = sampleRate / 1000;
  const formatted = Number.isInteger(khz) ? String(khz) : khz.toFixed(1);
  return `${formatted} kHz`;
}

export function formatChannels(
  channels: number | null | undefined,
  monoFallback?: boolean | null
): string | null {
  if (channels != null && Number.isFinite(channels) && channels > 0) {
    if (channels === 1) return 'Mono (1 ch)';
    if (channels === 2) return 'Stereo (2 ch)';
    return `${channels} channels`;
  }
  if (monoFallback === true) return 'Mono (1 ch)';
  if (monoFallback === false) return 'Stereo (2 ch)';
  return null;
}

export function formatFileSize(bytes: number | null | undefined): string | null {
  if (bytes == null || !Number.isFinite(bytes) || bytes <= 0) return null;
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  const decimals = unitIndex === 0 ? 0 : value >= 100 ? 0 : 1;
  return `${value.toFixed(decimals)} ${units[unitIndex]}`;
}

export function formatCodec(codec: string | null | undefined): string | null {
  if (!codec?.trim()) return null;
  return codec.trim().toUpperCase();
}

interface InfoRowProps {
  label: string;
  value: string | null | undefined;
  mono?: boolean;
}

function InfoRow({ label, value, mono = false }: InfoRowProps) {
  if (!value) return null;
  return (
    <div className="flex items-start justify-between gap-4 py-2 text-xs">
      <span className="shrink-0 text-stone-400">{label}</span>
      <span
        className={`text-right text-stone-100 break-all ${mono ? 'font-mono text-[11px]' : 'font-medium'}`}
      >
        {value}
      </span>
    </div>
  );
}

export interface FileInfoContentProps {
  book: BookDetail;
  currentTrack: Track | null;
  /** 'player' shows the playing/local copy; 'book-detail' shows the server's active version. */
  context?: 'player' | 'book-detail';
}

export function FileInfoContent({ book, currentTrack, context = 'player' }: FileInfoContentProps) {
  const { getDownload } = useDownloads();
  const dl = getDownload(book.id);
  const downloaded = dl?.status === 'downloaded';
  const hasUpdate = downloaded && dl?.syncStatus === 'update_available';

  const tracks = book.tracks ?? [];
  const activeTrack = currentTrack ?? tracks[0] ?? null;
  const activeVersion =
    book.versions?.find((v) => v.id === book.activeVersionId) ??
    book.versions?.find((v) => v.isPrimary) ??
    null;

  const tracksSizeBytes = tracks.reduce((sum, t) => sum + Math.max(t.sizeBytes, 0), 0);
  const totalSizeBytes =
    tracksSizeBytes > 0 ? tracksSizeBytes : (activeVersion?.totalSizeBytes ?? 0);
  const totalDurationSec =
    book.durationSec > 0
      ? book.durationSec
      : tracks.reduce((sum, t) => sum + Math.max(t.durationSec, 0), 0);

  const codec = formatCodec(activeTrack?.codec ?? activeVersion?.codec);
  const bitrate = formatBitrate(activeTrack?.bitrate ?? activeVersion?.bitrate);
  const sampleRate = formatSampleRate(activeTrack?.sampleRate);
  const channels = formatChannels(activeTrack?.channels, activeVersion?.mono);

  const trackExt = activeTrack?.filename.includes('.')
    ? activeTrack.filename.split('.').pop()?.toUpperCase()
    : null;
  const containerFormat = trackExt ?? activeVersion?.format?.toUpperCase() ?? null;

  const playbackSourceLabel = !downloaded
    ? 'Streaming'
    : hasUpdate
      ? context === 'player'
        ? 'Downloaded (Update available)'
        : 'Downloaded (Older copy cached)'
      : 'Downloaded (Offline ready)';

  const loudness = book.loudness ?? null;
  const hasLoudness =
    loudness != null &&
    (loudness.integratedLufs != null || loudness.truePeakDb != null || loudness.lra != null);

  return (
    <div className="space-y-4">
      {hasUpdate && context === 'player' && (
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-amber-200">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          <p>
            Playing the older copy cached on this device. A newer version is available on the server
            — use <strong>Update</strong> on the book or Downloads page to re-download.
          </p>
        </div>
      )}

      {/* Source & Summary */}
      <section className="rounded-xl border border-stone-800 bg-stone-900/60 px-4 py-3">
        <div className="mb-1.5 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-stone-400">
          {downloaded ? (
            <HardDrive className="h-3.5 w-3.5 text-amber-400" />
          ) : (
            <Radio className="h-3.5 w-3.5 text-amber-400" />
          )}
          Source &amp; Summary
        </div>
        <div className="divide-y divide-stone-800/70">
          <InfoRow label="Playback source" value={playbackSourceLabel} />
          {activeVersion?.label && <InfoRow label="Version" value={activeVersion.label} />}
          <InfoRow label="Format" value={containerFormat} />
          <InfoRow label="Total size" value={formatFileSize(totalSizeBytes)} />
          <InfoRow label="Total duration" value={formatDuration(totalDurationSec)} />
          <InfoRow label="Tracks" value={String(tracks.length)} />
          <InfoRow label="Chapters" value={String(book.chapters?.length ?? 0)} />
        </div>
      </section>

      {/* Current Track */}
      {activeTrack && (
        <section className="rounded-xl border border-stone-800 bg-stone-900/60 px-4 py-3">
          <div className="mb-1.5 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-stone-400">
            <FileAudio className="h-3.5 w-3.5 text-amber-400" />
            {tracks.length > 1
              ? `Current Track (${activeTrack.trackIndex + 1} of ${tracks.length})`
              : 'Audio Stream'}
          </div>
          <div className="divide-y divide-stone-800/70">
            <InfoRow label="Filename" value={activeTrack.filename} mono />
            <InfoRow label="Codec" value={codec} />
            <InfoRow label="Bitrate" value={bitrate} />
            <InfoRow label="Sample rate" value={sampleRate} />
            <InfoRow label="Channels" value={channels} />
            <InfoRow label="MIME type" value={activeTrack.mimeType} mono />
            <InfoRow label="Track size" value={formatFileSize(activeTrack.sizeBytes)} />
            <InfoRow label="Track duration" value={formatClock(activeTrack.durationSec)} />
          </div>
        </section>
      )}

      {/* Loudness Analysis */}
      {hasLoudness && loudness && (
        <section className="rounded-xl border border-stone-800 bg-stone-900/60 px-4 py-3">
          <div className="mb-1.5 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-stone-400">
            <Volume2 className="h-3.5 w-3.5 text-amber-400" />
            Loudness Analysis
          </div>
          <div className="divide-y divide-stone-800/70">
            {loudness.integratedLufs != null && (
              <InfoRow
                label="Integrated loudness"
                value={`${loudness.integratedLufs.toFixed(1)} LUFS`}
              />
            )}
            {loudness.truePeakDb != null && (
              <InfoRow label="True peak" value={`${loudness.truePeakDb.toFixed(1)} dBTP`} />
            )}
            {loudness.lra != null && (
              <InfoRow label="Loudness range" value={`${loudness.lra.toFixed(1)} LU`} />
            )}
          </div>
        </section>
      )}

      {/* All Tracks (multi-file books) */}
      {tracks.length > 1 && (
        <section className="rounded-xl border border-stone-800 bg-stone-900/60 px-4 py-3">
          <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-stone-400">
            <Layers className="h-3.5 w-3.5 text-amber-400" />
            All Tracks ({tracks.length})
          </div>
          <div className="divide-y divide-stone-800/70">
            {tracks.map((track) => {
              const isActive = activeTrack?.id === track.id;
              const trackBitrate = formatBitrate(track.bitrate);
              const trackSize = formatFileSize(track.sizeBytes);
              return (
                <div
                  key={track.id}
                  className={`flex items-center justify-between gap-3 py-2 text-xs ${
                    isActive ? 'text-amber-400' : 'text-stone-300'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-mono text-[11px]">
                      {track.trackIndex + 1}. {track.filename}
                    </div>
                    <div className="mt-0.5 flex flex-wrap gap-x-2 text-[11px] text-stone-400">
                      <span>{formatClock(track.durationSec)}</span>
                      {trackSize && <span>· {trackSize}</span>}
                      {trackBitrate && <span>· {trackBitrate}</span>}
                    </div>
                  </div>
                  {isActive && (
                    <span className="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-400">
                      Playing
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}

interface FileInfoModalProps {
  book: BookDetail;
  currentTrack: Track | null;
  onClose: () => void;
}

export function FileInfoModal({ book, currentTrack, onClose }: FileInfoModalProps) {
  return (
    <Modal
      onClose={onClose}
      ariaLabel="File Info"
      backdropClassName="!p-0 bg-stone-950 md:!p-4 md:bg-transparent"
      panelClassName="h-full bg-stone-950 pt-[var(--safe-inset-top)] pb-[calc(var(--safe-inset-bottom)+var(--native-bottom-chrome-height,0px))] md:h-auto md:max-h-[85vh] md:max-w-lg md:rounded-2xl md:border md:border-stone-800 md:pt-0 md:pb-0 md:[box-shadow:var(--theme-modal-shadow)]"
    >
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-stone-800 px-5 py-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Info className="h-4 w-4 shrink-0 text-amber-400" />
            <h2 className="text-base font-semibold text-stone-100">File Info</h2>
          </div>
          <p className="mt-0.5 truncate text-xs text-stone-400">{book.title}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close file info"
          className="rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-5 py-4">
        <FileInfoContent book={book} currentTrack={currentTrack} />
      </div>
    </Modal>
  );
}
