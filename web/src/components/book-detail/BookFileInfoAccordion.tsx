import { ChevronDown, ChevronUp, Info, Loader2 } from 'lucide-react';
import { lazy, Suspense } from 'react';
import { formatBitrate, formatCodec } from '../../lib/audio-file-format';
import type { BookDetail, Track } from '../../types/api';

const LazyFileInfoContent = lazy(() =>
  import('../player/FileInfoModal').then((m) => ({ default: m.FileInfoContent }))
);

export interface BookFileInfoAccordionProps {
  detail: BookDetail | null;
  open: boolean;
  onToggle: () => void;
  currentTrack: Track | null;
}

function extractFileExtension(filename: string | null | undefined): string | null {
  if (!filename) return null;
  const lastDot = filename.lastIndexOf('.');
  if (lastDot <= 0 || lastDot === filename.length - 1) return null;
  return filename.slice(lastDot + 1);
}

export function formatFileInfoSummary(opts: {
  container?: string | null;
  codec?: string | null;
  bitrate?: number | null;
}): string | null {
  const container = opts.container?.trim().toUpperCase() || null;
  const codec = formatCodec(opts.codec);
  const bitrate = formatBitrate(opts.bitrate);
  const formatParts =
    container && codec && container !== codec ? [container, codec] : [container ?? codec];
  return [...formatParts, bitrate].filter(Boolean).join(' · ') || null;
}

export function BookFileInfoAccordion({
  detail,
  open,
  onToggle,
  currentTrack,
}: BookFileInfoAccordionProps) {
  const activeTrack = currentTrack ?? detail?.tracks?.[0] ?? null;
  const activeVersion =
    detail?.versions?.find((v) => v.id === detail.activeVersionId) ??
    detail?.versions?.find((v) => v.isPrimary) ??
    null;

  const summaryLabel = formatFileInfoSummary({
    container: activeVersion?.format ?? extractFileExtension(activeTrack?.filename),
    codec: activeTrack?.codec ?? activeVersion?.codec,
    bitrate: activeTrack?.bitrate ?? activeVersion?.bitrate,
  });

  return (
    <div className="rounded-xl border border-stone-800/90 bg-stone-900/70">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className={`flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-stone-800/40 ${
          open ? 'rounded-t-xl' : 'rounded-xl'
        }`}
      >
        <div className="flex items-center gap-2.5">
          <Info className="h-4 w-4 shrink-0 text-amber-400" />
          <span className="text-sm font-semibold text-stone-100">File Info</span>
          {summaryLabel && (
            <span className="rounded-full bg-stone-800 px-2.5 py-0.5 text-xs font-medium text-stone-300">
              {summaryLabel}
            </span>
          )}
        </div>
        {open ? (
          <ChevronUp className="h-4 w-4 text-stone-400" />
        ) : (
          <ChevronDown className="h-4 w-4 text-stone-400" />
        )}
      </button>

      {open && (
        <div className="border-t border-stone-800/80 p-4">
          {!detail ? (
            <div className="flex items-center gap-2 text-xs text-stone-400">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
              <span>Loading file info…</span>
            </div>
          ) : (
            <Suspense
              fallback={
                <div className="flex items-center gap-2 text-xs text-stone-400">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
                  <span>Loading file info…</span>
                </div>
              }
            >
              <LazyFileInfoContent
                book={detail}
                currentTrack={currentTrack}
                context="book-detail"
              />
            </Suspense>
          )}
        </div>
      )}
    </div>
  );
}
