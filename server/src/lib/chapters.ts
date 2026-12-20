import { basename } from 'node:path';
import type { ProbedChapter } from './ffprobe';
import type { SidecarChapterEntry } from './sidecar';

export interface BookChapterInput {
  title: string;
  startSec: number;
  endSec?: number;
}

export interface TrackSpan {
  id: string;
  durationSec: number;
  filename?: string;
  absPath?: string;
}

export interface MappedTrackChapter {
  trackId: string;
  chapterIndex: number;
  title: string;
  startSec: number;
  endSec: number;
}

export interface SilenceDetectProgress {
  percent: number;
  trackIndex: number;
  trackCount: number;
  trackName: string;
  processedSec: number;
  totalDurationSec: number;
  silenceCount: number;
}

export interface SilenceDetectOptions {
  noiseDb?: number;
  minSilenceSec?: number;
  minChapterSec?: number;
  timeoutMs?: number;
  onProgress?: (progress: SilenceDetectProgress) => void;
}

export interface SilenceDetectResult {
  chapters: SidecarChapterEntry[];
  silenceCount: number;
  durationSec: number;
}

function roundMs(sec: number): number {
  return Math.round(sec * 1000) / 1000;
}

/**
 * Maps book-level chapters (0..totalDurationSec) onto the book's ordered tracks.
 */
export function mapBookChaptersToTracks(
  inputs: BookChapterInput[],
  tracks: TrackSpan[]
): {
  mapped: MappedTrackChapter[];
  normalizedBookChapters: SidecarChapterEntry[];
  byTrackId: Map<string, ProbedChapter[]>;
} {
  const byTrackId = new Map<string, ProbedChapter[]>();
  for (const t of tracks) {
    byTrackId.set(t.id, []);
  }

  if (tracks.length === 0 || inputs.length === 0) {
    return { mapped: [], normalizedBookChapters: [], byTrackId };
  }

  const trackOffsets: Array<{ track: TrackSpan; start: number; end: number }> = [];
  let cursor = 0;
  for (const t of tracks) {
    const dur = Math.max(0, Number.isFinite(t.durationSec) ? t.durationSec : 0);
    trackOffsets.push({ track: t, start: cursor, end: cursor + dur });
    cursor += dur;
  }
  const totalDuration = cursor;

  // Sort by startSec ascending and clamp
  const sorted = inputs
    .map((ch, idx) => ({
      title: ch.title.trim() || `Chapter ${idx + 1}`,
      startSec: Math.max(
        0,
        Math.min(totalDuration, Number.isFinite(ch.startSec) ? ch.startSec : 0)
      ),
    }))
    .sort((a, b) => a.startSec - b.startSec);

  const normalizedBookChapters: SidecarChapterEntry[] = sorted.map((ch, idx) => {
    const nextStart = idx + 1 < sorted.length ? sorted[idx + 1]!.startSec : totalDuration;
    return {
      title: ch.title,
      startSec: roundMs(ch.startSec),
      endSec: roundMs(Math.max(ch.startSec, nextStart)),
    };
  });

  const mapped: MappedTrackChapter[] = [];
  for (let i = 0; i < normalizedBookChapters.length; i++) {
    const ch = normalizedBookChapters[i]!;
    const rawStart = sorted[i]!.startSec;
    // Match owning track using unrounded startSec so sub-ms boundaries don't create 0s stubs
    let owner = trackOffsets[trackOffsets.length - 1]!;
    for (const span of trackOffsets) {
      if (rawStart >= span.start && rawStart < span.end) {
        owner = span;
        break;
      }
    }
    const ownerDur = Math.max(0, owner.end - owner.start);
    const localStart = roundMs(Math.max(0, Math.min(ownerDur, ch.startSec - owner.start)));
    const localEnd = roundMs(Math.max(localStart, Math.min(ownerDur, ch.endSec - owner.start)));
    mapped.push({
      trackId: owner.track.id,
      chapterIndex: i + 1,
      title: ch.title,
      startSec: localStart,
      endSec: localEnd,
    });
    const list = byTrackId.get(owner.track.id);
    if (list) {
      list.push({
        index: list.length + 1,
        title: ch.title,
        startSec: localStart,
        endSec: localEnd,
      });
    }
  }

  return { mapped, normalizedBookChapters, byTrackId };
}

