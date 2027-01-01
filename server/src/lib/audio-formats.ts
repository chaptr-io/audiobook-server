/**
 * Shared audio format constants and MIME type helpers used across the scanner,
 * inbox, sidecar, batch jobs, recycle bin, and audio converter.
 */
export const AUDIO_EXTENSIONS = new Set(['.mp3', '.m4b', '.m4a', '.mp4', '.ogg', '.opus']);

/**
 * Container formats that commonly represent a single standalone audiobook file
 * when multiple unrelated books share a directory (e.g. Author/Book1.m4b, Author/Book2.opus).
 */
export const STANDALONE_AUDIO_EXTENSIONS = new Set(['.m4b', '.mp4', '.ogg', '.opus']);

export function isAudioExtension(ext: string): boolean {
  return AUDIO_EXTENSIONS.has(ext.toLowerCase());
}

export function getMimeTypeForExt(ext: string): string {
  switch (ext.toLowerCase()) {
    case '.mp3':
      return 'audio/mpeg';
    case '.m4b':
    case '.m4a':
    case '.mp4':
      return 'audio/mp4';
    case '.flac':
      return 'audio/flac';
    case '.ogg':
      return 'audio/ogg';
    case '.opus':
      return 'audio/opus';
    case '.aac':
      return 'audio/aac';
    case '.wav':
      return 'audio/wav';
    case '.wma':
      return 'audio/x-ms-wma';
    default:
      return 'application/octet-stream';
  }
}
