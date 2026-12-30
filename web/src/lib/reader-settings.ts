export interface ReaderSettingsValue {
  fontFamily: 'serif' | 'sans' | 'mono' | 'publisher';
  fontSize: number;
  lineHeight: number;
  marginSize: 'narrow' | 'medium' | 'wide';
  flow: 'paginated' | 'scrolled';
  themeMode: 'app' | 'sepia' | 'light' | 'dark';
  autoSync: 'off' | 'forward' | 'bidirectional';
}

export const DEFAULT_READER_SETTINGS: ReaderSettingsValue = {
  fontFamily: 'serif',
  fontSize: 100,
  lineHeight: 1.6,
  marginSize: 'medium',
  flow: 'paginated',
  themeMode: 'app',
  autoSync: 'off',
};

const VALID_FONT_FAMILIES = new Set<ReaderSettingsValue['fontFamily']>([
  'serif',
  'sans',
  'mono',
  'publisher',
]);
const VALID_MARGIN_SIZES = new Set<ReaderSettingsValue['marginSize']>(['narrow', 'medium', 'wide']);
const VALID_FLOWS = new Set<ReaderSettingsValue['flow']>(['paginated', 'scrolled']);
const VALID_THEME_MODES = new Set<ReaderSettingsValue['themeMode']>([
  'app',
  'sepia',
  'light',
  'dark',
]);
const VALID_AUTO_SYNCS = new Set<ReaderSettingsValue['autoSync']>([
  'off',
  'forward',
  'bidirectional',
]);

export function normalizeReaderSettings(raw: unknown): ReaderSettingsValue | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  const fontFamily = VALID_FONT_FAMILIES.has(obj.fontFamily as ReaderSettingsValue['fontFamily'])
    ? (obj.fontFamily as ReaderSettingsValue['fontFamily'])
    : DEFAULT_READER_SETTINGS.fontFamily;

  const rawFontSize = typeof obj.fontSize === 'number' ? obj.fontSize : Number(obj.fontSize);
  const fontSize = Number.isFinite(rawFontSize)
    ? Math.max(70, Math.min(200, Math.round(rawFontSize)))
    : DEFAULT_READER_SETTINGS.fontSize;

  const rawLineHeight =
    typeof obj.lineHeight === 'number' ? obj.lineHeight : Number(obj.lineHeight);
  const lineHeight = Number.isFinite(rawLineHeight)
    ? Math.max(1.2, Math.min(2.2, Math.round(rawLineHeight * 10) / 10))
    : DEFAULT_READER_SETTINGS.lineHeight;

  const marginSize = VALID_MARGIN_SIZES.has(obj.marginSize as ReaderSettingsValue['marginSize'])
    ? (obj.marginSize as ReaderSettingsValue['marginSize'])
    : DEFAULT_READER_SETTINGS.marginSize;

  const flow = VALID_FLOWS.has(obj.flow as ReaderSettingsValue['flow'])
    ? (obj.flow as ReaderSettingsValue['flow'])
    : DEFAULT_READER_SETTINGS.flow;

  const themeMode = VALID_THEME_MODES.has(obj.themeMode as ReaderSettingsValue['themeMode'])
    ? (obj.themeMode as ReaderSettingsValue['themeMode'])
    : DEFAULT_READER_SETTINGS.themeMode;

  const autoSync = VALID_AUTO_SYNCS.has(obj.autoSync as ReaderSettingsValue['autoSync'])
    ? (obj.autoSync as ReaderSettingsValue['autoSync'])
    : DEFAULT_READER_SETTINGS.autoSync;

  return {
    fontFamily,
    fontSize,
    lineHeight,
    marginSize,
    flow,
    themeMode,
    autoSync,
  };
}
