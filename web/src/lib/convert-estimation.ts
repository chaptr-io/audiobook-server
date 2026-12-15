export type ConvertTargetFormat = 'm4b' | 'opus';
export type M4bBitratePreset = 'auto' | '64k' | '96k' | '128k';
export type OpusBitratePreset = 'auto' | '32k' | '48k' | '64k';
export type ConvertOriginalHandling = 'keep' | 'recycle';

export interface ConvertSourceInfo {
  fileCount: number;
  totalBytes: number;
  totalDurationSec: number;
  extensions: string[];
  codecs: string[];
  effectiveBitrateKbps: number | null;
  minBitrateKbps: number | null;
  maxBitrateKbps: number | null;
  channels: number | null;
  channelLayout: string | null;
  sampleRate: number | null;
}

export interface LiveSizeEstimate {
  estimatedBytes: number;
  diffBytes: number; // positive = savings, negative = larger
  diffPercent: number;
  isLosslessCopy: boolean;
}

export interface OpusRecommendation {
  bitrate: OpusBitratePreset;
  mono: boolean;
  reason: string;
}

export interface M4bRecommendation {
  bitrate: M4bBitratePreset;
  reason: string;
}

export interface LowBitrateWarning {
  title: string;
  detail: string;
}

export const M4B_BITRATES: Array<{ value: M4bBitratePreset; label: string; hint: string }> = [
  { value: 'auto', label: 'Lossless Copy', hint: 'No re-encode' },
  { value: '64k', label: '64 kbps', hint: 'Compact speech' },
  { value: '96k', label: '96 kbps', hint: 'Balanced' },
  { value: '128k', label: '128 kbps', hint: 'High quality' },
];

export const OPUS_BITRATES: Array<{ value: OpusBitratePreset; label: string; hint: string }> = [
  { value: 'auto', label: 'Lossless Copy', hint: 'Remux, no re-encode' },
  { value: '32k', label: '32 kbps', hint: 'Smallest (great for speech)' },
  { value: '48k', label: '48 kbps', hint: 'Recommended balance' },
  { value: '64k', label: '64 kbps', hint: 'High quality Opus' },
];

const LOW_BITRATE_OPUS_THRESHOLD_KBPS = 48;

export function formatChannelLabel(
  channels: number | null,
  channelLayout: string | null
): string | null {
  if (channels === 1) return 'Mono';
  if (channels === 2) return 'Stereo';
  if (channels && channels > 2) {
    return channelLayout ? `${channelLayout} (${channels} ch)` : `${channels} ch`;
  }
  return channelLayout || null;
}

export function formatSampleRate(sampleRate: number | null): string | null {
  if (!sampleRate || sampleRate <= 0) return null;
  const khz = sampleRate / 1000;
  return `${Number.isInteger(khz) ? khz.toFixed(0) : khz.toFixed(1)} kHz`;
}

export function formatSourceBitrate(info: ConvertSourceInfo): string | null {
  if (
    info.minBitrateKbps != null &&
    info.maxBitrateKbps != null &&
    info.minBitrateKbps !== info.maxBitrateKbps
  ) {
    return `${info.minBitrateKbps}–${info.maxBitrateKbps} kbps`;
  }
  const kbps = info.effectiveBitrateKbps ?? info.minBitrateKbps;
  return kbps != null ? `${kbps} kbps` : null;
}

export function parsePresetKbps(preset: M4bBitratePreset | OpusBitratePreset): number | null {
  if (preset === 'auto') return null;
  const parsed = Number.parseInt(preset.replace(/k$/i, ''), 10);
  return Number.isFinite(parsed) ? parsed : null;
}

export function isAlreadySingleFileTarget(
  info: ConvertSourceInfo | null | undefined,
  format: ConvertTargetFormat
): boolean {
  if (info?.fileCount !== 1) return false;
  const isM4b = info.extensions.length === 1 && info.extensions[0]?.toLowerCase() === '.m4b';
  if (!isM4b) return false;
  if (format === 'm4b') {
    return info.codecs.length > 0 && info.codecs.every((c) => c === 'aac');
  }
  return info.codecs.length > 0 && info.codecs.every((c) => c === 'opus');
}

