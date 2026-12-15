import { describe, expect, it } from 'bun:test';
import {
  type ConvertSourceInfo,
  getM4bRecommendation,
  getOpusRecommendation,
} from '../src/lib/convert-estimation';

function makeSourceInfo(overrides: Partial<ConvertSourceInfo> = {}): ConvertSourceInfo {
  return {
    fileCount: 10,
    totalBytes: 100_000_000,
    totalDurationSec: 36000,
    extensions: ['.mp3'],
    codecs: ['mp3'],
    effectiveBitrateKbps: 128,
    minBitrateKbps: 128,
    maxBitrateKbps: 128,
    channels: 2,
    channelLayout: 'stereo',
    sampleRate: 44100,
    ...overrides,
  };
}

describe('getM4bRecommendation', () => {
  it('returns null when source info is missing', () => {
    expect(getM4bRecommendation(null)).toBeNull();
    expect(getM4bRecommendation(undefined)).toBeNull();
  });

  it('recommends lossless copy (auto) when source codecs are uniformly AAC', () => {
    const rec = getM4bRecommendation(
      makeSourceInfo({
        extensions: ['.m4a'],
        codecs: ['aac'],
        effectiveBitrateKbps: 128,
      })
    );
    expect(rec?.bitrate).toBe('auto');
  });

  it('recommends 64k for low-bitrate or mono speech sources', () => {
    expect(
      getM4bRecommendation(makeSourceInfo({ effectiveBitrateKbps: 64, channels: 2 }))?.bitrate
    ).toBe('64k');
    expect(
      getM4bRecommendation(
        makeSourceInfo({ effectiveBitrateKbps: 96, channels: 1, sampleRate: 44100 })
      )?.bitrate
    ).toBe('64k');
    expect(
      getM4bRecommendation(
        makeSourceInfo({ effectiveBitrateKbps: 128, channels: 1, sampleRate: 22050 })
      )?.bitrate
    ).toBe('64k');
  });

  it('recommends 128k for high-bitrate stereo sources', () => {
    const rec = getM4bRecommendation(
      makeSourceInfo({ effectiveBitrateKbps: 192, channels: 2, sampleRate: 44100 })
    );
    expect(rec?.bitrate).toBe('128k');
  });

  it('recommends 96k as balanced default for standard audiobooks', () => {
    const rec = getM4bRecommendation(
      makeSourceInfo({ effectiveBitrateKbps: 128, channels: 2, sampleRate: 44100 })
    );
    expect(rec?.bitrate).toBe('96k');
  });
});

describe('getOpusRecommendation', () => {
  it('recommends lossless copy (auto) when source codecs are uniformly Opus', () => {
    const rec = getOpusRecommendation(
      makeSourceInfo({
        extensions: ['.m4b'],
        codecs: ['opus'],
        effectiveBitrateKbps: 62,
        channels: 1,
      })
    );
    expect(rec?.bitrate).toBe('auto');
    expect(rec?.mono).toBe(false);
  });
});
