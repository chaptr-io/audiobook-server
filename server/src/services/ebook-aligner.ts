import { existsSync, mkdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { and, asc, eq, isNull } from 'drizzle-orm';
import type { AppConfig } from '../config';
import type { AppDatabase } from '../db';
import {
  bookEbookAlignments,
  type BookEbookAlignmentRow,
  bookEbooks,
  books,
  tracks,
} from '../db/schema';
import { getAudioIdentifyResolvedConfig } from '../lib/app-settings';
import type { FetchLike } from '../lib/audible';
import {
  ensureVulkanWhisperModelLoaded,
  fetchOpenAICompatibleSafe,
  isVulkanWhisperBaseUrl,
  validateAudioIdentifyBaseUrlSyntax,
} from '../lib/audio-identify';
import {
  alignTranscriptToEpubSentences,
  type EbookAlignmentMapV1,
  type TranscriptSegment,
} from '../lib/ebook-align-algorithm';
import {
  recordEbookAlignBenchmark,
  resolveEbookAlignModelBucket,
} from '../lib/ebook-align-benchmarks';
import {
  ALIGNMENT_SIDECAR_FILENAME,
  resolveBookEbookAbsPath,
  resolveBookFolderDirForSidecar,
} from '../lib/ebook-files';
import { isEpubFormat, MAX_EBOOK_BYTES } from '../lib/ebook-formats';
import { readBoundedStreamText } from '../lib/concurrency';
import { FFMPEG_FILE_PROTOCOL_ARGS } from '../lib/ffmpeg-safety';
import { readStreamWithLimit } from '../lib/read-body';
import { killSubprocessWithEscalation } from '../lib/spawn-utils';
import { MEDIA_PRIORITY_BACKGROUND, mediaSubprocessLimiter } from '../lib/media-concurrency';
import { extractEpubSentences } from '../lib/epub-text-extract';
import { isRealPathInsideAnyRoot, resolvePathInsideRoot } from '../lib/path-safety';
import { pickBookVersion, listBookVersions } from './book-versions';
import { getBookRootDir } from './libraries';

const FULL_CHUNK_DURATION_SEC = 900; // 15 minutes per Whisper request in full mode
const FAST_ANCHOR_INTERVAL_SEC = 120; // Sample one 15s anchor every 2 minutes in fast mode
const FAST_ANCHOR_CLIP_SEC = 15;
const WHISPER_REQUEST_TIMEOUT_MS = 10 * 60 * 1000; // 10 minutes per chunk

export type EbookAlignMode = 'fast' | 'full';

function isLocalWhisperBaseUrl(baseUrl: string): boolean {
  try {
    const host = new URL(baseUrl).hostname.toLowerCase();
    return (
      host === 'whisper' ||
      host === 'whisper-nvidia' ||
      host === 'whisper-vulkan' ||
      host === 'localhost' ||
      host === '127.0.0.1'
    );
  } catch {
    return false;
  }
}

function normalizeIsoLanguage(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) return null;
  if (cleaned === 'english' || cleaned.startsWith('en-') || cleaned === 'en') return 'en';
  if (/^[a-z]{2}$/.test(cleaned)) return cleaned;
  const prefix = cleaned.match(/^([a-z]{2})[-_]/);
  return prefix?.[1] ?? null;
}

/**
 * Picks a fast Whisper model (`base.en` / `base`) for forced alignment on local Whisper
 * when the configured Audio Intro ID model is a heavy `large`/`medium` model.
 */
function resolveAlignmentWhisperModel(
  baseUrl: string,
  configuredModel: string,
  languageCode: string | null,
  preferredModel?: 'tiny' | 'base' | null
): string {
  const trimmed = configuredModel.trim() || 'whisper-1';
  if (!isLocalWhisperBaseUrl(baseUrl)) {
    return trimmed;
  }
  if (preferredModel === 'tiny') {
    return isVulkanWhisperBaseUrl(baseUrl) ? 'tiny' : languageCode === 'en' ? 'tiny.en' : 'tiny';
  }
  if (preferredModel === 'base') {
    return isVulkanWhisperBaseUrl(baseUrl) ? 'base' : languageCode === 'en' ? 'base.en' : 'base';
  }
  const lower = trimmed.toLowerCase();
  if (lower.includes('large') || lower.includes('medium') || lower === 'whisper-1') {
    return isVulkanWhisperBaseUrl(baseUrl) ? 'tiny' : languageCode === 'en' ? 'tiny.en' : 'tiny';
  }
  return trimmed;
}

