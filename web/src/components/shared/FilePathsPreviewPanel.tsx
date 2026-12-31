import { ChevronDown, ChevronRight } from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';
import { splitFilePath } from '../../lib/format';
import { useScrollVirtualizer } from '../../lib/useWindowVirtualizer';

const VIRTUALIZE_TRACKS_THRESHOLD = 50;

function VirtualizedTrackPreviewList({ tracks }: { tracks: FileTrackPreviewItem[] }) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const { virtualItems, totalSize, measureElement } = useScrollVirtualizer({
    count: tracks.length,
    estimateSize: () => 24,
    scrollElementRef: scrollRef,
    overscan: 8,
    gap: 6,
    getItemKey: (index) => tracks[index]?.key ?? index,
  });

  return (
    <div
      ref={scrollRef}
      className="mt-1.5 max-h-48 overflow-y-auto rounded-lg border border-stone-800 bg-stone-900/70 p-2 font-mono text-[11px] leading-relaxed"
    >
      <div className="relative" style={{ height: totalSize }}>
        {virtualItems.map((virtualRow) => {
          const tr = tracks[virtualRow.index];
          if (!tr) return null;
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
              className="flex flex-wrap items-center gap-1.5 text-stone-400"
            >
              <span className="break-all">{tr.currentFilename}</span>
              {tr.currentFilename !== tr.targetFilename && (
                <>
                  <span className="text-stone-600">→</span>
                  <span className="break-all theme-accent-2-text">{tr.targetFilename}</span>
                </>
              )}
              {tr.isManual && (
                <span className="rounded theme-accent-2-pill px-1 py-0.2 font-sans text-[9px] font-semibold">
                  manual
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

const AUDIO_FILENAME_EXT_RE = /\.(?:mp3|m4b|m4a|mp4|flac|ogg|opus|aac|wav|wma|aax|aaxc)$/i;

export interface FileTrackPreviewItem {
  key: string;
  currentFilename: string;
  targetFilename: string;
  isManual?: boolean;
}

export interface FilePathsPreviewPanelProps {
  id?: string;
  destination?: {
    rootPrefix?: string | null;
    relativePath: string | null;
    firstFilename?: string | null;
    extraCount?: number;
    defaultExpanded?: boolean;
  };
  source: {
    rootPrefix?: string | null;
    relativePath: string;
    firstFilename?: string | null;
    extraCount?: number;
    defaultExpanded?: boolean;
    footer?: ReactNode;
  };
  tracks?: FileTrackPreviewItem[];
  tracksExpanded: boolean;
  onToggleTracksExpanded: () => void;
  collapsiblePaths?: boolean;
}

function renderPathSegments(
  rootPrefix: string | null | undefined,
  relativePath: string | null | undefined,
  firstFilename: string | null | undefined
) {
  let effectiveRelativePath = relativePath ?? '';
  let effectiveFirstFilename = firstFilename ?? null;

  if (
    !effectiveFirstFilename &&
    effectiveRelativePath &&
    AUDIO_FILENAME_EXT_RE.test(effectiveRelativePath)
  ) {
    const split = splitFilePath(effectiveRelativePath);
    effectiveRelativePath = split.dir.replace(/[/\\]+$/, '');
    effectiveFirstFilename = split.file || null;
  }

  const needsSeparator = Boolean(
    effectiveFirstFilename &&
    (effectiveRelativePath
      ? !effectiveRelativePath.endsWith('/')
      : rootPrefix && !rootPrefix.endsWith('/'))
  );
  return (
    <span className="break-all">
      {rootPrefix && <span className="text-stone-500">{rootPrefix}</span>}
      {effectiveRelativePath && <span className="text-amber-300">{effectiveRelativePath}</span>}
      {effectiveFirstFilename && (
        <>
          {needsSeparator && <span className="text-stone-500">/</span>}
          <span className="theme-accent-2-text">{effectiveFirstFilename}</span>
        </>
      )}
    </span>
  );
}

export function FilePathsPreviewPanel({
  id,
  destination,
  source,
  tracks = [],
  tracksExpanded,
  onToggleTracksExpanded,
  collapsiblePaths = true,
}: FilePathsPreviewPanelProps) {
  const [destinationExpanded, setDestinationExpanded] = useState(
    destination?.defaultExpanded ?? source.defaultExpanded ?? false
  );

  const showDestination = Boolean(
    destination && (destination.relativePath || destination.firstFilename)
  );
  const destExtraCount = destination?.extraCount ?? 0;
  const sourceExtraCount = source.extraCount ?? 0;
  const showPathContents = !collapsiblePaths || destinationExpanded;

  return (
    <div id={id} className="space-y-3 rounded-xl border border-stone-800/90 bg-stone-950/60 p-3">
      {/* Destination (Source & Destination Paths) */}
      <div className="space-y-1">
        {collapsiblePaths && (
          <button
            type="button"
            aria-expanded={destinationExpanded}
            onClick={() => setDestinationExpanded((prev) => !prev)}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-stone-400 transition hover:text-stone-200"
          >
            {destinationExpanded ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" />
            )}
            <span>Destination</span>
          </button>
        )}

        {showPathContents && (
          <div className="space-y-1.5 rounded-lg border border-stone-800 bg-stone-900/80 px-2.5 py-2 font-mono text-[11px] leading-relaxed text-stone-200">
            <div className="flex items-start gap-1.5">
              <span
                aria-label="Source"
                title="Source"
                className="select-none font-bold text-rose-400"
              >
                -
              </span>
              <div className="min-w-0 flex-1">
                {renderPathSegments(source.rootPrefix, source.relativePath, source.firstFilename)}
                {sourceExtraCount > 0 && (
                  <button
                    type="button"
                    onClick={onToggleTracksExpanded}
                    className="ml-1.5 inline-block rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 font-sans text-[10px] font-medium text-amber-300 transition hover:bg-amber-500/20"
                  >
                    +{sourceExtraCount} more
                  </button>
                )}
              </div>
            </div>

            {showDestination && destination && (
              <div className="flex items-start gap-1.5 border-t border-stone-800/80 pt-1.5">
                <span
                  aria-label="Destination"
                  title="Destination"
                  className="select-none font-bold text-emerald-400"
                >
                  +
                </span>
                <div className="min-w-0 flex-1">
                  {renderPathSegments(
                    destination.rootPrefix,
                    destination.relativePath,
                    destination.firstFilename
                  )}
                  {destExtraCount > 0 && (
                    <button
                      type="button"
                      onClick={onToggleTracksExpanded}
                      className="ml-1.5 inline-block rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 font-sans text-[10px] font-medium text-amber-300 transition hover:bg-amber-500/20"
                    >
                      +{destExtraCount} more
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
        {source.footer}
      </div>

      {/* Track Filenames */}
      {tracks.length > 0 && (
        <div>
          <button
            type="button"
            aria-expanded={tracksExpanded}
            onClick={onToggleTracksExpanded}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-stone-400 hover:text-stone-200"
          >
            {tracksExpanded ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" />
            )}
            Track filenames ({tracks.length})
          </button>

          {tracksExpanded &&
            (tracks.length > VIRTUALIZE_TRACKS_THRESHOLD ? (
              <VirtualizedTrackPreviewList tracks={tracks} />
            ) : (
              <div className="mt-1.5 max-h-48 space-y-1.5 overflow-y-auto rounded-lg border border-stone-800 bg-stone-900/70 p-2 font-mono text-[11px] leading-relaxed">
                {tracks.map((tr) => (
                  <div key={tr.key} className="flex flex-wrap items-center gap-1.5 text-stone-400">
                    <span className="break-all">{tr.currentFilename}</span>
                    {tr.currentFilename !== tr.targetFilename && (
                      <>
                        <span className="text-stone-600">→</span>
                        <span className="break-all theme-accent-2-text">{tr.targetFilename}</span>
                      </>
                    )}
                    {tr.isManual && (
                      <span className="rounded theme-accent-2-pill px-1 py-0.2 font-sans text-[9px] font-semibold">
                        manual
                      </span>
                    )}
                  </div>
                ))}
              </div>
            ))}
        </div>
      )}
    </div>
  );
}
