import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { FFMPEG_FILE_PROTOCOL_ARGS } from '../ffmpeg-safety';
import { MEDIA_PRIORITY_BACKGROUND, mediaSubprocessLimiter } from '../media-concurrency';
import { FFMPEG_SINGLE_THREAD_ARGS } from '../spawn-utils';
import { formatSampleSizeKb } from './http';
import type { AudioIdentifySample, ExtractAudioSamplesOptions } from './types';

const FFMPEG_TIMEOUT_MS = 25_000;

function runFfmpegSlice(
  args: string[],
  signal?: AbortSignal,
  timeoutMs = FFMPEG_TIMEOUT_MS,
  onOutTimeSec?: (sec: number) => void
): Promise<void> {
  return mediaSubprocessLimiter.run(
    () =>
      new Promise((resolve, reject) => {
        if (signal?.aborted) {
          reject(new Error('Audio extraction cancelled'));
          return;
        }

        const ffmpegArgs = [
          ...FFMPEG_FILE_PROTOCOL_ARGS,
          ...(onOutTimeSec ? ['-progress', 'pipe:1', '-nostats', ...args] : args),
        ];
        const child = spawn('ffmpeg', ffmpegArgs, {
          stdio: ['ignore', onOutTimeSec ? 'pipe' : 'ignore', 'pipe'],
        });

        if (onOutTimeSec && child.stdout) {
          let stdoutBuf = '';
          child.stdout.on('data', (chunk: Buffer) => {
            stdoutBuf += chunk.toString('utf8');
            const lines = stdoutBuf.split('\n');
            stdoutBuf = lines.pop() ?? '';
            for (const rawLine of lines) {
              const line = rawLine.trim();
              if (line.startsWith('out_time_us=')) {
                const us = Number.parseInt(line.slice('out_time_us='.length), 10);
                if (Number.isFinite(us) && us >= 0) {
                  onOutTimeSec(us / 1_000_000);
                }
              } else if (line.startsWith('out_time_ms=')) {
                const us = Number.parseInt(line.slice('out_time_ms='.length), 10);
                if (Number.isFinite(us) && us >= 0) {
                  onOutTimeSec(us / 1_000_000);
                }
              }
            }
          });
        }

        let stderr = '';
        child.stderr?.on('data', (chunk: Buffer) => {
          if (stderr.length < 2048) {
            stderr += chunk.toString('utf8');
          }
        });

        let settled = false;
        const finish = (err?: Error) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          signal?.removeEventListener('abort', onAbort);
          if (err) reject(err);
          else resolve();
        };

        const onAbort = () => {
          try {
            child.kill('SIGKILL');
          } catch {
            // ignore
          }
          finish(new Error('Audio extraction cancelled'));
        };
        signal?.addEventListener('abort', onAbort, { once: true });

        const timer = setTimeout(() => {
          try {
            child.kill('SIGKILL');
          } catch {
            // ignore
          }
          finish(new Error('ffmpeg timed out while extracting audio sample'));
        }, timeoutMs);

        child.on('error', (err) => {
          finish(new Error(`ffmpeg failed to start: ${err.message}`));
        });
        child.on('close', (code) => {
          if (code === 0) {
            finish();
          } else {
            finish(new Error(`ffmpeg exited with code ${code}: ${stderr.trim().slice(-300)}`));
          }
        });
      }),
    signal,
    MEDIA_PRIORITY_BACKGROUND
  );
}

/**
 * Extracts lightweight 16kHz mono MP3 intro (and optionally outro) clips from an
 * audiobook's first and last audio tracks. Always cleans up temporary files.
 */
