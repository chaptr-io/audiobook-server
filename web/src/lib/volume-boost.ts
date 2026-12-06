export const MIN_VOLUME_BOOST_DB = 0;
export const MAX_VOLUME_BOOST_DB = 12;

/** Spoken-word EBU R128 target loudness (AES TD1008 / Apple Podcasts standard). */
export const TARGET_LOUDNESS_LUFS = -16.0;
export const MIN_AUTO_NORMALIZE_GAIN_DB = -6.0;
export const MAX_AUTO_NORMALIZE_GAIN_DB = 18.0;
/** Makeup gain applied when Dynamic Range Compression is enabled. */
export const DRC_MAKEUP_GAIN_DB = 3.0;

export interface BookLoudnessInfo {
  integratedLufs: number;
  truePeakDb: number;
  lra?: number | null;
  analyzedAt?: string;
}

export interface VolumeBoostPreset {
  db: number;
  label: string;
  shortLabel: string;
}

export const VOLUME_BOOST_PRESETS: readonly VolumeBoostPreset[] = [
  { db: 0, label: 'Off', shortLabel: 'Off' },
  { db: 3, label: '+3 dB', shortLabel: 'Low' },
  { db: 6, label: '+6 dB', shortLabel: 'Med' },
  { db: 9, label: '+9 dB', shortLabel: 'High' },
  { db: 12, label: '+12 dB', shortLabel: 'Max' },
] as const;

export function clampVolumeBoostDb(db: number): number {
  if (!Number.isFinite(db)) return MIN_VOLUME_BOOST_DB;
  return Math.max(MIN_VOLUME_BOOST_DB, Math.min(MAX_VOLUME_BOOST_DB, Math.round(db)));
}

export function dbToLinearGain(db: number): number {
  if (!Number.isFinite(db) || db === 0) return 1;
  return Math.pow(10, db / 20);
}

export function volumeBoostDbToGain(db: number): number {
  const clamped = clampVolumeBoostDb(db);
  if (clamped <= 0) return 1;
  return dbToLinearGain(clamped);
}

/**
 * Computes the automatic loudness normalization gain (in dB) to bring a book
 * to TARGET_LOUDNESS_LUFS (-16 LUFS), clamped to [-6 dB, +18 dB].
 */
export function computeAutoNormalizeGainDb(
  loudness: BookLoudnessInfo | null | undefined
): number {
  if (!loudness || !Number.isFinite(loudness.integratedLufs)) return 0;
  const raw = TARGET_LOUDNESS_LUFS - loudness.integratedLufs;
  const clamped = Math.max(MIN_AUTO_NORMALIZE_GAIN_DB, Math.min(MAX_AUTO_NORMALIZE_GAIN_DB, raw));
  return Math.round(clamped * 10) / 10;
}

/**
 * Computes the total gain (in dB) applied by the GainNode / AudioProcessor:
 * auto-normalize gain + manual volume boost trim + DRC makeup gain (when enabled).
 */
export function computeEffectiveGainDb(params: {
  manualBoostDb: number;
  autoNormalizeEnabled: boolean;
  loudness: BookLoudnessInfo | null | undefined;
  drcEnabled?: boolean;
}): number {
  const manual = clampVolumeBoostDb(params.manualBoostDb);
  const auto = params.autoNormalizeEnabled ? computeAutoNormalizeGainDb(params.loudness) : 0;
  const makeup = params.drcEnabled ? DRC_MAKEUP_GAIN_DB : 0;
  return Math.round((manual + auto + makeup) * 10) / 10;
}

export function formatVolumeBoostLabel(db: number): string {
  const clamped = clampVolumeBoostDb(db);
  return clamped > 0 ? `+${clamped} dB` : 'Off';
}

export function formatSignedDb(db: number): string {
  if (!Number.isFinite(db) || Math.abs(db) < 0.05) return '0 dB';
  const rounded = Math.round(db * 10) / 10;
  const formatted = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  return rounded > 0 ? `+${formatted} dB` : `${formatted} dB`;
}
