import type { Dispatch, SetStateAction } from 'react';
import {
  AudioLines,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Download,
  Folder,
  FolderOpen,
  Loader2,
  MoreVertical,
  Play,
} from 'lucide-react';
import { useRef } from 'react';
import { formatBytes, formatClock } from '../../lib/format';
import { Menu } from '@base-ui/react/menu';
import { getFloatingViewportPadding } from '../../lib/floating-viewport';
import type { AudioTracksTreeRow } from '../../lib/library-files-tree';
import { useWindowVirtualizer } from '../../lib/useWindowVirtualizer';
import type { BookDetail } from '../../types/api';
import { ScrollableMenuArea } from '../ui/ScrollableMenuArea';

const AUDIO_TRACK_ROW_HEIGHT = 44;

export interface BookAudioTracksAccordionProps {
  detail: BookDetail | null;
  open: boolean;
  onToggle: () => void;
  audioTrackRows: AudioTracksTreeRow[];
  isCurrentBook: boolean;
  activeTrackId: string | null;
  canDownload: boolean;
  openMenuKey: string | null;
  onSetOpenMenuKey: Dispatch<SetStateAction<string | null>>;
  onToggleTrackDir: (relativePath: string) => void;
  onPlayTrackFromStart: (trackId: string, trackIndex: number) => void;
}

