import { describe, expect, it } from 'bun:test';
import { formatFileInfoSummary } from '../src/components/book-detail/BookFileInfoAccordion';
import {
  formatBitrate,
  formatChannels,
  formatCodec,
  formatFileSize,
  formatSampleRate,
} from '../src/components/player/FileInfoModal';

describe('FileInfoModal formatters', () => {
  it('formats bitrate in bps and kbps', () => {
    expect(formatBitrate(128000)).toBe('128 kbps');
    expect(formatBitrate(64000)).toBe('64 kbps');
    expect(formatBitrate(128)).toBe('128 kbps');
    expect(formatBitrate(0)).toBeNull();
    expect(formatBitrate(null)).toBeNull();
  });

  it('formats sample rate in kHz', () => {
    expect(formatSampleRate(44100)).toBe('44.1 kHz');
    expect(formatSampleRate(48000)).toBe('48 kHz');
    expect(formatSampleRate(22050)).toBe('22.1 kHz');
    expect(formatSampleRate(null)).toBeNull();
  });

  it('formats channel counts and mono fallback', () => {
    expect(formatChannels(1)).toBe('Mono (1 ch)');
    expect(formatChannels(2)).toBe('Stereo (2 ch)');
    expect(formatChannels(6)).toBe('6 channels');
    expect(formatChannels(null, true)).toBe('Mono (1 ch)');
    expect(formatChannels(null, false)).toBe('Stereo (2 ch)');
    expect(formatChannels(null, null)).toBeNull();
  });

  it('formats file sizes', () => {
    expect(formatFileSize(512)).toBe('512 B');
    expect(formatFileSize(1024 * 1024 * 12.5)).toBe('12.5 MB');
    expect(formatFileSize(1024 * 1024 * 250)).toBe('250 MB');
    expect(formatFileSize(0)).toBeNull();
  });

  it('formats codec labels', () => {
    expect(formatCodec('aac')).toBe('AAC');
    expect(formatCodec(' mp3 ')).toBe('MP3');
    expect(formatCodec('')).toBeNull();
  });

  it('formats File Info accordion summary with container and codec', () => {
    expect(formatFileInfoSummary({ container: 'm4b', codec: 'opus', bitrate: 56000 })).toBe(
      'M4B · OPUS · 56 kbps'
    );
    expect(formatFileInfoSummary({ container: 'm4b', codec: 'aac', bitrate: 126000 })).toBe(
      'M4B · AAC · 126 kbps'
    );
    expect(formatFileInfoSummary({ container: 'mp3', codec: 'mp3', bitrate: 128000 })).toBe(
      'MP3 · 128 kbps'
    );
    expect(formatFileInfoSummary({ container: 'ogg', codec: 'opus', bitrate: 48000 })).toBe(
      'OGG · OPUS · 48 kbps'
    );
    expect(formatFileInfoSummary({ container: 'm4b', codec: null, bitrate: null })).toBe('M4B');
    expect(formatFileInfoSummary({ container: null, codec: 'opus', bitrate: 64000 })).toBe(
      'OPUS · 64 kbps'
    );
    expect(formatFileInfoSummary({ container: null, codec: null, bitrate: null })).toBeNull();
  });
});
