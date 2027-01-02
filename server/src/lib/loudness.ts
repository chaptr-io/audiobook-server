import { existsSync, statSync } from 'node:fs';
import { FFMPEG_FILE_PIPE_PROTOCOL_ARGS, FFMPEG_FILE_PROTOCOL_ARGS } from './ffmpeg-safety';
import { createAbortError } from './ffprobe';
import { MEDIA_PRIORITY_BACKGROUND, mediaSubprocessLimiter } from './media-concurrency';
import { FFMPEG_SINGLE_THREAD_ARGS } from './spawn-utils';

export interface LoudnessMeasurement {
  integratedLufs: number;
  truePeakDb: number;
  lra: number | null;
}

export type LoudnessAnalysisResult =
  | { measurement: LoudnessMeasurement; error?: undefined }
  | { measurement: null; error: string };

export interface LoudnessTrackInput {
  path: string;
  durationSec: number;
}

export interface LoudnessProgress {
  windowIndex: number;
  totalWindows: number;
  windowFraction: number;
  overallFraction: number;
  filePath: string;
}

/**
 * Extracts the latest processed timestamp (in seconds) from an FFmpeg stderr chunk
 * produced by the `ebur128` filter (`t: 12.3`) or FFmpeg status line (`time=00:00:12.34`).
 */
export function parseFfmpegLoudnessTimeSec(chunk: string): number | null {
  let latest: number | null = null;

  const tRegex = /\bt:\s*(\d+(?:\.\d+)?)\b/g;
  for (const match of chunk.matchAll(tRegex)) {
    const val = Number.parseFloat(match[1]!);
    if (Number.isFinite(val) && val >= 0) {
      latest = val;
    }
  }

  if (latest !== null) return latest;

  const timeRegex = /\btime=(\d+):(\d{2}):(\d{2}(?:\.\d+)?)\b/g;
  for (const match of chunk.matchAll(timeRegex)) {
    const hours = Number.parseInt(match[1]!, 10);
    const minutes = Number.parseInt(match[2]!, 10);
    const seconds = Number.parseFloat(match[3]!);
    const total = hours * 3600 + minutes * 60 + seconds;
    if (Number.isFinite(total) && total >= 0) {
      latest = total;
    }
  }

  return latest;
}

const SAMPLE_WINDOW_SEC = 60;
const MAX_SAMPLE_WINDOWS = 5;
const FULL_SCAN_THRESHOLD_SEC = 600; // <= 10 minutes: analyze full file(s)
const MIN_MP3_SLICE_BYTES = 2 * 1024 * 1024; // 2 MB minimum slice for VBR headroom
const MP3_SLICE_HEADROOM_FACTOR = 1.5;

/**
 * Estimates a byte range `[startByte, endByte)` for sampling a window of an MP3
 * file without linearly scanning from byte 0. Returns `null` when the file is
 * small enough to read normally or when inputs are invalid.
 */
export function computeMp3ByteSlice(
  fileSize: number,
  trackDurationSec: number,
  startSec: number,
  durationSec: number
): { startByte: number; endByte: number } | null {
  if (
    !Number.isFinite(fileSize) ||
    !Number.isFinite(trackDurationSec) ||
    !Number.isFinite(startSec) ||
    !Number.isFinite(durationSec) ||
    fileSize <= 0 ||
    trackDurationSec <= 0 ||
    startSec <= 0 ||
    durationSec <= 0
  ) {
    return null;
  }

  const avgBytesPerSec = fileSize / trackDurationSec;
  const sliceBytes = Math.max(
    MIN_MP3_SLICE_BYTES,
    Math.ceil(avgBytesPerSec * durationSec * MP3_SLICE_HEADROOM_FACTOR)
  );
  if (sliceBytes >= fileSize) {
    return null;
  }

  const rawStart = Math.floor((startSec / trackDurationSec) * fileSize);
  const startByte = Math.max(0, Math.min(rawStart, fileSize - sliceBytes));
  const endByte = Math.min(fileSize, startByte + sliceBytes);
  return { startByte, endByte };
}

