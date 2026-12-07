import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FileAudio,
  Filter,
  Loader2,
  Pencil,
  Pin,
  PinOff,
  RotateCcw,
} from 'lucide-react';
import type {
  LibrarySummary,
  OrganizeBookOverride,
  OrganizeBookPlanItem,
} from '../../../types/api';
import { OrganizeBookOverrideEditor } from './OrganizeBookOverrideEditor';

function formatDisplayFolderPath(
  folderFullPath: string | null | undefined,
  relativePath: string
): string {
  const trimmedFolder = folderFullPath?.replace(/[\\/]+$/, '') ?? '';
  const folderName = trimmedFolder ? (trimmedFolder.split(/[\\/]/).pop() ?? '') : '';
  if (!folderName) return relativePath;
  const rel = relativePath.replace(/^[\\/]+/, '');
  return rel ? `${folderName}/${rel}` : folderName;
}

function renderStatusBadge(item: OrganizeBookPlanItem) {
  if (item.status === 'move') {
    const label = item.libraryChanged
      ? item.trackRenameCount > 0
        ? 'Move Library + Rename'
        : 'Move Library'
      : item.folderChanged && item.trackRenameCount > 0
        ? 'Move + Rename'
        : item.folderChanged
          ? 'Move'
          : 'Rename Files';
    return (
      <span className="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300 ring-1 ring-amber-500/30">
        {label}
      </span>
    );
  }
  if (item.status === 'pinned') {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-semibold text-sky-300 ring-1 ring-sky-500/30">
        <Pin className="h-2.5 w-2.5" />
        Pinned
      </span>
    );
  }
  if (item.status === 'unchanged') {
    return (
      <span className="shrink-0 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 ring-1 ring-emerald-500/30">
        Organized
      </span>
    );
  }
  if (item.status === 'conflict') {
    return (
      <span className="shrink-0 rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-semibold text-rose-300 ring-1 ring-rose-500/30">
        Conflict
      </span>
    );
  }
  return (
    <span className="shrink-0 rounded-full bg-stone-800 px-2 py-0.5 text-[10px] font-semibold text-stone-400 ring-1 ring-stone-700">
      Skipped
    </span>
  );
}

interface OrganizePlanItemRowProps {
  item: OrganizeBookPlanItem;
  isChecked: boolean;
  tracksExpanded: boolean;
  isEditing: boolean;
  isPinning: boolean;
  loading: boolean;
  starting: boolean;
  applyingEditor: boolean;
  renameAudioFiles: boolean;
  existingOverride?: OrganizeBookOverride;
  itemLibrary: LibrarySummary | null;
  libraryNameById: Map<string, string>;
  onToggleChecked: (bookId: string) => void;
  onToggleTracksExpanded: (bookId: string) => void;
  onStartEdit: (bookId: string) => void;
  onCancelEdit: () => void;
  onApplyOverride: (
    item: OrganizeBookPlanItem,
    override: OrganizeBookOverride
  ) => Promise<void> | void;
  onResetOverride: (bookId: string) => void;
  onTogglePin: (item: OrganizeBookPlanItem, nextPinned: boolean) => void;
  onOpenTitleFilters: (library: LibrarySummary, item: OrganizeBookPlanItem) => void;
  onOpenConflictBook: (bookId: string) => void;
}

