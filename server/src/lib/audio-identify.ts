import { spawn } from 'node:child_process';
import {
  createWriteStream,
  existsSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import type { AudioIdentifyProvider, AudioIdentifyResolvedConfig } from './app-settings';
import type { FetchLike } from './audible';
import { type AudioIdentifyLibraryHints, canonicalizePersonNames } from './audio-identify-hints';
import { createConcurrencyLimiter } from './concurrency';
import { MEDIA_PRIORITY_BACKGROUND, mediaSubprocessLimiter } from './media-concurrency';
import { normalizeStringList } from './metadata-utils';
import { readStreamWithLimit } from './read-body';
import { FFMPEG_SINGLE_THREAD_ARGS } from './spawn-utils';
import {
  fetchWithPinnedDns,
  isAlwaysBlockedIp,
  OutboundUrlError,
  validateOutboundUrlWithAddresses,
} from './url-safety';

export interface AudioIdentifySample {
  role: 'intro' | 'outro';
  mimeType: 'audio/mpeg';
  bytes: Uint8Array;
  durationSec?: number;
}

export class AudioIdentifyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AudioIdentifyError';
  }
}

export interface GeminiModelOption {
  id: string;
  displayName: string;
}

export interface AudioIdentifyTokenUsage {
  promptTokens: number | null;
  candidatesTokens: number | null;
  thoughtsTokens: number | null;
  totalTokens: number | null;
}

export interface AudioIdentifyResult {
  provider: AudioIdentifyProvider;
  model: string;
  title: string | null;
  subtitle: string | null;
  authors: string[];
  narrators: string[];
  series: string | null;
  seriesIndex: string | null;
  publisher: string | null;
  publishedYear: number | null;
  abridged: boolean | null;
  dramatized: boolean | null;
  transcript: string;
  elapsedMs: number;
  usage?: AudioIdentifyTokenUsage;
}

export interface AudioIdentifyProgressUpdate {
  percent: number;
  stage: string;
  currentFile?: string | null;
  transferredBytes?: number | null;
  totalBytes?: number | null;
}

export interface AudioIdentifyStats {
  clipCount: number;
  clipRoles: Array<'intro' | 'outro'>;
  totalSampleBytes: number;
  introSeconds: number;
  outroSeconds: number;
  modelDownloaded?: boolean;
}

export interface ExtractAudioSamplesOptions {
  introSeconds: number;
  outroSeconds: number;
  totalDurationSec?: number | null;
  signal?: AbortSignal;
  timeoutMs?: number;
  onProgress?: (update: AudioIdentifyProgressUpdate) => void;
}

const FFMPEG_TIMEOUT_MS = 25_000;
const API_REQUEST_TIMEOUT_MS = 60_000;
const MAX_API_RESPONSE_BYTES = 2 * 1024 * 1024; // 2 MiB
export const MAX_AUDIO_TRANSCRIPT_CHARS = 32_000;
const SPEACHES_DOWNLOAD_TIMEOUT_MS = 300_000;
const VULKAN_DOWNLOAD_TIMEOUT_MS = 600_000;
const VULKAN_GGML_MODELS = new Set([
  'tiny',
  'tiny.en',
  'base',
  'base.en',
  'small',
  'small.en',
  'medium',
  'large-v3',
  'large-v3-turbo',
]);
const VULKAN_MODELS_DIR = '/whisper-models';
const VULKAN_SERVER_MODELS_DIR = '/models';
const audioIdentifyLimiter = createConcurrencyLimiter(2);
const inFlightSpeachesDownloads = new Map<string, Promise<void>>();
const inFlightVulkanDownloads = new Map<string, Promise<void>>();
const loadedVulkanModelByOrigin = new Map<string, string>();

export function resetVulkanWhisperCacheForTests(): void {
  loadedVulkanModelByOrigin.clear();
  inFlightVulkanDownloads.clear();
}

export function isVulkanWhisperBaseUrl(baseUrl: string): boolean {
  try {
    return new URL(baseUrl).hostname.toLowerCase() === 'whisper-vulkan';
  } catch {
    return false;
  }
}

