import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  Filter,
  Loader2,
  Pin,
  PinOff,
} from 'lucide-react';
import { memo, useState } from 'react';
import { buildCoverUrl } from '../../../lib/cover-url';
import { splitFilePath } from '../../../lib/format';
import type {
  LibrarySummary,
  OrganizeBookOverride,
  OrganizeBookPlanItem,
} from '../../../types/api';
import { BookFileCardHeader } from '../../shared/BookFileCardHeader';
import { FilePathsPreviewPanel } from '../../shared/FilePathsPreviewPanel';

function splitRelativeFilePath(relativePath: string): { dir: string; file: string } {
  const { dir, file } = splitFilePath(relativePath);
  return {
    dir: dir.replace(/[/\\]+$/, ''),
    file,
  };
}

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
    return null;
  }
  if (item.status === 'pinned') {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full theme-accent-2-pill px-2 py-0.5 text-[10px] font-semibold">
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
  onOpenCoverLightbox: (cover: { src: string; title: string; subtitle?: string | null }) => void;
}

export const OrganizePlanItemRow = memo(function OrganizePlanItemRow({
  item,
  isChecked,
  tracksExpanded,
  isEditing,
  isPinning,
  loading,
  starting,
  applyingEditor,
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
  onOpenCoverLightbox,
}: OrganizePlanItemRowProps) {
  const [draftPath, setDraftPath] = useState('');
  const isMovable = item.status === 'move';
  const canEditPath = item.status !== 'skipped';

  const handleToggleEditPath = () => {
    if (!isEditing) {
      setDraftPath(existingOverride?.targetRelativePath ?? item.targetRelativePath ?? '');
      onStartEdit(item.bookId);
      return;
    }
    const trimmed = draftPath.trim();
    const currentTarget = existingOverride?.targetRelativePath ?? item.targetRelativePath ?? '';
    if (!trimmed) {
      if (item.hasManualOverride) {
        onResetOverride(item.bookId);
      }
      onCancelEdit();
      return;
    }
    if (trimmed === currentTarget) {
      onCancelEdit();
      return;
    }
    void onApplyOverride(item, {
      ...existingOverride,
      targetRelativePath: trimmed,
    });
  };
  const coverBaseUrl = `/api/books/${encodeURIComponent(item.bookId)}/cover`;
  const coverThumbUrl = buildCoverUrl(coverBaseUrl, { size: 'thumb' }) ?? coverBaseUrl;
  const displaySeries = item.series
    ? item.seriesIndex
      ? `${item.series} #${item.seriesIndex}`
      : item.series
    : null;
  const splitCurrent =
    item.currentPathKind === 'file' ? splitRelativeFilePath(item.currentRelativePath) : null;
  const sourceRelativePath = splitCurrent ? splitCurrent.dir : item.currentRelativePath;
  const firstCurrentFilename = splitCurrent
    ? splitCurrent.file || null
    : (item.tracks[0]?.currentFilename ?? null);
  const isTargetStandaloneFile =
    item.currentPathKind === 'file' &&
    Boolean(item.targetRelativePath) &&
    item.targetRelativePath === item.currentRelativePath;
  const splitTarget = isTargetStandaloneFile
    ? splitRelativeFilePath(item.targetRelativePath!)
    : null;
  const targetRelativePath = splitTarget ? splitTarget.dir : item.targetRelativePath;
  const firstTargetFilename = splitTarget
    ? splitTarget.file || null
    : (item.tracks[0]?.targetFilename ?? null);
  const extraTrackCount = Math.max(0, item.tracks.length - 1);
  const sourceRootPrefix = item.folderFullPath?.replace(/[\\/]+$/, '') ?? '';
  const targetRootPrefix =
    (item.targetFolderFullPath || item.folderFullPath)?.replace(/[\\/]+$/, '') ?? '';

  return (
    <div
      className={`rounded-2xl border p-3.5 transition sm:p-4 ${
        isEditing
          ? 'border-amber-500/50 bg-stone-900/90'
          : item.status === 'conflict'
            ? 'border-rose-500/40 bg-rose-950/15'
            : item.status === 'pinned'
              ? 'border-stone-700/80 bg-stone-900/60'
              : item.status === 'move'
                ? isChecked
                  ? 'border-stone-700 bg-stone-900/75'
                  : 'border-stone-800/80 bg-stone-900/40 opacity-75'
                : 'border-stone-800/80 bg-stone-900/50'
      }`}
    >
      <div className="space-y-3">
        {/* Compact Header: Checkbox + Cover + Summary */}
        <BookFileCardHeader
          checkbox={
            isMovable
              ? {
                  id: `organize-select-${item.bookId}`,
                  name: `selectBook_${item.bookId}`,
                  checked: isChecked,
                  ariaLabel: `Select ${item.title}`,
                  onChange: () => onToggleChecked(item.bookId),
                }
              : undefined
          }
          cover={{
            thumbSrc: coverThumbUrl,
            fullSrc: coverBaseUrl,
            alt: item.title,
            subtitle: item.author || null,
            lazy: true,
            onOpenLightbox: onOpenCoverLightbox,
          }}
          title={item.title}
          titleTo={`/books/${encodeURIComponent(item.bookId)}`}
          author={item.author}
          series={displaySeries}
          badges={
            <>
              {item.isMatched === false ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-stone-800 px-2 py-0.5 text-[10px] font-medium text-stone-400">
                  Unmatched
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300 ring-1 ring-emerald-500/30">
                  <CheckCircle2 className="h-2.5 w-2.5" />
                  Matched
                </span>
              )}
              {renderStatusBadge(item)}
              {item.libraryChanged && (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300 ring-1 ring-emerald-500/25">
                  <span>{libraryNameById.get(item.libraryId) ?? 'Current'}</span>
                  <ArrowRight className="h-2.5 w-2.5" />
                  <span>{libraryNameById.get(item.targetLibraryId) ?? 'Target'}</span>
                </span>
              )}
              {item.hasManualOverride && (
                <span className="shrink-0 rounded-full theme-accent-2-pill px-2 py-0.5 text-[10px] font-semibold">
                  Manual
                </span>
              )}
              {item.status === 'move' && item.pinPathAfterMove && !item.isPathPinned && (
                <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full theme-accent-2-pill px-2 py-0.5 text-[10px] font-medium">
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
              {item.tracks.length > 0 && (
                <span className="text-[11px] text-stone-400">
                  {item.tracks.length} track{item.tracks.length === 1 ? '' : 's'}
                </span>
              )}
            </>
          }
        />

        {/* Organize Actions Row */}
        {(itemLibrary || (canEditPath && item.isPathPinned)) && (
          <div className="flex flex-wrap items-center gap-1.5">
            {itemLibrary && (
              <button
                type="button"
                disabled={loading || starting}
                onClick={() => onOpenTitleFilters(itemLibrary, item)}
                title={`Test "${item.title}" in Smart Title Filters`}
                className="inline-flex items-center gap-1 rounded-lg border border-stone-700/90 bg-stone-900 px-2.5 py-1 text-[11px] font-medium text-stone-300 transition hover:border-amber-500/40 hover:text-amber-300 disabled:opacity-50"
              >
                <Filter className="h-3 w-3 text-amber-400" />
                Filter
              </button>
            )}
            {canEditPath && item.isPathPinned && (
              <button
                type="button"
                disabled={loading || starting || isPinning}
                onClick={() => onTogglePin(item, false)}
                title="Unpin custom path so future Organize runs follow the library schema"
                className="inline-flex items-center gap-1 rounded-lg border theme-accent-2-button px-2.5 py-1 text-[11px] font-medium transition hover:brightness-110 disabled:opacity-50"
              >
                {isPinning ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <PinOff className="h-3 w-3" />
                )}
                Unpin
              </button>
            )}
          </div>
        )}

        <div className="min-w-0 space-y-2.5">
          {/* Destination & Source Files/Paths */}
          <FilePathsPreviewPanel
            destination={{
              rootPrefix: targetRootPrefix ? `${targetRootPrefix}/` : null,
              relativePath: targetRelativePath,
              firstFilename: firstTargetFilename,
              extraCount: extraTrackCount,
              canEdit: canEditPath,
              isEditing,
              isSaving: applyingEditor,
              disabled: loading || starting || isPinning,
              hasManualOverride: item.hasManualOverride,
              editInputId: `organize-manual-path-${item.bookId}`,
              editValue: draftPath,
              editPlaceholder: item.schemaTargetRelativePath ?? item.targetRelativePath ?? '',
              onEditValueChange: setDraftPath,
              onEditKeyDown: (e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleToggleEditPath();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  onCancelEdit();
                }
              },
              onToggleEdit: handleToggleEditPath,
              onResetOverride: () => onResetOverride(item.bookId),
            }}
            source={{
              rootPrefix: sourceRootPrefix ? `${sourceRootPrefix}/` : null,
              relativePath: sourceRelativePath,
              firstFilename: firstCurrentFilename,
              extraCount: extraTrackCount,
              footer:
                item.status === 'pinned' ? (
                  <p className="mt-1.5 text-[11px] theme-accent-2-text">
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
                ) : undefined,
            }}
            tracks={
              !isEditing
                ? item.tracks.map((t) => ({
                    key: t.trackId,
                    currentFilename: t.currentFilename,
                    targetFilename: t.targetFilename,
                    isManual: t.hasManualOverride,
                  }))
                : []
            }
            tracksExpanded={tracksExpanded}
            onToggleTracksExpanded={() => onToggleTracksExpanded(item.bookId)}
          />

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
});
