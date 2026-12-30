import { eq } from 'drizzle-orm';
import type { AppConfig } from '../config';
import type { AppDatabase } from '../db';
import { appSettings } from '../db/schema';
import { getAudioIdentifyResolvedConfig } from './app-settings';

// Host-local Whisper hardware throughput benchmarks (intentionally excluded from server-to-server sync).
export const EBOOK_ALIGN_BENCHMARKS_KEY = 'ebook_align_benchmarks';

export type EbookAlignBenchmarkMode = 'fast' | 'full';
export type EbookAlignBenchmarkModel = 'tiny' | 'base';
type BucketKey = `${EbookAlignBenchmarkMode}:${EbookAlignBenchmarkModel}`;

const MAX_SAMPLES_PER_BUCKET = 10;
const MIN_BENCHMARK_AUDIO_SEC = 60;

interface StoredBucket {
  samples: number[];
  updatedAt: string;
}

interface StoredBenchmarks {
  whisperBaseUrl: string;
  buckets: Partial<Record<BucketKey, StoredBucket>>;
}

export interface EbookAlignBucketEstimate {
  estimatedSec: number;
  speedX: number;
  sampleCount: number;
}

export interface EbookAlignEstimatesResponse {
  totalAudioSec: number;
  estimates: {
    fast: {
      tiny: EbookAlignBucketEstimate | null;
      base: EbookAlignBucketEstimate | null;
    };
    full: {
      tiny: EbookAlignBucketEstimate | null;
      base: EbookAlignBucketEstimate | null;
    };
  };
}

export function normalizeWhisperBaseUrl(raw: string | null | undefined): string {
  const trimmed = (raw ?? '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const pathname = parsed.pathname.replace(/\/+$/, '');
    return `${parsed.protocol.toLowerCase()}//${parsed.host.toLowerCase()}${pathname}`;
  } catch {
    return trimmed.toLowerCase();
  }
}

export function resolveEbookAlignModelBucket(
  preferredModel: 'tiny' | 'base' | null | undefined,
  resolvedWhisperModel: string | null | undefined
): EbookAlignBenchmarkModel | null {
  if (preferredModel === 'tiny' || preferredModel === 'base') {
    return preferredModel;
  }
  const normalized = (resolvedWhisperModel ?? '').trim().toLowerCase();
  if (normalized === 'tiny' || normalized.startsWith('tiny.')) return 'tiny';
  if (normalized === 'base' || normalized.startsWith('base.')) return 'base';
  return null;
}

export function computeMedian(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid] ?? 0;
  }
  return ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

function readStoredBenchmarks(db: AppDatabase): StoredBenchmarks | null {
  const row = db
    .select({ valueJson: appSettings.valueJson })
    .from(appSettings)
    .where(eq(appSettings.key, EBOOK_ALIGN_BENCHMARKS_KEY))
    .get();
  if (!row) return null;

  try {
    const parsed = JSON.parse(row.valueJson) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const whisperBaseUrl = typeof parsed.whisperBaseUrl === 'string' ? parsed.whisperBaseUrl : '';
    const rawBuckets =
      parsed.buckets && typeof parsed.buckets === 'object' && !Array.isArray(parsed.buckets)
        ? (parsed.buckets as Record<string, unknown>)
        : {};
    const buckets: Partial<Record<BucketKey, StoredBucket>> = {};
    const validKeys: BucketKey[] = ['fast:tiny', 'fast:base', 'full:tiny', 'full:base'];
    for (const key of validKeys) {
      const entry = rawBuckets[key];
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const obj = entry as Record<string, unknown>;
      const rawSamples = Array.isArray(obj.samples) ? obj.samples : [];
      const samples = rawSamples
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0)
        .slice(-MAX_SAMPLES_PER_BUCKET);
      if (samples.length > 0) {
        buckets[key] = {
          samples,
          updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : '',
        };
      }
    }
    return { whisperBaseUrl, buckets };
  } catch {
    return null;
  }
}

