import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
} from 'node:fs';
import { extname, join } from 'node:path';
import type { Track } from '../../db/schema';

const IOS_USER_AGENT_RE =
  /\b(iPhone|iPad|iPod|CFNetwork|Darwin|Plappa|ShelfPlayer|Prologue|SoundLeaf|AudioBooth)\b/i;
const IOS_ABS_UA_RE = /Audiobookshelf.*iOS|iOS.*Audiobookshelf/i;
const NON_IOS_UA_RE = /\b(Android|Windows NT|X11|CrOS)\b/i;

const IOS_OS_RE = /\b(ios|ipados|watchos|tvos|macos|apple)\b/i;
const IOS_CLIENT_RE = /\b(ios|plappa|shelfplayer|prologue|soundleaf|audiobooth|still)\b/i;

const DEFAULT_MAX_CACHE_BYTES = 2 * 1024 * 1024 * 1024; // 2 GiB
const REMUX_TIMEOUT_MS = 120_000;

const inFlightRemuxes = new Map<string, Promise<string>>();

export function isIosAbsClient(
  userAgent?: string | null,
  deviceInfo?: Record<string, unknown> | null
): boolean {
  if (deviceInfo && typeof deviceInfo === 'object') {
    const osName = typeof deviceInfo.osName === 'string' ? deviceInfo.osName : '';
    const manufacturer = typeof deviceInfo.manufacturer === 'string' ? deviceInfo.manufacturer : '';
    const clientName = typeof deviceInfo.clientName === 'string' ? deviceInfo.clientName : '';

    if (osName && /android|windows|linux/i.test(osName)) {
      return false;
    }
    if (IOS_OS_RE.test(osName) || /apple/i.test(manufacturer) || IOS_CLIENT_RE.test(clientName)) {
      return true;
    }
  }

  const ua = userAgent ?? '';
  if (!ua) return false;
  if (NON_IOS_UA_RE.test(ua)) return false;
  return IOS_USER_AGENT_RE.test(ua) || IOS_ABS_UA_RE.test(ua);
}

export function isOggOpusTrack(track: Pick<Track, 'filename' | 'mimeType' | 'codec'>): boolean {
  const ext = extname(track.filename).toLowerCase();
  if (ext === '.m4b' || ext === '.m4a' || ext === '.mp4') {
    return false;
  }
  if (ext === '.opus' || ext === '.ogg') {
    return true;
  }
  const mime = (track.mimeType ?? '').toLowerCase();
  if (mime === 'audio/opus' || mime === 'audio/ogg' || mime === 'application/ogg') {
    return true;
  }
  const codec = (track.codec ?? '').toLowerCase();
  return codec === 'opus';
}

export function toRemuxedM4bFilename(filename: string): string {
  const ext = extname(filename).toLowerCase();
  if (ext === '.opus' || ext === '.ogg') {
    return `${filename.slice(0, -ext.length)}.m4b`;
  }
  return filename.endsWith('.m4b') ? filename : `${filename}.m4b`;
}

function sanitizeFingerprint(fingerprint: string): string {
  const cleaned = fingerprint.replace(/[^a-zA-Z0-9_-]/g, '_');
  return cleaned.length > 0 ? cleaned.slice(0, 128) : 'track';
}

function runFfmpegRemux(inputPath: string, outputPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const args = [
      '-y',
      '-v',
      'error',
      '-i',
      inputPath,
      '-map',
      '0:a:0',
      '-c:a',
      'copy',
      '-movflags',
      '+faststart',
      '-f',
      'mp4',
      outputPath,
    ];

    const proc = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      reject(new Error(`ffmpeg remux timed out after ${REMUX_TIMEOUT_MS}ms`));
    }, REMUX_TIMEOUT_MS);

    proc.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < 4096) {
        stderr += chunk.toString('utf8');
      }
    });

    proc.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });

    proc.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve();
      } else {
        reject(
          new Error(`ffmpeg remux failed (exit ${code}): ${stderr.trim() || 'unknown error'}`)
        );
      }
    });
  });
}

function pruneRemuxCache(cacheDir: string, maxBytes: number): void {
  try {
    const entries = readdirSync(cacheDir)
      .filter((name) => name.endsWith('.m4b') && !name.includes('.tmp.'))
      .map((name) => {
        const fullPath = join(cacheDir, name);
        const st = statSync(fullPath);
        return { fullPath, size: st.size, mtimeMs: st.mtimeMs };
      });

    let totalBytes = entries.reduce((sum, e) => sum + e.size, 0);
    if (totalBytes <= maxBytes) return;

    entries.sort((a, b) => a.mtimeMs - b.mtimeMs);
    for (const entry of entries) {
      if (totalBytes <= maxBytes) break;
      try {
        rmSync(entry.fullPath, { force: true });
        totalBytes -= entry.size;
      } catch {
        // Ignore concurrent removal
      }
    }
  } catch {
    // Non-fatal cache pruning error
  }
}

export async function ensureIosOpusM4b(opts: {
  inputPath: string;
  fingerprint: string;
  dataDir: string;
  maxCacheBytes?: number;
}): Promise<string> {
  const cacheDir = join(opts.dataDir, 'cache', 'abs-ios-remux');
  mkdirSync(cacheDir, { recursive: true });

  const cacheKey = sanitizeFingerprint(opts.fingerprint);
  const finalPath = join(cacheDir, `${cacheKey}.m4b`);

  if (existsSync(finalPath)) {
    try {
      const now = new Date();
      utimesSync(finalPath, now, now);
    } catch {
      // Non-fatal mtime touch
    }
    return finalPath;
  }

  const existing = inFlightRemuxes.get(finalPath);
  if (existing) {
    return existing;
  }

  const job = (async () => {
    const tmpPath = join(cacheDir, `${cacheKey}.tmp.${randomUUID()}.m4b`);
    try {
      await runFfmpegRemux(opts.inputPath, tmpPath);
      renameSync(tmpPath, finalPath);
      pruneRemuxCache(cacheDir, opts.maxCacheBytes ?? DEFAULT_MAX_CACHE_BYTES);
      return finalPath;
    } catch (err) {
      try {
        rmSync(tmpPath, { force: true });
      } catch {
        // ignore cleanup error
      }
      throw err;
    } finally {
      inFlightRemuxes.delete(finalPath);
    }
  })();

  inFlightRemuxes.set(finalPath, job);
  return job;
}
