import { spawn } from 'node:child_process';
import { extname } from 'node:path';
import { escapeFfmetadataValue } from '../../lib/chapters';
import { assertSafeConcatPath } from '../../lib/ffmpeg-safety';
import { createAbortError } from '../../lib/ffprobe';
import { MEDIA_PRIORITY_BACKGROUND, mediaSubprocessLimiter } from '../../lib/media-concurrency';
import type {
  ChapterInput,
  ConvertBitratePreset,
  ConvertTargetFormat,
  FfmpegProgressSample,
} from './types';

/**
 * Generates an FFmpeg `;FFMETADATA1` document containing book metadata and chapters.
 */
export function buildFfmetadata(
  meta: { title?: string | null; author?: string | null; album?: string | null },
  chapterList: ChapterInput[]
): string {
  const lines: string[] = [';FFMETADATA1'];
  if (meta.title) lines.push(`title=${escapeFfmetadataValue(meta.title)}`);
  if (meta.author) lines.push(`artist=${escapeFfmetadataValue(meta.author)}`);
  if (meta.album) lines.push(`album=${escapeFfmetadataValue(meta.album)}`);

  const ordered = chapterList
    .slice()
    .sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);
  for (const ch of ordered) {
    const startMs = Math.max(0, Math.round(ch.startSec * 1000));
    const endMs = Math.max(startMs + 1, Math.round(ch.endSec * 1000));
    lines.push('');
    lines.push('[CHAPTER]');
    lines.push('TIMEBASE=1/1000');
    lines.push(`START=${startMs}`);
    lines.push(`END=${endMs}`);
    lines.push(`title=${escapeFfmetadataValue(ch.title || 'Chapter')}`);
  }
  lines.push('');
  return lines.join('\n');
}

/**
 * Generates an FFmpeg concat demuxer file list.
 */