export function estimateOutputSize(
  info: ConvertSourceInfo | null | undefined,
  format: ConvertTargetFormat,
  bitrate: M4bBitratePreset | OpusBitratePreset,
  mono: boolean
): LiveSizeEstimate | null {
  if (!info || info.totalBytes <= 0 || info.totalDurationSec <= 0) return null;

  const isUniformAac = info.codecs.length > 0 && info.codecs.every((c) => c === 'aac');
  const isUniformOpus = info.codecs.length > 0 && info.codecs.every((c) => c === 'opus');
  const isLosslessCopy =
    bitrate === 'auto' &&
    ((format === 'm4b' && isUniformAac) || (format === 'opus' && isUniformOpus && !mono));

  let estimatedBytes: number;
  if (isLosslessCopy) {
    const isOggSource = info.extensions.some((ext) => {
      const lower = ext.toLowerCase();
      return lower === '.opus' || lower === '.ogg' || lower === 'opus' || lower === 'ogg';
    });
    estimatedBytes = isOggSource ? Math.round(info.totalBytes * 1.018) : info.totalBytes;
  } else {
    const targetKbps = parsePresetKbps(bitrate) ?? (format === 'm4b' ? 64 : 48);
    // Target audio bitrate + ~2% MP4 container & chapter table overhead
    estimatedBytes = Math.round(((targetKbps * 1000) / 8) * info.totalDurationSec * 1.02);
  }

  const diffBytes = info.totalBytes - estimatedBytes;
  const diffPercent = Math.round((Math.abs(diffBytes) / info.totalBytes) * 100);
  return { estimatedBytes, diffBytes, diffPercent, isLosslessCopy };
}

export function getLowBitrateOpusWarning(
  info: ConvertSourceInfo | null | undefined
): LowBitrateWarning | null {
  if (!info || info.effectiveBitrateKbps == null) return null;
  if (info.effectiveBitrateKbps > LOW_BITRATE_OPUS_THRESHOLD_KBPS) return null;
  return {
    title: `Low source bitrate (~${info.effectiveBitrateKbps} kbps) — conversion not recommended`,
    detail:
      'This audiobook is already heavily compressed. Re-encoding to Opus will save little space and may noticeably reduce voice clarity. Consider keeping the original file, or test with the 30s preview first.',
  };
}

export function getOpusRecommendation(
  info: ConvertSourceInfo | null | undefined
): OpusRecommendation | null {
  if (!info) return null;
  const isUniformOpus = info.codecs.length > 0 && info.codecs.every((c) => c === 'opus');
  if (isUniformOpus) {
    return {
      bitrate: 'auto',
      mono: false,
      reason: 'Best for this book: Lossless Copy (source is already Opus — no re-encode needed)',
    };
  }
  const isMono = info.channels === 1;
  const isLowSampleRate = info.sampleRate != null && info.sampleRate <= 24000;
  const isLowBitrate = info.effectiveBitrateKbps != null && info.effectiveBitrateKbps <= 72;

  if (isMono && (isLowSampleRate || isLowBitrate)) {
    return {
      bitrate: '32k',
      mono: true,
      reason: 'Best for this book: 32 kbps Mono (great for mono speech, ~50% smaller)',
    };
  }
  if (info.effectiveBitrateKbps != null && info.effectiveBitrateKbps <= 56) {
    return {
      bitrate: '32k',
      mono: true,
      reason: 'Best for this book: 32 kbps Mono (source is already low-bitrate)',
    };
  }
  return {
    bitrate: '48k',
    mono: true,
    reason: 'Best for this book: 48 kbps Mono (balanced speech quality & size)',
  };
}

export function getM4bRecommendation(
  info: ConvertSourceInfo | null | undefined
): M4bRecommendation | null {
  if (!info) return null;
  const isUniformAac = info.codecs.length > 0 && info.codecs.every((c) => c === 'aac');
  if (isUniformAac) {
    return {
      bitrate: 'auto',
      reason: 'Best for this book: Lossless Copy (source is already AAC — no re-encode needed)',
    };
  }

  const isMono = info.channels === 1;
  const isLowSampleRate = info.sampleRate != null && info.sampleRate <= 24000;
  const kbps = info.effectiveBitrateKbps;

  if (
    (kbps != null && kbps <= 80) ||
    (isMono && (isLowSampleRate || (kbps != null && kbps <= 96)))
  ) {
    return {
      bitrate: '64k',
      reason: 'Best for this book: 64 kbps (compact speech — matches low-bitrate/mono source)',
    };
  }

  if (kbps != null && kbps >= 160 && info.channels != null && info.channels >= 2) {
    return {
      bitrate: '128k',
      reason: 'Best for this book: 128 kbps (preserves high-bitrate stereo source quality)',
    };
  }

  return {
    bitrate: '96k',
    reason: 'Best for this book: 96 kbps (balanced AAC quality & size)',
  };
}
