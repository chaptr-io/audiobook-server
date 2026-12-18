import type { CoverAmbientPalette, CoverRgb } from './cover-palette';

interface AmbientStatusBarLayer {
  palette: CoverAmbientPalette;
  strength: number;
  cssOpacityVar: '--page-ambient-opacity' | '--ambient-orb-opacity';
}

let baseThemeColor = '#0c0a09';
let pageAmbientLayer: AmbientStatusBarLayer | null = null;
let playerSheetLayer: AmbientStatusBarLayer | null = null;

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

export function parseCssColorToRgb(color: string | null | undefined): CoverRgb | null {
  if (!color) return null;
  const trimmed = color.trim();

  // Hex: #rgb or #rrggbb
  const hexMatch = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(trimmed);
  if (hexMatch) {
    const raw = hexMatch[1]!;
    if (raw.length === 3) {
      return [
        Number.parseInt(raw[0]! + raw[0]!, 16),
        Number.parseInt(raw[1]! + raw[1]!, 16),
        Number.parseInt(raw[2]! + raw[2]!, 16),
      ];
    }
    return [
      Number.parseInt(raw.slice(0, 2), 16),
      Number.parseInt(raw.slice(2, 4), 16),
      Number.parseInt(raw.slice(4, 6), 16),
    ];
  }

  // Space-separated RGB triples like "12 10 9" (from --theme-bg-rgb)
  const tripleMatch = /^(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})$/.exec(trimmed);
  if (tripleMatch) {
    return [
      clampByte(Number(tripleMatch[1])),
      clampByte(Number(tripleMatch[2])),
      clampByte(Number(tripleMatch[3])),
    ];
  }

  return null;
}

export function rgbToHex(rgb: CoverRgb): string {
  const toHex = (n: number) => clampByte(n).toString(16).padStart(2, '0');
  return `#${toHex(rgb[0])}${toHex(rgb[1])}${toHex(rgb[2])}`;
}

/**
 * Computes a solid hex color matching the top edge of an ambient cover-color gradient
 * composited over the active theme's background color. Used to keep `<meta name="theme-color">`
 * visually blended with the top gradient in standalone Android PWAs.
 */
export function computeAmbientStatusBarColor(
  baseBgHex: string,
  palette: CoverAmbientPalette,
  strength: number
): string {
  const baseRgb = parseCssColorToRgb(baseBgHex);
  if (!baseRgb) return baseBgHex;

  const alpha = Math.max(0, Math.min(0.55, Number.isFinite(strength) ? strength : 0));
  if (alpha <= 0.001) return rgbToHex(baseRgb);

  const tintR = palette.primary[0] * 0.55 + palette.secondary[0] * 0.45;
  const tintG = palette.primary[1] * 0.55 + palette.secondary[1] * 0.45;
  const tintB = palette.primary[2] * 0.55 + palette.secondary[2] * 0.45;

  return rgbToHex([
    baseRgb[0] * (1 - alpha) + tintR * alpha,
    baseRgb[1] * (1 - alpha) + tintG * alpha,
    baseRgb[2] * (1 - alpha) + tintB * alpha,
  ]);
}

function readCssOpacityVar(
  doc: Document,
  varName: '--page-ambient-opacity' | '--ambient-orb-opacity'
): number {
  const win = doc.defaultView;
  if (!win || typeof win.getComputedStyle !== 'function') return 1;
  const raw = win.getComputedStyle(doc.documentElement).getPropertyValue(varName).trim();
  if (!raw) return 1;
  const parsed = Number.parseFloat(raw);
  return Number.isFinite(parsed) ? Math.max(0, Math.min(1, parsed)) : 1;
}

function resolveActiveStatusBarColor(doc: Document): string {
  const activeLayer = playerSheetLayer ?? pageAmbientLayer;
  if (!activeLayer) return baseThemeColor;

  const cssOpacity = readCssOpacityVar(doc, activeLayer.cssOpacityVar);
  const effectiveStrength = activeLayer.strength * cssOpacity;
  if (effectiveStrength <= 0.001) return baseThemeColor;

  return computeAmbientStatusBarColor(baseThemeColor, activeLayer.palette, effectiveStrength);
}

let cachedMetaDoc: Document | null = null;
let cachedThemeColorMeta: Element | null = null;

function getThemeColorMeta(doc: Document): Element | null {
  if (
    cachedMetaDoc === doc &&
    cachedThemeColorMeta &&
    (typeof cachedThemeColorMeta.isConnected !== 'boolean' || cachedThemeColorMeta.isConnected)
  ) {
    return cachedThemeColorMeta;
  }
  const meta = doc.querySelector('meta[name="theme-color"]');
  cachedMetaDoc = doc;
  cachedThemeColorMeta = meta;
  return meta;
}

function syncThemeColorMeta(
  doc: Document | null = typeof document !== 'undefined' ? document : null
): void {
  if (!doc) return;
  const themeColorMeta = getThemeColorMeta(doc);
  if (!themeColorMeta) return;
  const next = resolveActiveStatusBarColor(doc);
  const current =
    typeof themeColorMeta.getAttribute === 'function'
      ? themeColorMeta.getAttribute('content')
      : null;
  if (current !== next) {
    themeColorMeta.setAttribute('content', next);
  }
}

export function setBaseStatusBarThemeColor(
  color: string,
  doc: Document | null = typeof document !== 'undefined' ? document : null
): void {
  baseThemeColor = color;
  syncThemeColorMeta(doc);
}

export function setPageAmbientStatusBarPalette(
  palette: CoverAmbientPalette | null,
  intensityScale = 1,
  doc: Document | null = typeof document !== 'undefined' ? document : null
): void {
  pageAmbientLayer =
    palette && intensityScale > 0
      ? {
          palette,
          strength: Math.min(0.45, 0.34 * intensityScale),
          cssOpacityVar: '--page-ambient-opacity',
        }
      : null;
  syncThemeColorMeta(doc);
}

export function setPlayerSheetStatusBarPalette(
  palette: CoverAmbientPalette | null,
  doc: Document | null = typeof document !== 'undefined' ? document : null
): void {
  playerSheetLayer = palette
    ? {
        palette,
        strength: 0.34,
        cssOpacityVar: '--ambient-orb-opacity',
      }
    : null;
  syncThemeColorMeta(doc);
}

export function resetStatusBarColorStateForTests(): void {
  baseThemeColor = '#0c0a09';
  pageAmbientLayer = null;
  playerSheetLayer = null;
}
