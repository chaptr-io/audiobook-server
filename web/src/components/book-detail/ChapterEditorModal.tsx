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
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePlayerShallow } from '../../context/PlayerContext';
import { api } from '../../lib/api';
import { downloadBlobFile } from '../../lib/download-blob';
import { formatClock } from '../../lib/format';
import { useScrollVirtualizer } from '../../lib/useWindowVirtualizer';
import type { BatchJob, BookDetail } from '../../types/api';
import { ClearableInput } from '../ui/ClearableInput';
import { ConfirmModal } from '../ui/ConfirmModal';
import { Modal } from '../ui/Modal';
import { Select } from '../ui/Select';

interface EditableChapterRow {
  localId: string;
  title: string;
  startSec: number;
  startText: string;
}

function formatSecInput(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const whole = Math.floor(safe);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function parseTimeInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const hms = trimmed.match(/^(\d+):(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/);
  if (hms) {
    const h = Number.parseInt(hms[1]!, 10);
    const m = Number.parseInt(hms[2]!, 10);
    const s = Number.parseFloat(hms[3]!);
    if (m < 60 && s < 60) return Math.round((h * 3600 + m * 60 + s) * 1000) / 1000;
    return null;
  }
  const ms = trimmed.match(/^(\d+):(\d{1,2}(?:\.\d+)?)$/);
  if (ms) {
    const m = Number.parseInt(ms[1]!, 10);
    const s = Number.parseFloat(ms[2]!);
    if (s < 60) return Math.round((m * 60 + s) * 1000) / 1000;
    return null;
  }
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const val = Number.parseFloat(trimmed);
    return Number.isFinite(val) && val >= 0 ? Math.round(val * 1000) / 1000 : null;
  }
  return null;
}

