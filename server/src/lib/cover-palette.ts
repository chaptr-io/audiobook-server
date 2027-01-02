import { existsSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { eq } from 'drizzle-orm';
import type { AppDatabase } from '../db/index';
import { books } from '../db/schema';
import { createConcurrencyLimiter } from './concurrency';
import { FFMPEG_FILE_PROTOCOL_ARGS } from './ffmpeg-safety';
import { MEDIA_PRIORITY_BACKGROUND, mediaSubprocessLimiter } from './media-concurrency';
import { resolveCoverPath } from './path-safety';
import { FFMPEG_SINGLE_THREAD_ARGS, killSubprocessWithEscalation } from './spawn-utils';

export type CoverRgb = [number, number, number];

export interface CoverAmbientPalette {
  primary: CoverRgb;
  secondary: CoverRgb;
  accent: CoverRgb;
  glow: CoverRgb;
}

export const DEFAULT_FALLBACK_COVER_PALETTE: CoverAmbientPalette = {
  primary: [154, 91, 26],
  secondary: [92, 51, 23],
  accent: [180, 105, 30],
  glow: [217, 130, 43],
};

const SAMPLE_GRID = 24;
const SAMPLE_RGBA_BYTES = SAMPLE_GRID * SAMPLE_GRID * 4;
const HUE_BUCKETS = 24;
const MIN_HUE_SEPARATION_DEG = 34;
const MAX_CONCURRENT_EXTRACTIONS = Math.min(8, Math.max(4, availableParallelism()));

const paletteLimiter = createConcurrencyLimiter(MAX_CONCURRENT_EXTRACTIONS);

interface Hsl {
  h: number;
  s: number;
  l: number;
}

class HueBucket {
  totalWeight = 0;
  sumR = 0;
  sumG = 0;
  sumB = 0;
  count = 0;

  add(r: number, g: number, b: number, weight: number): void {
    this.totalWeight += weight;
    this.sumR += r * weight;
    this.sumG += g * weight;
    this.sumB += b * weight;
    this.count += 1;
  }

  averageHsl(): Hsl {
    if (this.totalWeight <= 0) return { h: 30, s: 0.35, l: 0.35 };
    const r = Math.max(0, Math.min(255, Math.round(this.sumR / this.totalWeight)));
    const g = Math.max(0, Math.min(255, Math.round(this.sumG / this.totalWeight)));
    const b = Math.max(0, Math.min(255, Math.round(this.sumB / this.totalWeight)));
    return rgbToHsl(r, g, b);
  }
}

function rgbToHsl(r: number, g: number, b: number): Hsl {
  const rf = r / 255;
  const gf = g / 255;
  const bf = b / 255;
  const maxC = Math.max(rf, gf, bf);
  const minC = Math.min(rf, gf, bf);
  const delta = maxC - minC;
  const l = (maxC + minC) / 2;

  if (delta === 0) {
    return { h: 0, s: 0, l };
  }

  const s = l < 0.5 ? delta / (maxC + minC) : delta / (2 - maxC - minC);
  let hRaw: number;
  if (maxC === rf) {
    hRaw = (gf - bf) / delta + (gf < bf ? 6 : 0);
  } else if (maxC === gf) {
    hRaw = (bf - rf) / delta + 2;
  } else {
    hRaw = (rf - gf) / delta + 4;
  }
  return {
    h: (hRaw * 60) % 360,
    s: Math.max(0, Math.min(1, s)),
    l: Math.max(0, Math.min(1, l)),
  };
}

function hslToRgb(hsl: Hsl): CoverRgb {
  const c = (1 - Math.abs(2 * hsl.l - 1)) * hsl.s;
  const x = c * (1 - Math.abs(((hsl.h / 60) % 2) - 1));
  const m = hsl.l - c / 2;

  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (hsl.h < 60) {
    r1 = c;
    g1 = x;
  } else if (hsl.h < 120) {
    r1 = x;
    g1 = c;
  } else if (hsl.h < 180) {
    g1 = c;
    b1 = x;
  } else if (hsl.h < 240) {
    g1 = x;
    b1 = c;
  } else if (hsl.h < 300) {
    r1 = x;
    b1 = c;
  } else {
    r1 = c;
    b1 = x;
  }

  return [
    Math.max(0, Math.min(255, Math.round((r1 + m) * 255))),
    Math.max(0, Math.min(255, Math.round((g1 + m) * 255))),
    Math.max(0, Math.min(255, Math.round((b1 + m) * 255))),
  ];
}

function hueDistanceDeg(h1: number, h2: number): number {
  const diff = Math.abs(h1 - h2) % 360;
  return Math.min(diff, 360 - diff);
}

function normalizeMoody(hsl: Hsl, minL: number, maxL: number, minS: number, maxS: number): Hsl {
  return {
    h: ((hsl.h % 360) + 360) % 360,
    s: Math.max(minS, Math.min(maxS, hsl.s)),
    l: Math.max(minL, Math.min(maxL, hsl.l)),
  };
}

/**
 * Samples a packed RGBA byte array into 24 weighted hue buckets and returns
 * a moody, high-contrast ambient palette matching web/src/lib/cover-palette.ts.
 */
export function extractCoverPaletteFromRgba(
  rgba: Uint8Array | Uint8ClampedArray
): CoverAmbientPalette {
  if (rgba.length < 4) return DEFAULT_FALLBACK_COVER_PALETTE;

  const chromaticBuckets = Array.from({ length: HUE_BUCKETS }, () => new HueBucket());
  const neutralBucket = new HueBucket();
  let validPixels = 0;

  for (let i = 0; i + 3 < rgba.length; i += 4) {
    const a = rgba[i + 3]!;
    if (a < 128) continue;
    validPixels += 1;

    const r = rgba[i]!;
    const g = rgba[i + 1]!;
    const b = rgba[i + 2]!;
    const hsl = rgbToHsl(r, g, b);

    const lightnessScore = Math.max(0.12, Math.min(1.0, 1.0 - Math.abs(hsl.l - 0.48) * 1.45));

    if (hsl.s < 0.14) {
      neutralBucket.add(r, g, b, lightnessScore * 0.5);
    } else {
      const saturationScore = 0.35 + hsl.s * 1.65;
      const weight = saturationScore * lightnessScore;
      const bucketIdx = Math.max(
        0,
        Math.min(HUE_BUCKETS - 1, Math.floor((hsl.h / 360) * HUE_BUCKETS))
      );
      chromaticBuckets[bucketIdx]!.add(r, g, b, weight);
    }
  }

  if (validPixels === 0) return DEFAULT_FALLBACK_COVER_PALETTE;

  const rankedChromatic = chromaticBuckets
    .filter((bucket) => bucket.count > 0 && bucket.totalWeight > 0)
    .sort((a, b) => b.totalWeight - a.totalWeight);

  if (rankedChromatic.length === 0) {
    const neutralHsl =
      neutralBucket.count > 0 ? neutralBucket.averageHsl() : { h: 32, s: 0.18, l: 0.34 };
    const baseHue = neutralHsl.s > 0.03 ? neutralHsl.h : 32;
    return {
      primary: hslToRgb({ h: baseHue, s: 0.24, l: 0.34 }),
      secondary: hslToRgb({ h: (baseHue + 24) % 360, s: 0.2, l: 0.25 }),
      accent: hslToRgb({ h: (baseHue + 336) % 360, s: 0.28, l: 0.38 }),
      glow: hslToRgb({ h: baseHue, s: 0.32, l: 0.44 }),
    };
  }

  const selected: Hsl[] = [];
  for (const bucket of rankedChromatic) {
    const candidate = bucket.averageHsl();
    const isDistinct = selected.every(
      (existing) => hueDistanceDeg(existing.h, candidate.h) >= MIN_HUE_SEPARATION_DEG
    );
    if (isDistinct) {
      selected.push(candidate);
      if (selected.length === 3) break;
    }
  }

  const primaryRaw = selected[0]!;
  const secondaryRaw = selected[1] ?? {
    h: (primaryRaw.h + 38) % 360,
    s: Math.max(0.28, Math.min(0.65, primaryRaw.s * 0.85)),
    l: Math.max(0.24, Math.min(0.42, primaryRaw.l * 0.82)),
  };
  const accentRaw = selected[2] ?? {
    h: (primaryRaw.h + 325) % 360,
    s: Math.max(0.32, Math.min(0.72, primaryRaw.s * 0.95)),
    l: Math.max(0.3, Math.min(0.48, primaryRaw.l * 1.05)),
  };

  return {
    primary: hslToRgb(normalizeMoody(primaryRaw, 0.28, 0.46, 0.3, 0.72)),
    secondary: hslToRgb(normalizeMoody(secondaryRaw, 0.22, 0.4, 0.26, 0.66)),
    accent: hslToRgb(normalizeMoody(accentRaw, 0.3, 0.48, 0.34, 0.76)),
    glow: hslToRgb(normalizeMoody(primaryRaw, 0.38, 0.56, 0.38, 0.78)),
  };
}

function isValidRgbTuple(value: unknown): value is CoverRgb {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value.every((ch) => typeof ch === 'number' && Number.isInteger(ch) && ch >= 0 && ch <= 255)
  );
}

