import {
  ArrowRightLeft,
  AudioLines,
  ChevronDown,
  FileAudio,
  FolderOpen,
  FolderSync,
  Loader2,
  Pencil,
  Settings2,
  Sparkles,
  Square,
  Star,
  Trash2,
  Zap,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { formatMatchSourceLabel } from '../../lib/match-sources';
import { Menu } from '@base-ui/react/menu';
import {
  getFloatingViewportPadding,
  handleMenuItemsKeyDown,
  mapHorizontalAlign,
} from '../../lib/floating-viewport';
import type { BookSummary } from '../../types/api';
import { ScrollableMenuArea } from '../ui/ScrollableMenuArea';
import { ToolbarMenuSection } from '../ui/ToolbarMenu';

export interface BookManageMenuProps {
  book: Pick<BookSummary, 'id' | 'title' | 'missingAt'> &
    Partial<Pick<BookSummary, 'isMatched' | 'matchedSource' | 'loudness'>>;
  editing: boolean;
  onToggleEdit: () => void;
  onDelete?: () => void;
  matchingAudible: boolean;
  isQuickMatching: boolean;
  canCancelQuickMatch: boolean;
  isCancellingQuickMatch: boolean;
  align?: 'left' | 'right';
  onQuickMatch?: () => void;
  onCancelQuickMatch?: () => void;
  onToggleAudibleMatch: () => void;
  isEmbedding?: boolean;
  embedPercent?: number;
  trackCount?: number;
  onEmbedMetadata?: () => void;
  isAnalyzingLoudness?: boolean;
  onAnalyzeLoudness?: () => void;
  onRefreshRating?: () => void;
  onOrganize?: () => void;
  onConvert?: () => void;
  clientTarget?: {
    clientPath: string;
    protocolUri: string;
    pathKind: 'file' | 'folder';
  } | null;
  onOpenClientFolder?: (protocolUri: string) => void;
  size?: 'md' | 'sm';
  /** Render as a square icon-only button on mobile (< sm) and reveal label + chevron at sm+ (default true). */
  iconOnlyOnMobile?: boolean;
  /** Disable the trigger button while full book detail is still loading. */
  disabled?: boolean;
}

export function BookManageMenu({
  book,
  editing,
  onToggleEdit,
  onDelete,
  matchingAudible,
  isQuickMatching,
  canCancelQuickMatch,
  isCancellingQuickMatch,
  align = 'left',
  onQuickMatch,
  onCancelQuickMatch,
  onToggleAudibleMatch,
  isEmbedding = false,
  embedPercent = 0,
  trackCount,
  onEmbedMetadata,
  isAnalyzingLoudness = false,
  onAnalyzeLoudness,
  onRefreshRating,
  onOrganize,
  onConvert,
  clientTarget,
  onOpenClientFolder,
  size = 'md',
  iconOnlyOnMobile = true,
  disabled = false,
}: BookManageMenuProps) {
  const [open, setOpen] = useState(false);
  const popupRef = useRef<HTMLDivElement | null>(null);

  const isCancellableQuickMatch = Boolean(
    onQuickMatch && canCancelQuickMatch && onCancelQuickMatch
  );
  const hasClientAction = Boolean(clientTarget && onOpenClientFolder);
  const hasFileSection = Boolean(
    onEmbedMetadata || onAnalyzeLoudness || onRefreshRating || onOrganize || hasClientAction
  );

  // Close popover when switching to a different book
  useEffect(() => {
    setOpen(false);
  }, [book.id]);

  const isHighlighted =
    open || editing || matchingAudible || isQuickMatching || isEmbedding || isAnalyzingLoudness;
  const quickMatchDisabled = isQuickMatching || Boolean(book.missingAt);
  const embedDisabled = isEmbedding || Boolean(book.missingAt) || trackCount === 0;
  const analyzeLoudnessDisabled =
    isAnalyzingLoudness || Boolean(book.missingAt) || trackCount === 0;

  return (
    <div className="flex items-center gap-2">
      {isCancellableQuickMatch && onCancelQuickMatch && (
        <button
          type="button"
          disabled={isCancellingQuickMatch}
          title={
            isCancellingQuickMatch
              ? `Stopping Quick Match for "${book.title}"…`
              : `Cancel Quick Match for "${book.title}"`
          }
          onClick={onCancelQuickMatch}
          className={`inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-rose-500/35 bg-rose-500/15 text-xs font-medium text-rose-300 transition hover:bg-rose-500/25 disabled:cursor-not-allowed disabled:opacity-60 ${
            size === 'sm' ? 'px-3 py-1.5' : 'h-10 px-3.5'
          }`}
        >
          {isCancellingQuickMatch ? (
            <Loader2
              className={`${size === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4'} shrink-0 animate-spin`}
            />
          ) : (
            <Square className="h-2.5 w-2.5 shrink-0 fill-current" />
          )}
          <span>{isCancellingQuickMatch ? 'Stopping…' : 'Cancel Quick Match'}</span>
        </button>
      )}

      <div className="relative shrink-0">
        <Menu.Root
          open={open}
          disabled={disabled}
          onOpenChange={(nextOpen) => {
            if (disabled && nextOpen) return;
            setOpen(nextOpen);
          }}
          modal={false}
        >
          <Menu.Trigger
            disabled={disabled}
            aria-label="Manage book"
            title="Manage book (Edit, Match, Embed, Loudness, Organize, Folder)"
            className={`inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${
              size === 'sm'
                ? iconOnlyOnMobile
                  ? 'h-9 w-9 sm:w-auto sm:px-3'
                  : 'h-9 px-3'
                : 'h-10 px-3.5'
            } ${
              isHighlighted
                ? 'border-amber-500/40 bg-amber-500/15 text-amber-200'
                : 'border-stone-800 bg-stone-900 text-stone-300 hover:border-stone-700 hover:bg-stone-800 hover:text-stone-100'
            }`}
          >
            {isQuickMatching || isEmbedding || isAnalyzingLoudness ? (
              <Loader2
                className={`${size === 'sm' ? 'h-4 w-4 sm:h-3.5 sm:w-3.5' : 'h-4 w-4'} shrink-0 animate-spin text-amber-400`}
              />
            ) : (
              <Settings2
                className={`${size === 'sm' ? 'h-4 w-4 sm:h-3.5 sm:w-3.5' : 'h-4 w-4'} shrink-0`}
              />
            )}
            <span className={iconOnlyOnMobile ? 'hidden sm:inline' : undefined}>
              {isQuickMatching
                ? 'Matching…'
                : isEmbedding
                  ? 'Embedding…'
                  : isAnalyzingLoudness
                    ? 'Analyzing…'
                    : 'Manage'}
            </span>
            <ChevronDown
              className={`h-3.5 w-3.5 shrink-0 transition-transform ${
                iconOnlyOnMobile ? 'hidden sm:inline' : ''
              } ${
                open
                  ? 'rotate-180 text-amber-300'
                  : isHighlighted
                    ? 'text-amber-300/80'
                    : 'text-stone-400'
              }`}
            />
          </Menu.Trigger>

          {open && (
            <Menu.Portal>
              <Menu.Positioner
                side="bottom"
                align={mapHorizontalAlign(align)}
                sideOffset={6}
                collisionPadding={getFloatingViewportPadding(8)}
                className="z-[64]"
              >
                <Menu.Popup
                  ref={popupRef}
                  onKeyDown={(e) => handleMenuItemsKeyDown(e, popupRef.current)}
                  className="animate-popover-in flex max-h-[var(--available-height)] w-64 flex-col overflow-hidden rounded-xl border border-stone-700/80 bg-stone-900/95 theme-popover-shadow backdrop-blur-xl outline-none"
                >
                  <ScrollableMenuArea className="py-1.5">
                    <Menu.List aria-label={`Manage ${book.title}`} className="outline-none">
                      <ToolbarMenuSection label="Metadata & Matching" first />
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setOpen(false);
                          onToggleEdit();
                        }}
                        className={`group flex w-full items-center gap-2.5 px-3 py-2 text-left transition focus:outline-none ${
                          editing
                            ? 'bg-amber-500/10 hover:bg-amber-500/15 focus:bg-amber-500/15'
                            : 'hover:bg-stone-800/90 focus:bg-stone-800/90'
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ring-1 ${
                            editing
                              ? 'bg-amber-500/15 text-amber-300 ring-amber-500/30'
                              : 'bg-stone-800 text-stone-300 ring-stone-700/80'
                          }`}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span
                            className={`block truncate text-xs font-medium transition ${
                              editing
                                ? 'text-amber-200'
                                : 'text-stone-100 group-hover:text-amber-200'
                            }`}
                          >
                            {editing ? 'Close Editor' : 'Edit Metadata'}
                          </span>
                          <span className="block truncate text-[11px] text-stone-400">
                            {editing
                              ? 'Close the inline metadata editor'
                              : 'Edit title, authors, tags, and more'}
                          </span>
                        </span>
                        {editing && (
                          <span className="shrink-0 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300 ring-1 ring-amber-500/30">
                            Open
                          </span>
                        )}
                      </button>

                      {onQuickMatch && (
                        <button
                          type="button"
                          role="menuitem"
                          disabled={quickMatchDisabled}
                          onClick={() => {
                            setOpen(false);
                            onQuickMatch();
                          }}
                          className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
                        >
                          <span
                            aria-hidden="true"
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/25"
                          >
                            {isQuickMatching ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Zap className="h-3.5 w-3.5" />
                            )}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200 group-disabled:text-stone-300">
                              {isQuickMatching ? 'Quick Matching…' : 'Quick Match'}
                            </span>
                            <span className="block truncate text-[11px] text-stone-400">
                              {book.missingAt
                                ? 'Audio files are missing on disk'
                                : isQuickMatching
                                  ? 'Quick Match is running for this book'
                                  : book.isMatched
                                    ? `Already matched via ${formatMatchSourceLabel(book.matchedSource)}`
                                    : 'Auto-match best result (Audible + fallbacks)'}
                            </span>
                          </span>
                        </button>
                      )}

                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setOpen(false);
                          onToggleAudibleMatch();
                        }}
                        className={`group flex w-full items-center gap-2.5 px-3 py-2 text-left transition focus:outline-none ${
                          matchingAudible
                            ? 'bg-amber-500/10 hover:bg-amber-500/15 focus:bg-amber-500/15'
                            : 'hover:bg-stone-800/90 focus:bg-stone-800/90'
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className="theme-accent-2-pill flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span
                            className={`block truncate text-xs font-medium transition ${
                              matchingAudible
                                ? 'text-amber-200'
                                : 'text-stone-100 group-hover:text-amber-200'
                            }`}
                          >
                            {matchingAudible ? 'Close Match' : 'Match Metadata'}
                          </span>
                          <span className="block truncate text-[11px] text-stone-400">
                            {matchingAudible
                              ? 'Close the manual match panel'
                              : 'Search & pick metadata manually'}
                          </span>
                        </span>
                        {matchingAudible && (
                          <span className="shrink-0 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300 ring-1 ring-amber-500/30">
                            Open
                          </span>
                        )}
                      </button>

                      {hasFileSection && <ToolbarMenuSection label="Files & Audio" />}

                      {onEmbedMetadata && (
                        <button
                          type="button"
                          role="menuitem"
                          disabled={embedDisabled}
                          onClick={() => {
                            setOpen(false);
                            onEmbedMetadata();
                          }}
                          className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
                        >
                          <span
                            aria-hidden="true"
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/25"
                          >
                            {isEmbedding ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <FileAudio className="h-3.5 w-3.5" />
                            )}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200 group-disabled:text-stone-300">
                              {isEmbedding ? 'Embedding Metadata…' : 'Embed Metadata'}
                            </span>
                            <span className="block truncate text-[11px] text-stone-400">
                              {book.missingAt
                                ? 'Audio files are missing on disk'
                                : trackCount === 0
                                  ? 'No audio files available'
                                  : isEmbedding
                                    ? `Embedding metadata (${embedPercent}%)…`
                                    : trackCount === 1
                                      ? 'Write metadata into audio file'
                                      : 'Write metadata into audio files'}
                            </span>
                          </span>
                        </button>
                      )}

                      {onRefreshRating && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setOpen(false);
                            onRefreshRating();
                          }}
                          className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none"
                        >
                          <span
                            aria-hidden="true"
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/25"
                          >
                            <Star className="h-3.5 w-3.5" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-xs font-medium text-stone-100">
                              Refresh Ratings
                            </span>
                            <span className="block truncate text-[11px] text-stone-400">
                              Pull latest rating from Audible or providers
                            </span>
                          </span>
                        </button>
                      )}

                      {onAnalyzeLoudness && (
                        <button
                          type="button"
                          role="menuitem"
                          disabled={analyzeLoudnessDisabled}
                          onClick={() => {
                            setOpen(false);
                            onAnalyzeLoudness();
                          }}
                          className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
                        >
                          <span
                            aria-hidden="true"
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/25"
                          >
                            {isAnalyzingLoudness ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <AudioLines className="h-3.5 w-3.5" />
                            )}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200 group-disabled:text-stone-300">
                              {isAnalyzingLoudness ? 'Analyzing Loudness…' : 'Analyze Loudness'}
                            </span>
                            <span className="block truncate text-[11px] text-stone-400">
                              {book.missingAt
                                ? 'Audio files are missing on disk'
                                : trackCount === 0
                                  ? 'No audio files available'
                                  : isAnalyzingLoudness
                                    ? 'Analyzing EBU R128 loudness…'
                                    : book.loudness
                                      ? `Re-analyze (${book.loudness.integratedLufs.toFixed(1)} LUFS)`
                                      : 'Measure EBU R128 loudness for leveling'}
                            </span>
                          </span>
                        </button>
                      )}

                      {onConvert && (
                        <button
                          type="button"
                          role="menuitem"
                          disabled={Boolean(book.missingAt) || trackCount === 0}
                          onClick={() => {
                            setOpen(false);
                            onConvert();
                          }}
                          className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
                        >
                          <span
                            aria-hidden="true"
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/25"
                          >
                            <ArrowRightLeft className="h-3.5 w-3.5" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200 group-disabled:text-stone-300">
                              Merge / Convert Audio
                            </span>
                            <span className="block truncate text-[11px] text-stone-400">
                              {book.missingAt
                                ? 'Audio files are missing on disk'
                                : 'Convert or merge into .m4b (AAC or Opus)'}
                            </span>
                          </span>
                        </button>
                      )}

                      {onOrganize && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setOpen(false);
                            onOrganize();
                          }}
                          className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none"
                        >
                          <span
                            aria-hidden="true"
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/25"
                          >
                            <FolderSync className="h-3.5 w-3.5" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200">
                              Organize Files
                            </span>
                            <span className="block truncate text-[11px] text-stone-400">
                              Rename &amp; organize folder and audio files
                            </span>
                          </span>
                        </button>
                      )}

                      {clientTarget && onOpenClientFolder && (
                        <button
                          type="button"
                          role="menuitem"
                          title={clientTarget.clientPath}
                          onClick={() => {
                            setOpen(false);
                            onOpenClientFolder(clientTarget.protocolUri);
                          }}
                          className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none"
                        >
                          <span
                            aria-hidden="true"
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg theme-accent-2-pill"
                          >
                            <FolderOpen className="h-3.5 w-3.5" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200">
                              {clientTarget.pathKind === 'file' ? 'Reveal File' : 'Open Folder'}
                            </span>
                            <span className="block truncate text-[11px] text-stone-400">
                              {clientTarget.clientPath}
                            </span>
                          </span>
                        </button>
                      )}

                      {onDelete && (
                        <>
                          <ToolbarMenuSection label="Danger Zone" danger />
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setOpen(false);
                              onDelete();
                            }}
                            className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-rose-500/10 focus:bg-rose-500/10 focus:outline-none"
                          >
                            <span
                              aria-hidden="true"
                              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-rose-500/10 text-rose-400 ring-1 ring-rose-500/25"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-xs font-medium text-rose-300 transition group-hover:text-rose-200">
                                Delete Audiobook
                              </span>
                              <span className="block truncate text-[11px] text-stone-400">
                                Move to Recycle Bin or delete
                              </span>
                            </span>
                          </button>
                        </>
                      )}
                    </Menu.List>
                  </ScrollableMenuArea>
                </Menu.Popup>
              </Menu.Positioner>
            </Menu.Portal>
          )}
        </Menu.Root>
      </div>
    </div>
  );
}