async function downloadVulkanGgmlModel(params: {
  model: string;
  modelsDir: string;
  fetchFn?: FetchLike;
  signal?: AbortSignal;
  onProgress?: (update: AudioIdentifyProgressUpdate) => void;
}): Promise<boolean> {
  if (params.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  const targetPath = join(params.modelsDir, `ggml-${params.model}.bin`);
  if (existsSync(targetPath)) {
    try {
      if (statSync(targetPath).size > 0) {
        return false;
      }
    } catch {
      // Proceed to re-download
    }
  }

  const key = `${params.modelsDir}::${params.model}`;
  let downloadPromise = inFlightVulkanDownloads.get(key);
  let startedHere = false;
  if (!downloadPromise) {
    startedHere = true;
    const downloadUrl = `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-${encodeURIComponent(params.model)}.bin`;
    const tmpPath = `${targetPath}.tmp.${process.pid}.${Date.now()}`;
    const fetchFn = params.fetchFn ?? fetch;

    downloadPromise = (async () => {
      const { signal, cleanup } = buildCombinedSignal(undefined, VULKAN_DOWNLOAD_TIMEOUT_MS);
      const out = createWriteStream(tmpPath, { mode: 0o644 });
      try {
        const res = await fetchFn(downloadUrl, { method: 'GET', signal });
        if (!res.ok) {
          const errText = await readBoundedText(res, 64 * 1024).catch(() => '');
          throw new AudioIdentifyError(
            `Failed to download Vulkan Whisper model '${params.model}' (HTTP ${res.status})${errText ? `: ${errText.slice(0, 200)}` : ''}`
          );
        }
        const totalHeader = res.headers.get('content-length');
        const totalBytes = totalHeader ? Number.parseInt(totalHeader, 10) : NaN;
        const validTotal = Number.isFinite(totalBytes) && totalBytes > 0 ? totalBytes : null;

        if (!res.body) {
          const buf = new Uint8Array(await res.arrayBuffer());
          await new Promise<void>((resolve, reject) => {
            out.end(buf, (err?: Error | null) => (err ? reject(err) : resolve()));
          });
        } else {
          const reader = res.body.getReader();
          let downloaded = 0;
          let lastEmitMs = 0;
          try {
            while (true) {
              const { value, done } = await reader.read();
              if (done) break;
              if (!value) continue;
              downloaded += value.byteLength;
              if (!out.write(value)) {
                await new Promise<void>((resolve) => out.once('drain', resolve));
              }
              const now = Date.now();
              if (now - lastEmitMs >= 250) {
                lastEmitMs = now;
                const frac = validTotal ? Math.min(0.99, downloaded / validTotal) : 0.5;
                params.onProgress?.({
                  percent: Math.round(50 + frac * 15),
                  stage: `Downloading Vulkan Whisper model '${params.model}' (${formatSampleSizeKb(downloaded)}${validTotal ? ` / ${formatSampleSizeKb(validTotal)}` : ''})…`,
                  transferredBytes: downloaded,
                  totalBytes: validTotal,
                });
              }
            }
          } finally {
            reader.releaseLock();
          }
          await new Promise<void>((resolve, reject) => {
            out.end((err?: Error | null) => (err ? reject(err) : resolve()));
          });
        }

        renameSync(tmpPath, targetPath);
      } catch (err) {
        out.destroy();
        try {
          rmSync(tmpPath, { force: true });
        } catch {
          // ignore cleanup failure
        }
        throw err;
      } finally {
        cleanup();
      }
    })();

    inFlightVulkanDownloads.set(key, downloadPromise);
    void downloadPromise
      .finally(() => {
        if (inFlightVulkanDownloads.get(key) === downloadPromise) {
          inFlightVulkanDownloads.delete(key);
        }
      })
      .catch(() => {});
  }

  if (!params.signal) {
    await downloadPromise;
    return startedHere;
  }
  await new Promise<void>((resolve, reject) => {
    const onAbort = () => reject(new DOMException('Aborted', 'AbortError'));
    params.signal!.addEventListener('abort', onAbort, { once: true });
    downloadPromise!.then(
      () => {
        params.signal!.removeEventListener('abort', onAbort);
        resolve();
      },
      (err) => {
        params.signal!.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
  return startedHere;
}

export async function ensureVulkanWhisperModelLoaded(params: {
  baseUrl: string;
  model: string;
  headers: Record<string, string>;
  modelsDir: string;
  fetchFn?: FetchLike;
  signal?: AbortSignal;
  onProgress?: (update: AudioIdentifyProgressUpdate) => void;
  onModelDownloaded?: () => void;
}): Promise<void> {
  if (!VULKAN_GGML_MODELS.has(params.model)) {
    throw new AudioIdentifyError(
      `Unsupported Vulkan Whisper model '${params.model}'. Supported models: ${Array.from(VULKAN_GGML_MODELS).join(', ')}.`
    );
  }

  const origin = new URL(params.baseUrl).origin;
  if (existsSync(params.modelsDir)) {
    const downloaded = await downloadVulkanGgmlModel({
      model: params.model,
      modelsDir: params.modelsDir,
      fetchFn: params.fetchFn,
      signal: params.signal,
      onProgress: params.onProgress,
    });
    if (downloaded) {
      params.onModelDownloaded?.();
    }
  }

  if (loadedVulkanModelByOrigin.get(origin) === params.model) {
    return;
  }

  params.onProgress?.({
    percent: 66,
    stage: `Loading Vulkan Whisper model '${params.model}' onto GPU…`,
  });

  const form = new FormData();
  form.append('model', `${VULKAN_SERVER_MODELS_DIR}/ggml-${params.model}.bin`);
  const { signal, cleanup } = buildCombinedSignal(params.signal, API_REQUEST_TIMEOUT_MS);
  try {
    const res = await fetchOpenAICompatibleSafe(
      `${origin}/load`,
      {
        method: 'POST',
        headers: params.headers,
        body: form,
        signal,
      },
      params.fetchFn
    );
    if (!res.ok) {
      loadedVulkanModelByOrigin.delete(origin);
      const errText = await readBoundedText(res, 64 * 1024).catch(() => '');
      throw new AudioIdentifyError(
        `Failed to load Vulkan Whisper model '${params.model}' (HTTP ${res.status})${errText ? `: ${errText.slice(0, 200)}` : ''}`
      );
    }
    loadedVulkanModelByOrigin.set(origin, params.model);
  } finally {
    cleanup();
  }
}

function encodeModelPath(model: string): string {
  return model
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

async function ensureSpeachesModelInstalled(params: {
  modelsUrl: string;
  model: string;
  headers: Record<string, string>;
  fetchFn?: FetchLike;
  signal?: AbortSignal;
}): Promise<void> {
  if (params.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  const key = `${params.modelsUrl}::${params.model}`;
  let downloadPromise = inFlightSpeachesDownloads.get(key);
  if (!downloadPromise) {
    const downloadUrl = `${params.modelsUrl}/${encodeModelPath(params.model)}`;
    downloadPromise = (async () => {
      const { signal, cleanup } = buildCombinedSignal(undefined, SPEACHES_DOWNLOAD_TIMEOUT_MS);
      try {
        const res = await fetchOpenAICompatibleSafe(
          downloadUrl,
          {
            method: 'POST',
            headers: params.headers,
            signal,
          },
          params.fetchFn
        );
        if (!res.ok && res.status !== 201) {
          const errText = await readBoundedText(res, 64 * 1024).catch(() => '');
          throw new AudioIdentifyError(
            `Failed to download Whisper model '${params.model}' (HTTP ${res.status})${errText ? `: ${errText.slice(0, 200)}` : ''}`
          );
        }
      } finally {
        cleanup();
      }
    })();
    inFlightSpeachesDownloads.set(key, downloadPromise);
    void downloadPromise
      .finally(() => {
        if (inFlightSpeachesDownloads.get(key) === downloadPromise) {
          inFlightSpeachesDownloads.delete(key);
        }
      })
      .catch(() => {});
  }

  if (!params.signal) {
    await downloadPromise;
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const onAbort = () => reject(new DOMException('Aborted', 'AbortError'));
    params.signal!.addEventListener('abort', onAbort, { once: true });
    downloadPromise!.then(
      () => {
        params.signal!.removeEventListener('abort', onAbort);
        resolve();
      },
      (err) => {
        params.signal!.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

/**
 * Synchronous syntactic + literal-IP SSRF guard for OpenAI-compatible base URLs.
 * Allows private LAN/Docker hostnames (e.g. `http://whisper:8000/v1`) while blocking
 * non-HTTP(S) schemes, embedded credentials, loopback, link-local/metadata IPs, and `localhost`.
 */
export function validateAudioIdentifyBaseUrlSyntax(rawUrl: string): URL {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new OutboundUrlError('OpenAI-compatible base URL is required.', 'INVALID_URL');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new OutboundUrlError('Invalid OpenAI-compatible base URL.', 'INVALID_URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new OutboundUrlError('Base URL must use http:// or https://.', 'DISALLOWED_PROTOCOL');
  }
  if (parsed.username || parsed.password) {
    throw new OutboundUrlError(
      'Base URL must not contain embedded credentials.',
      'CREDENTIALS_NOT_ALLOWED'
    );
  }
  const host = parsed.hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost')) {
    throw new OutboundUrlError(
      'Base URL must not target localhost or loopback addresses.',
      'BLOCKED_HOST'
    );
  }
  if (isAlwaysBlockedIp(host)) {
    throw new OutboundUrlError(
      'Base URL must not target loopback, link-local, or cloud metadata addresses.',
      'BLOCKED_HOST'
    );
  }
  return parsed;
}

async function readBoundedText(res: Response, maxBytes = MAX_API_RESPONSE_BYTES): Promise<string> {
  if (res.body) {
    const bytes = await readStreamWithLimit(res.body, maxBytes);
    return new TextDecoder().decode(bytes);
  }
  const text = await res.text();
  if (Buffer.byteLength(text, 'utf8') > maxBytes) {
    throw new AudioIdentifyError('Upstream response exceeded maximum allowed size');
  }
  return text;
}

async function readBoundedJson<T>(res: Response, maxBytes = MAX_API_RESPONSE_BYTES): Promise<T> {
  const text = await readBoundedText(res, maxBytes);
  return JSON.parse(text) as T;
}

export async function fetchOpenAICompatibleSafe(
  endpointUrl: string,
  init: {
    method: 'GET' | 'POST';
    headers?: Record<string, string>;
    body?: FormData;
    signal?: AbortSignal;
  },
  customFetchFn?: FetchLike
): Promise<Response> {
  validateAudioIdentifyBaseUrlSyntax(endpointUrl);

  if (customFetchFn) {
    return customFetchFn(endpointUrl, {
      method: init.method,
      headers: init.headers,
      body: init.body,
      redirect: 'error',
      signal: init.signal,
    });
  }

  const validated = await validateOutboundUrlWithAddresses(endpointUrl, {
    allowPrivate: true,
    label: 'Audio identify endpoint URL',
  });

  const headers: Record<string, string> = { ...init.headers };
  let bodyBytes: Uint8Array | undefined;
  if (init.body) {
    const encoded = new Response(init.body);
    const ct = encoded.headers.get('content-type');
    if (ct) {
      headers['Content-Type'] = ct;
    }
    bodyBytes = new Uint8Array(await encoded.arrayBuffer());
  }

  return fetchWithPinnedDns(validated.url, validated.resolvedAddresses, {
    method: init.method,
    headers,
    body: bodyBytes,
    signal: init.signal,
  });
}

function formatSampleSizeKb(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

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

        const ffmpegArgs = onOutTimeSec ? ['-progress', 'pipe:1', '-nostats', ...args] : args;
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

function cleanParsedField(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/^[\s,.:;—–-]+|[\s,.:;—–-]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length >= 2 ? cleaned : null;
}

const TITLE_CASE_MINOR_WORDS = new Set([
  'a',
  'an',
  'the',
  'and',
  'but',
  'or',
  'nor',
  'for',
  'so',
  'yet',
  'as',
  'at',
  'by',
  'in',
  'of',
  'off',
  'on',
  'per',
  'to',
  'up',
  'via',
]);

function capitalizeWordToken(word: string, forceCapitalize: boolean): string {
  const lower = word.toLowerCase();
  if (!forceCapitalize && TITLE_CASE_MINOR_WORDS.has(lower)) {
    return lower;
  }
  return lower.replace(/^([^a-zA-Z]*)([a-zA-Z])/, (_, prefix: string, first: string) => {
    return `${prefix}${first.toUpperCase()}`;
  });
}

function normalizeParsedTitleCase(value: string | null): string | null {
  if (!value) return null;
  const hasLower = /[a-z]/.test(value);
  const hasUpper = /[A-Z]/.test(value);
  // Preserve mixed-case values (e.g. GraphicAudio, McGraw-Hill, iRobot, RBmedia).
  if (hasLower && hasUpper) return value;
  // Preserve short all-caps acronyms (e.g. BBC, NPR, HBO).
  if (hasUpper && !hasLower && value.length <= 4 && !/\s/.test(value)) return value;
  if (!hasLower && !hasUpper) return value;

  const words = value.split(/\s+/);
  let forceNext = true;
  return words
    .map((word, index) => {
      const isEdge = index === 0 || index === words.length - 1;
      const force = isEdge || forceNext;
      const formatted = word.includes('-')
        ? word
            .split('-')
            .map((part, partIdx) => capitalizeWordToken(part, force || partIdx === 0))
            .join('-')
        : capitalizeWordToken(word, force);
      forceNext = /[:—–?!]$/.test(word);
      return formatted;
    })
    .join(' ');
}

const NUMBER_WORD_MAP: Record<string, string> = {
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  ten: '10',
  eleven: '11',
  twelve: '12',
  thirteen: '13',
  fourteen: '14',
  fifteen: '15',
  sixteen: '16',
  seventeen: '17',
  eighteen: '18',
  nineteen: '19',
  twenty: '20',
};

const SERIES_NUMBER_PATTERN =
  '\\d+(?:\\.\\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty';

const STRUCTURAL_NUMBER_PATTERN = `(?:${SERIES_NUMBER_PATTERN}|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|i|ii|iii|iv|v|vi|vii|viii|ix|x)`;

const STRUCTURAL_HEADING_STOP = `(?:chapter|prologue|epilogue|interlude|prelude|preface|foreword|introduction|dedication|acknowledgments|acknowledgements|author's\\s+note|afterword|appendix|glossary|dramatis\\s+personae|cast\\s+of\\s+characters|(?:act|part|book|volume|vol\\.?|section|disc|disk|track|side)\\s+${STRUCTURAL_NUMBER_PATTERN})`;

const PERSON_STOP_TERMS = `(?:and\\s+(?:directed|produced|published|adapted|edited|engineered|recorded|mastered)\\s+by|(?:directed|written|narrated|read|performed|produced|published|adapted|translated|illustrated|edited|recorded|engineered|mastered|music)\\s+by|sound\\s+design|executive\\s+producer|with\\s+a\\s+foreword|with\\s+an\\s+introduction|featuring|starring|copyright|published|produced|unabridged|abridged|this\\s+(?:audiobook|recording|unabridged)|audible|all\\s+rights|for\\s+more|visit|thank\\s+you|thanks\\s+for|hope\\s+you\\s+enjoyed|end\\s+of|opening\\s+credits|end\\s+credits|credits|${STRUCTURAL_HEADING_STOP})`;

const NAME_ABBREV_PREFIX = '(?:[A-Za-z]|St|Dr|Mr|Mrs|Ms|Prof)';

// Stop a person-name clause on punctuation or stop terms, without cutting off
// initials/abbreviations like "B.V. Larson", "J. R. R. Tolkien", or "St. Clair".
const PERSON_CLAUSE_END = `(?:[,;!?]|(?<!\\b${NAME_ABBREV_PREFIX})\\.(?![A-Za-z])|\\.(?![A-Za-z]|\\s+(?!${PERSON_STOP_TERMS}\\b)[A-Z])|\\s+${PERSON_STOP_TERMS}\\b|$)`;

const KNOWN_PUBLISHERS_RE =
  /^(?:audible|recorded books|macmillan|penguin|harper|brilliance|tantor|podium|blackstone|graphicaudio|graphic audio|soundbooth|dreamscape|hachette|simon|random house|oasis|highbridge|bolinda|rbmedia|wf howes)\b/i;

const NAME_PARTICLES = new Set([
  'de',
  'del',
  'della',
  'di',
  'da',
  'van',
  'von',
  'der',
  'den',
  'la',
  'le',
  'du',
  'des',
  'dos',
  'das',
  'st',
  'st.',
  'al',
  'bin',
  'ibn',
]);

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripTitleLeadIns(raw: string): string {
  let current = raw.trim();
  for (let i = 0; i < 3; i++) {
    const next = current
      .replace(
        /^(?:(?:audible|recorded books|graphicaudio)\s+presents[:,]?\s*|(?:we\s+|[A-Za-z][A-Za-z&'.]+(?:\s+[A-Za-z][A-Za-z&'.]+){0,2}\s+)?hopes?\s+you(?:'ve|\s+have)?\s+enjoyed\s+(?:listening\s+to\s+)?|(?:thank\s+you|thanks)\s+for\s+listening\s+to\s+|you(?:'ve|\s+have)\s+been\s+listening\s+to\s+|you\s+(?:have\s+)?just\s+(?:finished\s+)?listening\s+to\s+|(?:this|that)\s+(?:has\s+been|was|concludes)\s+|(?:this\s+is\s+)?(?:the\s+)?end\s+of\s+|welcome\s+to\s+|(?:now\s+)?presenting\s+|this\s+is\s+)/i,
        ''
      )
      .replace(
        /^(?:(?:the|an?|this)\s+)?(?:(?:un)?abridged\s+)?(?:audiobook|audio\s+book|recording|production|presentation|edition)\s+of\s+/i,
        ''
      )
      .trim();
    if (next === current) break;
    current = next;
  }
  return current;
}

function trimPersonNameClause(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || !/^[A-Z]/.test(trimmed)) return trimmed;

  const tokens = trimmed.split(/\s+/);
  const kept: string[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    const stripped = token.replace(/^[,;&]+|[,;&]+$/g, '');
    const lower = stripped.toLowerCase();

    if (
      (lower === 'and' || lower === 'with' || token === '&') &&
      tokens[i + 1]?.toLowerCase() === 'a' &&
      tokens[i + 2]?.toLowerCase() === 'full' &&
      tokens[i + 3]?.replace(/[,;]+$/, '').toLowerCase() === 'cast'
    ) {
      kept.push(token, tokens[i + 1]!, tokens[i + 2]!, tokens[i + 3]!);
      i += 3;
      continue;
    }
    if (
      (lower === 'and' || lower === 'with' || token === '&') &&
      tokens[i + 1]?.toLowerCase() === 'full' &&
      tokens[i + 2]?.replace(/[,;]+$/, '').toLowerCase() === 'cast'
    ) {
      kept.push(token, tokens[i + 1]!, tokens[i + 2]!);
      i += 2;
      continue;
    }
    if (lower === 'full' && tokens[i + 1]?.replace(/[,;]+$/, '').toLowerCase() === 'cast') {
      kept.push(token, tokens[i + 1]!);
      i += 1;
      continue;
    }

    if (token === '&' || /^[A-Z]/.test(stripped)) {
      kept.push(token);
      continue;
    }

    if (lower === 'and' || lower === 'with') {
      const next = tokens[i + 1]?.replace(/^[,;&]+|[,;&]+$/g, '') ?? '';
      if (/^[A-Z]/.test(next) || NAME_PARTICLES.has(next.toLowerCase())) {
        kept.push(token);
        continue;
      }
      break;
    }

    if (NAME_PARTICLES.has(lower)) {
      let j = i + 1;
      while (
        j < tokens.length &&
        NAME_PARTICLES.has((tokens[j] ?? '').replace(/^[,;&]+|[,;&]+$/g, '').toLowerCase())
      ) {
        j += 1;
      }
      const afterParticles = (tokens[j] ?? '').replace(/^[,;&]+|[,;&]+$/g, '');
      if (/^[A-Z]/.test(afterParticles)) {
        kept.push(token);
        continue;
      }
      break;
    }

    break;
  }

  return kept.join(' ').replace(/[\s,;&]+$/, '');
}

function matchFirstCreditClause(text: string, regex: RegExp): RegExpMatchArray | null {
  for (const match of text.matchAll(regex)) {
    const candidate = match[1]?.trim() ?? '';
    if (/^[A-Z]/.test(candidate) || /^(?:a\s+)?full\s+cast\b/i.test(candidate)) {
      return match;
    }
  }
  return null;
}

function splitPersonNames(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const trimmed = trimPersonNameClause(raw);
  const parts = trimmed
    .replace(/\b(?:and|with)\s+(?:a\s+)?full\s+cast\b/gi, ', Full Cast')
    .replace(/^a\s+full\s+cast$/i, 'Full Cast')
    .split(/\s*(?:,|;|&|\band\b|\bwith\b)\s*/i)
    .map((p) => cleanParsedField(p))
    .filter((p): p is string => p !== null && p.length <= 60);
  return normalizeStringList(parts);
}

/**
 * whisper.cpp's whisper-server splits long segments on BPE token boundaries when
 * `--split-on-word` is not enabled, emitting `\n ` for word-boundary breaks and
 * bare `\n` (with no leading space) for mid-word subword continuations (e.g.
 * `Travis B\nouldry.`, `Kunapan\neni`). Rejoin those mid-word splits without
 * altering ordinary newline-separated transcripts.
 */
export function repairWhisperMidWordBreaks(transcript: string, force = false): string {
  if (!transcript) return transcript;
  if (!force && !/\r?\n \S/.test(transcript)) {
    return transcript;
  }
  return transcript.replace(/([A-Za-zÀ-ÖØ-öø-ÿ])\r?\n(?=[a-zà-öø-ÿ])/g, '$1');
}

/**
 * Deterministic parser for standard audiobook intro/outro credit transcripts
 * produced by Whisper / OpenAI-compatible transcription endpoints.
 */
export function parseAudiobookCreditsTranscript(
  transcript: string
): Omit<AudioIdentifyResult, 'provider' | 'model' | 'transcript' | 'elapsedMs'> {
  const normalized = repairWhisperMidWordBreaks(transcript).replace(/\s+/g, ' ').trim();

  let title: string | null = null;
  let subtitle: string | null = null;
  let authors: string[] = [];
  let narrators: string[] = [];
  let series: string | null = null;
  let seriesIndex: string | null = null;
  let publisher: string | null = null;
  let publishedYear: number | null = null;
  let abridged: boolean | null = null;
  let dramatized: boolean | null = null;

  if (!normalized) {
    return {
      title,
      subtitle,
      authors,
      narrators,
      series,
      seriesIndex,
      publisher,
      publishedYear,
      abridged,
      dramatized,
    };
  }

  // Dramatized / GraphicAudio detection
  if (
    /\b(?:graphic\s*audio|a\s+movie\s+in\s+your\s+mind|dramatized\s+adaptation|full[\s-]*cast\s+(?:production|recording|audio))\b/i.test(
      normalized
    )
  ) {
    dramatized = true;
  }

  // Abridged vs Unabridged
  if (/\bunabridged\b/i.test(normalized)) {
    abridged = false;
  } else if (/\babridged\b/i.test(normalized)) {
    abridged = true;
  }

  // Publisher via "<Publisher> presents" / "This is Audible." / "published/produced by <Publisher>"
  // Do not allow "." followed by whitespace to cross a sentence boundary (e.g. "This is Audible. Audible Frontiers presents").
  const presentsMatch = normalized.match(
    /(?:^|[.!?]\s+)(?:this\s+is\s+)?([A-Za-z](?:[A-Za-z0-9&'\-\s]|\.(?!\s)|(?<=\b(?:[A-Za-z]|St))\.\s){1,40}?)\s+presents\b/i
  );
  if (presentsMatch?.[1]) {
    const pub = cleanParsedField(presentsMatch[1]);
    if (
      pub &&
      (KNOWN_PUBLISHERS_RE.test(pub) || (/^[A-Z]/.test(pub) && pub.split(/\s+/).length <= 4))
    ) {
      publisher = pub;
    }
  }
  if (!publisher) {
    const pubByMatch = normalized.match(
      /\b(?:published|produced)\s+by\s+([A-Z][A-Za-z0-9&'.\s]{1,45}?)(?=[.,;!?]|\s+(?:in|copyright|\d{4}|all\s+rights|and\s+(?:directed|produced|published))\b|$)/i
    );
    if (pubByMatch?.[1]) {
      publisher = cleanParsedField(pubByMatch[1]);
    }
  }
  if (!publisher) {
    const prodCopyrightMatch = normalized.match(
      /\b(?:production|recording|audio)\s+copyright\s+(?:©\s*|℗\s*)?(?:(?:19|20)\d{2}\s+)?by\s+([A-Z][A-Za-z0-9&'.\s]{1,45}?)(?=[.,;!?]|\s+(?:all\s+rights|and\s+(?:directed|produced|published))\b|$)/i
    );
    if (prodCopyrightMatch?.[1]) {
      publisher = cleanParsedField(prodCopyrightMatch[1]);
    }
  }
  if (!publisher) {
    const aProdMatch = normalized.match(
      /\ban?\s+([A-Z](?:[A-Za-z0-9&'\-\s]|\.(?!\s)|(?<=\b(?:[A-Za-z]|St))\.\s){1,40}?)\s+production\b/i
    );
    if (aProdMatch?.[1]) {
      const pub = cleanParsedField(aProdMatch[1]);
      if (pub && KNOWN_PUBLISHERS_RE.test(pub)) {
        publisher = pub;
      }
    }
  }
  if (!publisher && /\bthis\s+is\s+audible\b/i.test(normalized)) {
    publisher = 'Audible';
  }

  // Copyright / published year
  const yearMatch = normalized.match(
    /\b(?:copyright|©|℗|published\s+in)\s*(?:©\s*)?(19\d{2}|20\d{2})\b/i
  );
  if (yearMatch?.[1]) {
    publishedYear = Number.parseInt(yearMatch[1], 10);
  }

  // Narrator: "narrated by ...", "read by ...", "performed by ..."
  const narratorRegex = new RegExp(
    `\\b(?:narrated|read|performed)\\s+by\\s+([A-Za-z][A-Za-z.'\\-\\s,&]+?)(?=${PERSON_CLAUSE_END})`,
    'gi'
  );
  const narratorMatch = matchFirstCreditClause(normalized, narratorRegex);
  if (narratorMatch?.[1]) {
    narrators = splitPersonNames(narratorMatch[1]);
  }
  if (narrators.length === 0) {
    const outroSignoffNarrator = normalized.match(
      /(?:^|[.!?]\s+)[Tt]his\s+is\s+([A-Z][A-Za-z.'-]+(?:\s+[A-Za-z.'-]+){1,4})(?=[.,!]\s+(?:(?:[Ww]e\s+)?[Hh]opes?\s+you(?:'ve|\s+have)?\s+enjoyed|[Tt]hank(?:s|\s+you)\s+for\s+listening|[Yy]ou(?:'ve|\s+have)\s+been\s+listening)|,\s+thanking\s+you\s+for\s+listening)/
    );
    if (outroSignoffNarrator?.[1]) {
      const candidate = cleanParsedField(outroSignoffNarrator[1]);
      if (candidate && !KNOWN_PUBLISHERS_RE.test(candidate)) {
        narrators = splitPersonNames(candidate);
      }
    }
  }

  // Author: "written by ..." or "<Title>, by <Author>"
  const writtenByRegex = new RegExp(
    `\\bwritten\\s+by\\s+([A-Za-z][A-Za-z.'\\-\\s,&]+?)(?=${PERSON_CLAUSE_END})`,
    'gi'
  );
  const writtenByMatch = matchFirstCreditClause(normalized, writtenByRegex);
  if (writtenByMatch?.[1]) {
    authors = splitPersonNames(writtenByMatch[1]);
  }

  // Title + Author from "<Publisher> presents <Title>, written by / by <Author>"
  const presentsTitleAuthorRegex = new RegExp(
    `\\bpresents(?:\\s+(?:the|an?)\\s+(?:un)?abridged\\s+(?:audiobook\\s+|recording\\s+)?(?:edition\\s+)?(?:of)?)?[:,]?\\s+(.+?)(?<!\\b(?:narrated|read|performed|directed|published|produced))[,.]?\\s+(?:written\\s+)?by\\s+([A-Za-z][A-Za-z.'\\-\\s,&]+?)(?=${PERSON_CLAUSE_END})`,
    'i'
  );
  const presentsTitleAuthor = normalized.match(presentsTitleAuthorRegex);
  if (presentsTitleAuthor?.[1]) {
    title = cleanParsedField(presentsTitleAuthor[1]);
    if (authors.length === 0 && presentsTitleAuthor[2] && /^[A-Z]/.test(presentsTitleAuthor[2])) {
      authors = splitPersonNames(presentsTitleAuthor[2]);
    }
  }

  // Fallback: "<Publisher> presents <Title>, narrated/read/performed by <Narrator>" (no author credit)
  if (!title) {
    const presentsTitleNarrator = normalized.match(
      /\bpresents(?:\s+(?:the|an?)\s+(?:un)?abridged\s+(?:audiobook\s+|recording\s+)?(?:edition\s+)?(?:of)?)?[:,]?\s+(.+?)[,.]?\s+(?:narrated|read|performed)\s+by\b/i
    );
    if (presentsTitleNarrator?.[1]) {
      title = cleanParsedField(presentsTitleNarrator[1]);
    }
  }

  // Fallback: "This is <Title>, by <Author>" or "<Title>, by <Author>, narrated by <Narrator>"
  if (!title) {
    const genericTitleAuthorRegex = new RegExp(
      `(?:^|[.!?]\\s+)(?:this\\s+is\\s+)?([A-Z][^.;!?]{1,120}?)(?<!\\b(?:narrated|read|performed|directed|published|produced))[,.]?\\s+(?:written\\s+)?by\\s+([A-Z][A-Za-z.'\\-\\s,&]+?)(?=${PERSON_CLAUSE_END})`
    );
    const genericTitleAuthor = normalized.match(genericTitleAuthorRegex);
    if (genericTitleAuthor?.[1]) {
      const candidateTitle = cleanParsedField(stripTitleLeadIns(genericTitleAuthor[1]));
      if (
        candidateTitle &&
        !/^(?:audible|recorded books|copyright|this\s+program|this\s+audiobook|this\s+unabridged)/i.test(
          candidateTitle
        )
      ) {
        title = candidateTitle;
      }
      if (authors.length === 0 && genericTitleAuthor[2]) {
        authors = splitPersonNames(genericTitleAuthor[2]);
      }
    }
  }

  // Series + Book number: "Book 1 of the Stormlight Archive" / "Book One of More Gods Than Stars"
  const bookOfRegex = new RegExp(
    `\\b(?:book|volume|vol\\.?)\\s+(${SERIES_NUMBER_PATTERN})\\s+(?:of|in)\\s+(?:the\\s+)?([A-Za-z][A-Za-z0-9'\\-\\s]{1,50}?)(?=[.,;!?]|\\s+(?:by|written|narrated|read|performed|unabridged|abridged|copyright|published|produced)\\b|$)`,
    'i'
  );
  const bookOfMatch = normalized.match(bookOfRegex);
  if (bookOfMatch?.[1] && bookOfMatch[2]) {
    const rawSeq = bookOfMatch[1].toLowerCase();
    seriesIndex = NUMBER_WORD_MAP[rawSeq] ?? rawSeq;
    series = cleanParsedField(bookOfMatch[2].replace(/\s+series$/i, ''));

    // Strip the extracted series clause when it leaked into the end of title
    if (title && bookOfMatch[0]) {
      const strippedTitle = cleanParsedField(
        title.replace(new RegExp(`[,:;\\s—–-]*${escapeRegExp(bookOfMatch[0].trim())}$`, 'i'), '')
      );
      if (strippedTitle) {
        title = strippedTitle;
      }
    }
  }

  // Strip trailing edition noise from title (e.g. ", unabridged", "an unabridged audiobook")
  if (title) {
    const strippedEdition = cleanParsedField(
      title.replace(
        /[,:;\s—–-]+(?:an?\s+)?(?:(?:un)?abridged\s+(?:audiobook|recording|edition)|(?:un)?abridged)$/i,
        ''
      )
    );
    if (strippedEdition) {
      title = strippedEdition;
    }
  }

  // Split "Title: Subtitle" if present
  if (title && title.includes(':')) {
    const idx = title.indexOf(':');
    const left = cleanParsedField(title.slice(0, idx));
    const right = cleanParsedField(title.slice(idx + 1));
    if (left && right) {
      title = left;
      subtitle = right;
    }
  }

  return {
    title: normalizeParsedTitleCase(title),
    subtitle: normalizeParsedTitleCase(subtitle),
    authors,
    narrators,
    series: normalizeParsedTitleCase(series),
    seriesIndex,
    publisher: normalizeParsedTitleCase(publisher),
    publishedYear,
    abridged,
    dramatized,
  };
}

function buildCombinedSignal(
  parentSignal?: AbortSignal,
  timeoutMs = API_REQUEST_TIMEOUT_MS
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  parentSignal?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      parentSignal?.removeEventListener('abort', onAbort);
    },
  };
}

const GEMINI_IDENTIFY_PROMPT = [
  'You are analyzing short intro/outro audio clips from an audiobook to identify its bibliographic credits.',
  'Rules:',
  '- Only extract details actually spoken in the audio (credits, title announcements, publisher/copyright); use null or [] when not spoken/heard.',
  '- Set "dramatized": true if GraphicAudio, "a movie in your mind", full-cast audio drama, or dramatized adaptation is announced.',
  '- Set "abridged": false if "unabridged" is announced, true if "abridged" is announced, null if not mentioned.',
  '- Keep "transcript" concise (verbatim spoken intro/outro credits).',
].join('\n');

const GEMINI_IDENTIFY_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    title: { type: 'STRING', nullable: true },
    subtitle: { type: 'STRING', nullable: true },
    authors: { type: 'ARRAY', items: { type: 'STRING' } },
    narrators: { type: 'ARRAY', items: { type: 'STRING' } },
    series: { type: 'STRING', nullable: true },
    seriesIndex: { type: 'STRING', nullable: true },
    publisher: { type: 'STRING', nullable: true },
    publishedYear: { type: 'INTEGER', nullable: true },
    abridged: { type: 'BOOLEAN', nullable: true },
    dramatized: { type: 'BOOLEAN', nullable: true },
    transcript: { type: 'STRING' },
  },
  required: [
    'title',
    'subtitle',
    'authors',
    'narrators',
    'series',
    'seriesIndex',
    'publisher',
    'publishedYear',
    'abridged',
    'dramatized',
    'transcript',
  ],
} as const;

function toStringOrNull(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function toStringArray(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  return normalizeStringList(
    val.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
  );
}

function toBoolOrNull(val: unknown): boolean | null {
  return typeof val === 'boolean' ? val : null;
}

function toYearOrNull(val: unknown): number | null {
  const n =
    typeof val === 'number' ? val : typeof val === 'string' ? Number.parseInt(val, 10) : Number.NaN;
  return Number.isInteger(n) && n >= 1900 && n <= 2100 ? n : null;
}

export async function identifyWithGemini(params: {
  samples: AudioIdentifySample[];
  apiKey: string;
  model: string;
  fetchFn?: FetchLike;
  signal?: AbortSignal;
  onProgress?: (update: AudioIdentifyProgressUpdate) => void;
}): Promise<AudioIdentifyResult> {
  const startMs = Date.now();
  const fetchFn = params.fetchFn ?? fetch;
  const model = params.model.trim() || 'gemini-3.5-flash-lite';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const totalSampleBytes = params.samples.reduce((sum, s) => sum + s.bytes.byteLength, 0);
  const clipLabel =
    params.samples.length === 1
      ? `${params.samples[0]!.role} clip`
      : `${params.samples.length} clips`;

  params.onProgress?.({
    percent: 54,
    stage: `Analyzing ${clipLabel} (${formatSampleSizeKb(totalSampleBytes)}) with Gemini (${model})…`,
    transferredBytes: totalSampleBytes,
    totalBytes: totalSampleBytes,
  });

  const parts: Array<Record<string, unknown>> = [{ text: GEMINI_IDENTIFY_PROMPT }];
  for (const sample of params.samples) {
    parts.push({
      text: sample.role === 'intro' ? 'Audio clip 1 (intro):' : 'Audio clip 2 (outro):',
    });
    parts.push({
      inline_data: {
        mime_type: sample.mimeType,
        data: Buffer.from(sample.bytes).toString('base64'),
      },
    });
  }

  const { signal, cleanup } = buildCombinedSignal(params.signal);
  try {
    const res = await fetchFn(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': params.apiKey.trim(),
      },
      body: JSON.stringify({
        contents: [{ parts }],
        generationConfig: {
          temperature: 0,
          responseMimeType: 'application/json',
          responseSchema: GEMINI_IDENTIFY_RESPONSE_SCHEMA,
        },
      }),
      redirect: 'error',
      signal,
    });

    if (!res.ok) {
      const errText = await readBoundedText(res, 64 * 1024).catch(() => '');
      let apiMsg = '';
      try {
        const parsedErr = JSON.parse(errText) as { error?: { message?: string } };
        apiMsg = parsedErr.error?.message?.trim() ?? '';
      } catch {
        apiMsg = errText.trim().slice(0, 200);
      }
      throw new AudioIdentifyError(
        `Gemini API error (HTTP ${res.status})${apiMsg ? `: ${apiMsg}` : ''}`
      );
    }

    const data = await readBoundedJson<{
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      usageMetadata?: {
        promptTokenCount?: unknown;
        candidatesTokenCount?: unknown;
        thoughtsTokenCount?: unknown;
        totalTokenCount?: unknown;
      };
    }>(res);
    const rawText =
      data.candidates?.[0]?.content?.parts
        ?.map((p) => p.text ?? '')
        .join('\n')
        .trim() ?? '';

    if (!rawText) {
      throw new Error('Gemini API returned an empty response');
    }

    const toTokenCount = (val: unknown): number | null =>
      typeof val === 'number' && Number.isFinite(val) && val >= 0 ? Math.trunc(val) : null;
    const rawUsage = data.usageMetadata;
    const usage: AudioIdentifyTokenUsage | undefined = rawUsage
      ? {
          promptTokens: toTokenCount(rawUsage.promptTokenCount),
          candidatesTokens: toTokenCount(rawUsage.candidatesTokenCount),
          thoughtsTokens: toTokenCount(rawUsage.thoughtsTokenCount),
          totalTokens: toTokenCount(rawUsage.totalTokenCount),
        }
      : undefined;
    const elapsedMs = Date.now() - startMs;
    if (usage) {
      console.info(
        `[audio-identify] Gemini (${model}) tokens: prompt=${usage.promptTokens ?? '-'} candidates=${usage.candidatesTokens ?? '-'} thoughts=${usage.thoughtsTokens ?? '-'} total=${usage.totalTokens ?? '-'} (${elapsedMs}ms)`
      );
    }

    const parsed = JSON.parse(rawText) as Record<string, unknown>;
    params.onProgress?.({
      percent: 92,
      stage: 'Parsing detected credits from Gemini response…',
      transferredBytes: totalSampleBytes,
      totalBytes: totalSampleBytes,
    });
    const transcript = (toStringOrNull(parsed.transcript) ?? '').slice(
      0,
      MAX_AUDIO_TRANSCRIPT_CHARS
    );
    const fallbackParsed = transcript ? parseAudiobookCreditsTranscript(transcript) : null;

    return {
      provider: 'gemini',
      model,
      title: toStringOrNull(parsed.title) ?? fallbackParsed?.title ?? null,
      subtitle: toStringOrNull(parsed.subtitle) ?? fallbackParsed?.subtitle ?? null,
      authors:
        toStringArray(parsed.authors).length > 0
          ? toStringArray(parsed.authors)
          : (fallbackParsed?.authors ?? []),
      narrators:
        toStringArray(parsed.narrators).length > 0
          ? toStringArray(parsed.narrators)
          : (fallbackParsed?.narrators ?? []),
      series: toStringOrNull(parsed.series) ?? fallbackParsed?.series ?? null,
      seriesIndex: toStringOrNull(parsed.seriesIndex) ?? fallbackParsed?.seriesIndex ?? null,
      publisher: toStringOrNull(parsed.publisher) ?? fallbackParsed?.publisher ?? null,
      publishedYear: toYearOrNull(parsed.publishedYear) ?? fallbackParsed?.publishedYear ?? null,
      abridged: toBoolOrNull(parsed.abridged) ?? fallbackParsed?.abridged ?? null,
      dramatized: toBoolOrNull(parsed.dramatized) ?? fallbackParsed?.dramatized ?? null,
      transcript,
      elapsedMs,
      ...(usage ? { usage } : {}),
    };
  } finally {
    cleanup();
  }
}

interface WhisperSseSegmentUpdate {
  segmentIndex: number;
  endSec: number | null;
  clipDurationSec: number | null;
  latestText: string;
}

async function readWhisperSseStream(
  res: Response,
  fallbackDurationSec: number | null,
  onSegment?: (update: WhisperSseSegmentUpdate) => void
): Promise<string> {
  if (!res.body) {
    return '';
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let totalBytesRead = 0;
  let segmentIndex = 0;
  let knownDurationSec: number | null =
    fallbackDurationSec && fallbackDurationSec > 0 ? fallbackDurationSec : null;
  const textParts: string[] = [];

  const handleDataLine = (rawData: string) => {
    const trimmed = rawData.trim();
    if (!trimmed || trimmed === '[DONE]') return;

    let textChunk = '';
    let endSec: number | null = null;
    try {
      const parsed = JSON.parse(trimmed) as {
        type?: unknown;
        delta?: unknown;
        text?: unknown;
        duration?: unknown;
        segments?: Array<{ start?: unknown; end?: unknown; text?: unknown }>;
      };
      if (
        typeof parsed.duration === 'number' &&
        Number.isFinite(parsed.duration) &&
        parsed.duration > 0
      ) {
        knownDurationSec = parsed.duration;
      }
      if (Array.isArray(parsed.segments) && parsed.segments.length > 0) {
        const lastSeg = parsed.segments[parsed.segments.length - 1];
        if (typeof lastSeg?.end === 'number' && Number.isFinite(lastSeg.end) && lastSeg.end >= 0) {
          endSec = lastSeg.end;
        }
      }
      if (parsed.type === 'transcript.text.done') {
        // OpenAI streaming sends a final summary event after all deltas; skip duplicating text
        return;
      }
      if (typeof parsed.delta === 'string') {
        textChunk = parsed.delta;
      } else if (typeof parsed.text === 'string') {
        textChunk = parsed.text;
      }
    } catch {
      // Plain text SSE chunk
      textChunk = trimmed;
    }

    const cleanedChunk = textChunk.trim();
    if (cleanedChunk) {
      textParts.push(cleanedChunk);
    }
    if (cleanedChunk || endSec !== null) {
      segmentIndex += 1;
      onSegment?.({
        segmentIndex,
        endSec,
        clipDurationSec: knownDurationSec,
        latestText: cleanedChunk,
      });
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytesRead += value.byteLength;
        if (totalBytesRead > MAX_API_RESPONSE_BYTES) {
          throw new AudioIdentifyError('Upstream streaming response exceeded maximum allowed size');
        }
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          if (line.startsWith('data:')) {
            handleDataLine(line.slice('data:'.length));
          }
        }
      }
    }
    const tail = buffer + decoder.decode();
    for (const line of tail.split(/\r?\n/)) {
      if (line.startsWith('data:')) {
        handleDataLine(line.slice('data:'.length));
      }
    }
  } finally {
    reader.releaseLock();
  }

  return textParts.join(' ').replace(/\s+/g, ' ').trim();
}

export async function identifyWithOpenAICompatible(params: {
  samples: AudioIdentifySample[];
  baseUrl: string;
  apiKey?: string | null;
  model: string;
  prompt?: string | null;
  knownNarrators?: readonly string[];
  knownAuthors?: readonly string[];
  fetchFn?: FetchLike;
  signal?: AbortSignal;
  onProgress?: (update: AudioIdentifyProgressUpdate) => void;
  onModelDownloaded?: () => void;
  vulkanModelsDir?: string;
}): Promise<AudioIdentifyResult> {
  const startMs = Date.now();
  const trimmedBase = params.baseUrl.trim().replace(/\/+$/, '');
  if (!trimmedBase) {
    throw new Error('OpenAI-compatible base URL is not configured');
  }
  validateAudioIdentifyBaseUrlSyntax(trimmedBase);
  const endpoint = trimmedBase.endsWith('/audio/transcriptions')
    ? trimmedBase
    : `${trimmedBase}/audio/transcriptions`;
  const model = params.model.trim() || 'whisper-1';

  const baseHeaders: Record<string, string> = {};
  if (params.apiKey?.trim()) {
    baseHeaders.Authorization = `Bearer ${params.apiKey.trim()}`;
  }

  if (isVulkanWhisperBaseUrl(trimmedBase)) {
    await ensureVulkanWhisperModelLoaded({
      baseUrl: trimmedBase,
      model,
      headers: baseHeaders,
      modelsDir: params.vulkanModelsDir ?? VULKAN_MODELS_DIR,
      fetchFn: params.fetchFn,
      signal: params.signal,
      onProgress: params.onProgress,
      onModelDownloaded: params.onModelDownloaded,
    });
  }

  const transcripts: string[] = [];
  const modelsUrl = endpoint.replace(/\/audio\/transcriptions$/, '/models');
  const totalSampleBytes = params.samples.reduce((sum, s) => sum + s.bytes.byteLength, 0);
  let completedBytes = 0;
  let streamSupported = Boolean(params.onProgress);

  for (let sampleIdx = 0; sampleIdx < params.samples.length; sampleIdx++) {
    const sample = params.samples[sampleIdx]!;
    const clipStartPct = params.samples.length > 1 ? (sampleIdx === 0 ? 50 : 71) : 50;
    const clipEndPct = params.samples.length > 1 ? (sampleIdx === 0 ? 70 : 91) : 91;
    const stepSuffix =
      params.samples.length > 1 ? ` (${sampleIdx + 1}/${params.samples.length})` : '';
    params.onProgress?.({
      percent: clipStartPct,
      stage: `Transcribing ${sample.role} clip (${formatSampleSizeKb(sample.bytes.byteLength)}) with ${model}${stepSuffix}…`,
      transferredBytes: completedBytes,
      totalBytes: totalSampleBytes,
    });

    const buildForm = (streaming: boolean) => {
      const form = new FormData();
      const copy = new Uint8Array(sample.bytes.byteLength);
      copy.set(sample.bytes);
      const blob = new Blob([copy.buffer], { type: sample.mimeType });
      form.append('file', blob, `${sample.role}.mp3`);
      form.append('model', model);
      if (params.prompt?.trim()) {
        form.append('prompt', params.prompt.trim());
      }
      if (streaming) {
        form.append('response_format', 'verbose_json');
        form.append('stream', 'true');
      } else {
        form.append('response_format', 'json');
      }
      return form;
    };

    const headers: Record<string, string> = {};
    if (params.apiKey?.trim()) {
      headers.Authorization = `Bearer ${params.apiKey.trim()}`;
    }

    let retriedAfterModelDownload = false;
    let retriedWithoutStream = false;
    while (true) {
      const useStream = streamSupported && !retriedWithoutStream;
      const { signal, cleanup } = buildCombinedSignal(params.signal);
      try {
        const res = await fetchOpenAICompatibleSafe(
          endpoint,
          {
            method: 'POST',
            headers,
            body: buildForm(useStream),
            signal,
          },
          params.fetchFn
        );

        if (!res.ok) {
          const errText = await readBoundedText(res, 64 * 1024).catch(() => '');
          if (
            res.status === 404 &&
            !retriedAfterModelDownload &&
            /not installed locally|POST\s+\/v1\/models/i.test(errText)
          ) {
            retriedAfterModelDownload = true;
            params.onProgress?.({
              percent: Math.min(clipStartPct + 3, 65),
              stage: `Downloading Whisper model '${model}' on first use…`,
              transferredBytes: completedBytes,
              totalBytes: totalSampleBytes,
            });
            await ensureSpeachesModelInstalled({
              modelsUrl,
              model,
              headers,
              fetchFn: params.fetchFn,
              signal: params.signal,
            });
            params.onModelDownloaded?.();
            params.onProgress?.({
              percent: Math.min(clipStartPct + 6, 70),
              stage: `Model ready — transcribing ${sample.role} clip with ${model}${stepSuffix}…`,
              transferredBytes: completedBytes,
              totalBytes: totalSampleBytes,
            });
            continue;
          }
          if (useStream && (res.status === 400 || res.status === 422)) {
            streamSupported = false;
            retriedWithoutStream = true;
            continue;
          }
          throw new AudioIdentifyError(
            `Transcription endpoint failed (HTTP ${res.status})${errText ? `: ${errText.slice(0, 200)}` : ''}`
          );
        }

        const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
        let text = '';
        if (contentType.includes('text/event-stream')) {
          text = await readWhisperSseStream(res, sample.durationSec ?? null, (seg) => {
            const frac =
              seg.endSec !== null && seg.clipDurationSec && seg.clipDurationSec > 0
                ? Math.max(0.05, Math.min(0.98, seg.endSec / seg.clipDurationSec))
                : Math.min(0.95, 1 - Math.exp(-seg.segmentIndex * 0.25));
            const nextPct = Math.round(clipStartPct + frac * (clipEndPct - clipStartPct));
            const estimatedBytes = completedBytes + Math.round(sample.bytes.byteLength * frac);
            const timeLabel =
              seg.endSec !== null && seg.clipDurationSec && seg.clipDurationSec > 0
                ? `${Math.min(Math.round(seg.clipDurationSec), Math.round(seg.endSec))}s / ${Math.round(seg.clipDurationSec)}s`
                : `${seg.segmentIndex} ${seg.segmentIndex === 1 ? 'segment' : 'segments'}`;
            const snippet = seg.latestText
              ? seg.latestText.length > 44
                ? ` · "${seg.latestText.slice(0, 41)}…"`
                : ` · "${seg.latestText}"`
              : '';
            params.onProgress?.({
              percent: nextPct,
              stage: `Transcribing ${sample.role} clip (${timeLabel})${stepSuffix}${snippet}`,
              transferredBytes: estimatedBytes,
              totalBytes: totalSampleBytes,
            });
          });
        } else if (contentType.includes('application/json')) {
          const data = await readBoundedJson<{ text?: string }>(res);
          text = typeof data.text === 'string' ? data.text.trim() : '';
        } else {
          text = (await readBoundedText(res)).trim();
        }
        if (text) {
          transcripts.push(repairWhisperMidWordBreaks(text, isVulkanWhisperBaseUrl(trimmedBase)));
        }
        completedBytes += sample.bytes.byteLength;
        params.onProgress?.({
          percent: clipEndPct,
          stage: `Finished ${sample.role} clip${stepSuffix}`,
          transferredBytes: completedBytes,
          totalBytes: totalSampleBytes,
        });
        break;
      } finally {
        cleanup();
      }
    }
  }

  params.onProgress?.({
    percent: 92,
    stage: 'Parsing spoken credits from transcript…',
    transferredBytes: totalSampleBytes,
    totalBytes: totalSampleBytes,
  });

  const combinedTranscript = transcripts.join('\n\n').trim().slice(0, MAX_AUDIO_TRANSCRIPT_CHARS);
  const parsed = parseAudiobookCreditsTranscript(combinedTranscript);
  const canonicalAuthors = params.knownAuthors?.length
    ? canonicalizePersonNames(parsed.authors, params.knownAuthors)
    : parsed.authors;
  const canonicalNarrators = params.knownNarrators?.length
    ? canonicalizePersonNames(parsed.narrators, params.knownNarrators)
    : parsed.narrators;

  return {
    provider: 'openai_compatible',
    model,
    ...parsed,
    authors: canonicalAuthors,
    narrators: canonicalNarrators,
    transcript: combinedTranscript,
    elapsedMs: Date.now() - startMs,
  };
}

export async function listGeminiModels(params: {
  apiKey: string;
  fetchFn?: FetchLike;
  signal?: AbortSignal;
}): Promise<GeminiModelOption[]> {
  const fetchFn = params.fetchFn ?? fetch;
  const { signal, cleanup } = buildCombinedSignal(params.signal, 15_000);
  try {
    const url = 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=100';
    const res = await fetchFn(url, {
      method: 'GET',
      headers: { 'x-goog-api-key': params.apiKey.trim() },
      redirect: 'error',
      signal,
    });
    if (!res.ok) {
      throw new AudioIdentifyError(`Failed to fetch Gemini models (HTTP ${res.status})`);
    }
    const data = await readBoundedJson<{
      models?: Array<{
        name?: string;
        displayName?: string;
        supportedGenerationMethods?: string[];
      }>;
    }>(res);
    const out: GeminiModelOption[] = [];
    for (const m of data.models ?? []) {
      const methods = m.supportedGenerationMethods ?? [];
      if (!methods.includes('generateContent')) continue;
      const id = (m.name ?? '').replace(/^models\//, '').trim();
      if (!id || !id.startsWith('gemini-')) continue;
      if (/(?:embedding|imagen|veo|tts|robotics|computer-use)/i.test(id)) continue;
      out.push({
        id,
        displayName: m.displayName?.trim() || id,
      });
    }
    return out;
  } finally {
    cleanup();
  }
}

/**
 * Tests connectivity and credentials for the configured audio-identify backend.
 */
export async function testAudioIdentifyConnection(params: {
  provider: AudioIdentifyProvider;
  geminiModel: string;
  openaiBaseUrl: string;
  openaiModel: string;
  apiKey?: string | null;
  fetchFn?: FetchLike;
  signal?: AbortSignal;
}): Promise<{ ok: boolean; message: string }> {
  const fetchFn = params.fetchFn ?? fetch;
  const { signal, cleanup } = buildCombinedSignal(params.signal, 15_000);
  try {
    if (params.provider === 'gemini') {
      if (!params.apiKey?.trim()) {
        return { ok: false, message: 'Gemini API key is required.' };
      }
      const model = params.geminiModel.trim() || 'gemini-3.5-flash-lite';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}`;
      const res = await fetchFn(url, {
        method: 'GET',
        headers: { 'x-goog-api-key': params.apiKey.trim() },
        redirect: 'error',
        signal,
      });
      if (!res.ok) {
        const errText = await readBoundedText(res, 64 * 1024).catch(() => '');
        let apiMsg = '';
        try {
          const parsedErr = JSON.parse(errText) as { error?: { message?: string } };
          apiMsg = parsedErr.error?.message?.trim() ?? '';
        } catch {
          apiMsg = '';
        }
        return {
          ok: false,
          message: `Gemini API returned HTTP ${res.status}${apiMsg ? `: ${apiMsg}` : '. Check your API key and model name.'}`,
        };
      }
      return { ok: true, message: `Connected to Gemini (${model}).` };
    }

    const base = params.openaiBaseUrl.trim().replace(/\/+$/, '');
    if (!base) {
      return { ok: false, message: 'OpenAI-compatible base URL is required.' };
    }
    validateAudioIdentifyBaseUrlSyntax(base);
    const modelsUrl = base.endsWith('/audio/transcriptions')
      ? base.replace(/\/audio\/transcriptions$/, '/models')
      : `${base}/models`;
    const headers: Record<string, string> = {};
    if (params.apiKey?.trim()) {
      headers.Authorization = `Bearer ${params.apiKey.trim()}`;
    }
    const res = await fetchOpenAICompatibleSafe(
      modelsUrl,
      { method: 'GET', headers, signal },
      params.fetchFn
    );
    if (res.ok) {
      const configuredModel = params.openaiModel.trim() || 'whisper-1';
      let installedIds: string[] | null = null;
      try {
        const parsed = await readBoundedJson<{ data?: Array<{ id?: unknown }> }>(res);
        if (Array.isArray(parsed?.data)) {
          installedIds = parsed.data
            .map((m) => (typeof m?.id === 'string' ? m.id : null))
            .filter((id): id is string => id !== null);
        }
      } catch {
        installedIds = null;
      }

      if (installedIds !== null && installedIds.includes(configuredModel)) {
        return { ok: true, message: `Connected to ${base} (${configuredModel}).` };
      }

      if (installedIds !== null) {
        const registryUrl = `${modelsUrl.replace(/\/models$/, '/registry')}?task=automatic-speech-recognition`;
        try {
          const regRes = await fetchOpenAICompatibleSafe(
            registryUrl,
            { method: 'GET', headers, signal },
            params.fetchFn
          );
          if (regRes.ok) {
            const regParsed = await readBoundedJson<{ data?: Array<{ id?: unknown }> }>(regRes);
            if (Array.isArray(regParsed?.data)) {
              const registryIds = regParsed.data
                .map((m) => (typeof m?.id === 'string' ? m.id : null))
                .filter((id): id is string => id !== null);
              if (configuredModel === 'whisper-1' || registryIds.includes(configuredModel)) {
                return {
                  ok: true,
                  message: `Connected to ${base} (${configuredModel} is available and will download automatically on first use).`,
                };
              }
              return {
                ok: false,
                message: `Connected to ${base}, but model '${configuredModel}' is not available in the server registry.`,
              };
            }
          }
        } catch {
          // Non-Speaches server or unreachable /registry: fall through to connected response
        }
      }

      return { ok: true, message: `Connected to ${base} (${configuredModel}).` };
    }
    if (res.status === 404 || res.status === 405) {
      // Some minimal whisper.cpp servers only expose /inference or /v1/audio/transcriptions without /models
      return {
        ok: true,
        message: `Endpoint ${base} is reachable (HTTP ${res.status} on /models; transcription path will be used at runtime).`,
      };
    }
    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        message: `Authentication failed (HTTP ${res.status}). Check your API key.`,
      };
    }
    return { ok: false, message: `Endpoint returned HTTP ${res.status}.` };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Connection test failed',
    };
  } finally {
    cleanup();
  }
}

/**
 * End-to-end audio intro/outro identification for a book's audio file(s).
 */
export async function identifyAudiobookFromAudio(params: {
  trackPaths: string[];
  totalDurationSec?: number | null;
  settings: AudioIdentifyResolvedConfig;
  hints?: AudioIdentifyLibraryHints;
  fetchFn?: FetchLike;
  signal?: AbortSignal;
  onProgress?: (update: AudioIdentifyProgressUpdate) => void;
  onStats?: (stats: AudioIdentifyStats) => void;
}): Promise<AudioIdentifyResult> {
  const { settings } = params;
  if (!settings.enabled) {
    throw new Error('Audio intro identification is disabled. Enable it in Admin → Integrations.');
  }

  params.onProgress?.({
    percent: 2,
    stage: 'Preparing audio identification…',
  });

  return audioIdentifyLimiter.run(async () => {
    const samples = await extractAudioIntroOutroSamples(params.trackPaths, {
      introSeconds: settings.introSeconds,
      outroSeconds: settings.outroSeconds,
      totalDurationSec: params.totalDurationSec,
      signal: params.signal,
      onProgress: params.onProgress,
    });

    const totalSampleBytes = samples.reduce((sum, s) => sum + s.bytes.byteLength, 0);
    const stats: AudioIdentifyStats = {
      clipCount: samples.length,
      clipRoles: samples.map((s) => s.role),
      totalSampleBytes,
      introSeconds: Math.max(15, Math.min(180, Math.round(settings.introSeconds || 60))),
      outroSeconds: Math.max(0, Math.min(120, Math.round(settings.outroSeconds || 0))),
    };
    params.onStats?.(stats);

    if (settings.provider === 'gemini') {
      if (!settings.apiKey) {
        throw new Error('Gemini API key is not configured.');
      }
      const geminiResult = await identifyWithGemini({
        samples,
        apiKey: settings.apiKey,
        model: settings.geminiModel,
        fetchFn: params.fetchFn,
        signal: params.signal,
        onProgress: params.onProgress,
      });
      return {
        ...geminiResult,
        authors: params.hints?.knownAuthors.length
          ? canonicalizePersonNames(geminiResult.authors, params.hints.knownAuthors)
          : geminiResult.authors,
        narrators: params.hints?.knownNarrators.length
          ? canonicalizePersonNames(geminiResult.narrators, params.hints.knownNarrators)
          : geminiResult.narrators,
      };
    }

    return identifyWithOpenAICompatible({
      samples,
      baseUrl: settings.openaiBaseUrl,
      apiKey: settings.apiKey,
      model: settings.openaiModel,
      prompt: params.hints?.prompt,
      knownNarrators: params.hints?.knownNarrators,
      knownAuthors: params.hints?.knownAuthors,
      fetchFn: params.fetchFn,
      signal: params.signal,
      onProgress: params.onProgress,
      onModelDownloaded: () => {
        stats.modelDownloaded = true;
        params.onStats?.({ ...stats });
      },
    });
  }, params.signal);
}
