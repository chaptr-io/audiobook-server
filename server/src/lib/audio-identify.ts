import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AudioIdentifyProvider, AudioIdentifyResolvedConfig } from './app-settings';
import type { FetchLike } from './audible';
import { createConcurrencyLimiter } from './concurrency';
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
}

export interface ExtractAudioSamplesOptions {
  introSeconds: number;
  outroSeconds: number;
  totalDurationSec?: number | null;
  signal?: AbortSignal;
  timeoutMs?: number;
}

const FFMPEG_TIMEOUT_MS = 25_000;
const API_REQUEST_TIMEOUT_MS = 60_000;
const MAX_API_RESPONSE_BYTES = 2 * 1024 * 1024; // 2 MiB
export const MAX_AUDIO_TRANSCRIPT_CHARS = 32_000;
const SPEACHES_DOWNLOAD_TIMEOUT_MS = 300_000;
const audioIdentifyLimiter = createConcurrencyLimiter(2);
const inFlightSpeachesDownloads = new Map<string, Promise<void>>();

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

async function fetchOpenAICompatibleSafe(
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

function runFfmpegSlice(
  args: string[],
  signal?: AbortSignal,
  timeoutMs = FFMPEG_TIMEOUT_MS
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Audio extraction cancelled'));
      return;
    }

    const child = spawn('ffmpeg', args, {
      stdio: ['ignore', 'ignore', 'pipe'],
    });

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
  });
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
      opts.timeoutMs
    );
    if (statSync(introOut).size > 0) {
      samples.push({
        role: 'intro',
        mimeType: 'audio/mpeg',
        bytes: new Uint8Array(readFileSync(introOut)),
      });
    }

    if (includeOutro) {
      const outroOut = join(tmpDir, 'outro.mp3');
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
          opts.timeoutMs
        );
        if (statSync(outroOut).size > 0) {
          samples.push({
            role: 'outro',
            mimeType: 'audio/mpeg',
            bytes: new Uint8Array(readFileSync(outroOut)),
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

function splitPersonNames(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const parts = raw
    .replace(/\band\s+a\s+full\s+cast\b/gi, ', Full Cast')
    .split(/\s*(?:,|;|&|\band\b)\s*/i)
    .map((p) => cleanParsedField(p))
    .filter((p): p is string => p !== null && p.length <= 60);
  return normalizeStringList(parts);
}

/**
 * Deterministic parser for standard audiobook intro/outro credit transcripts
 * produced by Whisper / OpenAI-compatible transcription endpoints.
 */
export function parseAudiobookCreditsTranscript(
  transcript: string
): Omit<AudioIdentifyResult, 'provider' | 'model' | 'transcript' | 'elapsedMs'> {
  const normalized = transcript.replace(/\s+/g, ' ').trim();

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

  // Publisher via "<Publisher> presents" or "published by <Publisher>"
  const presentsMatch = normalized.match(
    /(?:^|[.!?]\s+)(?:this\s+is\s+)?([A-Z][A-Za-z0-9&'.\s]{1,40}?)\s+presents\b/
  );
  if (presentsMatch?.[1]) {
    const pub = cleanParsedField(presentsMatch[1]);
    if (
      pub &&
      !/^(?:audible|recorded books|macmillan|pengu|harper|brilliance|tantor|podium|blackstone|graphicaudio)/i.test(
        pub
      ) === false
    ) {
      publisher = pub;
    } else if (pub && pub.split(/\s+/).length <= 4) {
      publisher = pub;
    }
  }
  if (!publisher) {
    const pubByMatch = normalized.match(
      /\b(?:published|produced)\s+by\s+([A-Z][A-Za-z0-9&'.\s]{1,45}?)(?=[.,;!?]|\s+(?:in|copyright|\d{4}|all\s+rights)\b|$)/i
    );
    if (pubByMatch?.[1]) {
      publisher = cleanParsedField(pubByMatch[1]);
    }
  }

  // Copyright / published year
  const yearMatch = normalized.match(
    /\b(?:copyright|©|℗|published\s+in)\s*(?:©\s*)?(19\d{2}|20\d{2})\b/i
  );
  if (yearMatch?.[1]) {
    publishedYear = Number.parseInt(yearMatch[1], 10);
  }

  // Narrator: "narrated by ...", "read by ...", "performed by ..."
  const narratorMatch = normalized.match(
    /\b(?:[Nn]arrated|[Rr]ead|[Pp]erformed)\s+by\s+([A-Z][A-Za-z.'\-\s,&]+?)(?=[.,;!?]|\s+(?:copyright|published|produced|unabridged|abridged|chapter|prologue|book\s+\d|part\s+\d|this\s+audiobook|audible|all\s+rights)\b|$)/
  );
  if (narratorMatch?.[1]) {
    narrators = splitPersonNames(narratorMatch[1]);
  }

  // Author: "written by ..." or "<Title>, by <Author>"
  const writtenByMatch = normalized.match(
    /\bwritten\s+by\s+([A-Z][A-Za-z.'\-\s,&]+?)(?=[.,;!?]|\s+(?:narrated|read|performed|copyright|published|unabridged|abridged|book\s+\d|part\s+\d)\b|$)/
  );
  if (writtenByMatch?.[1]) {
    authors = splitPersonNames(writtenByMatch[1]);
  }

  // Title + Author from "<Publisher> presents <Title>, written by / by <Author>"
  const presentsTitleAuthor = normalized.match(
    /\bpresents(?:\s+the\s+unabridged\s+(?:audiobook\s+)?(?:edition\s+of)?)?[:,]?\s+(.+?)(?<!\b(?:narrated|read|performed|directed|published|produced))[,.]?\s+(?:written\s+)?by\s+([A-Z][A-Za-z.'\-\s,&]+?)(?=[.,;!?]|\s+(?:narrated|read|performed|copyright|published|unabridged|abridged)\b|$)/i
  );
  if (presentsTitleAuthor?.[1]) {
    title = cleanParsedField(presentsTitleAuthor[1]);
    if (authors.length === 0 && presentsTitleAuthor[2]) {
      authors = splitPersonNames(presentsTitleAuthor[2]);
    }
  }

  // Fallback: "<Publisher> presents <Title>, narrated/read/performed by <Narrator>" (no author credit)
  if (!title) {
    const presentsTitleNarrator = normalized.match(
      /\bpresents(?:\s+the\s+unabridged\s+(?:audiobook\s+)?(?:edition\s+of)?)?[:,]?\s+(.+?)[,.]?\s+(?:narrated|read|performed)\s+by\b/i
    );
    if (presentsTitleNarrator?.[1]) {
      title = cleanParsedField(presentsTitleNarrator[1]);
    }
  }

  // Fallback: "This is <Title>, by <Author>" or "<Title>, by <Author>, narrated by <Narrator>"
  if (!title) {
    const genericTitleAuthor = normalized.match(
      /(?:^|[.!?]\s+)(?:this\s+is\s+)?([A-Z][^.,;!?]{1,90}?)(?<!\b(?:narrated|read|performed|directed|published|produced))[,.]?\s+(?:written\s+)?by\s+([A-Z][A-Za-z.'\-\s,&]+?)(?=[.,;!?]|\s+(?:narrated|read|performed|copyright|published|unabridged|abridged)\b|$)/
    );
    if (genericTitleAuthor?.[1]) {
      const candidateTitle = cleanParsedField(
        genericTitleAuthor[1]
          .replace(/^(?:audible|recorded books|graphicaudio)\s+presents[:,]?\s*/i, '')
          .replace(/^this\s+is\s+/i, '')
      );
      if (
        candidateTitle &&
        !/^(?:audible|recorded books|copyright|this\s+audiobook)/i.test(candidateTitle)
      ) {
        title = candidateTitle;
      }
      if (authors.length === 0 && genericTitleAuthor[2]) {
        authors = splitPersonNames(genericTitleAuthor[2]);
      }
    }
  }

  // Series + Book number: "Book 1 of the Stormlight Archive" / "Mistborn, Book 2"
  const bookOfMatch = normalized.match(
    /\bbook\s+(\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:of|in)\s+(?:the\s+)?([A-Z][A-Za-z0-9'\-\s]{2,50}?)(?=[.,;!?]|\s+(?:by|written|narrated|read|performed)\b|$)/i
  );
  if (bookOfMatch?.[1] && bookOfMatch[2]) {
    const wordMap: Record<string, string> = {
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
    };
    const rawSeq = bookOfMatch[1].toLowerCase();
    seriesIndex = wordMap[rawSeq] ?? rawSeq;
    series = cleanParsedField(bookOfMatch[2].replace(/\s+series$/i, ''));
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
  'Return ONLY a valid JSON object matching this exact schema (use null or [] when not spoken/heard):',
  '{',
  '  "title": string | null,',
  '  "subtitle": string | null,',
  '  "authors": string[],',
  '  "narrators": string[],',
  '  "series": string | null,',
  '  "seriesIndex": string | null,',
  '  "publisher": string | null,',
  '  "publishedYear": number | null,',
  '  "abridged": boolean | null,',
  '  "dramatized": boolean | null,',
  '  "transcript": string',
  '}',
  'Rules:',
  '- Only extract details actually spoken in the audio (credits, title announcements, publisher/copyright).',
  '- Set "dramatized": true if GraphicAudio, "a movie in your mind", full-cast audio drama, or dramatized adaptation is announced.',
  '- Set "abridged": false if "unabridged" is announced, true if "abridged" is announced, null if not mentioned.',
  '- Keep "transcript" concise (verbatim spoken intro/outro credits).',
].join('\n');

function extractJsonObject(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  const jsonText =
    firstBrace >= 0 && lastBrace > firstBrace
      ? candidate.slice(firstBrace, lastBrace + 1)
      : candidate;
  return JSON.parse(jsonText) as Record<string, unknown>;
}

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
}): Promise<AudioIdentifyResult> {
  const startMs = Date.now();
  const fetchFn = params.fetchFn ?? fetch;
  const model = params.model.trim() || 'gemini-3.5-flash-lite';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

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
    }>(res);
    const rawText =
      data.candidates?.[0]?.content?.parts
        ?.map((p) => p.text ?? '')
        .join('\n')
        .trim() ?? '';

    if (!rawText) {
      throw new Error('Gemini API returned an empty response');
    }

    const parsed = extractJsonObject(rawText);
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
      elapsedMs: Date.now() - startMs,
    };
  } finally {
    cleanup();
  }
}

export async function identifyWithOpenAICompatible(params: {
  samples: AudioIdentifySample[];
  baseUrl: string;
  apiKey?: string | null;
  model: string;
  fetchFn?: FetchLike;
  signal?: AbortSignal;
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

  const transcripts: string[] = [];
  const modelsUrl = endpoint.replace(/\/audio\/transcriptions$/, '/models');
  for (const sample of params.samples) {
    const buildForm = () => {
      const form = new FormData();
      const copy = new Uint8Array(sample.bytes.byteLength);
      copy.set(sample.bytes);
      const blob = new Blob([copy.buffer], { type: sample.mimeType });
      form.append('file', blob, `${sample.role}.mp3`);
      form.append('model', model);
      form.append('response_format', 'json');
      return form;
    };

    const headers: Record<string, string> = {};
    if (params.apiKey?.trim()) {
      headers.Authorization = `Bearer ${params.apiKey.trim()}`;
    }

    let retriedAfterModelDownload = false;
    while (true) {
      const { signal, cleanup } = buildCombinedSignal(params.signal);
      try {
        const res = await fetchOpenAICompatibleSafe(
          endpoint,
          {
            method: 'POST',
            headers,
            body: buildForm(),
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
            await ensureSpeachesModelInstalled({
              modelsUrl,
              model,
              headers,
              fetchFn: params.fetchFn,
              signal: params.signal,
            });
            continue;
          }
          throw new AudioIdentifyError(
            `Transcription endpoint failed (HTTP ${res.status})${errText ? `: ${errText.slice(0, 200)}` : ''}`
          );
        }

        const contentType = res.headers.get('content-type') ?? '';
        let text = '';
        if (contentType.includes('application/json')) {
          const data = await readBoundedJson<{ text?: string }>(res);
          text = typeof data.text === 'string' ? data.text.trim() : '';
        } else {
          text = (await readBoundedText(res)).trim();
        }
        if (text) {
          transcripts.push(text);
        }
        break;
      } finally {
        cleanup();
      }
    }
  }

  const combinedTranscript = transcripts.join('\n\n').trim().slice(0, MAX_AUDIO_TRANSCRIPT_CHARS);
  const parsed = parseAudiobookCreditsTranscript(combinedTranscript);

  return {
    provider: 'openai_compatible',
    model,
    ...parsed,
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
  fetchFn?: FetchLike;
  signal?: AbortSignal;
}): Promise<AudioIdentifyResult> {
  const { settings } = params;
  if (!settings.enabled) {
    throw new Error('Audio intro identification is disabled. Enable it in Admin → Integrations.');
  }

  return audioIdentifyLimiter.run(async () => {
    const samples = await extractAudioIntroOutroSamples(params.trackPaths, {
      introSeconds: settings.introSeconds,
      outroSeconds: settings.outroSeconds,
      totalDurationSec: params.totalDurationSec,
      signal: params.signal,
    });

    if (settings.provider === 'gemini') {
      if (!settings.apiKey) {
        throw new Error('Gemini API key is not configured.');
      }
      return identifyWithGemini({
        samples,
        apiKey: settings.apiKey,
        model: settings.geminiModel,
        fetchFn: params.fetchFn,
        signal: params.signal,
      });
    }

    return identifyWithOpenAICompatible({
      samples,
      baseUrl: settings.openaiBaseUrl,
      apiKey: settings.apiKey,
      model: settings.openaiModel,
      fetchFn: params.fetchFn,
      signal: params.signal,
    });
  }, params.signal);
}
