import type { BookDetail } from '../../../types/api';

export interface EditableChapterRow {
  localId: string;
  title: string;
  startSec: number;
  startText: string;
}

export function serializeChapterRows(list: EditableChapterRow[]): string {
  return JSON.stringify(list.map((r) => [r.title.trim(), r.startText.trim()]));
}

export function formatSecInput(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const whole = Math.floor(safe);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function parseTimeInput(raw: string): number | null {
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

export function buildCueExport(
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

export function findPlayingChapterLocalId(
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

export function resolveTrackForBookTimestamp(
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
