import type { AudioIdentifyProvider, AudioIdentifyResolvedConfig } from '../app-settings';
import type { FetchLike } from '../audible';
import { type AudioIdentifyLibraryHints, canonicalizePersonNames } from '../audio-identify-hints';
import { createConcurrencyLimiter } from '../concurrency';
import { normalizeStringList } from '../metadata-utils';
import {
  buildCombinedSignal,
  fetchOpenAICompatibleSafe,
  formatSampleSizeKb,
  readBoundedJson,
  readBoundedText,
  validateAudioIdentifyBaseUrlSyntax,
} from './http';
import { extractAudioIntroOutroSamples } from './sample-extract';
import { parseAudiobookCreditsTranscript, repairWhisperMidWordBreaks } from './transcript-clean';
import {
  AudioIdentifyError,
  type AudioIdentifyProgressUpdate,
  type AudioIdentifyResult,
  type AudioIdentifySample,
  type AudioIdentifyStats,
  type AudioIdentifyTokenUsage,
  type GeminiModelOption,
  MAX_API_RESPONSE_BYTES,
  MAX_AUDIO_TRANSCRIPT_CHARS,
} from './types';
import {
  ensureVulkanWhisperModelLoaded,
  isVulkanWhisperBaseUrl,
  VULKAN_MODELS_DIR,
} from './vulkan-whisper';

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
