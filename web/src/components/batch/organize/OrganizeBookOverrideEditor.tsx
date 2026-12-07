import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronRight,
  FileAudio,
  Loader2,
  RotateCcw,
} from 'lucide-react';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  splitFilenameStemExt,
  validateManualFolderPathClient,
  validateManualTrackStemClient,
} from '../../../lib/organizer-preview';
import type { OrganizeBookOverride, OrganizeBookPlanItem } from '../../../types/api';
import { ClearableInput } from '../../ui/ClearableInput';

function normalizeManualFolderDraft(raw: string): string {
  return raw
    .trim()
    .replace(/\\/g, '/')
    .replace(/\/+$/, '')
    .split('/')
    .map((seg) => seg.trim())
    .join('/');
}

interface OrganizeBookOverrideEditorProps {
  item: OrganizeBookPlanItem;
  existingOverride?: OrganizeBookOverride;
  renameAudioFiles: boolean;
  applying: boolean;
  isPinning: boolean;
  onApply: (item: OrganizeBookPlanItem, override: OrganizeBookOverride) => Promise<void> | void;
  onResetOverride: (bookId: string) => void;
  onCancel: () => void;
}

export function OrganizeBookOverrideEditor({
  item,
  existingOverride,
  renameAudioFiles,
  applying,
  isPinning,
  onApply,
  onResetOverride,
  onCancel,
}: OrganizeBookOverrideEditorProps) {
  const [draftFolderPath, setDraftFolderPath] = useState<string>(() => {
    if (existingOverride?.targetRelativePath !== undefined) {
      return existingOverride.targetRelativePath;
    }
    if (item.currentPathKind === 'file' && item.status === 'pinned') {
      return item.schemaTargetRelativePath || splitFilenameStemExt(item.currentRelativePath).stem;
    }
    return item.targetRelativePath || item.schemaTargetRelativePath || item.currentRelativePath;
  });

  const [draftTrackStems, setDraftTrackStems] = useState<Record<string, string>>(() => {
    const initialStems: Record<string, string> = {};
    if (existingOverride?.trackFilenames) {
      for (const [trackId, filename] of Object.entries(existingOverride.trackFilenames)) {
        initialStems[trackId] = splitFilenameStemExt(filename).stem;
      }
    }
    return initialStems;
  });

  const [draftPinPath, setDraftPinPath] = useState<boolean>(() =>
    existingOverride?.pinPath !== undefined ? existingOverride.pinPath : true
  );

  const [draftTracksExpanded, setDraftTracksExpanded] = useState<boolean>(
    () => item.tracks.length === 1 || Object.keys(existingOverride?.trackFilenames ?? {}).length > 0
  );

  const folderTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  useLayoutEffect(() => {
    const el = folderTextareaRef.current;
    if (!el) return;
    const syncHeight = () => {
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight}px`;
    };
    syncHeight();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(syncHeight);
    observer.observe(el);
    return () => observer.disconnect();
  }, [draftFolderPath]);

  const draftValidation = useMemo(() => {
    const folderError = validateManualFolderPathClient(draftFolderPath);
    const trackErrors: Record<string, string> = {};
    let customTrackCount = 0;

    const normalizedFolder = normalizeManualFolderDraft(draftFolderPath);
    const folderMatchesCurrent =
      item.currentPathKind === 'folder' && normalizedFolder === item.currentRelativePath;

    const seenManualNamesLower = new Set<string>();
    let duplicateTrackError: string | null = null;

    for (const t of item.tracks) {
      const { ext } = splitFilenameStemExt(t.currentFilename);
      const rawStem = draftTrackStems[t.trackId] ?? '';
      const trimmedStem = rawStem.trim();
      if (trimmedStem) {
        customTrackCount++;
        const err = validateManualTrackStemClient(trimmedStem, ext);
        if (err) {
          trackErrors[t.trackId] = err;
        } else {
          const fullLower = `${trimmedStem}${ext}`.toLowerCase();
          if (seenManualNamesLower.has(fullLower)) {
            duplicateTrackError = 'Two audio tracks cannot use the same filename';
          } else {
            seenManualNamesLower.add(fullLower);
          }
        }
      }
    }

    const hasErrors =
      Boolean(folderError) || Object.keys(trackErrors).length > 0 || Boolean(duplicateTrackError);

    return {
      folderError,
      trackErrors,
      duplicateTrackError,
      hasErrors,
      customTrackCount,
      folderMatchesCurrent,
    };
  }, [draftFolderPath, draftTrackStems, item]);

  const handleSubmit = () => {
    if (draftValidation.hasErrors || applying) return;

    const normalizedFolder = normalizeManualFolderDraft(draftFolderPath);
    const trackFilenames: Record<string, string> = {};
    for (const t of item.tracks) {
      const stem = (draftTrackStems[t.trackId] ?? '').trim();
      if (stem) {
        const { ext } = splitFilenameStemExt(t.currentFilename);
        trackFilenames[t.trackId] = `${stem}${ext}`;
      }
    }

    const nextOverride: OrganizeBookOverride = {
      targetRelativePath: normalizedFolder,
      ...(Object.keys(trackFilenames).length > 0 ? { trackFilenames } : {}),
      pinPath: draftPinPath,
    };

    void onApply(item, nextOverride);
  };

  return (
    <div className="space-y-3 rounded-xl border border-amber-500/35 bg-stone-950/90 p-3">
      {/* Target Folder Path */}
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label
            htmlFor={`manual-folder-${item.bookId}`}
            className="text-[11px] font-medium text-stone-200"
          >
            Target folder path{' '}
            <span className="font-normal text-stone-500">(relative to library root)</span>
          </label>
          <div className="flex items-center gap-2 text-[10px]">
            {item.currentPathKind === 'folder' && (
              <button
                type="button"
                onClick={() => setDraftFolderPath(item.currentRelativePath)}
                className="font-medium text-stone-400 transition hover:text-amber-300"
              >
                Use current
              </button>
            )}
            {item.schemaTargetRelativePath && (
              <button
                type="button"
                onClick={() => setDraftFolderPath(item.schemaTargetRelativePath)}
                className="font-medium text-stone-400 transition hover:text-amber-300"
              >
                Use schema
              </button>
            )}
          </div>
        </div>

        <textarea
          ref={folderTextareaRef}
          id={`manual-folder-${item.bookId}`}
          name={`manualFolder_${item.bookId}`}
          rows={1}
          autoFocus
          value={draftFolderPath}
          onChange={(e) => setDraftFolderPath(e.target.value.replace(/[\r\n]+/g, ''))}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              handleSubmit();
            }
          }}
          placeholder="Author/Series/Book Folder"
          className={`block w-full resize-none overflow-hidden [overflow-wrap:anywhere] rounded-lg border bg-stone-900 px-2.5 py-1.5 font-mono text-xs leading-relaxed text-stone-100 placeholder-stone-500 outline-none ${
            draftValidation.folderError
              ? 'border-rose-500/60 focus:border-rose-400'
              : 'border-stone-700 focus:border-amber-500/60'
          }`}
        />

        {draftValidation.folderError ? (
          <p className="flex items-center gap-1 text-[11px] text-rose-300">
            <AlertCircle className="h-3 w-3 shrink-0" />
            {draftValidation.folderError}
          </p>
        ) : draftValidation.folderMatchesCurrent && draftPinPath && !item.isPathPinned ? (
          <p className="text-[11px] text-sky-300/80">
            Matches current folder on disk — applying will pin it in place if no audio files need
            renaming.
          </p>
        ) : null}
      </div>

      {/* Individual Audio Filename Overrides */}
      {item.tracks.length > 0 && (
        <div className="space-y-1.5">
          {item.tracks.length === 1 ? (
            (() => {
              const t = item.tracks[0]!;
              const { ext } = splitFilenameStemExt(t.currentFilename);
              const autoStem = splitFilenameStemExt(t.schemaTargetFilename).stem;
              const curStemVal = draftTrackStems[t.trackId] ?? '';
              const trackErr = draftValidation.trackErrors[t.trackId];
              return (
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor={`manual-track-${t.trackId}`}
                      className="text-[11px] font-medium text-stone-200"
                    >
                      Audio filename{' '}
                      <span className="font-normal text-stone-500">
                        (optional — leave blank for auto)
                      </span>
                    </label>
                    {curStemVal && (
                      <button
                        type="button"
                        onClick={() =>
                          setDraftTrackStems((prev) => {
                            const next = { ...prev };
                            delete next[t.trackId];
                            return next;
                          })
                        }
                        className="text-[10px] font-medium text-stone-400 transition hover:text-amber-300"
                      >
                        Reset to auto
                      </button>
                    )}
                  </div>
                  <div
                    className={`flex items-center overflow-hidden rounded-lg border bg-stone-900 ${
                      trackErr
                        ? 'border-rose-500/60'
                        : 'border-stone-700 focus-within:border-amber-500/60'
                    }`}
                  >
                    <ClearableInput
                      id={`manual-track-${t.trackId}`}
                      name={`manualTrack_${t.trackId}`}
                      type="text"
                      clearSize="sm"
                      wrapperClassName="min-w-0 flex-1"
                      value={curStemVal}
                      onChange={(e) =>
                        setDraftTrackStems((prev) => ({
                          ...prev,
                          [t.trackId]: e.target.value,
                        }))
                      }
                      onClear={() =>
                        setDraftTrackStems((prev) => ({
                          ...prev,
                          [t.trackId]: '',
                        }))
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !draftValidation.hasErrors) {
                          e.preventDefault();
                          handleSubmit();
                        }
                      }}
                      placeholder={
                        renameAudioFiles
                          ? 'Auto (follows folder/schema name)'
                          : `Keep current: ${autoStem}`
                      }
                      className="min-w-0 flex-1 bg-transparent px-2.5 py-1.5 font-mono text-xs text-stone-100 placeholder-stone-500 outline-none"
                    />
                    {ext && (
                      <span className="shrink-0 border-l border-stone-800 bg-stone-950/80 px-2 py-1.5 font-mono text-[11px] text-stone-400 select-none">
                        {ext}
                      </span>
                    )}
                  </div>
                  <p className="font-mono text-[10px] text-stone-500">
                    Current: {t.currentFilename}
                  </p>
                  {trackErr && (
                    <p className="flex items-center gap-1 text-[11px] text-rose-300">
                      <AlertCircle className="h-3 w-3 shrink-0" />
                      {trackErr}
                    </p>
                  )}
                </div>
              );
            })()
          ) : (
            <div className="space-y-1.5">
              <button
                type="button"
                onClick={() => setDraftTracksExpanded((v) => !v)}
                className="inline-flex items-center gap-1.5 text-[11px] font-medium text-stone-300 transition hover:text-amber-300"
              >
                {draftTracksExpanded ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" />
                )}
                <FileAudio className="h-3 w-3 text-amber-400/80" />
                <span>Customize audio filenames ({item.tracks.length} files)</span>
                {draftValidation.customTrackCount > 0 && (
                  <span className="rounded-full bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-violet-300">
                    {draftValidation.customTrackCount} custom
                  </span>
                )}
              </button>

              {draftTracksExpanded && (
                <div className="max-h-52 space-y-2 overflow-y-auto rounded-lg border border-stone-800/80 bg-stone-900/50 p-2">
                  {item.tracks.map((t, idx) => {
                    const { ext } = splitFilenameStemExt(t.currentFilename);
                    const autoStem = splitFilenameStemExt(t.schemaTargetFilename).stem;
                    const curStemVal = draftTrackStems[t.trackId] ?? '';
                    const trackErr = draftValidation.trackErrors[t.trackId];

                    return (
                      <div key={t.trackId} className="space-y-1">
                        <div className="flex items-center justify-between gap-2 text-[10px] text-stone-400">
                          <span className="truncate font-mono">
                            #{idx + 1} · {t.currentFilename}
                          </span>
                          {curStemVal && (
                            <button
                              type="button"
                              onClick={() =>
                                setDraftTrackStems((prev) => {
                                  const next = { ...prev };
                                  delete next[t.trackId];
                                  return next;
                                })
                              }
                              className="shrink-0 text-stone-500 transition hover:text-amber-300"
                            >
                              Auto
                            </button>
                          )}
                        </div>
                        <div
                          className={`flex items-center overflow-hidden rounded-md border bg-stone-950 ${
                            trackErr
                              ? 'border-rose-500/60'
                              : 'border-stone-800 focus-within:border-amber-500/50'
                          }`}
                        >
                          <ClearableInput
                            id={`manual-track-${t.trackId}`}
                            name={`manualTrack_${t.trackId}`}
                            type="text"
                            clearSize="sm"
                            wrapperClassName="min-w-0 flex-1"
                            value={curStemVal}
                            onChange={(e) =>
                              setDraftTrackStems((prev) => ({
                                ...prev,
                                [t.trackId]: e.target.value,
                              }))
                            }
                            onClear={() =>
                              setDraftTrackStems((prev) => ({
                                ...prev,
                                [t.trackId]: '',
                              }))
                            }
                            placeholder={`Auto: ${autoStem}`}
                            className="w-full bg-transparent px-2 py-1 font-mono text-[11px] text-stone-100 placeholder-stone-500 outline-none"
                          />
                          {ext && (
                            <span className="shrink-0 border-l border-stone-800 bg-stone-900 px-1.5 py-1 font-mono text-[10px] text-stone-400 select-none">
                              {ext}
                            </span>
                          )}
                        </div>
                        {trackErr && <p className="text-[10px] text-rose-300">{trackErr}</p>}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {draftValidation.duplicateTrackError && (
            <p className="flex items-center gap-1 text-[11px] text-rose-300">
              <AlertCircle className="h-3 w-3 shrink-0" />
              {draftValidation.duplicateTrackError}
            </p>
          )}
        </div>
      )}

      {/* Pin Path Option */}
      <label className="flex cursor-pointer items-start gap-2 text-xs text-stone-300">
        <input
          id={`organize-pin-path-${item.bookId}`}
          name="draftPinPath"
          type="checkbox"
          checked={draftPinPath}
          onChange={(e) => setDraftPinPath(e.target.checked)}
          className="mt-0.5 h-3.5 w-3.5 rounded border-stone-700 bg-stone-900 accent-sky-500"
        />
        <span>
          <span className="font-medium text-stone-200">Pin custom path</span>
          <span className="ml-1 text-[11px] text-stone-400">
            (skip automatic schema moves on future Organize runs)
          </span>
        </span>
      </label>

      {/* Editor Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stone-800/80 pt-2.5">
        <div>
          {item.hasManualOverride && (
            <button
              type="button"
              onClick={() => onResetOverride(item.bookId)}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-stone-400 transition hover:bg-stone-900 hover:text-stone-200"
            >
              <RotateCcw className="h-3 w-3" />
              Reset to Schema
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={applying}
            onClick={onCancel}
            className="rounded-lg border border-stone-700 bg-stone-900 px-3 py-1 text-[11px] font-medium text-stone-300 transition hover:bg-stone-800 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={draftValidation.hasErrors || applying || isPinning}
            onClick={handleSubmit}
            className="inline-flex items-center gap-1 rounded-lg bg-amber-500 px-3 py-1 text-[11px] font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {applying || isPinning ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Check className="h-3 w-3" />
            )}
            {applying ? 'Applying…' : 'Apply'}
          </button>
        </div>
      </div>
    </div>
  );
}