function buildCueExport(
  rows: EditableChapterRow[],
  audioFilename: string,
  bookTitle: string
): string {
  const esc = (v: string) => v.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const fmtCue = (sec: number) => {
    const totalFrames = Math.round(Math.max(0, sec) * 75);
    const frames = totalFrames % 75;
    const totalSec = Math.floor(totalFrames / 75);
    const s = totalSec % 60;
    const m = Math.floor(totalSec / 60);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}:${String(frames).padStart(2, '0')}`;
  };
  const ext = audioFilename.toLowerCase().endsWith('.mp3') ? 'MP3' : 'WAVE';
  const lines = [`TITLE "${esc(bookTitle)}"`, `FILE "${esc(audioFilename)}" ${ext}`];
  rows.forEach((r, idx) => {
    lines.push(`  TRACK ${String(idx + 1).padStart(2, '0')} AUDIO`);
    lines.push(`    TITLE "${esc(r.title || `Chapter ${idx + 1}`)}"`);
    lines.push(`    INDEX 01 ${fmtCue(r.startSec)}`);
  });
  return `${lines.join('\n')}\n`;
}

function findPlayingChapterLocalId(
  sortedRows: EditableChapterRow[],
  overallTime: number
): string | null {
  let activeId: string | null = null;
  for (const row of sortedRows) {
    if (row.startSec <= overallTime + 0.1) {
      activeId = row.localId;
    } else {
      break;
    }
  }
  return activeId;
}

function resolveTrackForBookTimestamp(
  tracks: BookDetail['tracks'],
  bookStartSec: number
): { track: BookDetail['tracks'][number]; trackOffsetSec: number; localPosSec: number } | null {
  if (tracks.length === 0) return null;
  const clamped = Math.max(0, bookStartSec);
  let offset = 0;
  for (const t of tracks) {
    const dur = Math.max(0, t.durationSec);
    if (clamped >= offset && clamped < offset + dur) {
      return {
        track: t,
        trackOffsetSec: offset,
        localPosSec: Math.max(0, clamped - offset),
      };
    }
    offset += dur;
  }
  const last = tracks[tracks.length - 1]!;
  const lastOffset = Math.max(0, offset - Math.max(0, last.durationSec));
  return {
    track: last,
    trackOffsetSec: lastOffset,
    localPosSec: Math.max(0, Math.min(last.durationSec, clamped - lastOffset)),
  };
}

const CHAPTER_EDITOR_ROW_HEIGHT = 41;

function ChapterEditorTableBody({
  rows,
  sortedPreviewRows,
  totalDuration,
  previewPlaying,
  previewTimeSec,
  scrollElementRef,
  onUpdateTitle,
  onUpdateStartText,
  onPreviewBookTimestamp,
  onTogglePreviewPlay,
  onAddRowAfter,
  onDeleteRow,
}: {
  rows: EditableChapterRow[];
  sortedPreviewRows: EditableChapterRow[];
  totalDuration: number;
  previewPlaying: boolean;
  previewTimeSec: number;
  scrollElementRef: RefObject<HTMLDivElement | null>;
  onUpdateTitle: (localId: string, title: string) => void;
  onUpdateStartText: (localId: string, startText: string) => void;
  onPreviewBookTimestamp: (bookStartSec: number) => void;
  onTogglePreviewPlay: () => void;
  onAddRowAfter: (index: number) => void;
  onDeleteRow: (localId: string) => void;
}) {
  const playingLocalId = useMemo(() => {
    if (!previewPlaying) return null;
    return findPlayingChapterLocalId(sortedPreviewRows, previewTimeSec);
  }, [previewPlaying, sortedPreviewRows, previewTimeSec]);

  const { virtualItems, totalSize } = useScrollVirtualizer({
    count: rows.length,
    estimateSize: () => CHAPTER_EDITOR_ROW_HEIGHT,
    scrollElementRef,
    overscan: 8,
    getItemKey: (index) => rows[index]?.localId ?? index,
    fallbackViewportHeight: 520,
  });

  const paddingTop = virtualItems.length > 0 ? virtualItems[0]!.start : 0;
  const paddingBottom =
    virtualItems.length > 0
      ? Math.max(0, totalSize - virtualItems[virtualItems.length - 1]!.end)
      : 0;

  return (
    <tbody>
      {paddingTop > 0 && (
        <tr aria-hidden="true">
          <td colSpan={5} style={{ height: paddingTop, padding: 0, border: 0 }} />
        </tr>
      )}
      {virtualItems.map((virtualRow) => {
        const idx = virtualRow.index;
        const row = rows[idx];
        if (!row) return null;
        const nextRow = rows[idx + 1];
        const endSec = nextRow ? nextRow.startSec : totalDuration;
        const duration = Math.max(0, endSec - row.startSec);
        const isTimeValid = parseTimeInput(row.startText) !== null;
        const isRowPlaying = playingLocalId === row.localId;
        return (
          <tr
            key={row.localId}
            className={`border-b border-stone-800/50 ${
              idx % 2 === 0 ? 'bg-stone-950/40' : 'bg-stone-900/20'
            }`}
          >
            <td className="px-2 py-1.5 text-center font-mono text-stone-500">{idx + 1}</td>
            <td className="px-2 py-1.5">
              <ClearableInput
                id={`chapter-title-${row.localId}`}
                name={`chapterTitle_${idx}`}
                type="text"
                clearSize="sm"
                aria-label={`Chapter ${idx + 1} title`}
                value={row.title}
                onChange={(e) => onUpdateTitle(row.localId, e.target.value)}
                onClear={() => onUpdateTitle(row.localId, '')}
                className="w-full rounded border border-stone-800 bg-stone-900/80 px-2 py-1 text-xs text-stone-100 focus:border-amber-500 focus:outline-none"
              />
            </td>
            <td className="px-2 py-1.5">
              <ClearableInput
                id={`chapter-start-${row.localId}`}
                name={`chapterStart_${idx}`}
                type="text"
                clearSize="sm"
                aria-label={`Chapter ${idx + 1} start time`}
                value={row.startText}
                onChange={(e) => onUpdateStartText(row.localId, e.target.value)}
                onClear={() => onUpdateStartText(row.localId, '')}
                className={`w-full rounded border bg-stone-900/80 px-2 py-1 font-mono text-xs focus:outline-none ${
                  isTimeValid
                    ? 'border-stone-800 text-stone-100 focus:border-amber-500'
                    : 'border-red-500 text-red-200'
                }`}
              />
            </td>
            <td className="hidden px-2 py-1.5 text-center font-mono text-stone-400 sm:table-cell">
              {duration > 0 ? formatClock(duration) : '—'}
            </td>
            <td className="px-2 py-1.5 text-right">
              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  title={isRowPlaying ? 'Pause preview' : 'Preview chapter start'}
                  aria-label={
                    isRowPlaying ? `Pause chapter ${idx + 1}` : `Preview chapter ${idx + 1}`
                  }
                  onClick={() => {
                    if (isRowPlaying) {
                      onTogglePreviewPlay();
                    } else {
                      onPreviewBookTimestamp(row.startSec);
                    }
                  }}
                  className={`rounded p-1 transition hover:bg-stone-800 ${
                    isRowPlaying
                      ? 'text-amber-400 hover:text-amber-300'
                      : 'text-stone-400 hover:text-amber-300'
                  }`}
                >
                  {isRowPlaying ? (
                    <Pause className="h-3.5 w-3.5" />
                  ) : (
                    <Play className="h-3.5 w-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  title="Insert chapter below"
                  aria-label={`Insert chapter after ${idx + 1}`}
                  onClick={() => onAddRowAfter(idx)}
                  className="rounded p-1 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title="Delete chapter"
                  aria-label={`Delete chapter ${idx + 1}`}
                  onClick={() => onDeleteRow(row.localId)}
                  className="rounded p-1 text-stone-400 transition hover:bg-stone-800 hover:text-red-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </td>
          </tr>
        );
      })}
      {paddingBottom > 0 && (
        <tr aria-hidden="true">
          <td colSpan={5} style={{ height: paddingBottom, padding: 0, border: 0 }} />
        </tr>
      )}
    </tbody>
  );
}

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
  const { isPlaying: mainPlayerPlaying, togglePlay: toggleMainPlayer } = usePlayerShallow((s) => ({
    isPlaying: s.isPlaying,
    togglePlay: s.togglePlay,
  }));
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewTrackIdRef = useRef<string | null>(null);
  const previewTrackOffsetRef = useRef<number>(0);
  const previewPendingSeekRef = useRef<number | null>(null);
  const [previewActive, setPreviewActive] = useState(false);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [previewTimeSec, setPreviewTimeSec] = useState(0);

  const stopPreview = useCallback(() => {
    const audio = previewAudioRef.current;
    if (audio) {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    }
    previewTrackIdRef.current = null;
    previewTrackOffsetRef.current = 0;
    previewPendingSeekRef.current = null;
    setPreviewActive(false);
    setPreviewPlaying(false);
  }, []);

  const startPreviewAt = useCallback(
    (bookStartSec: number) => {
      const target = resolveTrackForBookTimestamp(detail.tracks, bookStartSec);
      if (!target?.track.streamUrl) return;
      if (mainPlayerPlaying) {
        void toggleMainPlayer();
      }
      const audio = previewAudioRef.current;
      if (!audio) return;
      const clampedBookSec = Math.max(0, bookStartSec);
      setPreviewActive(true);
      setPreviewTimeSec(clampedBookSec);

      if (previewTrackIdRef.current !== target.track.id) {
        previewTrackIdRef.current = target.track.id;
        previewTrackOffsetRef.current = target.trackOffsetSec;
        previewPendingSeekRef.current = target.localPosSec;
        audio.src = target.track.streamUrl;
        audio.load();
        void audio.play().catch(() => {
          setPreviewPlaying(false);
        });
      } else {
        previewPendingSeekRef.current = null;
        audio.currentTime = target.localPosSec;
        void audio.play().catch(() => {
          setPreviewPlaying(false);
        });
      }
    },
    [detail.tracks, mainPlayerPlaying, toggleMainPlayer]
  );

  const togglePreviewPlay = useCallback(() => {
    const audio = previewAudioRef.current;
    if (!audio || !previewActive) return;
    if (audio.paused) {
      if (mainPlayerPlaying) {
        void toggleMainPlayer();
      }
      void audio.play().catch(() => {
        setPreviewPlaying(false);
      });
    } else {
      audio.pause();
    }
  }, [previewActive, mainPlayerPlaying, toggleMainPlayer]);

  useEffect(() => {
    if (!isOpen) {
      stopPreview();
    }
  }, [isOpen, stopPreview]);

  useEffect(() => {
    return () => {
      stopPreview();
    };
  }, [stopPreview]);
  const nextIdRef = useRef(1);
  const makeRow = useCallback((title: string, startSec: number): EditableChapterRow => {
    const id = `ch-row-${nextIdRef.current++}`;
    return { localId: id, title, startSec, startText: formatSecInput(startSec) };
  }, []);

  const [rows, setRows] = useState<EditableChapterRow[]>([]);
  const [initialSnapshot, setInitialSnapshot] = useState('[]');
  const [dirty, setDirty] = useState(false);

  const serializeChapterRows = useCallback(
    (list: EditableChapterRow[]) =>
      JSON.stringify(list.map((r) => [r.title.trim(), r.startText.trim()])),
    []
  );
  const hasChanges = useMemo(
    () => serializeChapterRows(rows) !== initialSnapshot,
    [rows, initialSnapshot, serializeChapterRows]
  );
  const [saving, setSaving] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [silenceJobId, setSilenceJobId] = useState<string | null>(null);
  const [fetchingAudible, setFetchingAudible] = useState(false);
  const [parsingImport, setParsingImport] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);

  // Collapsible tool panels
  const [activeTool, setActiveTool] = useState<'none' | 'silence' | 'import' | 'shift'>('none');
  const [noiseDb, setNoiseDb] = useState('-35');
  const [minSilenceSec, setMinSilenceSec] = useState('2.0');
  const [minChapterSec, setMinChapterSec] = useState('120');
  const [shiftSecInput, setShiftSecInput] = useState('0');
  const [importFormat, setImportFormat] = useState<'text' | 'cue'>('text');
  const [importText, setImportText] = useState('');

  const isBlocking = saving || fetchingAudible || parsingImport;
  const isBusy = isBlocking || detecting;

  const initPropsRef = useRef({
    chapters: detail.chapters,
    chapterBookStartById,
    onBatchJobStarted,
  });
  initPropsRef.current = {
    chapters: detail.chapters,
    chapterBookStartById,
    onBatchJobStarted,
  };

  // Initialize rows once whenever modal opens (or switches books), and check for active/completed silence detection
  useEffect(() => {
    if (!isOpen) return;
    const { chapters: currentChapters, chapterBookStartById: startMap } = initPropsRef.current;
    const initial = currentChapters.map((ch) =>
      makeRow(ch.title, startMap.get(ch.id) ?? ch.startSec)
    );
    setRows(initial);
    setInitialSnapshot(serializeChapterRows(initial));
    setDirty(false);
    setError(null);
    setInfo(null);
    setActiveTool('none');
    setConfirmClearOpen(false);

    let cancelled = false;
    void api
      .getLatestSilenceDetect(detail.id)
      .then((res) => {
        if (cancelled) return;
        if (res.status === 'running') {
          initPropsRef.current.onBatchJobStarted?.(res.job);
          setSilenceJobId(res.job.jobId);
          setDetecting(true);
          setInfo(
            'Silence detection is running in the background. You can close this modal and return when it finishes.'
          );
        } else if (res.status === 'completed') {
          setSilenceJobId(null);
          setDetecting(false);
          setRows(res.chapters.map((ch) => makeRow(ch.title, ch.startSec)));
          setDirty(true);
          setInfo(
            `Loaded ${res.chapters.length} detected chapter${res.chapters.length === 1 ? '' : 's'} from recent silence detection (${res.silenceCount} silence gap${res.silenceCount === 1 ? '' : 's'}). Review and click Save.`
          );
        }
      })
      .catch(() => {
        // Ignore transient lookup errors on modal open
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, detail.id, makeRow]);

  const totalDuration = detail.durationSec ?? 0;

  const sortedPreviewRows = useMemo(() => {
    return [...rows].sort((a, b) => a.startSec - b.startSec);
  }, [rows]);

  useEffect(() => {
    if (!silenceJobId || !isOpen) return;
    let cancelled = false;
    let timer: number | null = null;

    const poll = async () => {
      try {
        const job = await api.getBatchJob(silenceJobId);
        if (cancelled) return;
        onBatchJobStarted?.(job);
        if (job.status === 'running' || job.status === 'cancelling') {
          timer = window.setTimeout(() => void poll(), 1000);
          return;
        }
        setSilenceJobId(null);
        setDetecting(false);
        if (job.status === 'completed') {
          const res = await api.getSilenceDetectResult(detail.id, job.jobId);
          if (cancelled) return;
          setRows(res.chapters.map((ch) => makeRow(ch.title, ch.startSec)));
          setDirty(true);
          setInfo(
            `Detected ${res.chapters.length} chapter${res.chapters.length === 1 ? '' : 's'} from ${res.silenceCount} silence gap${res.silenceCount === 1 ? '' : 's'}. Review and click Save.`
          );
          setActiveTool('none');
        } else if (job.status === 'cancelled') {
          setInfo('Silence detection cancelled.');
        } else {
          setError(job.error || 'Silence detection failed');
        }
      } catch (err) {
        if (cancelled) return;
        setSilenceJobId(null);
        setDetecting(false);
        setError(err instanceof Error ? err.message : 'Silence detection failed');
      }
    };

    timer = window.setTimeout(() => void poll(), 750);
    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [silenceJobId, isOpen, detail.id, makeRow, onBatchJobStarted]);

  const tableScrollRef = useRef<HTMLDivElement | null>(null);

  if (!isOpen) return null;

  const handleUpdateTitle = (localId: string, title: string) => {
    setRows((prev) => prev.map((r) => (r.localId === localId ? { ...r, title } : r)));
    setDirty(true);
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
    setDirty(true);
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
    setDirty(true);
  };

  const handleDeleteRow = (localId: string) => {
    setRows((prev) => prev.filter((r) => r.localId !== localId));
    setDirty(true);
  };

  const handleAutoNumber = () => {
    setRows((prev) =>
      [...prev]
        .sort((a, b) => a.startSec - b.startSec)
        .map((r, idx) => ({ ...r, title: `Chapter ${idx + 1}` }))
    );
    setDirty(true);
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
    setDirty(true);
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
    setDirty(true);
    setInfo(`Shifted all timestamps by ${delta > 0 ? '+' : ''}${delta}s.`);
    setActiveTool('none');
  };

  const handleDetectSilence = async () => {
    setError(null);
    setInfo(null);
    setDetecting(true);
    try {
      const job = await api.detectSilenceChapters(detail.id, {
        noiseDb: Number.parseFloat(noiseDb) || -35,
        minSilenceSec: Number.parseFloat(minSilenceSec) || 2.0,
        minChapterSec: Number.parseFloat(minChapterSec) || 120,
      });
      onBatchJobStarted?.(job);
      setSilenceJobId(job.jobId);
      setInfo(
        'Silence detection started in the background. You can close this modal and return when it finishes.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Silence detection failed');
      setDetecting(false);
    }
  };

  const handleFetchAudible = async () => {
    setError(null);
    setInfo(null);
    setFetchingAudible(true);
    try {
      const res = await api.fetchAudibleChapters(detail.id);
      setRows(res.chapters.map((ch) => makeRow(ch.title, ch.startSec)));
      setDirty(true);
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
      setDirty(true);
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
    // Validate all start timestamps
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
      setDirty(false);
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
        viewportClassName="!px-2 !pt-[calc(var(--safe-inset-top,0px)+0.5rem)] !pb-[calc(max(var(--native-bottom-chrome-height,0px),var(--safe-inset-bottom,0px),var(--app-bottom-nav-height,0px)+var(--app-player-height,0px))+0.5rem)] sm:!px-4 sm:!pt-[calc(var(--safe-inset-top,0px)+1rem)] sm:!pb-[calc(max(var(--native-bottom-chrome-height,0px),var(--safe-inset-bottom,0px),var(--app-bottom-nav-height,0px)+var(--app-player-height,0px))+1rem)]"
        panelClassName="max-w-4xl rounded-2xl border border-stone-800 bg-stone-950 shadow-2xl"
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

        {/* Collapsible Tool Panels */}
        {activeTool === 'silence' && (
          <div className="border-b border-stone-800 bg-stone-900/90 px-4 py-3 sm:px-5">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4 sm:items-end">
              <div>
                <label
                  htmlFor="silence-noise-db"
                  className="mb-1 block text-[11px] font-medium text-stone-400"
                >
                  Noise Threshold (dB)
                </label>
                <input
                  id="silence-noise-db"
                  name="noiseDb"
                  type="number"
                  min={-80}
                  max={-5}
                  step={1}
                  value={noiseDb}
                  onChange={(e) => setNoiseDb(e.target.value)}
                  className="w-full rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-xs text-stone-100"
                />
              </div>
              <div>
                <label
                  htmlFor="silence-min-dur"
                  className="mb-1 block text-[11px] font-medium text-stone-400"
                >
                  Min Silence (sec)
                </label>
                <input
                  id="silence-min-dur"
                  name="minSilenceSec"
                  type="number"
                  min={0.2}
                  max={30}
                  step={0.1}
                  value={minSilenceSec}
                  onChange={(e) => setMinSilenceSec(e.target.value)}
                  className="w-full rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-xs text-stone-100"
                />
              </div>
              <div>
                <label
                  htmlFor="silence-min-chapter"
                  className="mb-1 block text-[11px] font-medium text-stone-400"
                >
                  Min Chapter Length (sec)
                </label>
                <input
                  id="silence-min-chapter"
                  name="minChapterSec"
                  type="number"
                  min={1}
                  max={7200}
                  step={10}
                  value={minChapterSec}
                  onChange={(e) => setMinChapterSec(e.target.value)}
                  className="w-full rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-xs text-stone-100"
                />
              </div>
              <button
                type="button"
                disabled={detecting}
                onClick={() => void handleDetectSilence()}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-50"
              >
                {detecting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <AudioLines className="h-3.5 w-3.5" />
                )}
                <span>{detecting ? 'Analyzing…' : 'Run Detection'}</span>
              </button>
            </div>
          </div>
        )}

        {activeTool === 'shift' && (
          <div className="flex flex-wrap items-end gap-3 border-b border-stone-800 bg-stone-900/90 px-4 py-3 sm:px-5">
            <div>
              <label
                htmlFor="chapter-shift-sec"
                className="mb-1 block text-[11px] font-medium text-stone-400"
              >
                Offset in seconds (negative shifts earlier, positive shifts later)
              </label>
              <input
                id="chapter-shift-sec"
                name="shiftSec"
                type="number"
                step={0.5}
                value={shiftSecInput}
                onChange={(e) => setShiftSecInput(e.target.value)}
                className="w-40 rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-xs text-stone-100"
              />
            </div>
            <button
              type="button"
              onClick={handleApplyShift}
              className="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400"
            >
              Apply Shift
            </button>
          </div>
        )}

        {activeTool === 'import' && (
          <div className="space-y-2.5 border-b border-stone-800 bg-stone-900/90 px-4 py-3 sm:px-5">
            <div className="flex flex-wrap items-center gap-3">
              <label htmlFor="chapter-import-format" className="text-xs font-medium text-stone-300">
                Format:
              </label>
              <Select
                id="chapter-import-format"
                value={importFormat}
                onChange={(v) => setImportFormat(v as 'text' | 'cue')}
                triggerClassName="py-1"
                options={[
                  { value: 'text', label: 'Plain Text (HH:MM:SS Title)' },
                  { value: 'cue', label: 'CUE Sheet (.cue)' },
                ]}
              />
            </div>
            <textarea
              id="chapter-import-text"
              name="importText"
              aria-label="Chapter import text"
              rows={4}
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              placeholder={
                importFormat === 'text'
                  ? '00:00:00 Prologue\n00:14:22 Chapter 1\n00:48:10 Chapter 2'
                  : 'Paste .cue sheet contents here…'
              }
              className="w-full rounded-lg border border-stone-700 bg-stone-950 p-2.5 font-mono text-xs text-stone-100"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setActiveTool('none')}
                className="rounded-lg border border-stone-700 px-3 py-1.5 text-xs text-stone-300 hover:bg-stone-800"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={parsingImport || !importText.trim()}
                onClick={() => void handleImportParse()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-50"
              >
                {parsingImport && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>Parse & Load</span>
              </button>
            </div>
          </div>
        )}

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
          ref={previewAudioRef}
          preload="auto"
          className="hidden"
          onLoadedMetadata={(e) => {
            if (previewPendingSeekRef.current !== null) {
              e.currentTarget.currentTime = previewPendingSeekRef.current;
              previewPendingSeekRef.current = null;
            }
          }}
          onTimeUpdate={(e) => {
            setPreviewTimeSec(previewTrackOffsetRef.current + e.currentTarget.currentTime);
          }}
          onPlay={() => setPreviewPlaying(true)}
          onPause={() => setPreviewPlaying(false)}
          onEnded={() => setPreviewPlaying(false)}
        />

        {/* Inline Preview Bar */}
        {previewActive && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/25 bg-amber-950/25 px-4 py-2 text-xs sm:px-5">
            <div className="flex min-w-0 items-center gap-2">
              <button
                type="button"
                onClick={togglePreviewPlay}
                aria-label={previewPlaying ? 'Pause chapter preview' : 'Resume chapter preview'}
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-amber-500 text-stone-950 transition hover:bg-amber-400"
              >
                {previewPlaying ? (
                  <Pause className="h-3.5 w-3.5" />
                ) : (
                  <Play className="h-3.5 w-3.5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => startPreviewAt(Math.max(0, previewTimeSec - 5))}
                className="rounded border border-stone-700 bg-stone-900 px-1.5 py-0.5 font-mono text-[11px] text-stone-200 transition hover:bg-stone-800"
                title="Jump back 5 seconds"
              >
                -5s
              </button>
              <button
                type="button"
                onClick={() =>
                  startPreviewAt(Math.min(totalDuration || Infinity, previewTimeSec + 5))
                }
                className="rounded border border-stone-700 bg-stone-900 px-1.5 py-0.5 font-mono text-[11px] text-stone-200 transition hover:bg-stone-800"
                title="Jump forward 5 seconds"
              >
                +5s
              </button>
              <span className="font-mono text-amber-200">{formatSecInput(previewTimeSec)}</span>
              <span className="hidden truncate text-stone-400 sm:inline">
                · Preview only (progress not saved)
              </span>
            </div>
            <button
              type="button"
              onClick={stopPreview}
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
                previewPlaying={previewPlaying}
                previewTimeSec={previewTimeSec}
                scrollElementRef={tableScrollRef}
                onUpdateTitle={handleUpdateTitle}
                onUpdateStartText={handleUpdateStartText}
                onPreviewBookTimestamp={startPreviewAt}
                onTogglePreviewPlay={togglePreviewPlay}
                onAddRowAfter={handleAddRowAfter}
                onDeleteRow={handleDeleteRow}
              />
            </table>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stone-800 bg-stone-900/70 px-4 py-3 sm:px-5">
          <div className="text-xs text-stone-400">
            {dirty && hasChanges ? (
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
            setDirty(true);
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