/**
 * Parses FFmpeg `ebur128=peak=true` summary block from stderr.
 *
 * Example summary:
 *   Integrated loudness:
 *     I:         -23.4 LUFS
 *     Threshold: -33.7 LUFS
 *   Loudness range:
 *     LRA:         6.2 LU
 *   True peak:
 *     Peak:       -1.2 dBFS
 */
export function parseEbur128Summary(stderr: string): LoudnessMeasurement | null {
  const summaryIdx = stderr.lastIndexOf('Summary:');
  const section = summaryIdx >= 0 ? stderr.slice(summaryIdx) : stderr;

  const integratedMatch = section.match(
    /Integrated loudness:[\s\S]*?\bI:\s*(-?\d+(?:\.\d+)?)\s*LUFS/i
  );
  if (!integratedMatch?.[1]) return null;
  const integratedLufs = Number.parseFloat(integratedMatch[1]);
  if (!Number.isFinite(integratedLufs) || integratedLufs <= -70) {
    return null;
  }

  const peakMatch = section.match(/True peak:[\s\S]*?\bPeak:\s*(-?\d+(?:\.\d+)?)\s*dBFS/i);
  const truePeakDb = peakMatch?.[1] ? Number.parseFloat(peakMatch[1]) : -1.0;

  const lraMatch = section.match(/Loudness range:[\s\S]*?\bLRA:\s*(-?\d+(?:\.\d+)?)\s*LU/i);
  const lra = lraMatch?.[1] ? Number.parseFloat(lraMatch[1]) : null;

  return {
    integratedLufs: Math.round(integratedLufs * 10) / 10,
    truePeakDb: Number.isFinite(truePeakDb) ? Math.round(truePeakDb * 10) / 10 : -1.0,
    lra: lra !== null && Number.isFinite(lra) ? Math.round(lra * 10) / 10 : null,
  };
}

/**
 * Combines multiple loudness measurements using energy-weighted mean for LUFS
 * and maximum for true peak.
 */
export function combineLoudnessMeasurements(
  samples: LoudnessMeasurement[]
): LoudnessMeasurement | null {
  if (samples.length === 0) return null;
  if (samples.length === 1) return samples[0] ?? null;

  let linearPowerSum = 0;
  let maxTruePeak = -Infinity;
  let lraSum = 0;
  let lraCount = 0;

  for (const s of samples) {
    linearPowerSum += 10 ** (s.integratedLufs / 10);
    if (s.truePeakDb > maxTruePeak) maxTruePeak = s.truePeakDb;
    if (s.lra !== null && Number.isFinite(s.lra)) {
      lraSum += s.lra;
      lraCount += 1;
    }
  }

  const avgLufs = 10 * Math.log10(linearPowerSum / samples.length);
  if (!Number.isFinite(avgLufs)) return null;

  return {
    integratedLufs: Math.round(avgLufs * 10) / 10,
    truePeakDb: Number.isFinite(maxTruePeak) ? Math.round(maxTruePeak * 10) / 10 : -1.0,
    lra: lraCount > 0 ? Math.round((lraSum / lraCount) * 10) / 10 : null,
  };
}

/**
 * Extracts a concise, user-friendly failure reason from FFmpeg stderr output.
 */
export function extractFfmpegErrorReason(stderr: string): string | null {
  if (/No such file or directory/i.test(stderr)) {
    return 'Audio file missing on disk (run a library scan)';
  }
  if (/Permission denied/i.test(stderr)) {
    return 'Permission denied reading audio file';
  }
  if (/Invalid data found|moov atom not found|Invalid argument/i.test(stderr)) {
    return 'Corrupt or unreadable audio file';
  }
  if (/does not contain any stream|matches no streams/i.test(stderr)) {
    return 'File contains no audio stream';
  }

  const lines = stderr
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(
      (line) => line.length > 0 && !line.startsWith('size=') && !line.startsWith('[Parsed_ebur128')
    );

  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!;
    if (/error|failed|invalid|cannot|could not|unable/i.test(line)) {
      return line.length > 140 ? `${line.slice(0, 137)}...` : line;
    }
  }

  const last = lines[lines.length - 1];
  if (!last) return null;
  return last.length > 140 ? `${last.slice(0, 137)}...` : last;
}

