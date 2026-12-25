import { describe, expect, it } from 'bun:test';
import { libraryPaths, parseGroupSeriesParam } from '../src/lib/library-routes';

describe('groupSeries URL parameter handling', () => {
  it('builds series URLs with groupSeries=true for all-libraries and scoped libraries', () => {
    expect(libraryPaths(null).seriesWithParams({ groupSeries: 'true' })).toBe(
      '/library?type=series&groupSeries=true'
    );
    expect(libraryPaths('litrpg').seriesWithParams({ groupSeries: 'true' })).toBe(
      '/library/litrpg/books?type=series&groupSeries=true'
    );
  });

  it('parses truthy and falsy groupSeries query parameter values', () => {
    expect(parseGroupSeriesParam(new URLSearchParams('type=series&groupSeries=true'))).toBe(true);
    expect(parseGroupSeriesParam(new URLSearchParams('groupSeries=1'))).toBe(true);
    expect(parseGroupSeriesParam(new URLSearchParams('groupSeries=TRUE'))).toBe(true);
    expect(parseGroupSeriesParam(new URLSearchParams('groupSeries=false'))).toBe(false);
    expect(parseGroupSeriesParam(new URLSearchParams('groupSeries=0'))).toBe(false);
  });

  it('returns null when groupSeries is absent or invalid', () => {
    expect(parseGroupSeriesParam(new URLSearchParams('type=series'))).toBeNull();
    expect(parseGroupSeriesParam(new URLSearchParams('groupSeries=maybe'))).toBeNull();
    expect(parseGroupSeriesParam(new URLSearchParams(''))).toBeNull();
  });
});
