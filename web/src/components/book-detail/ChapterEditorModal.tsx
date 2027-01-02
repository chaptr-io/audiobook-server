import {
  AudioLines,
  Download,
  FileText,
  Hash,
  ListMusic,
  Loader2,
  Pause,
  Play,
  Plus,
  Save,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { downloadBlobFile } from '../../lib/download-blob';
import { formatClock } from '../../lib/format';
import type { BatchJob, BookDetail } from '../../types/api';
import { ConfirmModal } from '../ui/ConfirmModal';
import { Modal } from '../ui/Modal';
import {
  buildCueExport,
  type EditableChapterRow,
  formatSecInput,
  parseTimeInput,
  serializeChapterRows,
} from './chapter-editor/chapter-editor-utils';
import { ChapterEditorTableBody } from './chapter-editor/ChapterEditorTableBody';
import {
  type ChapterEditorTool,
  ChapterEditorToolPanels,
} from './chapter-editor/ChapterEditorToolPanels';
import { useChapterPreviewAudio } from './chapter-editor/useChapterPreviewAudio';
import { useSilenceDetectJob } from './chapter-editor/useSilenceDetectJob';

export interface ChapterEditorModalProps {
  isOpen: boolean;
  detail: BookDetail;
  chapterBookStartById: Map<string, number>;
  onClose: () => void;
  onSaved: (embedAfterSave: boolean) => Promise<void> | void;
  onBatchJobStarted?: (job: BatchJob) => void;
}

export function ChapterEditorModal({
  isOpen,
  detail,
  chapterBookStartById,
  onClose,
  onSaved,
  onBatchJobStarted,
}: ChapterEditorModalProps) {
  const preview = useChapterPreviewAudio(isOpen, detail.tracks);
  const { stopPreview } = preview;

  const nextIdRef = useRef(1);
  const makeRow = useCallback((title: string, startSec: number): EditableChapterRow => {
    const id = `ch-row-${nextIdRef.current++}`;
    return { localId: id, title, startSec, startText: formatSecInput(startSec) };
  }, []);

  const [rows, setRows] = useState<EditableChapterRow[]>([]);
  const [initialSnapshot, setInitialSnapshot] = useState('[]');
  const [saving, setSaving] = useState(false);
  const [fetchingAudible, setFetchingAudible] = useState(false);
  const [parsingImport, setParsingImport] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);

  const [activeTool, setActiveTool] = useState<ChapterEditorTool>('none');
  const [noiseDb, setNoiseDb] = useState('-35');
  const [minSilenceSec, setMinSilenceSec] = useState('2.0');
  const [minChapterSec, setMinChapterSec] = useState('120');
  const [shiftSecInput, setShiftSecInput] = useState('0');
  const [importFormat, setImportFormat] = useState<'text' | 'cue'>('text');
  const [importText, setImportText] = useState('');

  const hasChanges = useMemo(
    () => serializeChapterRows(rows) !== initialSnapshot,
    [rows, initialSnapshot]
  );

  const handleSilenceDetected = useCallback(
    (
      chapters: Array<{ title: string; startSec: number }>,
      silenceCount: number,
      fromRecent: boolean
    ) => {
      setRows(chapters.map((ch) => makeRow(ch.title, ch.startSec)));
      if (fromRecent) {
        setInfo(
          `Loaded ${chapters.length} detected chapter${chapters.length === 1 ? '' : 's'} from recent silence detection (${silenceCount} silence gap${silenceCount === 1 ? '' : 's'}). Review and click Save.`
        );
      } else {
        setInfo(
          `Detected ${chapters.length} chapter${chapters.length === 1 ? '' : 's'} from ${silenceCount} silence gap${silenceCount === 1 ? '' : 's'}. Review and click Save.`
        );
        setActiveTool('none');
      }
    },
    [makeRow]
  );

  const { detecting, startDetectSilence } = useSilenceDetectJob({
    isOpen,
    bookId: detail.id,
    onBatchJobStarted,
    onDetected: handleSilenceDetected,
    onInfo: setInfo,
    onError: setError,
  });

  const isBlocking = saving || fetchingAudible || parsingImport;
  const isBusy = isBlocking || detecting;

  const initPropsRef = useRef({
    chapters: detail.chapters,
    chapterBookStartById,
  });
  initPropsRef.current = {
    chapters: detail.chapters,
    chapterBookStartById,
  };

  useEffect(() => {
    if (!isOpen) return;
    const { chapters: currentChapters, chapterBookStartById: startMap } = initPropsRef.current;
    const initial = currentChapters.map((ch) =>
      makeRow(ch.title, startMap.get(ch.id) ?? ch.startSec)
    );
    setRows(initial);
    setInitialSnapshot(serializeChapterRows(initial));
    setError(null);
    setInfo(null);
    setActiveTool('none');
    setConfirmClearOpen(false);
  }, [isOpen, detail.id, makeRow]);

  const totalDuration = detail.durationSec ?? 0;

  const sortedPreviewRows = useMemo(() => {
    return [...rows].sort((a, b) => a.startSec - b.startSec);
  }, [rows]);

  const tableScrollRef = useRef<HTMLDivElement | null>(null);

  if (!isOpen) return null;

  const handleUpdateTitle = (localId: string, title: string) => {
    setRows((prev) => prev.map((r) => (r.localId === localId ? { ...r, title } : r)));
  };

  const handleUpdateStartText = (localId: string, startText: string) => {
    const parsed = parseTimeInput(startText);
    setRows((prev) =>
      prev.map((r) =>
        r.localId === localId
          ? { ...r, startText, startSec: parsed !== null ? parsed : r.startSec }
          : r
      )
    );
  };

  const handleAddRowAfter = (index: number) => {
    setRows((prev) => {
      const current = prev[index];
      const next = prev[index + 1];
      const newStart = current
        ? next
          ? Math.round(((current.startSec + next.startSec) / 2) * 1000) / 1000
          : Math.min(totalDuration, current.startSec + 60)
        : 0;
      const inserted = makeRow(`Chapter ${prev.length + 1}`, newStart);
      const copy = [...prev];
      copy.splice(index + 1, 0, inserted);
      return copy;
    });
  };

  const handleDeleteRow = (localId: string) => {
    setRows((prev) => prev.filter((r) => r.localId !== localId));
  };

  const handleAutoNumber = () => {
    setRows((prev) =>
      [...prev]
        .sort((a, b) => a.startSec - b.startSec)
        .map((r, idx) => ({ ...r, title: `Chapter ${idx + 1}` }))
    );
    setInfo('Auto-numbered all chapters.');
  };

  const handleGenerateFromTracks = () => {
    if (detail.tracks.length === 0) return;
    let offset = 0;
    const generated = detail.tracks.map((track, idx) => {
      const row = makeRow(`Chapter ${idx + 1}`, offset);
      offset += Math.max(0, track.durationSec || 0);
      return row;
    });
    setRows(generated);
    setError(null);
    setInfo(
      `Generated ${generated.length} chapter${generated.length === 1 ? '' : 's'} from audio tracks. Review and click Save.`
    );
  };

  const handleApplyShift = () => {
    const delta = Number.parseFloat(shiftSecInput);
    if (!Number.isFinite(delta) || delta === 0) return;
    setRows((prev) =>
      prev.map((r) => {
        const nextSec = Math.max(0, Math.min(totalDuration || Infinity, r.startSec + delta));
        return { ...r, startSec: nextSec, startText: formatSecInput(nextSec) };
      })
    );
    setInfo(`Shifted all timestamps by ${delta > 0 ? '+' : ''}${delta}s.`);
    setActiveTool('none');
  };

  const handleFetchAudible = async () => {
    setError(null);
    setInfo(null);
    setFetchingAudible(true);
    try {
      const res = await api.fetchAudibleChapters(detail.id);
      setRows(res.chapters.map((ch) => makeRow(ch.title, ch.startSec)));
      setInfo(
        `Loaded ${res.chapters.length} chapters from Audible (${res.asin}). Review and click Save.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch Audible chapters');
    } finally {
      setFetchingAudible(false);
    }
  };

  const handleImportParse = async () => {
    if (!importText.trim()) return;
    setError(null);
    setInfo(null);
    setParsingImport(true);
    try {
      const res = await api.parseChapters(detail.id, importFormat, importText);
      setRows(res.chapters.map((ch) => makeRow(ch.title, ch.startSec)));
      setInfo(`Imported ${res.chapters.length} chapters from ${importFormat.toUpperCase()}.`);
      setActiveTool('none');
      setImportText('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to parse chapters');
    } finally {
      setParsingImport(false);
    }
  };

  const handleExportText = async () => {
    const text = sortedPreviewRows
      .map((r) => `${formatSecInput(r.startSec)} ${r.title}`)
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setInfo('Copied plain-text chapter list to clipboard.');
    } catch {
      const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
      downloadBlobFile(blob, `${detail.title.replace(/[^\w.-]+/g, '_')}_chapters.txt`);
    }
  };

  const handleExportCue = () => {
    const filename = detail.tracks[0]?.filename ?? `${detail.title}.m4b`;
    const cue = buildCueExport(sortedPreviewRows, filename, detail.title);
    const blob = new Blob([cue], { type: 'text/plain;charset=utf-8' });
    downloadBlobFile(blob, `${detail.title.replace(/[^\w.-]+/g, '_')}.cue`);
    setInfo('Downloaded .cue chapter sheet.');
  };

  const handleSave = async (embedAfterSave: boolean) => {
    if (!embedAfterSave && !hasChanges) return;
    setError(null);
    setInfo(null);
    for (let i = 0; i < rows.length; i++) {
      if (parseTimeInput(rows[i]!.startText) === null) {
        setError(
          `Row ${i + 1} has an invalid start timestamp ("${rows[i]!.startText}"). Use HH:MM:SS or MM:SS.`
        );
        return;
      }
    }

    if (embedAfterSave) {
      stopPreview();
    }
    setSaving(true);
    try {
      const payload = [...rows]
        .map((r) => ({
          title: r.title.trim() || 'Untitled Chapter',
          startSec: parseTimeInput(r.startText) ?? r.startSec,
        }))
        .sort((a, b) => a.startSec - b.startSec);

      await api.updateBookChapters(detail.id, payload);
      setInitialSnapshot(serializeChapterRows(rows));
      await onSaved(embedAfterSave);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save chapters');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Modal
        onClose={onClose}
        disableClose={isBlocking}
        closeOnBackdropClick={false}
        closeOnEscape={false}
        ariaLabelledBy="chapter-editor-title"
        backdropClassName="animate-backdrop-in"
        viewportClassName="!px-2 !pt-[calc(var(--safe-inset-top,0px)+0.5rem)] !pb-[calc(max(var(--native-bottom-chrome-height,0px),var(--safe-inset-bottom,0px),var(--app-bottom-nav-height,0px)+var(--app-player-height,0px))+0.5rem)] sm:!px-4 sm:!pt-[calc(var(--safe-inset-top,0px)+1rem)] sm:!pb-[calc(max(var(--native-bottom-chrome-height,0px),var(--safe-inset-bottom,0px),var(--app-bottom-nav-height,0px)+var(--app-player-height,0px))+1rem)]"
        panelClassName="theme-modal-shadow max-w-4xl rounded-2xl border border-stone-800 bg-stone-950"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-stone-800 px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <h2
              id="chapter-editor-title"
              className="truncate text-base font-semibold text-stone-100"
            >
              Chapter Editor
            </h2>
            <p className="truncate text-xs text-stone-400">
              {detail.title} · {rows.length} chapter{rows.length === 1 ? '' : 's'}
              {totalDuration > 0 ? ` · ${formatClock(totalDuration)}` : ''}
            </p>
          </div>
          <button
            type="button"
            disabled={isBlocking}
            onClick={onClose}
            aria-label="Close chapter editor"
            className="rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100 disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Action Toolbar */}
        <div className="flex flex-wrap items-center gap-1.5 border-b border-stone-800/80 bg-stone-900/60 px-4 py-2.5 sm:px-5">
          <button
            type="button"
            disabled={isBusy}
            onClick={() => setActiveTool((t) => (t === 'silence' ? 'none' : 'silence'))}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
              activeTool === 'silence'
                ? 'border-amber-500/60 bg-amber-500/15 text-amber-200'
                : 'border-stone-700 bg-stone-900 text-stone-200 hover:bg-stone-800'
            }`}
          >
            <AudioLines className="h-3.5 w-3.5" />
            <span>Detect Silence</span>
          </button>

          {detail.tracks.length > 1 && (
            <button
              type="button"
              disabled={isBusy}
              onClick={handleGenerateFromTracks}
              className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1.5 text-xs font-medium text-stone-200 transition hover:bg-stone-800 disabled:opacity-50"
            >
              <ListMusic className="h-3.5 w-3.5 theme-accent-2-text" />
              <span>From Tracks</span>
            </button>
          )}

          {detail.asin && (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleFetchAudible()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1.5 text-xs font-medium text-stone-200 transition hover:bg-stone-800 disabled:opacity-50"
            >
              {fetchingAudible ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
              ) : (
                <Sparkles className="h-3.5 w-3.5 text-amber-400" />
              )}
              <span>Fetch from Audible</span>
            </button>
          )}

          <button
            type="button"
            disabled={isBusy}
            onClick={() => setActiveTool((t) => (t === 'import' ? 'none' : 'import'))}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
              activeTool === 'import'
                ? 'border-amber-500/60 bg-amber-500/15 text-amber-200'
                : 'border-stone-700 bg-stone-900 text-stone-200 hover:bg-stone-800'
            }`}
          >
            <Upload className="h-3.5 w-3.5" />
            <span>Import</span>
          </button>

          <button
            type="button"
            disabled={isBusy || rows.length === 0}
            onClick={() => void handleExportText()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1.5 text-xs font-medium text-stone-200 transition hover:bg-stone-800 disabled:opacity-40"
          >
            <FileText className="h-3.5 w-3.5" />
            <span>Copy Text</span>
          </button>

          <button
            type="button"
            disabled={isBusy || rows.length === 0}
            onClick={handleExportCue}
            className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1.5 text-xs font-medium text-stone-200 transition hover:bg-stone-800 disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export .cue</span>
          </button>

          <div className="mx-1 hidden h-4 w-px bg-stone-800 sm:block" />

          <button
            type="button"
            disabled={isBusy || rows.length === 0}
            onClick={handleAutoNumber}
            className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1.5 text-xs font-medium text-stone-200 transition hover:bg-stone-800 disabled:opacity-40"
          >
            <Hash className="h-3.5 w-3.5" />
            <span>Auto-Number</span>
          </button>

          <button
            type="button"
            disabled={isBusy || rows.length === 0}
            onClick={() => setActiveTool((t) => (t === 'shift' ? 'none' : 'shift'))}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
              activeTool === 'shift'
                ? 'border-amber-500/60 bg-amber-500/15 text-amber-200'
                : 'border-stone-700 bg-stone-900 text-stone-200 hover:bg-stone-800'
            }`}
          >
            <span>Shift Times</span>
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={() => handleAddRowAfter(rows.length - 1)}
            className="inline-flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1.5 text-xs font-medium text-stone-200 transition hover:bg-stone-800"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add Chapter</span>
          </button>

          <button
            type="button"
            disabled={isBusy || rows.length === 0}
            onClick={() => setConfirmClearOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/20 disabled:opacity-40"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Clear All</span>
          </button>
        </div>

        <ChapterEditorToolPanels
          activeTool={activeTool}
          noiseDb={noiseDb}
          minSilenceSec={minSilenceSec}
          minChapterSec={minChapterSec}
          detecting={detecting}
          shiftSecInput={shiftSecInput}
          importFormat={importFormat}
          importText={importText}
          parsingImport={parsingImport}
          onChangeNoiseDb={setNoiseDb}
          onChangeMinSilenceSec={setMinSilenceSec}
          onChangeMinChapterSec={setMinChapterSec}
          onDetectSilence={() => void startDetectSilence({ noiseDb, minSilenceSec, minChapterSec })}
          onChangeShiftSecInput={setShiftSecInput}
          onApplyShift={handleApplyShift}
          onChangeImportFormat={setImportFormat}
          onChangeImportText={setImportText}
          onCancelTool={() => setActiveTool('none')}
          onImportParse={() => void handleImportParse()}
        />

        {/* Status / Error banners */}
        {error && (
          <div className="border-b border-red-900/60 bg-red-950/60 px-4 py-2 text-xs text-red-200 sm:px-5">
            {error}
          </div>
        )}
        {info && (
          <div className="border-b border-amber-900/50 bg-amber-950/40 px-4 py-2 text-xs text-amber-200 sm:px-5">
            {info}
          </div>
        )}

        {/* Isolated preview audio element (never touches main player or progress) */}
        <audio
          ref={preview.previewAudioRef}
          preload="auto"
          className="hidden"
          onLoadedMetadata={preview.handleLoadedMetadata}
          onTimeUpdate={preview.handleTimeUpdate}
          onPlay={preview.handlePlay}
          onPause={preview.handlePauseOrEnded}
          onEnded={preview.handlePauseOrEnded}
        />

        {/* Inline Preview Bar */}
        {preview.previewActive && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/25 bg-amber-950/25 px-4 py-2 text-xs sm:px-5">
            <div className="flex min-w-0 items-center gap-2">
              <button
                type="button"
                onClick={preview.togglePreviewPlay}
                aria-label={
                  preview.previewPlaying ? 'Pause chapter preview' : 'Resume chapter preview'
                }
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-amber-500 text-stone-950 transition hover:bg-amber-400"
              >
                {preview.previewPlaying ? (
                  <Pause className="h-3.5 w-3.5" />
                ) : (
                  <Play className="h-3.5 w-3.5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => preview.startPreviewAt(Math.max(0, preview.previewTimeSec - 5))}
                className="rounded border border-stone-700 bg-stone-900 px-1.5 py-0.5 font-mono text-[11px] text-stone-200 transition hover:bg-stone-800"
                title="Jump back 5 seconds"
              >
                -5s
              </button>
              <button
                type="button"
                onClick={() =>
                  preview.startPreviewAt(
                    Math.min(totalDuration || Infinity, preview.previewTimeSec + 5)
                  )
                }
                className="rounded border border-stone-700 bg-stone-900 px-1.5 py-0.5 font-mono text-[11px] text-stone-200 transition hover:bg-stone-800"
                title="Jump forward 5 seconds"
              >
                +5s
              </button>
              <span className="font-mono text-amber-200">
                {formatSecInput(preview.previewTimeSec)}
              </span>
              <span className="hidden truncate text-stone-400 sm:inline">
                · Preview only (progress not saved)
              </span>
            </div>
            <button
              type="button"
              onClick={preview.stopPreview}
              aria-label="Stop chapter preview"
              className="rounded p-1 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100"
              title="Stop preview"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Chapter Table */}
        <div ref={tableScrollRef} className="min-h-0 flex-1 overflow-y-auto">
          {rows.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 px-4 py-12 text-center">
              <p className="text-sm text-stone-400">No chapters yet.</p>
              <p className="text-xs text-stone-500">
                Use <strong>Detect Silence</strong>, <strong>Fetch from Audible</strong>,{' '}
                <strong>Import</strong>, or <strong>Add Chapter</strong> to get started.
              </p>
            </div>
          ) : (
            <table className="w-full table-fixed border-collapse text-left text-xs">
              <thead className="sticky top-0 z-10 bg-stone-900 text-[11px] font-semibold text-stone-400">
                <tr className="border-b border-stone-800">
                  <th className="w-10 px-3 py-2 text-center">#</th>
                  <th className="px-2 py-2">Title</th>
                  <th className="w-28 px-2 py-2">Start</th>
                  <th className="hidden w-20 px-2 py-2 text-center sm:table-cell">Duration</th>
                  <th className="w-24 px-2 py-2 text-right">Actions</th>
                </tr>
              </thead>
              <ChapterEditorTableBody
                rows={rows}
                sortedPreviewRows={sortedPreviewRows}
                totalDuration={totalDuration}
                previewPlaying={preview.previewPlaying}
                previewTimeSec={preview.previewTimeSec}
                scrollElementRef={tableScrollRef}
                onUpdateTitle={handleUpdateTitle}
                onUpdateStartText={handleUpdateStartText}
                onPreviewBookTimestamp={preview.startPreviewAt}
                onTogglePreviewPlay={preview.togglePreviewPlay}
                onAddRowAfter={handleAddRowAfter}
                onDeleteRow={handleDeleteRow}
              />
            </table>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stone-800 bg-stone-900/70 px-4 py-3 sm:px-5">
          <div className="text-xs text-stone-400">
            {hasChanges ? (
              <span className="text-amber-300">Unsaved changes</span>
            ) : (
              <span>Saved to DB &amp; metadata.json</span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isBlocking}
              onClick={onClose}
              className="rounded-lg border border-stone-700 px-3 py-1.5 text-xs font-medium text-stone-300 transition hover:bg-stone-800 disabled:opacity-40"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isBusy || !hasChanges}
              onClick={() => void handleSave(false)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              <span>Save</span>
            </button>
            <button
              type="button"
              disabled={isBusy || rows.length === 0}
              onClick={() => void handleSave(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/50 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/25 disabled:opacity-40"
            >
              <span>Save &amp; Embed into File</span>
            </button>
          </div>
        </div>
      </Modal>

      {confirmClearOpen && (
        <ConfirmModal
          title="Clear all chapters?"
          message={`Remove all ${rows.length} chapter${rows.length === 1 ? '' : 's'} from the editor? This will not be saved until you click Save.`}
          confirmLabel="Clear All"
          tone="danger"
          onConfirm={() => {
            setRows([]);
            setError(null);
            setInfo('Cleared all chapters. Click Save to apply.');
            setConfirmClearOpen(false);
          }}
          onClose={() => setConfirmClearOpen(false)}
        />
      )}
    </>
  );
}
