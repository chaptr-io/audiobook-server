import { describe, expect, it } from 'bun:test';
import { buildCoverUrl, buildRemoteCoverThumbUrl } from '../src/lib/cover-url';

describe('buildCoverUrl', () => {
  it('returns null when coverUrl is null', () => {
    expect(buildCoverUrl(null)).toBeNull();
    expect(buildCoverUrl(null, { size: 'full', version: 2 })).toBeNull();
  });

  it('appends size=thumb while preserving a server-generated v token', () => {
    expect(buildCoverUrl('/api/books/book-1/cover?v=a1b2c3d4e5f60708')).toBe(
      '/api/books/book-1/cover?v=a1b2c3d4e5f60708&size=thumb'
    );
    expect(buildCoverUrl('/api/books/book-1/cover?v=a1b2c3d4e5f60708', { size: 'thumb' })).toBe(
      '/api/books/book-1/cover?v=a1b2c3d4e5f60708&size=thumb'
    );
  });

  it('preserves server v token for full covers and strips size=thumb if present', () => {
    expect(buildCoverUrl('/api/books/book-1/cover?v=a1b2c3d4e5f60708', { size: 'full' })).toBe(
      '/api/books/book-1/cover?v=a1b2c3d4e5f60708'
    );
    expect(
      buildCoverUrl('/api/books/book-1/cover?v=a1b2c3d4e5f60708&size=thumb', { size: 'full' })
    ).toBe('/api/books/book-1/cover?v=a1b2c3d4e5f60708');
  });

  it('does not overwrite an existing server v token with an ephemeral local counter', () => {
    expect(
      buildCoverUrl('/api/books/book-1/cover?v=a1b2c3d4e5f60708', { size: 'full', version: 3 })
    ).toBe('/api/books/book-1/cover?v=a1b2c3d4e5f60708');
    expect(
      buildCoverUrl('/api/books/book-1/cover?v=a1b2c3d4e5f60708', { size: 'thumb', version: 3 })
    ).toBe('/api/books/book-1/cover?v=a1b2c3d4e5f60708&size=thumb');
  });

  it('supports unversioned book cover URLs with size and local version fallback', () => {
    expect(buildCoverUrl('/api/books/book-1/cover', { size: 'thumb' })).toBe(
      '/api/books/book-1/cover?size=thumb'
    );
    expect(buildCoverUrl('/api/books/book-1/cover', { size: 'thumb', version: 2 })).toBe(
      '/api/books/book-1/cover?size=thumb&v=2'
    );
    expect(buildCoverUrl('/api/books/book-1/cover', { size: 'full', version: 2 })).toBe(
      '/api/books/book-1/cover?v=2'
    );
    expect(buildCoverUrl('/api/books/book-1/cover', { size: 'full', version: 0 })).toBe(
      '/api/books/book-1/cover'
    );
  });

  it('leaves external image URLs without size=thumb', () => {
    expect(buildCoverUrl('https://m.media-amazon.com/images/I/cover.jpg', { size: 'thumb' })).toBe(
      'https://m.media-amazon.com/images/I/cover.jpg'
    );
  });
});

describe('buildRemoteCoverThumbUrl', () => {
  it('returns null for null/undefined/empty inputs', () => {
    expect(buildRemoteCoverThumbUrl(null)).toBeNull();
    expect(buildRemoteCoverThumbUrl(undefined)).toBeNull();
    expect(buildRemoteCoverThumbUrl('')).toBeNull();
  });

  it('downsizes Amazon/Audible _SL<N>_ image URLs to the requested thumbnail size', () => {
    expect(
      buildRemoteCoverThumbUrl('https://m.media-amazon.com/images/I/917m6FYbJkL._SL2400_.jpg')
    ).toBe('https://m.media-amazon.com/images/I/917m6FYbJkL._SL300_.jpg');

    expect(
      buildRemoteCoverThumbUrl(
        'https://images-na.ssl-images-amazon.com/images/I/81Eb6cTOoZL._SL1500_.png?v=1',
        200
      )
    ).toBe('https://images-na.ssl-images-amazon.com/images/I/81Eb6cTOoZL._SL200_.png?v=1');
  });

  it('leaves non-Amazon or unsized URLs unchanged', () => {
    expect(buildRemoteCoverThumbUrl('https://assets.hardcover.app/cover.jpg')).toBe(
      'https://assets.hardcover.app/cover.jpg'
    );
    expect(buildRemoteCoverThumbUrl('https://m.media-amazon.com/images/I/plain.jpg')).toBe(
      'https://m.media-amazon.com/images/I/plain.jpg'
    );
  });
});