export function BookAudioTracksAccordion({
  detail,
  open,
  onToggle,
  audioTrackRows,
  isCurrentBook,
  activeTrackId,
  canDownload,
  openMenuKey,
  onSetOpenMenuKey,
  onToggleTrackDir,
  onPlayTrackFromStart,
}: BookAudioTracksAccordionProps) {
  const tbodyRef = useRef<HTMLTableSectionElement | null>(null);
  const trackRowsKey = `${detail?.id ?? ''}:${audioTrackRows.length}:${audioTrackRows.map((r) => (r.kind === 'dir' ? `${r.key}:${r.isCollapsed ? 1 : 0}` : '')).join('|')}`;
  const { startIndex, endIndex, topPadding, bottomPadding } = useWindowVirtualizer({
    count: open && detail ? audioTrackRows.length : 0,
    rowHeight: AUDIO_TRACK_ROW_HEIGHT,
    containerRef: tbodyRef,
    overscan: 12,
    rowGapPx: 0,
    resetKey: trackRowsKey,
  });
  const visibleRows = endIndex >= startIndex ? audioTrackRows.slice(startIndex, endIndex + 1) : [];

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
          <AudioLines className="h-4 w-4 shrink-0 text-amber-400" />
          <span className="text-sm font-semibold text-stone-100">Audio Tracks</span>
          <span
            className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
              detail && detail.tracks.length > 0
                ? 'theme-accent-2-pill'
                : 'bg-stone-800 text-stone-300'
            }`}
          >
            {detail ? detail.tracks.length : '…'}
          </span>
        </div>
        {open ? (
          <ChevronUp className="h-4 w-4 text-stone-400" />
        ) : (
          <ChevronDown className="h-4 w-4 text-stone-400" />
        )}
      </button>

      {open && (
        <div className="border-t border-stone-800/80">
          {!detail ? (
            <div className="flex items-center gap-2 px-4 py-4 text-xs text-stone-400">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
              <span>Loading audio tracks…</span>
            </div>
          ) : audioTrackRows.length === 0 ? (
            <p className="px-4 py-4 text-xs text-stone-500">No audio tracks found.</p>
          ) : (
            <table className="w-full table-fixed border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-stone-800/80 bg-stone-950/50 text-[11px] font-semibold text-stone-400">
                  <th className="px-3 py-2.5 sm:px-4">Path</th>
                  <th className="hidden w-24 px-3 py-2.5 sm:table-cell">Size</th>
                  <th className="hidden w-20 px-3 py-2.5 sm:table-cell">Duration</th>
                  <th className="w-10 px-2 py-2.5 text-right sm:px-3" />
                </tr>
              </thead>
              <tbody ref={tbodyRef}>
                {topPadding > 0 && (
                  <tr aria-hidden="true">
                    <td colSpan={4} style={{ height: topPadding, padding: 0, border: 0 }} />
                  </tr>
                )}
                {visibleRows.map((row, offset) => {
                  const rowIndex = startIndex + offset;
                  const stripeClass = rowIndex % 2 === 0 ? 'bg-stone-950/30' : 'bg-stone-900/30';
                  const pathPaddingLeft = 12 + Math.min(row.depth, 6) * 12;

                  if (row.kind === 'dir' || row.kind === 'book-dir') {
                    const isBookDir = row.kind === 'book-dir';
                    return (
                      <tr
                        key={row.key}
                        onClick={() => onToggleTrackDir(row.relativePath)}
                        className={`group cursor-pointer border-b border-stone-800/40 text-stone-200 transition ${stripeClass} hover:bg-stone-800/50 last:border-b-0`}
                      >
                        <td
                          className="[overflow-wrap:anywhere] py-2 pr-2 font-medium sm:pr-4"
                          style={{ paddingLeft: `${pathPaddingLeft}px` }}
                        >
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleTrackDir(row.relativePath);
                            }}
                            aria-expanded={!row.isCollapsed}
                            className="flex w-full cursor-pointer items-start gap-1.5 text-left text-stone-200 group-hover:text-amber-200"
                          >
                            {row.isCollapsed ? (
                              <ChevronRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-stone-400" />
                            ) : (
                              <ChevronDown className="mt-0.5 h-3.5 w-3.5 shrink-0 text-stone-400" />
                            )}
                            {row.isCollapsed ? (
                              <Folder
                                className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                                  isBookDir ? 'text-amber-400' : 'text-stone-400'
                                }`}
                              />
                            ) : (
                              <FolderOpen
                                className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                                  isBookDir ? 'text-amber-400' : 'text-amber-300/80'
                                }`}
                              />
                            )}
                            <span
                              className={`min-w-0 flex-1 ${
                                isBookDir ? 'text-amber-200' : 'text-stone-200'
                              }`}
                            >
                              {row.name}
                              {isBookDir && (
                                <span className="ml-1.5 inline-block rounded bg-amber-500/15 px-1.5 py-0.5 align-middle text-[10px] font-medium text-amber-300">
                                  Book
                                </span>
                              )}
                            </span>
                          </button>
                        </td>
                        <td className="hidden whitespace-nowrap px-3 py-2 text-stone-500 sm:table-cell">
                          —
                        </td>
                        <td className="hidden whitespace-nowrap px-3 py-2 text-stone-500 sm:table-cell">
                          —
                        </td>
                        <td className="px-2 py-2 text-right sm:px-3" />
                      </tr>
                    );
                  }

                  const track = row.track!;
                  const idx = row.trackIndex!;
                  const isActive = isCurrentBook && activeTrackId === track.id;
                  const menuKey = `track:${track.id}`;
                  const menuOpen = openMenuKey === menuKey;
                  return (
                    <tr
                      key={row.key}
                      className={`border-b border-stone-800/40 transition last:border-b-0 ${
                        isActive
                          ? 'bg-amber-500/15 text-amber-200'
                          : `text-stone-200 ${stripeClass} hover:bg-stone-800/50`
                      }`}
                    >
                      <td
                        className="[overflow-wrap:anywhere] py-2.5 pr-2 font-medium sm:pr-4"
                        style={{ paddingLeft: `${pathPaddingLeft}px` }}
                      >
                        <div>
                          <span className="mr-1.5 font-mono text-stone-400">#{idx + 1}</span>
                          {track.filename}
                        </div>
                        <div className="mt-0.5 text-[11px] font-normal text-stone-400 sm:hidden">
                          {formatBytes(track.sizeBytes)} · {formatClock(track.durationSec)}
                        </div>
                      </td>
                      <td className="hidden whitespace-nowrap px-3 py-2.5 text-stone-300 sm:table-cell">
                        {formatBytes(track.sizeBytes)}
                      </td>
                      <td className="hidden whitespace-nowrap px-3 py-2.5 font-mono text-stone-300 sm:table-cell">
                        {formatClock(track.durationSec)}
                      </td>
                      <td className="px-2 py-2 text-right sm:px-3">
                        <div className="relative inline-block">
                          <Menu.Root
                            open={menuOpen}
                            onOpenChange={(nextOpen) =>
                              onSetOpenMenuKey((prev) =>
                                nextOpen ? menuKey : prev === menuKey ? null : prev
                              )
                            }
                            modal={false}
                          >
                            <Menu.Trigger
                              onClick={(e) => e.stopPropagation()}
                              aria-label={`Actions for ${track.filename}`}
                              className="cursor-pointer rounded-md p-1 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100"
                            >
                              <MoreVertical className="h-4 w-4" />
                            </Menu.Trigger>
                            {menuOpen && (
                              <Menu.Portal>
                                <Menu.Positioner
                                  side="bottom"
                                  align="end"
                                  sideOffset={4}
                                  collisionPadding={getFloatingViewportPadding(8)}
                                  className="z-[64]"
                                >
                                  <Menu.Popup
                                    aria-label={`Actions for ${track.filename}`}
                                    onClick={(e) => e.stopPropagation()}
                                    className="animate-popover-in flex max-h-[var(--available-height)] w-36 flex-col overflow-hidden rounded-lg border border-stone-700 bg-stone-900 text-left theme-popover-shadow outline-none"
                                  >
                                    <ScrollableMenuArea className="py-1">
                                      <Menu.Item
                                        onClick={() => {
                                          onSetOpenMenuKey(null);
                                          onPlayTrackFromStart(track.id, idx);
                                        }}
                                        className="flex w-full cursor-pointer items-center gap-2 px-3 py-1.5 text-xs text-stone-200 hover:bg-stone-800 data-[highlighted]:bg-stone-800"
                                      >
                                        <Play className="h-3.5 w-3.5" />
                                        Play from start
                                      </Menu.Item>
                                      {canDownload && (
                                        <Menu.LinkItem
                                          href={track.downloadUrl}
                                          download={track.filename}
                                          onClick={() => onSetOpenMenuKey(null)}
                                          className="flex w-full items-center gap-2 px-3 py-1.5 text-xs text-stone-200 hover:bg-stone-800 data-[highlighted]:bg-stone-800"
                                        >
                                          <Download className="h-3.5 w-3.5" />
                                          Download
                                        </Menu.LinkItem>
                                      )}
                                    </ScrollableMenuArea>
                                  </Menu.Popup>
                                </Menu.Positioner>
                              </Menu.Portal>
                            )}
                          </Menu.Root>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {bottomPadding > 0 && (
                  <tr aria-hidden="true">
                    <td colSpan={4} style={{ height: bottomPadding, padding: 0, border: 0 }} />
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}
