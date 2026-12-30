import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { createTestContext, type TestContext } from '../../tests/helpers/test-app';
import { setAudioIdentifySettings } from './app-settings';
import {
  computeMedian,
  getEbookAlignEstimates,
  normalizeWhisperBaseUrl,
  recordEbookAlignBenchmark,
  resolveEbookAlignModelBucket,
} from './ebook-align-benchmarks';

describe('ebook-align-benchmarks', () => {
  let ctx: TestContext;

  beforeEach(() => {
    ctx = createTestContext();
    setAudioIdentifySettings(ctx.deps.db, ctx.config, {
      openaiBaseUrl: 'http://whisper-vulkan:8000/v1',
    });
  });

  afterEach(() => {
    ctx.cleanup();
  });

  it('returns null for all buckets on cold start before any job completes', () => {
    const res = getEbookAlignEstimates(ctx.deps.db, ctx.config, 45120);
    expect(res.totalAudioSec).toBe(45120);
    expect(res.estimates).toEqual({
      fast: { tiny: null, base: null },
      full: { tiny: null, base: null },
    });
  });

  it('records strict per-(mode, model) benchmarks and scales estimates by book duration', () => {
    // Real-world reference: 12h 32m (45,120s) book: tiny full took 5m 0s (300s), base full took 8m 14s (494s)
    recordEbookAlignBenchmark(ctx.deps.db, {
      whisperBaseUrl: 'http://whisper-vulkan:8000/v1/',
      mode: 'full',
      model: 'tiny',
      totalAudioSec: 45120,
      durationMs: 300_000,
    });

    const afterTiny = getEbookAlignEstimates(ctx.deps.db, ctx.config, 45120);
    expect(afterTiny.estimates.full.tiny).toEqual({
      estimatedSec: 300,
      speedX: 150.4,
      sampleCount: 1,
    });
    expect(afterTiny.estimates.full.base).toBeNull();
    expect(afterTiny.estimates.fast.tiny).toBeNull();
    expect(afterTiny.estimates.fast.base).toBeNull();

    // Half-length book (6h 16m = 22,560s) should estimate half the time (~150s)
    const halfBook = getEbookAlignEstimates(ctx.deps.db, ctx.config, 22560);
    expect(halfBook.estimates.full.tiny?.estimatedSec).toBe(150);

    // Now record base full
    recordEbookAlignBenchmark(ctx.deps.db, {
      whisperBaseUrl: 'http://whisper-vulkan:8000/v1',
      mode: 'full',
      model: 'base',
      totalAudioSec: 45120,
      durationMs: 494_000,
    });

    const afterBoth = getEbookAlignEstimates(ctx.deps.db, ctx.config, 45120);
    expect(afterBoth.estimates.full.tiny?.estimatedSec).toBe(300);
    expect(afterBoth.estimates.full.base?.estimatedSec).toBe(494);
    expect(afterBoth.estimates.full.base?.sampleCount).toBe(1);
    expect(afterBoth.estimates.fast.tiny).toBeNull();
    expect(afterBoth.estimates.fast.base).toBeNull();
  });

  it('caps rolling history at 10 samples and uses median to resist outliers', () => {
    // 10 runs at 100x, plus 1 outlier at 10x (which gets pushed into the window)
    for (let i = 0; i < 12; i++) {
      const durationMs = i === 11 ? 360_000 : 36_000; // 10x outlier vs 100x normal for 1h audio
      recordEbookAlignBenchmark(ctx.deps.db, {
        whisperBaseUrl: 'http://whisper-vulkan:8000/v1',
        mode: 'fast',
        model: 'tiny',
        totalAudioSec: 3600,
        durationMs,
      });
    }

    const res = getEbookAlignEstimates(ctx.deps.db, ctx.config, 3600);
    expect(res.estimates.fast.tiny).toEqual({
      estimatedSec: 36,
      speedX: 100,
      sampleCount: 10,
    });
  });

  it('ignores trivially short clips (< 60s) and invalid durations', () => {
    recordEbookAlignBenchmark(ctx.deps.db, {
      whisperBaseUrl: 'http://whisper-vulkan:8000/v1',
      mode: 'fast',
      model: 'tiny',
      totalAudioSec: 30,
      durationMs: 5_000,
    });
    recordEbookAlignBenchmark(ctx.deps.db, {
      whisperBaseUrl: 'http://whisper-vulkan:8000/v1',
      mode: 'full',
      model: 'base',
      totalAudioSec: 3600,
      durationMs: 0,
    });
    recordEbookAlignBenchmark(ctx.deps.db, {
      whisperBaseUrl: 'http://whisper-vulkan:8000/v1',
      mode: 'full',
      model: null,
      totalAudioSec: 3600,
      durationMs: 10_000,
    });

    const res = getEbookAlignEstimates(ctx.deps.db, ctx.config, 3600);
    expect(res.estimates).toEqual({
      fast: { tiny: null, base: null },
      full: { tiny: null, base: null },
    });
  });

  it('invalidates and resets stored benchmarks when the Whisper baseUrl changes', () => {
    recordEbookAlignBenchmark(ctx.deps.db, {
      whisperBaseUrl: 'http://whisper-vulkan:8000/v1',
      mode: 'full',
      model: 'tiny',
      totalAudioSec: 3600,
      durationMs: 24_000, // 150x
    });
    expect(
      getEbookAlignEstimates(ctx.deps.db, ctx.config, 3600).estimates.full.tiny
    ).not.toBeNull();

    // Switch hardware backend to CPU whisper container
    setAudioIdentifySettings(ctx.deps.db, ctx.config, {
      openaiBaseUrl: 'http://whisper:8000/v1',
    });

    // Stale GPU benchmarks must not be returned for the new CPU backend
    const afterSwitch = getEbookAlignEstimates(ctx.deps.db, ctx.config, 3600);
    expect(afterSwitch.estimates).toEqual({
      fast: { tiny: null, base: null },
      full: { tiny: null, base: null },
    });

    // Recording on the new backend starts a clean benchmark set
    recordEbookAlignBenchmark(ctx.deps.db, {
      whisperBaseUrl: 'http://whisper:8000/v1',
      mode: 'full',
      model: 'tiny',
      totalAudioSec: 3600,
      durationMs: 360_000, // 10x
    });
    const afterNewRun = getEbookAlignEstimates(ctx.deps.db, ctx.config, 3600);
    expect(afterNewRun.estimates.full.tiny).toEqual({
      estimatedSec: 360,
      speedX: 10,
      sampleCount: 1,
    });
  });

  it('normalizes URLs, resolves model buckets, and computes medians accurately', () => {
    expect(normalizeWhisperBaseUrl('HTTP://Whisper-Vulkan:8000/v1///')).toBe(
      'http://whisper-vulkan:8000/v1'
    );
    expect(resolveEbookAlignModelBucket('tiny', 'whisper-1')).toBe('tiny');
    expect(resolveEbookAlignModelBucket(null, 'base.en')).toBe('base');
    expect(resolveEbookAlignModelBucket(null, 'tiny.en')).toBe('tiny');
    expect(resolveEbookAlignModelBucket(null, 'large-v3')).toBeNull();
    expect(computeMedian([10, 200, 30])).toBe(30);
    expect(computeMedian([10, 20, 30, 40])).toBe(25);
  });
});
