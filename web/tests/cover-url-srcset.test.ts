import { describe, expect, it } from 'bun:test';
import { buildSeriesCollageSrcSet } from '../src/lib/cover-url';

describe('buildSeriesCollageSrcSet', () => {
  it('returns 160w, 256w, and 500w descriptors for 2+ valid server covers', () => {
    const books = [
      { id: 'b1', coverUrl: '/api/books/b1/cover?v=abc' },
      { id: 'b2', coverUrl: '/api/books/b2/cover?v=def' },
    ];
    const srcSet = buildSeriesCollageSrcSet(books, {});
    expect(srcSet).toBeDefined();
    expect(srcSet).toContain('size=small');
    expect(srcSet).toContain(' 160w, ');
    expect(srcSet).toContain('size=medium');
    expect(srcSet).toContain(' 256w, ');
    expect(srcSet).toContain('size=thumb');
    expect(srcSet).toContain(' 500w');
  });

  it('returns undefined when fewer than 2 books have server covers', () => {
    expect(
      buildSeriesCollageSrcSet([{ id: 'b1', coverUrl: '/api/books/b1/cover?v=abc' }], {})
    ).toBeUndefined();
    expect(
      buildSeriesCollageSrcSet(
        [
          { id: 'b1', coverUrl: '/api/books/b1/cover?v=abc' },
          { id: 'b2', coverUrl: null },
        ],
        {}
      )
    ).toBeUndefined();
  });
});
