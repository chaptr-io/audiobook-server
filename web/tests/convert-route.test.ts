import { describe, expect, it } from 'bun:test';
import {
  type ConvertSourceInfo,
  estimateOutputSize,
  isAlreadySingleFileTarget,
} from '../src/lib/convert-estimation';
import { buildConvertUrl, parseConvertSearchParams } from '../src/lib/convert-route';

describe('convert-route', () => {
  it('builds and parses series scope URLs', () => {
    const url = buildConvertUrl({
      mode: 'series',
      seriesId: 'series-1',
      seriesName: 'Dune',
      libraryId: 'lib-1',
    });
    expect(url).toBe('/convert?scope=series&seriesId=series-1&libraryId=lib-1');
    const parsed = parseConvertSearchParams(new URLSearchParams(url.split('?')[1]));
    expect(parsed).toEqual({ mode: 'series', seriesId: 'series-1', libraryId: 'lib-1' });
  });

  it('builds and parses single book scope URLs with sourceVersionId', () => {
    const url = buildConvertUrl({
      mode: 'book',
      book: { id: 'book-42' } as never,
      sourceVersionId: 'ver-2',
    });
    expect(url).toBe('/convert?scope=book&bookId=book-42&sourceVersionId=ver-2');
    const parsed = parseConvertSearchParams(new URLSearchParams(url.split('?')[1]));
    expect(parsed).toEqual({ mode: 'book', bookId: 'book-42', sourceVersionId: 'ver-2' });
  });

  it('builds and parses selection scope URLs with deduplicated bookIds', () => {
    const url = buildConvertUrl({
      mode: 'selection',
      books: [{ id: 'b1' }, { id: 'b2' }, { id: 'b1' }] as never,
    });
    expect(url).toBe('/convert?scope=selection&bookIds=b1%2Cb2');
    const parsed = parseConvertSearchParams(new URLSearchParams(url.split('?')[1]));
    expect(parsed).toEqual({ mode: 'selection', bookIds: ['b1', 'b2'] });
  });
});

describe('convert-estimation', () => {
  const baseInfo: ConvertSourceInfo = {
    fileCount: 1,
    totalBytes: 100_000_000,
    totalDurationSec: 3600,
    extensions: ['.m4b'],
    codecs: ['aac'],
    effectiveBitrateKbps: 222,
    minBitrateKbps: 222,
    maxBitrateKbps: 222,
    channels: 2,
    channelLayout: 'stereo',
    sampleRate: 44100,
  };

  it('detects already single-file target format accurately', () => {
    expect(isAlreadySingleFileTarget(baseInfo, 'm4b')).toBe(true);
    expect(isAlreadySingleFileTarget(baseInfo, 'opus')).toBe(false);
    expect(isAlreadySingleFileTarget({ ...baseInfo, fileCount: 3 }, 'm4b')).toBe(false);
    expect(isAlreadySingleFileTarget({ ...baseInfo, codecs: ['opus'] }, 'opus')).toBe(true);
  });

  it('estimates lossless stream copy for matching AAC -> M4B auto', () => {
    const est = estimateOutputSize(baseInfo, 'm4b', 'auto', false);
    expect(est).not.toBeNull();
    expect(est?.isLosslessCopy).toBe(true);
    expect(est?.estimatedBytes).toBe(baseInfo.totalBytes);
  });

  it('estimates savings when re-encoding to Opus 48k', () => {
    const est = estimateOutputSize(baseInfo, 'opus', '48k', true);
    expect(est).not.toBeNull();
    expect(est?.isLosslessCopy).toBe(false);
    expect(est?.diffBytes).toBeGreaterThan(0);
    expect(est?.diffPercent).toBeGreaterThan(50);
  });
});