export function OrganizePlanItemRow({
  item,
  isChecked,
  tracksExpanded,
  isEditing,
  isPinning,
  loading,
  starting,
  applyingEditor,
  renameAudioFiles,
  existingOverride,
  itemLibrary,
  libraryNameById,
  onToggleChecked,
  onToggleTracksExpanded,
  onStartEdit,
  onCancelEdit,
  onApplyOverride,
  onResetOverride,
  onTogglePin,
  onOpenTitleFilters,
  onOpenConflictBook,
}: OrganizePlanItemRowProps) {
  const isMovable = item.status === 'move';
  const changedTracks = item.tracks.filter((t) => t.changed);
  const hasTrackDiffs = changedTracks.length > 0;
  const canEditPath = item.status !== 'skipped';

  return (
    <div
      className={`rounded-xl border p-3 transition ${
        isEditing
          ? 'border-amber-500/50 bg-stone-900/90'
          : item.status === 'conflict'
            ? 'border-rose-500/30 bg-rose-950/15'
            : item.status === 'pinned'
              ? 'border-sky-500/25 bg-sky-950/10'
              : item.status === 'move'
                ? isChecked
                  ? 'border-stone-800 bg-stone-900/70'
                  : 'border-stone-800/60 bg-stone-900/30 opacity-60'
                : 'border-stone-800/70 bg-stone-900/35'
      }`}
    >
      <div className="flex items-start gap-2.5">
        {isMovable && (
          <input
            id={`organize-select-${item.bookId}`}
            name={`selectBook_${item.bookId}`}
            type="checkbox"
            checked={isChecked}
            onChange={() => onToggleChecked(item.bookId)}
            aria-label={`Select ${item.title}`}
            className="mt-1 h-4 w-4 shrink-0 rounded border-stone-700 bg-stone-950 accent-amber-500"
          />
        )}

        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <span className="text-xs font-semibold text-stone-100">{item.title}</span>
              {(item.author || item.series) && (
                <span className="ml-2 text-[11px] text-stone-400">
                  {[
                    item.author,
                    item.series
                      ? `${item.series}${item.seriesIndex ? ` #${item.seriesIndex}` : ''}`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' • ')}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {item.libraryChanged && (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300 ring-1 ring-emerald-500/25">
                  <span>{libraryNameById.get(item.libraryId) ?? 'Current'}</span>
                  <ArrowRight className="h-2.5 w-2.5" />
                  <span>{libraryNameById.get(item.targetLibraryId) ?? 'Target'}</span>
                </span>
              )}
              {item.hasManualOverride && (
                <span className="shrink-0 rounded-full bg-violet-500/15 px-2 py-0.5 text-[10px] font-semibold text-violet-300 ring-1 ring-violet-500/30">
                  Manual
                </span>
              )}
              {item.status === 'move' && item.pinPathAfterMove && !item.isPathPinned && (
                <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-sky-500/10 px-2 py-0.5 text-[10px] font-medium text-sky-300 ring-1 ring-sky-500/25">
                  <Pin className="h-2.5 w-2.5" />
                  Will Pin
                </span>
              )}
              {item.status === 'move' && !item.pinPathAfterMove && item.isPathPinned && (
                <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-stone-800 px-2 py-0.5 text-[10px] font-medium text-stone-300 ring-1 ring-stone-700">
                  <PinOff className="h-2.5 w-2.5" />
                  Will Unpin
                </span>
              )}
              {itemLibrary && !isEditing && (
                <button
                  type="button"
                  disabled={loading || starting}
                  onClick={() => onOpenTitleFilters(itemLibrary, item)}
                  title={`Test "${item.title}" in Smart Title Filters`}
                  className="inline-flex items-center gap-1 rounded-md border border-stone-700/90 bg-stone-900 px-2 py-0.5 text-[10px] font-medium text-stone-300 transition hover:border-amber-500/40 hover:text-amber-300 disabled:opacity-50"
                >
                  <Filter className="h-2.5 w-2.5 text-amber-400" />
                  Filter
                </button>
              )}
              {renderStatusBadge(item)}

              {canEditPath && !isEditing && (
                <div className="ml-0.5 flex items-center gap-1">
                  <button
                    type="button"
                    disabled={loading || starting || isPinning}
                    onClick={() => onStartEdit(item.bookId)}
                    title="Manually edit target folder path and audio filenames"
                    className="inline-flex items-center gap-1 rounded-md border border-stone-700/90 bg-stone-900 px-2 py-0.5 text-[10px] font-medium text-stone-300 transition hover:border-amber-500/40 hover:text-amber-300 disabled:opacity-50"
                  >
                    <Pencil className="h-2.5 w-2.5" />
                    Edit Path
                  </button>

                  {item.hasManualOverride && (
                    <button
                      type="button"
                      disabled={loading || starting || isPinning}
                      onClick={() => onResetOverride(item.bookId)}
                      title="Reset manual override back to library schema"
                      className="inline-flex items-center gap-1 rounded-md border border-stone-700/80 bg-stone-900 px-1.5 py-0.5 text-[10px] font-medium text-stone-400 transition hover:border-stone-600 hover:text-stone-200 disabled:opacity-50"
                    >
                      <RotateCcw className="h-2.5 w-2.5" />
                      Reset
                    </button>
                  )}

                  {item.isPathPinned ? (
                    <button
                      type="button"
                      disabled={loading || starting || isPinning}
                      onClick={() => onTogglePin(item, false)}
                      title="Unpin custom path so future Organize runs follow the library schema"
                      className="inline-flex items-center gap-1 rounded-md border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[10px] font-medium text-sky-300 transition hover:bg-sky-500/20 disabled:opacity-50"
                    >
                      {isPinning ? (
                        <Loader2 className="h-2.5 w-2.5 animate-spin" />
                      ) : (
                        <PinOff className="h-2.5 w-2.5" />
                      )}
                      Unpin
                    </button>
                  ) : (
                    !item.hasManualOverride && (
                      <button
                        type="button"
                        disabled={loading || starting || isPinning}
                        onClick={() => onTogglePin(item, true)}
                        title="Pin current path on disk — skip this book in future Organize runs"
                        className="inline-flex items-center gap-1 rounded-md border border-stone-800 bg-stone-900/70 px-1.5 py-0.5 text-[10px] font-medium text-stone-400 transition hover:border-sky-500/40 hover:text-sky-300 disabled:opacity-50"
                      >
                        {isPinning ? (
                          <Loader2 className="h-2.5 w-2.5 animate-spin" />
                        ) : (
                          <Pin className="h-2.5 w-2.5" />
                        )}
                        Pin
                      </button>
                    )
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Folder Path Diff (or current path display) */}
          {item.status === 'move' || item.status === 'conflict' ? (
            <div className="space-y-1 rounded-lg border border-stone-800/90 bg-stone-950/80 px-2.5 py-2 font-mono text-[11px]">
              <div className="flex items-start gap-1.5 text-stone-400">
                <span className="shrink-0 select-none text-rose-400/80">−</span>
                <span className="break-all">
                  {formatDisplayFolderPath(item.folderFullPath, item.currentRelativePath)}
                </span>
              </div>
              {item.targetRelativePath && (
                <div className="flex items-start gap-1.5 text-emerald-300">
                  <span className="shrink-0 select-none text-emerald-400">+</span>
                  <span className="break-all">
                    {formatDisplayFolderPath(
                      item.targetFolderFullPath || item.folderFullPath,
                      item.targetRelativePath
                    )}
                  </span>
                </div>
              )}
            </div>
          ) : item.status === 'pinned' ? (
            <div className="space-y-1">
              <div className="break-all rounded-lg border border-sky-500/20 bg-stone-950/70 px-2.5 py-1.5 font-mono text-[11px] text-stone-300">
                {formatDisplayFolderPath(item.folderFullPath, item.currentRelativePath)}
              </div>
              <p className="text-[11px] text-sky-300/80">
                Custom path pinned — excluded from automatic schema organization.
                {item.schemaTargetRelativePath &&
                  item.schemaTargetRelativePath !== item.currentRelativePath && (
                    <span className="ml-1 text-stone-500">
                      Schema would use:{' '}
                      <span className="font-mono">
                        {formatDisplayFolderPath(
                          item.targetFolderFullPath || item.folderFullPath,
                          item.schemaTargetRelativePath
                        )}
                      </span>
                    </span>
                  )}
              </p>
            </div>
          ) : (
            <div className="break-all font-mono text-[11px] text-stone-500">
              {formatDisplayFolderPath(item.folderFullPath, item.currentRelativePath)}
            </div>
          )}

          {/* Inline Manual Path & Audio Filename Editor */}
          {isEditing && (
            <OrganizeBookOverrideEditor
              item={item}
              existingOverride={existingOverride}
              renameAudioFiles={renameAudioFiles}
              applying={applyingEditor}
              isPinning={isPinning}
              onApply={onApplyOverride}
              onResetOverride={onResetOverride}
              onCancel={onCancelEdit}
            />
          )}

          {/* Expandable Track Filename Diffs */}
          {hasTrackDiffs && item.status === 'move' && !isEditing && (
            <div>
              <button
                type="button"
                onClick={() => onToggleTracksExpanded(item.bookId)}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-stone-400 transition hover:text-amber-300"
              >
                {tracksExpanded ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" />
                )}
                <FileAudio className="h-3 w-3 text-amber-400/80" />
                {item.trackRenameCount > 0
                  ? `${item.trackRenameCount} audio ${
                      item.trackRenameCount === 1 ? 'file' : 'files'
                    } renamed`
                  : `${changedTracks.length} audio ${
                      changedTracks.length === 1 ? 'file' : 'files'
                    } moved`}
              </button>

              {tracksExpanded && (
                <div className="mt-1.5 space-y-1 rounded-lg border border-stone-800/70 bg-stone-950/60 px-2.5 py-2 font-mono text-[10px]">
                  {changedTracks.map((t) => (
                    <div key={t.trackId} className="flex flex-wrap items-center gap-1.5 break-all">
                      <span className="text-stone-500">{t.currentFilename}</span>
                      <ArrowRight className="h-3 w-3 shrink-0 text-amber-400/70" />
                      <span className="text-amber-200">{t.targetFilename}</span>
                      {t.hasManualOverride && (
                        <span className="rounded bg-violet-500/15 px-1 py-0.2 text-[9px] font-sans font-semibold text-violet-300">
                          manual
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Conflict / Skip Reason */}
          {item.reason && (
            <div
              className={`flex flex-wrap items-start justify-between gap-2 text-[11px] ${
                item.status === 'conflict' ? 'text-rose-300' : 'text-stone-400'
              }`}
            >
              <div className="flex min-w-0 flex-1 items-start gap-1.5">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span className="break-words">{item.reason}</span>
              </div>
              {item.status === 'conflict' && item.conflictBook && !item.conflictBook.missing && (
                <button
                  type="button"
                  onClick={() => onOpenConflictBook(item.conflictBook!.id)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-md border border-rose-400/35 bg-rose-500/10 px-2 py-0.5 text-[11px] font-medium text-rose-200 transition hover:bg-rose-500/20"
                >
                  <ExternalLink className="h-3 w-3" />
                  Open book
                </button>
              )}
            </div>
          )}

          {/* Warnings */}
          {item.warnings.length > 0 && (
            <div className="space-y-1">
              {item.warnings.map((w, idx) => (
                <div key={idx} className="flex items-start gap-1.5 text-[11px] text-amber-300/85">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