/**
 * Parses a timestamp string (`HH:MM:SS(.mmm)` or `MM:SS(.mmm)` or plain seconds) into seconds.
 */
export function parseTimestampToSec(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const hmsMatch = trimmed.match(/^(\d+):(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/);
  if (hmsMatch) {
    const h = Number.parseInt(hmsMatch[1]!, 10);
    const m = Number.parseInt(hmsMatch[2]!, 10);
    const s = Number.parseFloat(hmsMatch[3]!);
    if (m < 60 && s < 60) {
      return roundMs(h * 3600 + m * 60 + s);
    }
    return null;
  }

  const msMatch = trimmed.match(/^(\d+):(\d{1,2}(?:\.\d+)?)$/);
  if (msMatch) {
    const m = Number.parseInt(msMatch[1]!, 10);
    const s = Number.parseFloat(msMatch[2]!);
    if (s < 60) {
      return roundMs(m * 60 + s);
    }
    return null;
  }

  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const val = Number.parseFloat(trimmed);
    return Number.isFinite(val) && val >= 0 ? roundMs(val) : null;
  }

  return null;
}

/**
 * Formats seconds as `HH:MM:SS` (or `HH:MM:SS.mmm` if sub-second precision is non-zero).
 */
export function formatSecToTimestamp(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const totalMs = Math.round(safe * 1000);
  const ms = totalMs % 1000;
  const wholeSec = Math.floor(totalMs / 1000);
  const h = Math.floor(wholeSec / 3600);
  const m = Math.floor((wholeSec % 3600) / 60);
  const s = wholeSec % 60;
  const base = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return ms > 0 ? `${base}.${String(ms).padStart(3, '0')}` : base;
}

/**
 * Parses a plain-text chapter list (one chapter per line, e.g. `00:00:00 Prologue` or `12:34 - Chapter 2`).
 */
export function parsePlainTextChapters(
  rawText: string,
  totalDurationSec: number
): SidecarChapterEntry[] {
  const lines = rawText.replace(/^\uFEFF/, '').split(/\r?\n/);
  const entries: Array<{ title: string; startSec: number }> = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    // Leading timestamp: `00:12:34 Title` or `12:34 - Title` or `[00:12:34] Title`
    const leadMatch = line.match(
      /^\[?(\d+:\d{1,2}(?::\d{1,2})?(?:\.\d+)?)\]?(?:\s*[-–—|:]\s*|\s+)?(.*)$/
    );
    if (leadMatch) {
      const startSec = parseTimestampToSec(leadMatch[1]!);
      if (startSec !== null) {
        const title = leadMatch[2]?.trim() || `Chapter ${entries.length + 1}`;
        entries.push({ title, startSec });
        continue;
      }
    }

    // Trailing timestamp: `Title - 00:12:34` (anchored suffix scan avoids O(N^2) backtracking)
    const trailTsMatch = line.match(/\[?(\d+:\d{1,2}(?::\d{1,2})?(?:\.\d+)?)\]?$/);
    if (trailTsMatch && trailTsMatch.index !== undefined) {
      const beforeTs = line.slice(0, trailTsMatch.index);
      const sepMatch = beforeTs.match(/(?:\s*[-–—|]\s*|\s+)$/);
      if (sepMatch && sepMatch.index !== undefined) {
        const startSec = parseTimestampToSec(trailTsMatch[1]!);
        if (startSec !== null) {
          const title = beforeTs.slice(0, sepMatch.index).trim() || `Chapter ${entries.length + 1}`;
          entries.push({ title, startSec });
        }
      }
    }
  }

  if (entries.length === 0) return [];
  entries.sort((a, b) => a.startSec - b.startSec);

  const clampedTotal =
    Number.isFinite(totalDurationSec) && totalDurationSec > 0 ? totalDurationSec : 0;
  const filteredEntries =
    clampedTotal > 0
      ? entries.filter((ch, idx) => idx === 0 || ch.startSec < clampedTotal)
      : entries;

  return filteredEntries.map((ch, idx) => {
    const startSec = Math.min(clampedTotal > 0 ? clampedTotal : ch.startSec, ch.startSec);
    const nextStart =
      idx + 1 < filteredEntries.length
        ? Math.min(
            clampedTotal > 0 ? clampedTotal : filteredEntries[idx + 1]!.startSec,
            filteredEntries[idx + 1]!.startSec
          )
        : Math.max(startSec, clampedTotal);
    return {
      title: ch.title,
      startSec: roundMs(startSec),
      endSec: roundMs(Math.max(startSec, nextStart)),
    };
  });
}

