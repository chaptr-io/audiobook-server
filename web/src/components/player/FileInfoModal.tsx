import { FileAudio, HardDrive, Info, Layers, Radio, Volume2, X } from 'lucide-react';
import { useRef } from 'react';
import { useDownloadEntry } from '../../context/DownloadsContext';
import {
  formatBitrate,
  formatChannels,
  formatCodec,
  formatFileSize,
  formatSampleRate,
} from '../../lib/audio-file-format';
import { formatClock, formatDuration } from '../../lib/format';
import { useScrollVirtualizer } from '../../lib/useWindowVirtualizer';
import type { BookDetail, Track } from '../../types/api';
import { Modal } from '../ui/Modal';

export { formatBitrate, formatChannels, formatCodec, formatFileSize, formatSampleRate };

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
  /** Live playback source from PlayerState when opened from the player. */
  playbackSource?: 'local' | 'stream' | null;
  /** 'player' shows the playing/local copy; 'book-detail' shows the server's active version. */
  context?: 'player' | 'book-detail';
}

const TRACK_VIRTUALIZE_THRESHOLD = 20;
const TRACK_ROW_ESTIMATE_HEIGHT = 52;

function FileInfoTrackRow({
  track,
  isActive,
  showBorderBottom,
}: {
  track: Track;
  isActive: boolean;
  showBorderBottom: boolean;
}) {
  const trackBitrate = formatBitrate(track.bitrate);
  const trackSize = formatFileSize(track.sizeBytes);
  return (
    <div
      className={`flex items-center justify-between gap-3 py-2 text-xs ${
        showBorderBottom ? 'border-b border-stone-800/70' : ''
      } ${isActive ? 'text-amber-400' : 'text-stone-300'}`}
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
}

function VirtualizedTracksList({
  tracks,
  activeTrackId,
}: {
  tracks: Track[];
  activeTrackId: string | null;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const { virtualItems, totalSize, measureElement } = useScrollVirtualizer({
    count: tracks.length,
    estimateSize: () => TRACK_ROW_ESTIMATE_HEIGHT,
    scrollElementRef: scrollRef,
    overscan: 8,
    getItemKey: (index) => tracks[index]?.id ?? index,
    fallbackViewportHeight: 288,
  });

  return (
    <div ref={scrollRef} className="thin-scrollbar max-h-72 overflow-y-auto pr-1">
      <div className="relative" style={{ height: totalSize }}>
        {virtualItems.map((virtualRow) => {
          const track = tracks[virtualRow.index];
          if (!track) return null;
          return (
            <div
              key={virtualRow.key}
              ref={measureElement}
              data-index={virtualRow.index}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                transform: `translateY(${virtualRow.start}px)`,
              }}
            >
              <FileInfoTrackRow
                track={track}
                isActive={activeTrackId === track.id}
                showBorderBottom={virtualRow.index < tracks.length - 1}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function FileInfoContent({
  book,
  currentTrack,
  playbackSource,
  context = 'player',
}: FileInfoContentProps) {
  const dl = useDownloadEntry(book.id);
  const downloaded = dl?.status === 'downloaded';
  const isPlayingLocal =
    context === 'player' && playbackSource != null ? playbackSource === 'local' : downloaded;
  const hasUpdate = isPlayingLocal && downloaded && dl?.syncStatus === 'update_available';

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

  const playbackSourceLabel = !isPlayingLocal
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
          {isPlayingLocal ? (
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
          {tracks.length > TRACK_VIRTUALIZE_THRESHOLD ? (
            <VirtualizedTracksList tracks={tracks} activeTrackId={activeTrack?.id ?? null} />
          ) : (
            <div>
              {tracks.map((track, idx) => (
                <FileInfoTrackRow
                  key={track.id}
                  track={track}
                  isActive={activeTrack?.id === track.id}
                  showBorderBottom={idx < tracks.length - 1}
                />
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}

interface FileInfoModalProps {
  book: BookDetail;
  currentTrack: Track | null;
  playbackSource?: 'local' | 'stream' | null;
  onClose: () => void;
}

export function FileInfoModal({ book, currentTrack, playbackSource, onClose }: FileInfoModalProps) {
  return (
    <Modal
      onClose={onClose}
      ariaLabel="File Info"
      backdropClassName="max-md:bg-stone-950"
      viewportClassName="max-md:!p-0"
      panelClassName="h-full bg-stone-950 pt-[var(--safe-inset-top)] pb-[max(var(--native-bottom-chrome-height,0px),var(--safe-inset-bottom,0px))] md:h-auto md:max-w-lg md:rounded-2xl md:border md:border-stone-800 md:pt-0 md:pb-0 md:[box-shadow:var(--theme-modal-shadow)]"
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

      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        <FileInfoContent book={book} currentTrack={currentTrack} playbackSource={playbackSource} />
      </div>
    </Modal>
  );
}
