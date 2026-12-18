/**
 * Extracts a moody multi-color ambient palette from audiobook cover images,
 * matching the Android player's CoverPaletteExtractor algorithm.
 */

export type CoverRgb = readonly [number, number, number];

export interface CoverAmbientPalette {
  primary: CoverRgb;
  secondary: CoverRgb;
  accent: CoverRgb;
  glow: CoverRgb;
}

export const NEUTRAL_COVER_PALETTE: CoverAmbientPalette = {
  primary: [0, 0, 0],
  secondary: [0, 0, 0],
  accent: [0, 0, 0],
  glow: [0, 0, 0],
};

export const DEFAULT_FALLBACK_COVER_PALETTE: CoverAmbientPalette = {
  primary: [154, 91, 26],
  secondary: [92, 51, 23],
  accent: [180, 105, 30],
  glow: [217, 130, 43],
};

const SAMPLE_GRID = 24;
const HUE_BUCKETS = 24;
const MIN_HUE_SEPARATION_DEG = 34;
const MAX_CACHE_ENTRIES = 64;
const MAX_PERSISTED_CACHE_ENTRIES = 200;
const PALETTE_STORAGE_KEY = 'audiobook_cover_palette_cache_v1';

const paletteCache = new Map<string, CoverAmbientPalette>();
let persistedCacheLoaded = false;

function isValidRgbTuple(value: unknown): value is CoverRgb {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value.every((ch) => typeof ch === 'number' && Number.isInteger(ch) && ch >= 0 && ch <= 255)
  );
}

function isValidPalette(value: unknown): value is CoverAmbientPalette {
  if (!value || typeof value !== 'object') return false;
  const obj = value as Record<string, unknown>;
  return (
    isValidRgbTuple(obj.primary) &&
    isValidRgbTuple(obj.secondary) &&
    isValidRgbTuple(obj.accent) &&
    isValidRgbTuple(obj.glow)
  );
}

function ensurePersistedCacheLoaded(): void {
  if (persistedCacheLoaded) return;
  persistedCacheLoaded = true;
  if (typeof window === 'undefined') return;
  try {
    const raw = window.localStorage.getItem(PALETTE_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return;
    for (const entry of parsed) {
      if (
        Array.isArray(entry) &&
        entry.length === 2 &&
        typeof entry[0] === 'string' &&
        isValidPalette(entry[1])
      ) {
        paletteCache.set(entry[0], entry[1]);
      }
    }
  } catch {
    // Ignore storage read/parse errors (private mode, quota, SSR)
  }
}

function persistPaletteCache(): void {
  if (typeof window === 'undefined') return;
  try {
    const entries = Array.from(paletteCache.entries()).slice(-MAX_PERSISTED_CACHE_ENTRIES);
    window.localStorage.setItem(PALETTE_STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // Ignore storage quota/access errors
  }
}

export function toRgbaCss(rgb: CoverRgb, alpha: number): string {
  const clampedAlpha = Math.max(0, Math.min(1, Number.isFinite(alpha) ? alpha : 0));
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${clampedAlpha})`;
}

export function getCachedCoverPalette(key: string | null | undefined): CoverAmbientPalette | null {
  if (!key) return null;
  ensurePersistedCacheLoaded();
  const hit = paletteCache.get(key);
  if (!hit) return null;
  // Refresh LRU order
  paletteCache.delete(key);
  paletteCache.set(key, hit);
  return hit;
}

function putCachedCoverPalette(
  key: string,
  palette: CoverAmbientPalette,
  options?: { persist?: boolean }
): void {
  ensurePersistedCacheLoaded();
  if (paletteCache.has(key)) {
    paletteCache.delete(key);
  } else if (paletteCache.size >= Math.max(MAX_CACHE_ENTRIES, MAX_PERSISTED_CACHE_ENTRIES)) {
    const oldestKey = paletteCache.keys().next().value;
    if (oldestKey !== undefined) {
      paletteCache.delete(oldestKey);
    }
  }
  paletteCache.set(key, palette);
  if (options?.persist) {
    persistPaletteCache();
  }
}

/**
 * Seeds the in-memory palette cache with a server-precomputed palette so
 * subsequent lookups for the same cover URL resolve synchronously.
 */
export function primeCoverPaletteCache(
  key: string | null | undefined,
  palette: CoverAmbientPalette | null | undefined
): void {
  if (!key || !palette || !isValidPalette(palette)) return;
  putCachedCoverPalette(key, palette, { persist: false });
}

export function clearCoverPaletteCache(): void {
  paletteCache.clear();
  persistedCacheLoaded = false;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(PALETTE_STORAGE_KEY);
    } catch {
      // Ignore storage access errors
    }
  }
}

function isCrossOriginUrl(src: string): boolean {
  if (typeof window === 'undefined' || !window.location?.origin) return false;
  try {
    const resolved = new URL(src, window.location.origin);
    return resolved.origin !== window.location.origin;
  } catch {
    return false;
  }
}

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
 * a moody, high-contrast ambient palette suitable for dark or light overlays.
 */
export function extractCoverPaletteFromRgba(rgba: Uint8ClampedArray): CoverAmbientPalette {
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

/**
 * Loads an image URL onto a 24x24 offscreen canvas and extracts its ambient palette,
 * caching the result by URL. Falls back safely on load or CORS errors.
 */
export async function extractCoverPaletteFromUrl(
  src: string | null | undefined
): Promise<CoverAmbientPalette> {
  if (!src) return DEFAULT_FALLBACK_COVER_PALETTE;
  const cached = getCachedCoverPalette(src);
  if (cached) return cached;

  if (typeof Image === 'undefined' || typeof document === 'undefined') {
    return DEFAULT_FALLBACK_COVER_PALETTE;
  }

  return new Promise<CoverAmbientPalette>((resolve) => {
    const img = new Image();
    // Only request CORS for cross-origin URLs so same-origin covers/portraits
    // reuse the browser's existing non-CORS HTTP/memory image cache.
    if (isCrossOriginUrl(src)) {
      img.crossOrigin = 'anonymous';
    }
    img.decoding = 'async';

    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = SAMPLE_GRID;
        canvas.height = SAMPLE_GRID;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          resolve(DEFAULT_FALLBACK_COVER_PALETTE);
          return;
        }
        ctx.drawImage(img, 0, 0, SAMPLE_GRID, SAMPLE_GRID);
        const data = ctx.getImageData(0, 0, SAMPLE_GRID, SAMPLE_GRID).data;
        const extracted = extractCoverPaletteFromRgba(data);
        putCachedCoverPalette(src, extracted, { persist: true });
        resolve(extracted);
      } catch {
        resolve(DEFAULT_FALLBACK_COVER_PALETTE);
      }
    };

    img.onerror = () => {
      resolve(DEFAULT_FALLBACK_COVER_PALETTE);
    };

    img.src = src;
  });
}