export function formatChaptersAsText(chapters: SidecarChapterEntry[]): string {
  return chapters.map((ch) => `${formatSecToTimestamp(ch.startSec)} ${ch.title}`).join('\n');
}

function escapeCueQuotes(value: string): string {
  return value
    .replace(/[\r\n]+/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"');
}

function formatCueTime(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const totalFrames = Math.round(safe * 75);
  const frames = totalFrames % 75;
  const totalSeconds = Math.floor(totalFrames / 75);
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60);
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}:${String(frames).padStart(2, '0')}`;
}

export function formatChaptersAsCue(
  chapters: SidecarChapterEntry[],
  audioFilename: string,
  bookTitle?: string
): string {
  const ext = audioFilename.toLowerCase().endsWith('.mp3') ? 'MP3' : 'WAVE';
  const lines: string[] = [];
  if (bookTitle?.trim()) {
    lines.push(`TITLE "${escapeCueQuotes(bookTitle.trim())}"`);
  }
  lines.push(`FILE "${escapeCueQuotes(audioFilename)}" ${ext}`);
  chapters.forEach((ch, idx) => {
    const num = String(idx + 1).padStart(2, '0');
    lines.push(`  TRACK ${num} AUDIO`);
    lines.push(`    TITLE "${escapeCueQuotes(ch.title)}"`);
    lines.push(`    INDEX 01 ${formatCueTime(ch.startSec)}`);
  });
  return `${lines.join('\n')}\n`;
}

export function escapeFfmetadataValue(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/=/g, '\\=')
    .replace(/;/g, '\\;')
    .replace(/#/g, '\\#')
    .replace(/\r?\n/g, ' ');
}

/**
 * Generates an FFmpeg `FFMETADATA1` chapter metadata file string.
 */
export function generateFfmetadataChapters(
  chapters: Array<{ title: string; startSec: number; endSec: number }>
): string {
  const lines: string[] = [';FFMETADATA1'];
  for (const ch of chapters) {
    const startMs = Math.max(0, Math.round(ch.startSec * 1000));
    const endMs = Math.max(startMs, Math.round(ch.endSec * 1000));
    lines.push('[CHAPTER]');
    lines.push('TIMEBASE=1/1000');
    lines.push(`START=${startMs}`);
    lines.push(`END=${endMs}`);
    lines.push(`title=${escapeFfmetadataValue(ch.title)}`);
  }
  return `${lines.join('\n')}\n`;
}

/**
 * Parses `ffmpeg -af silencedetect` stderr output into silence intervals.
 */
export function parseSilenceDetectStderr(
  stderr: string
): Array<{ startSec: number; endSec: number; durationSec: number }> {
  const intervals: Array<{ startSec: number; endSec: number; durationSec: number }> = [];
  let pendingStart: number | null = null;

  for (const line of stderr.split(/\r?\n/)) {
    const startMatch = line.match(/silence_start:\s*([0-9.eE+-]+)/);
    if (startMatch) {
      const val = Number.parseFloat(startMatch[1]!);
      if (Number.isFinite(val) && val >= 0) {
        pendingStart = val;
      }
      continue;
    }

    const endMatch = line.match(
      /silence_end:\s*([0-9.eE+-]+)\s*\|\s*silence_duration:\s*([0-9.eE+-]+)/
    );
    if (endMatch) {
      const endSec = Number.parseFloat(endMatch[1]!);
      const durationSec = Number.parseFloat(endMatch[2]!);
      if (Number.isFinite(endSec) && Number.isFinite(durationSec)) {
        const startSec = pendingStart !== null ? pendingStart : Math.max(0, endSec - durationSec);
        intervals.push({ startSec, endSec, durationSec });
      }
      pendingStart = null;
    }
  }

  return intervals;
}

/**
 * Extracts the latest `time=HH:MM:SS.xx` timestamp (in seconds) from an FFmpeg stderr chunk.
 */
export function parseFfmpegTimeSec(chunk: string): number | null {
  const matches = chunk.matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g);
  let latest: number | null = null;
  for (const m of matches) {
    const h = Number.parseInt(m[1]!, 10);
    const min = Number.parseInt(m[2]!, 10);
    const sec = Number.parseFloat(m[3]!);
    if (Number.isFinite(h) && Number.isFinite(min) && Number.isFinite(sec)) {
      latest = h * 3600 + min * 60 + sec;
    }
  }
  return latest;
}

/**
 * Runs FFmpeg `silencedetect` across a book's tracks and proposes chapter boundaries.
 */
export async function detectSilenceChapters(
  tracks: Array<{ absPath: string; durationSec: number }>,
  options: SilenceDetectOptions = {},
  signal?: AbortSignal
): Promise<SilenceDetectResult> {
  const noiseDb = Math.max(-80, Math.min(-5, options.noiseDb ?? -35));
  const minSilenceSec = Math.max(0.2, Math.min(30, options.minSilenceSec ?? 2.0));
  const minChapterSec = Math.max(1, Math.min(7200, options.minChapterSec ?? 120));
  const timeoutMs = options.timeoutMs ?? 900_000;
  const onProgress = options.onProgress;

  const totalBookDurationSec = tracks.reduce(
    (sum, t) => sum + (Number.isFinite(t.durationSec) && t.durationSec > 0 ? t.durationSec : 0),
    0
  );

  const allSplitPoints: number[] = [];
  let silenceCount = 0;
  let bookOffset = 0;
  let lastProgressAt = 0;

  const emitProgress = (
    trackIndex: number,
    trackName: string,
    trackProcessedSec: number,
    liveSilenceCount: number,
    force = false
  ) => {
    if (!onProgress) return;
    const now = Date.now();
    if (!force && now - lastProgressAt < 250) return;
    lastProgressAt = now;
    const processedSec = Math.min(
      totalBookDurationSec || Infinity,
      bookOffset + Math.max(0, trackProcessedSec)
    );
    const percent =
      totalBookDurationSec > 0
        ? Math.min(99, Math.max(0, Math.round((processedSec / totalBookDurationSec) * 100)))
        : Math.min(99, Math.round((trackIndex / Math.max(1, tracks.length)) * 100));
    onProgress({
      percent,
      trackIndex,
      trackCount: tracks.length,
      trackName,
      processedSec,
      totalDurationSec: totalBookDurationSec,
      silenceCount: liveSilenceCount,
    });
  };

  for (let trackIndex = 0; trackIndex < tracks.length; trackIndex++) {
    const track = tracks[trackIndex]!;
    if (signal?.aborted) {
      throw new Error('Silence detection cancelled');
    }

    const trackName = basename(track.absPath);
    emitProgress(trackIndex, trackName, 0, silenceCount, true);

    const proc = Bun.spawn(
      [
        'ffmpeg',
        '-nostdin',
        '-hide_banner',
        '-i',
        track.absPath,
        '-vn',
        '-af',
        `silencedetect=noise=${noiseDb}dB:d=${minSilenceSec}`,
        '-f',
        'null',
        '-',
      ],
      {
        stdout: 'ignore',
        stderr: 'pipe',
      }
    );

    let timedOut = false;
    let killEscalationTimer: ReturnType<typeof setTimeout> | null = null;
    const terminateProcess = () => {
      try {
        proc.kill('SIGTERM');
      } catch {
        // ignore
      }
      if (!killEscalationTimer) {
        killEscalationTimer = setTimeout(() => {
          try {
            proc.kill('SIGKILL');
          } catch {
            // ignore
          }
        }, 2000);
        killEscalationTimer.unref?.();
      }
    };
    const onAbort = () => {
      terminateProcess();
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    const timer = setTimeout(() => {
      timedOut = true;
      terminateProcess();
    }, timeoutMs);

    try {
      // Parse silencedetect output incrementally line-by-line to keep memory O(1)
      // even for very long or noisy audio files.
      const MAX_LINE_BUFFER_CHARS = 64 * 1024;
      const intervals: Array<{ startSec: number; endSec: number; durationSec: number }> = [];
      let pendingStart: number | null = null;
      let lineBuf = '';
      const decoder = new TextDecoder();
      const reader = proc.stderr.getReader();
      let trackLiveSilences = 0;
      let lastTrackTimeSec = 0;

      const processLine = (line: string): boolean => {
        let sawEvent = false;
        const startMatch = line.match(/silence_start:\s*(-?\d+(?:\.\d+)?)/);
        if (startMatch) {
          const val = Number.parseFloat(startMatch[1]!);
          if (Number.isFinite(val)) {
            pendingStart = Math.max(0, val);
          }
        }
        const endMatch = line.match(
          /silence_end:\s*(-?\d+(?:\.\d+)?)(?:\s*\|\s*silence_duration:\s*(-?\d+(?:\.\d+)?))?/
        );
        if (endMatch) {
          const endVal = Number.parseFloat(endMatch[1]!);
          const durVal = endMatch[2] ? Number.parseFloat(endMatch[2]) : Number.NaN;
          if (Number.isFinite(endVal)) {
            const startVal =
              pendingStart !== null
                ? pendingStart
                : Number.isFinite(durVal)
                  ? Math.max(0, endVal - durVal)
                  : Math.max(0, endVal);
            const duration = Number.isFinite(durVal) ? durVal : Math.max(0, endVal - startVal);
            intervals.push({
              startSec: roundMs(startVal),
              endSec: roundMs(endVal),
              durationSec: roundMs(duration),
            });
            pendingStart = null;
            trackLiveSilences++;
            sawEvent = true;
          }
        }
        const timeSec = parseFfmpegTimeSec(line);
        if (timeSec !== null) {
          lastTrackTimeSec = timeSec;
          sawEvent = true;
        }
        return sawEvent;
      };

      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          lineBuf += decoder.decode(value, { stream: true });
          const parts = lineBuf.split(/\r\n|\n|\r/);
          lineBuf = parts.pop() ?? '';
          if (lineBuf.length > MAX_LINE_BUFFER_CHARS) {
            lineBuf = lineBuf.slice(-MAX_LINE_BUFFER_CHARS);
          }
          let sawAny = false;
          for (const line of parts) {
            if (processLine(line)) sawAny = true;
          }
          if (sawAny) {
            emitProgress(trackIndex, trackName, lastTrackTimeSec, silenceCount + trackLiveSilences);
          }
        }
        lineBuf += decoder.decode();
        if (lineBuf.trim()) {
          processLine(lineBuf);
        }
      } finally {
        reader.releaseLock();
      }

      const exitCode = await proc.exited;
      if (signal?.aborted) {
        throw new Error('Silence detection cancelled');
      }
      if (timedOut) {
        throw new Error(`ffmpeg silencedetect timed out after ${Math.round(timeoutMs / 1000)}s`);
      }
      if (exitCode !== 0) {
        throw new Error(`ffmpeg silencedetect exited with code ${exitCode}`);
      }

      silenceCount += intervals.length;
      for (const iv of intervals) {
        const midpoint = bookOffset + (iv.startSec + iv.endSec) / 2;
        allSplitPoints.push(roundMs(midpoint));
      }
      emitProgress(trackIndex, trackName, Math.max(0, track.durationSec), silenceCount, true);
    } finally {
      clearTimeout(timer);
      if (killEscalationTimer) clearTimeout(killEscalationTimer);
      signal?.removeEventListener('abort', onAbort);
    }

    bookOffset += Math.max(0, track.durationSec);
  }

  const totalDuration = roundMs(bookOffset);
  if (totalDuration <= 0) {
    return { chapters: [], silenceCount, durationSec: 0 };
  }

  // Build chapter start timestamps starting at 0, enforcing minChapterSec
  const starts: number[] = [0];
  let lastStart = 0;
  for (const pt of allSplitPoints) {
    if (pt - lastStart >= minChapterSec && totalDuration - pt >= minChapterSec) {
      starts.push(pt);
      lastStart = pt;
    }
  }

  const chapters: SidecarChapterEntry[] = starts.map((startSec, idx) => {
    const endSec = idx + 1 < starts.length ? starts[idx + 1]! : totalDuration;
    return {
      title: `Chapter ${idx + 1}`,
      startSec: roundMs(startSec),
      endSec: roundMs(Math.max(startSec, endSec)),
    };
  });

  return { chapters, silenceCount, durationSec: totalDuration };
}
