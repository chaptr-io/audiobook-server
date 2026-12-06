import { describe, expect, it } from 'bun:test';
import { buildCollageFilterComplex, computeSeriesCollageCacheKey } from './series-cover-thumbs';

describe('series-cover-thumbs', () => {
  it('builds deterministic xstack filtergraphs with normalized PTS and pixel format', () => {
    const f2 = buildCollageFilterComplex(2, 500);
    expect(f2).toContain('setsar=1,setpts=0,format=rgb24[t0]');
    expect(f2).toContain('setsar=1,setpts=0,format=rgb24[t1]');
    expect(f2).toContain('[t0][t1]xstack=inputs=2:layout=0_0|251_0:fill=0x0c0a09[out]');
    expect(f2).not.toContain('overlay=');

    const f3 = buildCollageFilterComplex(3, 500);
    expect(f3).toContain('[t0][t1][t2]xstack=inputs=3:layout=0_0|251_0|251_251:fill=0x0c0a09[out]');

    const f4 = buildCollageFilterComplex(4, 500);
    expect(f4).toContain(
      '[t0][t1][t2][t3]xstack=inputs=4:layout=0_0|251_0|0_251|251_251:fill=0x0c0a09[out]'
    );

    const f4Small = buildCollageFilterComplex(4, 160);
    expect(f4Small).toContain(
      '[t0][t1][t2][t3]xstack=inputs=4:layout=0_0|80_0|0_80|80_80:fill=0x0c0a09[out]'
    );
  });

  it('computes distinct cache keys per variant and source versions', () => {
    const base = [
      { bookId: 'b1', sourceAbsPath: '/tmp/1.jpg', versionToken: '1' },
      { bookId: 'b2', sourceAbsPath: '/tmp/2.jpg', versionToken: '1' },
    ];
    const thumbKey = computeSeriesCollageCacheKey(base, 'thumb');
    const smallKey = computeSeriesCollageCacheKey(base, 'small');
    const updatedKey = computeSeriesCollageCacheKey(
      [base[0]!, { ...base[1]!, versionToken: '2' }],
      'thumb'
    );

    expect(thumbKey).toHaveLength(32);
    expect(thumbKey).not.toBe(smallKey);
    expect(thumbKey).not.toBe(updatedKey);
  });
});
