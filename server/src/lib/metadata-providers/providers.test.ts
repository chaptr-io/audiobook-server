import { describe, expect, it } from 'bun:test';
import {
  searchExternalMetadataProvider,
  upgradeGoogleBooksCoverUrl,
  upgradeItunesArtworkUrl,
} from './index';

function mockJsonFetch(payload: unknown, status = 200) {
  let lastUrl = '';
  const fetchFn = async (input: string | URL | Request) => {
    lastUrl = String(input);
    return new Response(JSON.stringify(payload), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  return { fetchFn, getLastUrl: () => lastUrl };
}

describe('metadata-providers', () => {
  it('upgrades iTunes artwork URLs to 1200x1200', () => {
    expect(
      upgradeItunesArtworkUrl('https://is1-ssl.mzstatic.com/image/thumb/Music/100x100bb.jpg')
    ).toBe('https://is1-ssl.mzstatic.com/image/thumb/Music/1200x1200bb.jpg');
  });

  it('parses Apple Books / iTunes audiobook results', async () => {
    const { fetchFn, getLastUrl } = mockJsonFetch({
      resultCount: 1,
      results: [
        {
          collectionId: 123456,
          collectionName: "Shade's First Rule (Unabridged)",
          artistName: 'A. F. Kay',
          copyright: '℗ 2020 Crit Media',
          releaseDate: '2020-03-15T07:00:00Z',
          primaryGenreName: 'Sci-Fi & Fantasy',
          artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/100x100bb.jpg',
          description: '<p>A LitRPG adventure.</p>',
          collectionViewUrl: 'https://books.apple.com/us/audiobook/id123456',
          collectionExplicitness: 'notExplicit',
        },
      ],
    });

    const items = await searchExternalMetadataProvider('itunes', {
      title: "Shade's First Rule",
      author: 'A. F. Kay',
      region: 'us',
      fetchFn,
    });

    expect(getLastUrl()).toContain('itunes.apple.com/search');
    expect(items).toHaveLength(1);
    expect(items[0]?.title).toBe("Shade's First Rule");
    expect(items[0]?.asin).toBe('');
    expect(items[0]?.externalId).toBe('itunes:123456');
    expect(items[0]?.authors).toEqual(['A. F. Kay']);
    expect(items[0]?.publisher).toBe('Crit Media');
    expect(items[0]?.publishedYear).toBe(2020);
    expect(items[0]?.coverUrl).toBe('https://is1-ssl.mzstatic.com/image/thumb/1200x1200bb.jpg');
    expect(items[0]?.source).toBe('itunes');
  });

  it('upgrades Google Books cover URLs to HTTPS without edge curl', () => {
    expect(
      upgradeGoogleBooksCoverUrl({
        thumbnail:
          'http://books.google.com/books/content?id=abc&printsec=frontcover&img=1&zoom=1&edge=curl',
      })
    ).toBe('https://books.google.com/books/content?id=abc&printsec=frontcover&img=1&zoom=0');
  });

  it('parses Google Books volumes', async () => {
    const { fetchFn, getLastUrl } = mockJsonFetch({
      totalItems: 1,
      items: [
        {
          id: 'vol123',
          volumeInfo: {
            title: "Shade's First Rule",
            subtitle: 'Divine Apostasy Book 1',
            authors: ['A. F. Kay'],
            publisher: 'A. F. Kay',
            publishedDate: '2019-11-28',
            description: 'LitRPG fantasy novel.',
            categories: ['Fiction / Fantasy'],
            language: 'en',
            industryIdentifiers: [{ type: 'ISBN_13', identifier: '9781234567890' }],
            imageLinks: {
              thumbnail: 'http://books.google.com/books/content?id=vol123&zoom=1&edge=curl',
            },
            infoLink: 'https://books.google.com/books?id=vol123',
          },
        },
      ],
    });

    const items = await searchExternalMetadataProvider('google_books', {
      title: "Shade's First Rule",
      author: 'A. F. Kay',
      fetchFn,
    });

    expect(getLastUrl()).toContain('googleapis.com/books/v1/volumes');
    expect(items).toHaveLength(1);
    expect(items[0]?.externalId).toBe('gb:vol123');
    expect(items[0]?.isbn).toBe('9781234567890');
    expect(items[0]?.language).toBe('English');
    expect(items[0]?.publishedYear).toBe(2019);
    expect(items[0]?.source).toBe('google_books');
  });

  it('parses Open Library search docs', async () => {
    const { fetchFn, getLastUrl } = mockJsonFetch({
      numFound: 1,
      docs: [
        {
          key: '/works/OL999W',
          title: "Shade's First Rule",
          author_name: ['A. F. Kay'],
          publisher: ['Independently Published'],
          first_publish_year: 2019,
          subject: ['Fantasy', 'LitRPG'],
          isbn: ['9781234567890'],
          language: ['eng'],
          cover_i: 12345678,
        },
      ],
    });

    const items = await searchExternalMetadataProvider('open_library', {
      title: "Shade's First Rule",
      fetchFn,
    });

    expect(getLastUrl()).toContain('openlibrary.org/search.json');
    expect(items).toHaveLength(1);
    expect(items[0]?.externalId).toBe('ol:/works/OL999W');
    expect(items[0]?.coverUrl).toBe('https://covers.openlibrary.org/b/id/12345678-L.jpg');
    expect(items[0]?.language).toBe('English');
    expect(items[0]?.source).toBe('open_library');
  });
});