export const DEFAULT_LOUDNESS_TIMEOUT_MS = 180_000;
export const MAX_LOUDNESS_STDERR_BYTES = 512 * 1024;
const LOUDNESS_KILL_ESCALATION_MS = 3_000;

export async function spawnFfmpegEbur128(
  args: string[],
  stdinBlob?: Blob,
  signal?: AbortSignal,
  onTimeSec?: (timeSec: number) => void,
  timeoutMs = DEFAULT_LOUDNESS_TIMEOUT_MS
): Promise<LoudnessAnalysisResult> {
  if (signal?.aborted) throw createAbortError('Loudness analysis cancelled');

  return mediaSubprocessLimiter.run(
    () => runFfmpegEbur128Subprocess(args, stdinBlob, signal, onTimeSec, timeoutMs),
    signal,
    MEDIA_PRIORITY_BACKGROUND
  );
}

async function runFfmpegEbur128Subprocess(
  args: string[],
  stdinBlob?: Blob,
  signal?: AbortSignal,
  onTimeSec?: (timeSec: number) => void,
  timeoutMs = DEFAULT_LOUDNESS_TIMEOUT_MS
): Promise<LoudnessAnalysisResult> {
  if (signal?.aborted) throw createAbortError('Loudness analysis cancelled');

  const proc = Bun.spawn(args, {
    stdin: stdinBlob ?? 'ignore',
    stdout: 'ignore',
    stderr: 'pipe',
  });

  let timedOut = false;
  let escalationTimer: ReturnType<typeof setTimeout> | null = null;
  const terminate = () => {
    try {
      proc.kill('SIGTERM');
    } catch {
      // ignore
    }
    if (!escalationTimer) {
      escalationTimer = setTimeout(() => {
        try {
          proc.kill('SIGKILL');
        } catch {
          // ignore
        }
      }, LOUDNESS_KILL_ESCALATION_MS);
      escalationTimer.unref?.();
    }
  };

  const onAbort = () => terminate();
  signal?.addEventListener('abort', onAbort, { once: true });
  if (signal?.aborted) terminate();

  const timeoutTimer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          terminate();
        }, timeoutMs)
      : null;
  timeoutTimer?.unref?.();

  try {
    let stderr = '';
    if (proc.stderr) {
      const reader = proc.stderr.getReader();
      const decoder = new TextDecoder();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          const chunk = decoder.decode(value, { stream: true });
          stderr += chunk;
          // Retain a rolling tail so long ffmpeg outputs stay bounded while preserving the trailing Summary block
          if (stderr.length > MAX_LOUDNESS_STDERR_BYTES) {
            stderr = stderr.slice(stderr.length - MAX_LOUDNESS_STDERR_BYTES);
          }
          if (onTimeSec) {
            const timeSec = parseFfmpegLoudnessTimeSec(chunk);
            if (timeSec !== null) {
              onTimeSec(timeSec);
            }
          }
        }
        const finalChunk = decoder.decode();
        if (finalChunk) {
          stderr += finalChunk;
          if (stderr.length > MAX_LOUDNESS_STDERR_BYTES) {
            stderr = stderr.slice(stderr.length - MAX_LOUDNESS_STDERR_BYTES);
          }
        }
      } finally {
        reader.releaseLock();
      }
    }
    const exitCode = await proc.exited;
    if (signal?.aborted) throw createAbortError('Loudness analysis cancelled');
    if (timedOut) {
      return {
        measurement: null,
        error: `Loudness analysis timed out after ${Math.round(timeoutMs / 1000)}s`,
      };
    }
    if (exitCode !== 0 && !stderr.includes('Summary:')) {
      return {
        measurement: null,
        error: extractFfmpegErrorReason(stderr) ?? 'FFmpeg failed to analyze audio',
      };
    }
    const parsed = parseEbur128Summary(stderr);
    if (!parsed) {
      return {
        measurement: null,
        error: 'Audio sample was silent or below measurable threshold',
      };
    }
    return { measurement: parsed };
  } finally {
    if (timeoutTimer) clearTimeout(timeoutTimer);
    if (escalationTimer) clearTimeout(escalationTimer);
    signal?.removeEventListener('abort', onAbort);
  }
}