export function serializeCoverPalette(palette: CoverAmbientPalette): string {
  return JSON.stringify(palette);
}

export function parseCoverPaletteJson(raw: string | null | undefined): CoverAmbientPalette | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== 'object') return null;
    if (
      !isValidRgbTuple(parsed.primary) ||
      !isValidRgbTuple(parsed.secondary) ||
      !isValidRgbTuple(parsed.accent) ||
      !isValidRgbTuple(parsed.glow)
    ) {
      return null;
    }
    return {
      primary: parsed.primary,
      secondary: parsed.secondary,
      accent: parsed.accent,
      glow: parsed.glow,
    };
  } catch {
    return null;
  }
}

/**
 * Decodes an image file to a 24x24 raw RGBA grid via ffmpeg and extracts its
 * ambient color palette. Returns null if the file is missing or cannot be decoded.
 */
export async function extractCoverPaletteFromFile(
  sourceAbsPath: string,
  signal?: AbortSignal
): Promise<CoverAmbientPalette | null> {
  if (signal?.aborted || !sourceAbsPath || !existsSync(sourceAbsPath)) return null;

  return paletteLimiter.run(
    () =>
      mediaSubprocessLimiter.run(
        async () => {
          if (signal?.aborted) return null;
          try {
            const proc = Bun.spawn(
              [
                'ffmpeg',
                '-nostdin',
                '-v',
                'error',
                ...FFMPEG_SINGLE_THREAD_ARGS,
                ...FFMPEG_FILE_PROTOCOL_ARGS,
                '-i',
                sourceAbsPath,
                '-map',
                '0:v:0',
                '-an',
                '-frames:v',
                '1',
                '-vf',
                `scale=${SAMPLE_GRID}:${SAMPLE_GRID}:flags=area`,
                '-f',
                'rawvideo',
                '-pix_fmt',
                'rgba',
                'pipe:1',
              ],
              {
                stdout: 'pipe',
                stderr: 'ignore',
              }
            );

            let clearKillEscalation: () => void = () => {};
            let terminated = false;
            const terminate = () => {
              if (!terminated) {
                terminated = true;
                clearKillEscalation = killSubprocessWithEscalation(proc);
              }
            };
            const onAbort = () => terminate();
            signal?.addEventListener('abort', onAbort, { once: true });
            if (signal?.aborted) terminate();

            const timeout = setTimeout(terminate, 15_000);
            timeout.unref?.();

            try {
              const [bytesResult, exitResult] = await Promise.allSettled([
                new Response(proc.stdout).bytes(),
                proc.exited,
              ]);
              const bytes = bytesResult.status === 'fulfilled' ? bytesResult.value : null;
              const exitCode = exitResult.status === 'fulfilled' ? exitResult.value : -1;
              if (signal?.aborted || exitCode !== 0 || !bytes || bytes.length < SAMPLE_RGBA_BYTES) {
                return null;
              }
              return extractCoverPaletteFromRgba(bytes.subarray(0, SAMPLE_RGBA_BYTES));
            } finally {
              clearTimeout(timeout);
              clearKillEscalation();
              signal?.removeEventListener('abort', onAbort);
            }
          } catch {
            return null;
          }
        },
        signal,
        MEDIA_PRIORITY_BACKGROUND
      ),
    signal
  );
}

