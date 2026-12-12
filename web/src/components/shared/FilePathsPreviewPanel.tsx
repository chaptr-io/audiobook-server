import { ChevronDown, ChevronRight, Loader2, Pencil, RotateCcw } from 'lucide-react';
import { type KeyboardEvent, type ReactNode, useState } from 'react';
import { splitFilePath } from '../../lib/format';
import { AutoExpandInput } from '../ui/AutoExpandInput';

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
    canEdit?: boolean;
    isEditing?: boolean;
    isSaving?: boolean;
    disabled?: boolean;
    hasManualOverride?: boolean;
    editInputId: string;
    editValue: string;
    editPlaceholder?: string;
    onEditValueChange: (value: string) => void;
    onEditKeyDown?: (e: KeyboardEvent<HTMLTextAreaElement>) => void;
    onToggleEdit: () => void;
    onResetOverride?: () => void;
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
}: FilePathsPreviewPanelProps) {
  const [sourceExpanded, setSourceExpanded] = useState(source.defaultExpanded ?? false);

  const showDestination = Boolean(
    destination && (destination.relativePath || destination.firstFilename || destination.isEditing)
  );
  const destExtraCount = destination?.extraCount ?? 0;
  const sourceExtraCount = source.extraCount ?? 0;

  return (
    <div id={id} className="space-y-3 rounded-xl border border-stone-800/90 bg-stone-950/60 p-3">
      {/* Destination Path */}
      {showDestination && destination && (
        <div>
          <div className="mb-1 flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-stone-400">Destination</span>
            {destination.canEdit && (
              <div className="flex items-center gap-2">
                {destination.hasManualOverride && destination.onResetOverride && (
                  <button
                    type="button"
                    disabled={destination.disabled || destination.isSaving}
                    onClick={destination.onResetOverride}
                    className="inline-flex items-center gap-1 text-[11px] text-amber-400 hover:text-amber-300 disabled:opacity-50"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Reset to template
                  </button>
                )}
                <button
                  type="button"
                  disabled={destination.disabled || destination.isSaving}
                  onClick={destination.onToggleEdit}
                  className="inline-flex items-center gap-1 text-[11px] text-stone-400 hover:text-stone-200 disabled:opacity-50"
                >
                  {destination.isSaving && destination.isEditing ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Pencil className="h-3 w-3" />
                  )}
                  {destination.isEditing ? 'Done' : 'Edit Path'}
                </button>
              </div>
            )}
          </div>

          {destination.isEditing ? (
            <AutoExpandInput
              id={destination.editInputId}
              name="manualTargetRelativePath"
              aria-label="Manual destination relative path"
              type="text"
              value={destination.editValue}
              onChange={(e) => destination.onEditValueChange(e.target.value)}
              onKeyDown={destination.onEditKeyDown}
              placeholder={destination.editPlaceholder ?? ''}
              className="w-full rounded-lg border border-amber-500/40 bg-stone-900 px-2.5 py-1.5 font-mono text-xs text-stone-100 focus:border-amber-500 focus:outline-none"
            />
          ) : (
            <div className="rounded-lg border border-stone-800 bg-stone-900/90 px-2.5 py-1.5 font-mono text-[11px] leading-relaxed text-stone-200">
              {renderPathSegments(
                destination.rootPrefix,
                destination.relativePath,
                destination.firstFilename
              )}
              {destExtraCount > 0 && (
                <button
                  type="button"
                  onClick={onToggleTracksExpanded}
                  className="ml-1.5 inline-block rounded bg-stone-800 px-1.5 py-0.5 font-sans text-[10px] font-medium text-amber-300 hover:bg-stone-700"
                >
                  +{destExtraCount} more
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Source Folder Path & Filename(s) */}
      <div className="space-y-1">
        <button
          type="button"
          aria-expanded={sourceExpanded}
          onClick={() => setSourceExpanded((prev) => !prev)}
          className="inline-flex items-center gap-1 text-[11px] font-medium text-stone-400 transition hover:text-stone-200"
        >
          {sourceExpanded ? (
            <ChevronDown className="h-3.5 w-3.5" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5" />
          )}
          <span>Source</span>
        </button>

        {sourceExpanded && (
          <div className="rounded-lg border border-stone-800/80 bg-stone-900/70 px-2.5 py-1.5 font-mono text-[11px] leading-relaxed">
            {renderPathSegments(source.rootPrefix, source.relativePath, source.firstFilename)}
            {sourceExtraCount > 0 && (
              <button
                type="button"
                onClick={onToggleTracksExpanded}
                className="ml-1.5 inline-block rounded bg-stone-800 px-1.5 py-0.5 font-sans text-[10px] font-medium text-amber-300 hover:bg-stone-700"
              >
                +{sourceExtraCount} more
              </button>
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

          {tracksExpanded && (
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
          )}
        </div>
      )}
    </div>
  );
}