async function runFfmpegEbur128(
  filePath: string,
  startSec: number | null,
  durationSec: number | null,
  trackDurationSec?: number,
  signal?: AbortSignal,
  onTimeSec?: (timeSec: number) => void
): Promise<LoudnessAnalysisResult> {
  if (signal?.aborted) throw createAbortError('Loudness analysis cancelled');

  if (!existsSync(filePath)) {
    return {
      measurement: null,
      error: 'Audio file missing on disk (run a library scan)',
    };
  }

  // For large MP3 files, FFmpeg `-ss` scans frames linearly from byte 0 when
  // no full seek index is present. Pipe an estimated byte slice directly via
  // OS lseek/pread instead, falling back to standard `-ss` if it fails.
  if (
    filePath.toLowerCase().endsWith('.mp3') &&
    startSec !== null &&
    startSec > 0 &&
    durationSec !== null &&
    durationSec > 0 &&
    trackDurationSec !== undefined &&
    trackDurationSec > 0
  ) {
    try {
      const fileSize = statSync(filePath).size;
      const slice = computeMp3ByteSlice(fileSize, trackDurationSec, startSec, durationSec);
      if (slice) {
        const sliceArgs = [
          'ffmpeg',
          '-nostdin',
          '-hide_banner',
          ...FFMPEG_SINGLE_THREAD_ARGS,
          ...FFMPEG_FILE_PIPE_PROTOCOL_ARGS,
          '-f',
          'mp3',
          '-i',
          'pipe:0',
          '-t',
          String(Math.ceil(durationSec)),
          '-vn',
          '-af',
          'ebur128=peak=true',
          '-f',
          'null',
          '-',
        ];
        const sliceResult = await spawnFfmpegEbur128(
          sliceArgs,
          Bun.file(filePath).slice(slice.startByte, slice.endByte),
          signal,
          onTimeSec
        );
        if (sliceResult.measurement) {
          return sliceResult;
        }
      }
    } catch (err) {
      if (signal?.aborted) throw err;
      // Fall through to standard FFmpeg `-ss` seeking
    }
  }

  const args = ['ffmpeg', '-nostdin', '-hide_banner', ...FFMPEG_SINGLE_THREAD_ARGS];
  if (startSec !== null && startSec > 0) {
    args.push('-ss', String(Math.floor(startSec)));
  }
  if (durationSec !== null && durationSec > 0) {
    args.push('-t', String(Math.ceil(durationSec)));
  }
  args.push(
    ...FFMPEG_FILE_PROTOCOL_ARGS,
    '-i',
    filePath,
    '-vn',
    '-af',
    'ebur128=peak=true',
    '-f',
    'null',
    '-'
  );

  return spawnFfmpegEbur128(args, undefined, signal, onTimeSec);
}

export interface SampleWindow {
  path: string;
  startSec: number | null;
  durationSec: number | null;
  expectedDurationSec?: number;
  trackDurationSec?: number;
}

/**
 * Selects up to 5 evenly spaced 60-second windows across a book's tracks
 * (skipping the first/last 5% to avoid intro/outro music), or full tracks if <= 10 min.
 */