export async function extractCoverPaletteJsonFromFile(
  sourceAbsPath: string | null | undefined,
  signal?: AbortSignal
): Promise<string | null> {
  if (!sourceAbsPath) return null;
  const palette = await extractCoverPaletteFromFile(sourceAbsPath, signal);
  return palette ? serializeCoverPalette(palette) : null;
}

export async function extractBookCoverPaletteJson(
  coversDir: string,
  coverPath: string | null | undefined,
  signal?: AbortSignal
): Promise<string | null> {
  if (!coverPath) return null;
  const absPath = resolveCoverPath(coversDir, coverPath);
  if (!absPath) return null;
  return extractCoverPaletteJsonFromFile(absPath, signal);
}

/**
 * Backfills coverPaletteJson for books that have a coverPath on disk but no stored palette yet.
 */
export async function warmCoverPalettes(
  db: AppDatabase,
  coversDir: string,
  entries: ReadonlyArray<{ bookId: string; coverPath: string }>,
  options?: { signal?: AbortSignal }
): Promise<{ generated: number; failed: number }> {
  let generated = 0;
  let failed = 0;
  const signal = options?.signal;

  await Promise.all(
    entries.map(async ({ bookId, coverPath }) => {
      if (signal?.aborted) return;
      const paletteJson = await extractBookCoverPaletteJson(coversDir, coverPath, signal);
      if (signal?.aborted) return;
      if (!paletteJson) {
        failed += 1;
        return;
      }
      try {
        db.update(books).set({ coverPaletteJson: paletteJson }).where(eq(books.id, bookId)).run();
        generated += 1;
      } catch {
        failed += 1;
      }
    })
  );

  return { generated, failed };
}