export interface EbookAlignProgressUpdate {
  percent: number;
  stage: string;
  currentFile?: string | null;
}

export interface AlignBookEbookResult {
  row: BookEbookAlignmentRow;
  alignment: EbookAlignmentMapV1;
  stats: {
    mode: EbookAlignMode;
    totalSentences: number;
    spineCount: number;
    chunksProcessed: number;
    transcriptSegments: number;
    totalAudioSec: number;
    durationMs: number;
    whisperModel: string;
  };
}

function formatShortDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${rem}s`;
  return `${rem}s`;
}

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(rem)}` : `${m}:${pad(rem)}`;
}

function sanitizeVersionIdForFilename(versionId: string): string {
  return versionId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'primary';
}

export function resolveAlignmentAbsPath(config: AppConfig, alignmentPath: string): string | null {
  const abs = resolvePathInsideRoot(config.ebooksDir, alignmentPath, { strict: true });
  if (!abs) return null;
  if (!isRealPathInsideAnyRoot([config.ebooksDir], abs)) return null;
  return abs;
}

function writeJsonAtomically(targetAbsPath: string, data: string): void {
  const dir = dirname(targetAbsPath);
  mkdirSync(dir, { recursive: true });
  const tmpPath = join(
    dir,
    `.align-tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );
  try {
    writeFileSync(tmpPath, data, 'utf8');
    renameSync(tmpPath, targetAbsPath);
  } catch (err) {
    try {
      if (existsSync(tmpPath)) unlinkSync(tmpPath);
    } catch {
      // ignore
    }
    throw err;
  }
}

async function sliceAudioChunk(
  inputAbsPath: string,
  startSec: number,
  durationSec: number,
  format: 'wav' | 'mp3',
  signal?: AbortSignal
): Promise<Uint8Array> {
  if (signal?.aborted) {
    throw new DOMException('Alignment cancelled', 'AbortError');
  }
  return mediaSubprocessLimiter.run(
    async () => {
      if (signal?.aborted) {
        throw new DOMException('Alignment cancelled', 'AbortError');
      }
      const codecArgs =
        format === 'wav' ? ['-acodec', 'pcm_s16le', '-f', 'wav'] : ['-b:a', '64k', '-f', 'mp3'];
      const proc = Bun.spawn(
        [
          'ffmpeg',
          '-hide_banner',
          '-loglevel',
          'error',
          ...FFMPEG_FILE_PROTOCOL_ARGS,
          '-ss',
          String(Math.max(0, startSec)),
          '-t',
          String(Math.max(1, durationSec)),
          '-i',
          inputAbsPath,
          '-vn',
          '-ac',
          '1',
          '-ar',
          '16000',
          ...codecArgs,
          'pipe:1',
        ],
        {
          stdout: 'pipe',
          stderr: 'pipe',
        }
      );

      const SLICE_TIMEOUT_MS = 120_000;
      let clearKillEscalation: () => void = () => {};
      let terminated = false;
      let timedOut = false;
      const terminate = () => {
        if (!terminated) {
          terminated = true;
          clearKillEscalation = killSubprocessWithEscalation(proc);
        }
      };
      const onAbort = () => terminate();
      const timeout = setTimeout(() => {
        timedOut = true;
        terminate();
      }, SLICE_TIMEOUT_MS);
      timeout.unref?.();
      signal?.addEventListener('abort', onAbort, { once: true });

      try {
        const MAX_SLICE_STDOUT_BYTES = 64 * 1024 * 1024;
        const MAX_SLICE_STDERR_BYTES = 64 * 1024;
        const [stdoutBytes, stderrText, exitCode] = await Promise.all([
          readStreamWithLimit(proc.stdout, MAX_SLICE_STDOUT_BYTES),
          readBoundedStreamText(proc.stderr, MAX_SLICE_STDERR_BYTES).catch(() => ''),
          proc.exited,
        ]);
        if (signal?.aborted) {
          throw new DOMException('Alignment cancelled', 'AbortError');
        }
        if (timedOut) {
          throw new Error(`ffmpeg slice timed out after ${SLICE_TIMEOUT_MS}ms`);
        }
        if (exitCode !== 0) {
          throw new Error(
            `ffmpeg slice failed (code ${exitCode}): ${stderrText.trim().slice(0, 200)}`
          );
        }
        return stdoutBytes;
      } finally {
        clearTimeout(timeout);
        clearKillEscalation();
        signal?.removeEventListener('abort', onAbort);
      }
    },
    signal,
    MEDIA_PRIORITY_BACKGROUND
  );
}

async function transcribeChunkWithWhisper(params: {
  endpoint: string;
  model: string;
  apiKey: string | null;
  language: string | null;
  chunkBytes: Uint8Array;
  chunkFormat: 'wav' | 'mp3';
  chunkDurationSec: number;
  chunkOffsetSec: number;
  fetchFn?: FetchLike;
  signal?: AbortSignal;
}): Promise<TranscriptSegment[]> {
  const form = new FormData();
  const copy = new Uint8Array(params.chunkBytes.byteLength);
  copy.set(params.chunkBytes);
  const mime = params.chunkFormat === 'wav' ? 'audio/wav' : 'audio/mpeg';
  const filename = params.chunkFormat === 'wav' ? 'chunk.wav' : 'chunk.mp3';
  form.append('file', new Blob([copy.buffer], { type: mime }), filename);
  form.append('model', params.model);
  form.append('response_format', 'verbose_json');
  form.append('temperature', '0');
  if (params.language) {
    form.append('language', params.language);
  }
  form.append('timestamp_granularities[]', 'segment');

  const headers: Record<string, string> = {};
  if (params.apiKey?.trim()) {
    headers.Authorization = `Bearer ${params.apiKey.trim()}`;
  }

  const controller = new AbortController();
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, WHISPER_REQUEST_TIMEOUT_MS);
  const onOuterAbort = () => controller.abort();
  params.signal?.addEventListener('abort', onOuterAbort, { once: true });

  try {
    const res = await fetchOpenAICompatibleSafe(
      params.endpoint,
      {
        method: 'POST',
        headers,
        body: form,
        signal: controller.signal,
      },
      params.fetchFn
    );
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(
        `Whisper transcription failed (HTTP ${res.status}): ${errText.trim().slice(0, 240)}`
      );
    }
    const payload = (await res.json()) as {
      text?: string;
      segments?: Array<{ start?: number; end?: number; text?: string }>;
    };

    const segments: TranscriptSegment[] = [];
    if (Array.isArray(payload.segments) && payload.segments.length > 0) {
      for (const seg of payload.segments) {
        const text = (seg.text ?? '').trim();
        if (!text) continue;
        const start = Number.isFinite(seg.start) ? Number(seg.start) : 0;
        const end = Number.isFinite(seg.end) ? Number(seg.end) : start + 1;
        segments.push({
          startSec: params.chunkOffsetSec + Math.max(0, start),
          endSec: params.chunkOffsetSec + Math.max(start + 0.05, end),
          text,
        });
      }
    } else if (typeof payload.text === 'string' && payload.text.trim()) {
      segments.push({
        startSec: params.chunkOffsetSec,
        endSec: params.chunkOffsetSec + params.chunkDurationSec,
        text: payload.text.trim(),
      });
    }
    return segments;
  } catch (err) {
    if (timedOut && !params.signal?.aborted) {
      throw new Error('Whisper transcription request timed out');
    }
    throw err;
  } finally {
    clearTimeout(timeout);
    params.signal?.removeEventListener('abort', onOuterAbort);
  }
}

export async function alignBookEbook(params: {
  db: AppDatabase;
  config: AppConfig;
  bookId: string;
  ebookId?: string | null;
  versionId?: string | null;
  mode?: EbookAlignMode;
  model?: 'tiny' | 'base' | null;
  fetchFn?: FetchLike;
  signal?: AbortSignal;
  onProgress?: (update: EbookAlignProgressUpdate) => void;
}): Promise<AlignBookEbookResult> {
  const { db, config, bookId, signal, onProgress } = params;
  const mode: EbookAlignMode = params.mode ?? 'fast';
  const customFetchFn = params.fetchFn;
  const startedMs = Date.now();

  const book = db.select().from(books).where(eq(books.id, bookId)).get();
  if (!book || book.trashedAt) {
    throw new Error('Book not found');
  }

  const allBookEbooks = db
    .select()
    .from(bookEbooks)
    .where(eq(bookEbooks.bookId, bookId))
    .all()
    .sort(
      (a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.createdAt.localeCompare(b.createdAt)
    );
  const ebook = params.ebookId
    ? (allBookEbooks.find((e) => e.id === params.ebookId) ?? null)
    : (allBookEbooks.find((e) => isEpubFormat({ filename: e.filename, mimeType: e.mimeType })) ??
      allBookEbooks[0] ??
      null);
  if (!ebook) {
    throw new Error('Book does not have a companion EPUB attached');
  }
  if (!isEpubFormat({ filename: ebook.filename, mimeType: ebook.mimeType })) {
    throw new Error('Audio alignment is currently supported for EPUB ebooks only');
  }

  const epubAbsPath = resolveBookEbookAbsPath(db, config, book, ebook);
  if (!epubAbsPath || !existsSync(epubAbsPath)) {
    throw new Error('Companion EPUB file not found on disk');
  }

  const audioCfg = getAudioIdentifyResolvedConfig(db, config);
  const rawBaseUrl = audioCfg.openaiBaseUrl.trim().replace(/\/+$/, '');
  if (!rawBaseUrl) {
    throw new Error(
      'Whisper / OpenAI-compatible transcription URL is not configured in Admin → Integrations.'
    );
  }
  validateAudioIdentifyBaseUrlSyntax(rawBaseUrl);
  const whisperEndpoint = rawBaseUrl.endsWith('/audio/transcriptions')
    ? rawBaseUrl
    : `${rawBaseUrl}/audio/transcriptions`;
  const languageCode = normalizeIsoLanguage(book.language) ?? 'en';
  const whisperModel = resolveAlignmentWhisperModel(
    rawBaseUrl,
    audioCfg.openaiModel,
    languageCode,
    params.model ?? null
  );

  // Hot-load fast Vulkan GGML model (e.g., ggml-base.en.bin) when using whisper-vulkan
  if (isVulkanWhisperBaseUrl(rawBaseUrl)) {
    const baseHeaders: Record<string, string> = {};
    if (audioCfg.apiKey?.trim()) {
      baseHeaders.Authorization = `Bearer ${audioCfg.apiKey.trim()}`;
    }
    onProgress?.({ percent: 1, stage: `Preparing ${whisperModel} on Whisper Vulkan…` });
    await ensureVulkanWhisperModelLoaded({
      baseUrl: rawBaseUrl,
      model: whisperModel,
      headers: baseHeaders,
      modelsDir: '/whisper-models',
      fetchFn: customFetchFn,
      signal,
    });
  }

  const allVersions = listBookVersions(db, book.id, { includeTrashed: false });
  const activeVersion = pickBookVersion(allVersions, {
    requestedVersionId: params.versionId ?? null,
    userPreferredVersionId: null,
  });
  const effectiveVersionId = activeVersion?.id ?? 'primary';

  const bookTracks = db
    .select()
    .from(tracks)
    .where(
      activeVersion
        ? and(
            eq(tracks.bookId, book.id),
            eq(tracks.versionId, activeVersion.id),
            isNull(tracks.missingAt)
          )
        : and(eq(tracks.bookId, book.id), isNull(tracks.missingAt))
    )
    .orderBy(asc(tracks.trackIndex))
    .all();

  if (bookTracks.length === 0) {
    throw new Error('Book has no active audio tracks to align');
  }

  // Stage 1: Extract EPUB sentences (bound file size & release raw buffer before Whisper loop)
  onProgress?.({
    percent: 2,
    stage: 'Extracting EPUB text & chapters…',
    currentFile: ebook.filename,
  });
  const epubStat = statSync(epubAbsPath);
  if (epubStat.size > MAX_EBOOK_BYTES) {
    throw new Error(
      `EPUB file exceeds maximum supported size (${Math.round(MAX_EBOOK_BYTES / (1024 * 1024))} MiB)`
    );
  }
  let epubBytes: Uint8Array | null = new Uint8Array(await readFile(epubAbsPath));
  const extracted = await extractEpubSentences(epubBytes);
  epubBytes = null;
  if (extracted.sentences.length === 0) {
    throw new Error('Could not extract readable text sentences from the EPUB');
  }
  onProgress?.({
    percent: 4,
    stage: `Extracted ${extracted.sentences.length.toLocaleString()} EPUB sentences (${extracted.spineCount} sections)`,
    currentFile: ebook.filename,
  });

  // Stage 2: Build chunk plan across all tracks
  const rootDir = resolve(getBookRootDir(db, config, book));
  const trackEntries: Array<{
    trackAbsPath: string;
    startOffsetSec: number;
    durationSec: number;
  }> = [];

  let totalBookDurationSec = 0;
  for (const track of bookTracks) {
    const trackAbs = resolvePathInsideRoot(rootDir, track.relativePath, { strict: true });
    if (!trackAbs || !isRealPathInsideAnyRoot([rootDir], trackAbs) || !existsSync(trackAbs)) {
      throw new Error(`Audio track file missing on disk: ${track.filename}`);
    }
    const trackDur = Math.max(1, track.durationSec || 0);
    trackEntries.push({
      trackAbsPath: trackAbs,
      startOffsetSec: totalBookDurationSec,
      durationSec: trackDur,
    });
    totalBookDurationSec += trackDur;
  }

  const chunks: Array<{
    trackAbsPath: string;
    trackStartSec: number;
    durationSec: number;
    overallOffsetSec: number;
  }> = [];

  if (mode === 'fast' && totalBookDurationSec > FAST_ANCHOR_INTERVAL_SEC * 2) {
    // Fast anchor-sampled mode: sample one 15s clip every ~3 minutes across the book
    const sampleTimes: number[] = [15];
    for (
      let t = FAST_ANCHOR_INTERVAL_SEC;
      t < totalBookDurationSec - FAST_ANCHOR_CLIP_SEC - 10;
      t += FAST_ANCHOR_INTERVAL_SEC
    ) {
      sampleTimes.push(t);
    }
    const tailSample = Math.max(0, totalBookDurationSec - FAST_ANCHOR_CLIP_SEC - 15);
    if (tailSample > sampleTimes[sampleTimes.length - 1]! + 30) {
      sampleTimes.push(tailSample);
    }

    for (const sampleOverallSec of sampleTimes) {
      const entry =
        trackEntries.find(
          (tr) =>
            sampleOverallSec >= tr.startOffsetSec &&
            sampleOverallSec < tr.startOffsetSec + tr.durationSec
        ) ?? trackEntries[trackEntries.length - 1]!;
      const localStart = Math.max(0, sampleOverallSec - entry.startOffsetSec);
      const clipLen = Math.min(FAST_ANCHOR_CLIP_SEC, Math.max(2, entry.durationSec - localStart));
      chunks.push({
        trackAbsPath: entry.trackAbsPath,
        trackStartSec: localStart,
        durationSec: clipLen,
        overallOffsetSec: entry.startOffsetSec + localStart,
      });
    }
  } else {
    // Full mode: 15-minute chunks (never splitting <=15m chapter tracks in half)
    for (const entry of trackEntries) {
      for (let pos = 0; pos < entry.durationSec; pos += FULL_CHUNK_DURATION_SEC) {
        const len = Math.min(FULL_CHUNK_DURATION_SEC, entry.durationSec - pos);
        chunks.push({
          trackAbsPath: entry.trackAbsPath,
          trackStartSec: pos,
          durationSec: len,
          overallOffsetSec: entry.startOffsetSec + pos,
        });
      }
    }
  }

  // Stage 3: Transcribe chunks with pipelined ffmpeg pre-slicing so GPU stays saturated.
  // Use an inner AbortController so any Whisper/cancel error aborts and awaits in-flight pre-slices
  // instead of crashing the server via unhandledRejection (`F-09`).
  const chunkFormat: 'wav' | 'mp3' = isLocalWhisperBaseUrl(rawBaseUrl) ? 'wav' : 'mp3';
  const allSegments: TranscriptSegment[] = [];
  const sliceAbortController = new AbortController();
  const onParentAbort = () => {
    sliceAbortController.abort(
      signal?.reason ?? new DOMException('Alignment cancelled', 'AbortError')
    );
  };
  if (signal?.aborted) {
    onParentAbort();
  } else {
    signal?.addEventListener('abort', onParentAbort, { once: true });
  }
  const launchSlice = (chunkIdx: number): Promise<Uint8Array> => {
    const target = chunks[chunkIdx]!;
    const p = sliceAudioChunk(
      target.trackAbsPath,
      target.trackStartSec,
      target.durationSec,
      chunkFormat,
      sliceAbortController.signal
    );
    // Attach no-op rejection observer immediately so exits/aborts never trigger unhandledRejection.
    p.catch(() => {});
    return p;
  };
  let nextSlicePromise: Promise<Uint8Array> | null = chunks.length > 0 ? launchSlice(0) : null;

  const modeLabel = mode === 'fast' ? 'anchor' : 'chunk';
  const modeTitle = mode === 'fast' ? 'Fast Anchor' : 'Full Book';
  const transcribeStartedMs = Date.now();
  try {
    for (let i = 0; i < chunks.length; i++) {
      if (signal?.aborted) {
        throw new DOMException('Alignment cancelled', 'AbortError');
      }
      const chunk = chunks[i]!;
      const activeSlicePromise = nextSlicePromise!;
      nextSlicePromise = null;
      const audioBytes = await activeSlicePromise;

      // Pre-slice the next chunk in parallel while Whisper transcribes this one on GPU
      nextSlicePromise = i + 1 < chunks.length ? launchSlice(i + 1) : null;

      const pct = Math.min(92, Math.round(5 + (i / Math.max(1, chunks.length)) * 87));
      let etaSuffix = '';
      if (i >= 2) {
        const elapsedSec = (Date.now() - transcribeStartedMs) / 1000;
        const secPerChunk = elapsedSec / i;
        const remainingSec = secPerChunk * (chunks.length - i);
        if (Number.isFinite(remainingSec) && remainingSec >= 1) {
          etaSuffix = ` · ~${formatShortDuration(remainingSec)} left`;
        }
      }
      onProgress?.({
        percent: pct,
        stage: `${modeTitle} (${whisperModel}): ${modeLabel} ${i + 1}/${chunks.length}${etaSuffix}`,
        currentFile: `@ ${formatClock(chunk.overallOffsetSec)} / ${formatClock(totalBookDurationSec)} · ${allSegments.length.toLocaleString()} segments`,
      });

      const segs = await transcribeChunkWithWhisper({
        endpoint: whisperEndpoint,
        model: whisperModel,
        apiKey: audioCfg.apiKey,
        language: languageCode,
        chunkBytes: audioBytes,
        chunkFormat,
        chunkDurationSec: chunk.durationSec,
        chunkOffsetSec: chunk.overallOffsetSec,
        fetchFn: customFetchFn,
        signal,
      });
      allSegments.push(...segs);
    }
  } finally {
    signal?.removeEventListener('abort', onParentAbort);
    sliceAbortController.abort();
    if (nextSlicePromise) {
      await nextSlicePromise.catch(() => {});
    }
  }

  // Stage 4: Run anchor-based monotonic alignment
  onProgress?.({
    percent: 94,
    stage: `Matching ${allSegments.length.toLocaleString()} transcript segments to ${extracted.sentences.length.toLocaleString()} EPUB sentences…`,
    currentFile: `${modeTitle} · ${whisperModel}`,
  });
  const alignment = alignTranscriptToEpubSentences({
    bookId: book.id,
    versionId: effectiveVersionId,
    ebookSha256: ebook.sha256,
    sentences: extracted.sentences,
    segments: allSegments,
    interpolateBetweenAnchors: mode === 'fast',
  });

  if (alignment.cues.length === 0) {
    throw new Error(
      'Alignment produced 0 matched sentences. Check that the EPUB matches this audiobook and that Whisper returned a transcript.'
    );
  }

  // Stage 5: Persist alignment JSON to DATA_DIR cache + optional book-folder sidecar (`alignment.json`)
  const safeEbookId = sanitizeVersionIdForFilename(ebook.id);
  const alignmentRelPath = `${book.id}/alignment-${safeEbookId}-${sanitizeVersionIdForFilename(effectiveVersionId)}.json`;
  const alignmentAbsPath = resolveAlignmentAbsPath(config, alignmentRelPath);
  if (!alignmentAbsPath) {
    throw new Error('Failed to resolve safe alignment output path');
  }
  const serializedAlignment = JSON.stringify(alignment);
  writeJsonAtomically(alignmentAbsPath, serializedAlignment);

  // Also write sidecar `alignment.json` alongside audio files for folder-based books (primary version & primary ebook)
  if ((!activeVersion || activeVersion.isPrimary) && ebook.isPrimary) {
    const bookDirAbs = resolveBookFolderDirForSidecar(rootDir, book.relativePath);
    if (bookDirAbs) {
      const sidecarAbs = resolve(bookDirAbs, ALIGNMENT_SIDECAR_FILENAME);
      if (isRealPathInsideAnyRoot([rootDir], sidecarAbs)) {
        try {
          writeJsonAtomically(sidecarAbs, serializedAlignment);
        } catch {
          // Ignore read-only library mounts; DATA_DIR copy remains authoritative
        }
      }
    }
  }

  const nowIso = new Date().toISOString();
  const durationMs = Date.now() - startedMs;
  const row: BookEbookAlignmentRow = {
    bookId: book.id,
    ebookId: ebook.id,
    versionId: effectiveVersionId,
    ebookSha256: ebook.sha256,
    status: 'ready',
    alignmentPath: alignmentRelPath,
    cueCount: alignment.cues.length,
    matchedRatio: alignment.matchedRatio,
    whisperModel,
    durationMs,
    error: null,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  db.insert(bookEbookAlignments)
    .values(row)
    .onConflictDoUpdate({
      target: [bookEbookAlignments.ebookId, bookEbookAlignments.versionId],
      set: {
        bookId: row.bookId,
        ebookSha256: row.ebookSha256,
        status: row.status,
        alignmentPath: row.alignmentPath,
        cueCount: row.cueCount,
        matchedRatio: row.matchedRatio,
        whisperModel: row.whisperModel,
        durationMs: row.durationMs,
        error: null,
        updatedAt: row.updatedAt,
      },
    })
    .run();

  try {
    recordEbookAlignBenchmark(db, {
      whisperBaseUrl: rawBaseUrl,
      mode,
      model: resolveEbookAlignModelBucket(params.model ?? null, whisperModel),
      totalAudioSec: totalBookDurationSec,
      durationMs,
    });
  } catch {
    // Non-fatal: benchmark persistence must never fail a completed alignment
  }

  onProgress?.({
    percent: 100,
    stage: `Aligned ${alignment.cues.length.toLocaleString()}/${extracted.sentences.length.toLocaleString()} sentences (${Math.round(alignment.matchedRatio * 100)}%)`,
    currentFile: `${modeTitle} · ${whisperModel} · ${formatShortDuration(durationMs / 1000)}`,
  });
  return {
    row,
    alignment,
    stats: {
      mode,
      totalSentences: extracted.sentences.length,
      spineCount: extracted.spineCount,
      chunksProcessed: chunks.length,
      transcriptSegments: allSegments.length,
      totalAudioSec: totalBookDurationSec,
      durationMs,
      whisperModel,
    },
  };
}
