export type EqPresetId =
  | 'off'
  | 'vocal_clarity'
  | 'reduce_bass'
  | 'treble_boost'
  | 'warm'
  | 'custom';

export type EqBands = [number, number, number, number, number];

export interface EqBandDefinition {
  index: number;
  frequencyHz: number;
  label: string;
  filterType: BiquadFilterType;
  q: number;
}

export interface EqPresetDefinition {
  id: Exclude<EqPresetId, 'custom'>;
  label: string;
  shortLabel: string;
  description: string;
  bands: EqBands;
}

export const MIN_EQ_DB = -12;
export const MAX_EQ_DB = 12;
export const DEFAULT_EQ_BANDS: EqBands = [0, 0, 0, 0, 0];

export const EQ_BAND_DEFINITIONS: readonly EqBandDefinition[] = [
  { index: 0, frequencyHz: 60, label: '60 Hz', filterType: 'lowshelf', q: 0.7 },
  { index: 1, frequencyHz: 230, label: '230 Hz', filterType: 'peaking', q: 1.4 },
  { index: 2, frequencyHz: 910, label: '910 Hz', filterType: 'peaking', q: 1.4 },
  { index: 3, frequencyHz: 3600, label: '3.6 kHz', filterType: 'peaking', q: 1.4 },
  { index: 4, frequencyHz: 14000, label: '14 kHz', filterType: 'highshelf', q: 0.7 },
] as const;

export const EQ_PRESETS: readonly EqPresetDefinition[] = [
  {
    id: 'off',
    label: 'Off',
    shortLabel: 'Off',
    description: 'Flat response',
    bands: [0, 0, 0, 0, 0],
  },
  {
    id: 'vocal_clarity',
    label: 'Vocal Clarity',
    shortLabel: 'Vocal',
    description: 'Boosts speech presence, trims rumble',
    bands: [-2, 0, 2, 1, -1],
  },
  {
    id: 'reduce_bass',
    label: 'Reduce Bass',
    shortLabel: 'De-boom',
    description: 'Tames boomy or muddy narrators',
    bands: [-6, -3, 0, 1, 0],
  },
  {
    id: 'treble_boost',
    label: 'Treble Boost',
    shortLabel: 'Crisp',
    description: 'Adds crispness for muffled recordings',
    bands: [0, 0, 1, 3, 5],
  },
  {
    id: 'warm',
    label: 'Warm',
    shortLabel: 'Warm',
    description: 'Softens harsh sibilance',
    bands: [2, 2, 0, -1, -2],
  },
] as const;

const VALID_PRESETS = new Set<string>([
  'off',
  'vocal_clarity',
  'reduce_bass',
  'treble_boost',
  'warm',
  'custom',
]);

export function normalizeEqPreset(raw: unknown): EqPresetId {
  if (typeof raw === 'string' && VALID_PRESETS.has(raw)) {
    return raw as EqPresetId;
  }
  return 'off';
}

export function clampEqDb(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(MIN_EQ_DB, Math.min(MAX_EQ_DB, Math.round(value * 2) / 2));
}

export function normalizeEqBands(raw: unknown): EqBands {
  if (!Array.isArray(raw) || raw.length !== 5) {
    return [...DEFAULT_EQ_BANDS];
  }
  return [
    clampEqDb(Number(raw[0])),
    clampEqDb(Number(raw[1])),
    clampEqDb(Number(raw[2])),
    clampEqDb(Number(raw[3])),
    clampEqDb(Number(raw[4])),
  ];
}

export function getPresetBands(preset: EqPresetId, customBands: EqBands): EqBands {
  if (preset === 'custom') {
    return normalizeEqBands(customBands);
  }
  const found = EQ_PRESETS.find((p) => p.id === preset);
  return found ? [...found.bands] : [...DEFAULT_EQ_BANDS];
}

export function formatEqPresetLabel(preset: EqPresetId): string {
  if (preset === 'custom') return 'Custom';
  const found = EQ_PRESETS.find((p) => p.id === preset);
  return found ? found.label : 'Off';
}

export function isEqActive(preset: EqPresetId, bands: EqBands): boolean {
  if (preset === 'off') return false;
  const effective = getPresetBands(preset, bands);
  return effective.some((db) => Math.abs(db) > 0.01);
}