export function buildLoudnessSampleWindows(tracks: LoudnessTrackInput[]): SampleWindow[] {
  const validTracks = tracks.filter((t) => t.path);
  if (validTracks.length === 0) return [];

  const totalDurationSec = validTracks.reduce(
    (sum, t) => sum + (Number.isFinite(t.durationSec) && t.durationSec > 0 ? t.durationSec : 0),
    0
  );

  if (totalDurationSec <= FULL_SCAN_THRESHOLD_SEC) {
    return validTracks.map((t) => ({
      path: t.path,
      startSec: null,
      durationSec: null,
      expectedDurationSec:
        Number.isFinite(t.durationSec) && t.durationSec > 0 ? t.durationSec : undefined,
      trackDurationSec:
        Number.isFinite(t.durationSec) && t.durationSec > 0 ? t.durationSec : undefined,
    }));
  }

  const windows: SampleWindow[] = [];
  const startBound = totalDurationSec * 0.08;
  const endBound = Math.max(startBound, totalDurationSec * 0.92 - SAMPLE_WINDOW_SEC);
  const count = MAX_SAMPLE_WINDOWS;

  for (let i = 0; i < count; i++) {
    const fraction = i / (count - 1);
    const targetOffset = startBound + (endBound - startBound) * fraction;

    let acc = 0;
    for (const track of validTracks) {
      const dur =
        Number.isFinite(track.durationSec) && track.durationSec > 0 ? track.durationSec : 0;
      if (targetOffset <= acc + dur || track === validTracks[validTracks.length - 1]) {
        const localStart = Math.max(0, targetOffset - acc);
        windows.push({
          path: track.path,
          startSec: localStart,
          durationSec: SAMPLE_WINDOW_SEC,
          expectedDurationSec: SAMPLE_WINDOW_SEC,
          trackDurationSec: dur > 0 ? dur : undefined,
        });
        break;
      }
      acc += dur;
    }
  }

  return windows;
}

export async function analyzeBookLoudness(
  tracks: LoudnessTrackInput[],
  signal?: AbortSignal,
  onProgress?: (progress: LoudnessProgress) => void
): Promise<LoudnessAnalysisResult> {
  const windows = buildLoudnessSampleWindows(tracks);
  if (windows.length === 0) {
    return { measurement: null, error: 'No audio tracks available to analyze' };
  }

  const totalWindows = windows.length;
  const measurements: LoudnessMeasurement[] = [];
  let firstError: string | null = null;
  for (let i = 0; i < totalWindows; i++) {
    const w = windows[i]!;
    if (signal?.aborted) throw createAbortError('Loudness analysis cancelled');

    onProgress?.({
      windowIndex: i,
      totalWindows,
      windowFraction: 0,
      overallFraction: i / totalWindows,
      filePath: w.path,
    });

    const expectedDur = w.durationSec ?? w.expectedDurationSec ?? 0;
    const result = await runFfmpegEbur128(
      w.path,
      w.startSec,
      w.durationSec,
      w.trackDurationSec,
      signal,
      onProgress && expectedDur > 0
        ? (timeSec) => {
            const windowFraction = Math.max(0, Math.min(1, timeSec / expectedDur));
            onProgress({
              windowIndex: i,
              totalWindows,
              windowFraction,
              overallFraction: (i + windowFraction) / totalWindows,
              filePath: w.path,
            });
          }
        : undefined
    );
    if (result.measurement) {
      measurements.push(result.measurement);
    } else if (!firstError) {
      firstError = result.error;
    }

    onProgress?.({
      windowIndex: i,
      totalWindows,
      windowFraction: 1,
      overallFraction: (i + 1) / totalWindows,
      filePath: w.path,
    });
  }

  const combined = combineLoudnessMeasurements(measurements);
  if (!combined) {
    return {
      measurement: null,
      error: firstError ?? 'Could not measure loudness',
    };
  }
  return { measurement: combined };
}
