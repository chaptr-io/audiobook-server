export function formatBitrate(bitrate: number | null | undefined): string | null {
  if (bitrate == null || !Number.isFinite(bitrate) || bitrate <= 0) return null;
  // Server ffprobe stores bitrate in bits/sec (e.g. 128000) or occasionally kbps
  const kbps = bitrate >= 1000 ? Math.round(bitrate / 1000) : Math.round(bitrate);
  return `${kbps} kbps`;
}

export function formatSampleRate(sampleRate: number | null | undefined): string | null {
  if (sampleRate == null || !Number.isFinite(sampleRate) || sampleRate <= 0) return null;
  const khz = sampleRate / 1000;
  const formatted = Number.isInteger(khz) ? String(khz) : khz.toFixed(1);
  return `${formatted} kHz`;
}

export function formatChannels(
  channels: number | null | undefined,
  monoFallback?: boolean | null
): string | null {
  if (channels != null && Number.isFinite(channels) && channels > 0) {
    if (channels === 1) return 'Mono (1 ch)';
    if (channels === 2) return 'Stereo (2 ch)';
    return `${channels} channels`;
  }
  if (monoFallback === true) return 'Mono (1 ch)';
  if (monoFallback === false) return 'Stereo (2 ch)';
  return null;
}

export function formatFileSize(bytes: number | null | undefined): string | null {
  if (bytes == null || !Number.isFinite(bytes) || bytes <= 0) return null;
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  const decimals = unitIndex === 0 ? 0 : value >= 100 ? 0 : 1;
  return `${value.toFixed(decimals)} ${units[unitIndex]}`;
}

export function formatCodec(codec: string | null | undefined): string | null {
  if (!codec?.trim()) return null;
  return codec.trim().toUpperCase();
}