export function recordEbookAlignBenchmark(
  db: AppDatabase,
  params: {
    whisperBaseUrl: string;
    mode: EbookAlignBenchmarkMode;
    model: EbookAlignBenchmarkModel | null;
    totalAudioSec: number;
    durationMs: number;
  }
): void {
  const { mode, model, totalAudioSec, durationMs } = params;
  if (!model) return;
  if (!Number.isFinite(totalAudioSec) || totalAudioSec < MIN_BENCHMARK_AUDIO_SEC) return;
  if (!Number.isFinite(durationMs) || durationMs <= 0) return;

  const speedX = totalAudioSec / (durationMs / 1000);
  if (!Number.isFinite(speedX) || speedX <= 0) return;

  const normalizedUrl = normalizeWhisperBaseUrl(params.whisperBaseUrl);
  if (!normalizedUrl) return;

  const existing = readStoredBenchmarks(db);
  const next: StoredBenchmarks =
    existing && existing.whisperBaseUrl === normalizedUrl
      ? { whisperBaseUrl: normalizedUrl, buckets: { ...existing.buckets } }
      : { whisperBaseUrl: normalizedUrl, buckets: {} };

  const key: BucketKey = `${mode}:${model}`;
  const prevSamples = next.buckets[key]?.samples ?? [];
  const roundedSpeedX = Math.max(0.01, Math.round(speedX * 100) / 100);
  const nowIso = new Date().toISOString();
  next.buckets[key] = {
    samples: [...prevSamples, roundedSpeedX].slice(-MAX_SAMPLES_PER_BUCKET),
    updatedAt: nowIso,
  };

  db.insert(appSettings)
    .values({
      key: EBOOK_ALIGN_BENCHMARKS_KEY,
      valueJson: JSON.stringify(next),
      updatedAt: nowIso,
    })
    .onConflictDoUpdate({
      target: appSettings.key,
      set: {
        valueJson: JSON.stringify(next),
        updatedAt: nowIso,
      },
    })
    .run();
}

function buildBucketEstimate(
  bucket: StoredBucket | undefined,
  totalAudioSec: number
): EbookAlignBucketEstimate | null {
  if (!bucket || bucket.samples.length === 0) return null;
  if (!Number.isFinite(totalAudioSec) || totalAudioSec <= 0) return null;

  const speedX = computeMedian(bucket.samples);
  if (!Number.isFinite(speedX) || speedX <= 0) return null;

  return {
    estimatedSec: Math.max(1, Math.round(totalAudioSec / speedX)),
    speedX: Math.round(speedX * 100) / 100,
    sampleCount: bucket.samples.length,
  };
}

export function getEbookAlignEstimates(
  db: AppDatabase,
  config: AppConfig,
  totalAudioSec: number
): EbookAlignEstimatesResponse {
  const safeAudioSec = Number.isFinite(totalAudioSec) && totalAudioSec > 0 ? totalAudioSec : 0;
  const audioCfg = getAudioIdentifyResolvedConfig(db, config);
  const currentUrl = normalizeWhisperBaseUrl(audioCfg.openaiBaseUrl);
  const stored = readStoredBenchmarks(db);

  if (!stored || !currentUrl || stored.whisperBaseUrl !== currentUrl) {
    return {
      totalAudioSec: safeAudioSec,
      estimates: {
        fast: { tiny: null, base: null },
        full: { tiny: null, base: null },
      },
    };
  }

  return {
    totalAudioSec: safeAudioSec,
    estimates: {
      fast: {
        tiny: buildBucketEstimate(stored.buckets['fast:tiny'], safeAudioSec),
        base: buildBucketEstimate(stored.buckets['fast:base'], safeAudioSec),
      },
      full: {
        tiny: buildBucketEstimate(stored.buckets['full:tiny'], safeAudioSec),
        base: buildBucketEstimate(stored.buckets['full:base'], safeAudioSec),
      },
    },
  };
}