export function buildConcatList(absPaths: string[], allowedRoots?: readonly string[]): string {
  return `${absPaths
    .map((p) => {
      const safe = assertSafeConcatPath(p, allowedRoots);
      return `file '${safe.replace(/'/g, "'\\''")}'`;
    })
    .join('\n')}\n`;
}

/**
 * Stateful parser for FFmpeg `-progress pipe:1` key=value blocks.
 * Accumulates `out_time_us`, `total_size`, and `speed` and returns a structured
 * sample whenever a `progress=continue` or `progress=end` terminator line arrives.
 */
export function createFfmpegProgressParser(totalDurationSec: number): {
  pushLine: (line: string) => FfmpegProgressSample | null;
} {
  let outTimeSec: number | null = null;
  let speedX: number | null = null;
  let totalSizeBytes: number | null = null;

  return {
    pushLine(line: string): FfmpegProgressSample | null {
      const trimmed = line.trim();
      if (!trimmed) return null;

      if (trimmed.startsWith('out_time_us=')) {
        const us = Number(trimmed.slice('out_time_us='.length));
        if (Number.isFinite(us) && us >= 0) {
          outTimeSec = us / 1_000_000;
        }
        return null;
      }

      if (trimmed.startsWith('out_time_ms=')) {
        const us = Number(trimmed.slice('out_time_ms='.length));
        if (Number.isFinite(us) && us >= 0) {
          outTimeSec = us / 1_000_000;
        }
        return null;
      }

      if (trimmed.startsWith('total_size=')) {
        const raw = trimmed.slice('total_size='.length).trim();
        const bytes = Number(raw);
        if (raw !== 'N/A' && Number.isFinite(bytes) && bytes >= 0) {
          totalSizeBytes = Math.round(bytes);
        }
        return null;
      }

      if (trimmed.startsWith('speed=')) {
        const raw = trimmed.slice('speed='.length).trim();
        if (raw !== 'N/A') {
          const parsed = Number(raw.replace(/x$/i, '').trim());
          if (Number.isFinite(parsed) && parsed > 0) {
            speedX = Math.round(parsed * 10) / 10;
          }
        }
        return null;
      }

      if (trimmed.startsWith('progress=')) {
        const state = trimmed.slice('progress='.length).trim();
        const isEnd = state === 'end';
        const sec = outTimeSec ?? 0;
        const fraction =
          totalDurationSec > 0 ? Math.min(0.99, Math.max(0, sec / totalDurationSec)) : 0;
        return {
          fraction,
          outTimeSec: sec,
          speedX,
          totalSizeBytes,
          isEnd,
        };
      }

      return null;
    },
  };
}

export function canStreamCopyToM4b(
  sourceTracks: Array<{ codec?: string | null; filename: string }>
): boolean {
  if (sourceTracks.length === 0) return false;
  return sourceTracks.every((t) => {
    const codec = (t.codec ?? '').toLowerCase();
    const ext = extname(t.filename).toLowerCase();
    return (
      codec === 'aac' || (codec === '' && (ext === '.m4b' || ext === '.m4a' || ext === '.mp4'))
    );
  });
}

export function canStreamCopyToOpusM4b(
  sourceTracks: Array<{ codec?: string | null; filename: string }>
): boolean {
  if (sourceTracks.length === 0) return false;
  return sourceTracks.every((t) => {
    const codec = (t.codec ?? '').toLowerCase();
    const ext = extname(t.filename).toLowerCase();
    return codec === 'opus' || (codec === '' && ext === '.opus');
  });
}

export function buildAudioCodecArgs(opts: {
  format: ConvertTargetFormat;
  bitrate: ConvertBitratePreset;
  mono?: boolean;
  allowStreamCopy?: boolean;
  omitFaststart?: boolean;
}): string[] {
  const containerArgs = opts.omitFaststart
    ? ['-f', 'mp4']
    : ['-movflags', '+faststart', '-f', 'mp4'];
  if (opts.format === 'm4b') {
    if (opts.bitrate === 'auto' && opts.allowStreamCopy) {
      return ['-c:a', 'copy', ...containerArgs];
    }
    const targetBitrate = opts.bitrate === 'auto' ? '64k' : opts.bitrate;
    return ['-c:a', 'aac', '-b:a', targetBitrate, ...containerArgs];
  }

  // Opus in .m4b (MP4 container)
  if (opts.bitrate === 'auto' && !opts.mono && opts.allowStreamCopy) {
    return ['-c:a', 'copy', ...containerArgs];
  }
  const targetBitrate = opts.bitrate === 'auto' ? '48k' : opts.bitrate;
  const args = [
    '-c:a',
    'libopus',
    '-b:a',
    targetBitrate,
    '-vbr',
    'on',
    '-compression_level',
    '6',
    '-application',
    'audio',
  ];
  if (opts.mono) {
    // Use gain-normalized pan (0.5*L + 0.5*R on stereo, 1.0*c0 on mono) instead of `-ac 1`,
    // which otherwise boosts correlated dual-mono speech by +3 dB and can clip peaks.
    args.push('-af', 'pan=mono|c0<c0+c1', '-ac', '1');
  }
  args.push(...containerArgs);
  return args;
}

const DEFAULT_FFMPEG_CONVERT_TIMEOUT_MS = 4 * 60 * 60 * 1000; // 4 hours
const FFMPEG_KILL_ESCALATION_MS = 3_000;

export async function runFfmpeg(
  args: string[],
  options: {
    totalDurationSec?: number;
    signal?: AbortSignal;
    timeoutMs?: number;
    priority?: number;
    onFraction?: (fraction: number) => void;
    onProgress?: (sample: FfmpegProgressSample) => void;
  } = {}
): Promise<void> {
  if (options.signal?.aborted) {
    throw createAbortError('Conversion cancelled');
  }

  return mediaSubprocessLimiter.run(
    () =>
      new Promise<void>((resolvePromise, rejectPromise) => {
        if (options.signal?.aborted) {
          rejectPromise(createAbortError('Conversion cancelled'));
          return;
        }
        const child = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
        let stderr = '';
        let stdoutBuf = '';
        let lastEmitMs = 0;
        let settled = false;
        let aborted = false;
        let timedOut = false;
        let escalationTimer: ReturnType<typeof setTimeout> | null = null;
        let hardSettleTimer: ReturnType<typeof setTimeout> | null = null;
        const parser = createFfmpegProgressParser(options.totalDurationSec ?? 0);

        const cleanup = () => {
          options.signal?.removeEventListener('abort', onAbort);
          if (timeoutTimer) clearTimeout(timeoutTimer);
          if (escalationTimer) {
            clearTimeout(escalationTimer);
            escalationTimer = null;
          }
          if (hardSettleTimer) {
            clearTimeout(hardSettleTimer);
            hardSettleTimer = null;
          }
        };

        const settleResolve = () => {
          if (settled) return;
          settled = true;
          cleanup();
          resolvePromise();
        };

        const settleReject = (err: unknown) => {
          if (settled) return;
          settled = true;
          cleanup();
          rejectPromise(err);
        };

        const terminateChild = () => {
          try {
            child.kill('SIGTERM');
          } catch {
            // ignore
          }
          if (!escalationTimer) {
            escalationTimer = setTimeout(() => {
              try {
                child.kill('SIGKILL');
              } catch {
                // ignore
              }
            }, FFMPEG_KILL_ESCALATION_MS);
            escalationTimer.unref?.();
          }
          if (!hardSettleTimer) {
            hardSettleTimer = setTimeout(() => {
              settleReject(
                timedOut
                  ? new Error(`ffmpeg timed out after ${timeoutMs}ms`)
                  : createAbortError('Conversion cancelled')
              );
            }, FFMPEG_KILL_ESCALATION_MS + 2_000);
            hardSettleTimer.unref?.();
          }
        };

        const onAbort = () => {
          aborted = true;
          terminateChild();
        };

        const timeoutMs = options.timeoutMs ?? DEFAULT_FFMPEG_CONVERT_TIMEOUT_MS;
        const timeoutTimer =
          timeoutMs > 0
            ? setTimeout(() => {
                timedOut = true;
                terminateChild();
              }, timeoutMs)
            : null;
        timeoutTimer?.unref?.();

        options.signal?.addEventListener('abort', onAbort, { once: true });

        child.stdout?.on('data', (chunk: Buffer) => {
          stdoutBuf += chunk.toString('utf8');
          const lines = stdoutBuf.split('\n');
          stdoutBuf = lines.pop() ?? '';
          if (options.onProgress || (options.onFraction && options.totalDurationSec)) {
            for (const line of lines) {
              const sample = parser.pushLine(line);
              if (sample !== null) {
                const now = Date.now();
                if (sample.isEnd || now - lastEmitMs >= 150) {
                  lastEmitMs = now;
                  options.onProgress?.(sample);
                  options.onFraction?.(sample.fraction);
                }
              }
            }
          }
        });

        child.stderr?.on('data', (chunk: Buffer) => {
          if (stderr.length < 8192) {
            stderr += chunk.toString('utf8');
          }
        });

        child.on('error', (err) => {
          if (aborted) {
            settleReject(createAbortError('Conversion cancelled'));
          } else if (timedOut) {
            settleReject(new Error(`ffmpeg timed out after ${timeoutMs}ms`));
          } else {
            settleReject(err);
          }
        });

        child.on('close', (code) => {
          if (aborted || options.signal?.aborted) {
            settleReject(createAbortError('Conversion cancelled'));
            return;
          }
          if (timedOut) {
            settleReject(new Error(`ffmpeg timed out after ${timeoutMs}ms`));
            return;
          }
          if (code === 0) {
            settleResolve();
          } else {
            settleReject(
              new Error(`ffmpeg exited with code ${code}: ${stderr.trim().slice(-400)}`)
            );
          }
        });
      }),
    options.signal,
    options.priority ?? MEDIA_PRIORITY_BACKGROUND
  );
}