export async function extractAudioIntroOutroSamples(
  trackPaths: string[],
  opts: ExtractAudioSamplesOptions
): Promise<AudioIdentifySample[]> {
  const validPaths = trackPaths.filter((p) => typeof p === 'string' && p.trim().length > 0);
  if (validPaths.length === 0) {
    throw new Error('No audio tracks available for intro identification');
  }

  const firstTrack = validPaths[0]!;
  const lastTrack = validPaths[validPaths.length - 1]!;
  const introSec = Math.max(15, Math.min(180, Math.round(opts.introSeconds || 60)));
  const outroSec = Math.max(0, Math.min(120, Math.round(opts.outroSeconds || 0)));

  const totalDur = opts.totalDurationSec ?? null;
  const includeOutro =
    outroSec >= 10 && (totalDur === null || totalDur <= 0 || totalDur >= introSec + outroSec + 30);

  const tmpDir = mkdtempSync(join(tmpdir(), 'audiobook-identify-'));
  try {
    const samples: AudioIdentifySample[] = [];
    const introOut = join(tmpDir, 'intro.mp3');
    const firstFileName = basename(firstTrack);
    const introStartPct = 8;
    const introEndPct = includeOutro ? 30 : 48;

    opts.onProgress?.({
      percent: introStartPct,
      stage: `Extracting intro clip (${introSec}s)…`,
      currentFile: firstFileName,
    });

    await runFfmpegSlice(
      [
        '-y',
        '-loglevel',
        'error',
        ...FFMPEG_SINGLE_THREAD_ARGS,
        '-ss',
        '0',
        '-t',
        String(introSec),
        '-i',
        firstTrack,
        '-vn',
        '-ac',
        '1',
        '-ar',
        '16000',
        '-b:a',
        '32k',
        introOut,
      ],
      opts.signal,
      opts.timeoutMs,
      opts.onProgress
        ? (outSec) => {
            const frac = Math.max(0, Math.min(1, outSec / Math.max(1, introSec)));
            const pct = Math.round(introStartPct + frac * (introEndPct - introStartPct));
            opts.onProgress?.({
              percent: pct,
              stage: `Extracting intro clip (${Math.min(introSec, Math.round(outSec))}s / ${introSec}s)…`,
              currentFile: firstFileName,
            });
          }
        : undefined
    );
    if (statSync(introOut).size > 0) {
      const introBytes = new Uint8Array(readFileSync(introOut));
      samples.push({
        role: 'intro',
        mimeType: 'audio/mpeg',
        bytes: introBytes,
        durationSec: introSec,
      });
      opts.onProgress?.({
        percent: introEndPct,
        stage: `Extracted intro clip (${formatSampleSizeKb(introBytes.byteLength)})`,
        currentFile: firstFileName,
        transferredBytes: introBytes.byteLength,
      });
    }

    if (includeOutro) {
      const outroOut = join(tmpDir, 'outro.mp3');
      const lastFileName = basename(lastTrack);
      const outroStartPct = 32;
      const outroEndPct = 48;
      opts.onProgress?.({
        percent: outroStartPct,
        stage: `Extracting outro clip (${outroSec}s)…`,
        currentFile: lastFileName,
      });
      try {
        await runFfmpegSlice(
          [
            '-y',
            '-loglevel',
            'error',
            ...FFMPEG_SINGLE_THREAD_ARGS,
            '-sseof',
            `-${outroSec}`,
            '-i',
            lastTrack,
            '-vn',
            '-ac',
            '1',
            '-ar',
            '16000',
            '-b:a',
            '32k',
            outroOut,
          ],
          opts.signal,
          opts.timeoutMs,
          opts.onProgress
            ? (outSec) => {
                const frac = Math.max(0, Math.min(1, outSec / Math.max(1, outroSec)));
                const pct = Math.round(outroStartPct + frac * (outroEndPct - outroStartPct));
                opts.onProgress?.({
                  percent: pct,
                  stage: `Extracting outro clip (${Math.min(outroSec, Math.round(outSec))}s / ${outroSec}s)…`,
                  currentFile: lastFileName,
                });
              }
            : undefined
        );
        if (statSync(outroOut).size > 0) {
          const outroBytes = new Uint8Array(readFileSync(outroOut));
          samples.push({
            role: 'outro',
            mimeType: 'audio/mpeg',
            bytes: outroBytes,
            durationSec: outroSec,
          });
          const totalSampleBytes = samples.reduce((sum, s) => sum + s.bytes.byteLength, 0);
          opts.onProgress?.({
            percent: outroEndPct,
            stage: `Extracted ${samples.length} audio clips (${formatSampleSizeKb(totalSampleBytes)})`,
            currentFile: lastFileName,
            transferredBytes: totalSampleBytes,
            totalBytes: totalSampleBytes,
          });
        }
      } catch (err) {
        if (opts.signal?.aborted) {
          throw err;
        }
        // Non-fatal: some containers fail on -sseof; intro alone is still useful
      }
    }

    if (samples.length === 0) {
      throw new Error('Failed to extract any audio samples from track');
    }

    return samples;
  } finally {
    try {
      rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore temp cleanup failure
    }
  }
}
