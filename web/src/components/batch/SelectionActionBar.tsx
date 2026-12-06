import {
  CheckCircle2,
  Download,
  FileAudio,
  FolderSync,
  Loader2,
  MoreVertical,
  Pencil,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { usePopoverPosition } from '../../lib/usePopoverPosition';

interface SelectionActionBarProps {
  selectedCount: number;
  visibleCount: number;
  allVisibleSelected: boolean;
  allSelectedFinished: boolean;
  anySelectedHasProgress: boolean;
  isAdmin: boolean;
  canDownload?: boolean;
  busyAction: string | null;
  onSelectAllVisible: () => void;
  onClearSelection: () => void;
  onMarkFinished: () => void;
  onResetProgress: () => void;
  onOpenBatchEdit: () => void;
  onOpenBatchDelete: () => void;
  onOpenQuickMatch: () => void;
  onOpenOrganize: () => void;
  onQuickEmbed: () => void;
  onRescan: () => void;
  onDownload: () => void;
}

export function SelectionActionBar({
  selectedCount,
  visibleCount,
  allVisibleSelected,
  allSelectedFinished,
  anySelectedHasProgress,
  isAdmin,
  canDownload = true,
  busyAction,
  onSelectAllVisible,
  onClearSelection,
  onMarkFinished,
  onResetProgress,
  onOpenBatchEdit,
  onOpenBatchDelete,
  onOpenQuickMatch,
  onOpenOrganize,
  onQuickEmbed,
  onRescan,
  onDownload,
}: SelectionActionBarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const popoverStyle = usePopoverPosition({
    open: menuOpen,
    anchorRef: menuRef,
    panelRef,
    align: 'right',
    side: 'bottom',
    offset: 8,
  });

  useEffect(() => {
    if (!menuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [menuOpen]);

  const busy = busyAction !== null;
  const hasSelection = selectedCount > 0;
  const actionsDisabled = busy || !hasSelection;

  useEffect(() => {
    if (!hasSelection) {
      setMenuOpen(false);
    }
  }, [hasSelection]);

  return (
    <div
      className="border-b border-amber-500/30 bg-stone-900/95 shadow-lg shadow-black/50 backdrop-blur-xl"
      style={{ paddingTop: 'var(--safe-inset-top)' }}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        {/* Left: Selection count + Select All */}
        <div className="flex items-center gap-3">
          <span className="text-sm font-semibold text-stone-100 sm:text-base">
            {hasSelection
              ? `${selectedCount} ${selectedCount === 1 ? 'item' : 'items'} selected`
              : 'Select items'}
          </span>
          {visibleCount > 0 && (
            <button
              type="button"
              onClick={allVisibleSelected ? onClearSelection : onSelectAllVisible}
              className="rounded-lg border border-stone-700 bg-stone-800/80 px-2.5 py-1 text-xs font-medium text-stone-300 transition hover:border-amber-500/40 hover:text-amber-300"
            >
              {allVisibleSelected ? 'Deselect all' : `Select all (${visibleCount})`}
            </button>
          )}
        </div>

        {/* Right: Primary batch actions + overflow menu + close */}
        <div className="flex items-center gap-2">
          {/* Mark Finished */}
          <button
            type="button"
            disabled={actionsDisabled || allSelectedFinished}
            onClick={onMarkFinished}
            title={
              !hasSelection
                ? 'Select items first'
                : allSelectedFinished
                  ? 'All selected items are already finished'
                  : 'Mark selected as finished'
            }
            aria-label="Mark Finished"
            className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-800 px-2.5 py-2 text-xs font-medium text-stone-200 transition hover:border-emerald-500/40 hover:text-emerald-300 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-stone-700 disabled:hover:text-stone-200"
          >
            {busyAction === 'mark-finished' ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <CheckCircle2 className="h-4 w-4" />
            )}
            <span className="hidden sm:inline">Mark Finished</span>
          </button>

          {/* Reset Progress */}
          <button
            type="button"
            disabled={actionsDisabled || !anySelectedHasProgress}
            onClick={onResetProgress}
            title={
              !hasSelection
                ? 'Select items first'
                : anySelectedHasProgress
                  ? 'Reset listening progress to unlistened (0:00)'
                  : 'Selected items have no progress to reset'
            }
            aria-label="Reset Progress"
            className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-800 px-2.5 py-2 text-xs font-medium text-stone-200 transition hover:border-amber-500/40 hover:text-amber-300 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-stone-700 disabled:hover:text-stone-200"
          >
            {busyAction === 'reset-progress' ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <RotateCcw className="h-4 w-4" />
            )}
            <span className="hidden sm:inline">Reset Progress</span>
          </button>

          {/* Admin: Batch Edit Metadata */}
          {isAdmin && (
            <button
              type="button"
              disabled={actionsDisabled}
              onClick={onOpenBatchEdit}
              title="Batch Edit Metadata"
              aria-label="Batch Edit Metadata"
              className="inline-flex items-center justify-center rounded-lg bg-amber-500 p-2 text-stone-950 shadow transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Pencil className="h-4 w-4" />
            </button>
          )}

          {/* Admin: Batch Delete */}
          {isAdmin && (
            <button
              type="button"
              disabled={actionsDisabled}
              onClick={onOpenBatchDelete}
              title="Delete Selected"
              aria-label="Delete Selected"
              className="inline-flex items-center justify-center rounded-lg bg-rose-600 p-2 text-white shadow transition hover:bg-rose-500 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          )}

          {/* Overflow menu (...) */}
          {(isAdmin || canDownload) && (
            <div className="relative" ref={menuRef}>
              <button
                type="button"
                disabled={actionsDisabled}
                onClick={() => setMenuOpen((v) => !v)}
                aria-label="More batch actions"
                aria-expanded={menuOpen}
                title="More actions"
                className={`inline-flex items-center justify-center rounded-lg border p-2 transition disabled:cursor-not-allowed disabled:opacity-40 ${
                  menuOpen
                    ? 'border-amber-500/50 bg-stone-800 text-amber-300'
                    : 'border-stone-700 bg-stone-800 text-stone-200 hover:border-stone-600 hover:bg-stone-700'
                }`}
              >
                <MoreVertical className="h-4 w-4" />
              </button>

              {menuOpen && (
                <div
                  ref={panelRef}
                  style={popoverStyle}
                  className="absolute z-40 w-56 overflow-y-auto rounded-xl border border-stone-700/80 bg-stone-900/95 py-1.5 shadow-2xl shadow-black/70 backdrop-blur-xl"
                >
                  {isAdmin && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          onOpenQuickMatch();
                        }}
                        className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-stone-200 transition hover:bg-stone-800 hover:text-amber-300"
                      >
                        <Sparkles className="h-3.5 w-3.5 text-amber-400" />
                        Quick Match
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          onQuickEmbed();
                        }}
                        className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-stone-200 transition hover:bg-stone-800 hover:text-amber-300"
                      >
                        <FileAudio className="h-3.5 w-3.5 text-amber-400" />
                        Quick Embed Metadata
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          onOpenOrganize();
                        }}
                        className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-stone-200 transition hover:bg-stone-800 hover:text-amber-300"
                      >
                        <FolderSync className="h-3.5 w-3.5 text-amber-400" />
                        Organize Files…
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          onRescan();
                        }}
                        className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-stone-200 transition hover:bg-stone-800 hover:text-amber-300"
                      >
                        <RefreshCw className="h-3.5 w-3.5 text-amber-400" />
                        Re-Scan
                      </button>
                      {canDownload && <div className="my-1 border-t border-stone-800" />}
                    </>
                  )}
                  {canDownload && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onDownload();
                      }}
                      className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-stone-200 transition hover:bg-stone-800 hover:text-amber-300"
                    >
                      <Download className="h-3.5 w-3.5 text-stone-400" />
                      Download (.zip)
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Close / Exit selection mode */}
          <button
            type="button"
            onClick={onClearSelection}
            title={hasSelection ? 'Clear selection (Esc)' : 'Exit selection mode (Esc)'}
            aria-label={hasSelection ? 'Clear selection' : 'Exit selection mode'}
            className="ml-1 inline-flex items-center justify-center rounded-lg p-2 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>
    </div>
  );
}
