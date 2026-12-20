import { describe, expect, test } from 'bun:test';
import { fetchAudibleCoverImage, fetchRemoteImage } from './remote-image';

const VALID_JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const VALID_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);

describe('remote-image hardening', () => {
  test('rejects non-image payloads even when Content-Type claims image/jpeg', async () => {
    const fakeJpeg = new TextEncoder().encode('<html>not an image</html>');
    const mockFetch = async () =>
      new Response(fakeJpeg, {
        status: 200,
        headers: { 'Content-Type': 'image/jpeg' },
      });

    await expect(
      fetchRemoteImage('https://cdn.example.com/cover.jpg', mockFetch, undefined, {
        skipDnsLookup: true,
      })
    ).rejects.toThrow('valid JPEG, PNG, or WebP');

    await expect(
      fetchAudibleCoverImage('https://m.media-amazon.com/images/cover.jpg', mockFetch)
    ).rejects.toThrow('valid JPEG, PNG, or WebP');
  });

  test('follows bounded 302 redirects to valid public HTTPS hosts and validates magic bytes', async () => {
    const seen: string[] = [];
    const mockFetch = async (url: string | URL | Request) => {
      const s = String(url);
      seen.push(s);
      if (s === 'https://covers.openlibrary.org/b/id/123-L.jpg') {
        return new Response(null, {
          status: 302,
          headers: { Location: 'https://archive.org/download/cover.png' },
        });
      }
      return new Response(VALID_PNG, { status: 200, headers: { 'Content-Type': 'image/png' } });
    };

    const result = await fetchRemoteImage(
      'https://covers.openlibrary.org/b/id/123-L.jpg',
      mockFetch,
      undefined,
      { skipDnsLookup: true }
    );
    expect(result.ext).toBe('.png');
    expect(seen).toEqual([
      'https://covers.openlibrary.org/b/id/123-L.jpg',
      'https://archive.org/download/cover.png',
    ]);
  });

  test('blocks redirects to loopback/metadata IPs and enforces redirect hop limit', async () => {
    const ssrfFetch = async (url: string | URL | Request) => {
      const s = String(url);
      if (s.includes('evil.example.com')) {
        return new Response(null, {
          status: 302,
          headers: { Location: 'https://169.254.169.254/latest/meta-data/' },
        });
      }
      return new Response(VALID_JPEG, { status: 200 });
    };

    await expect(
      fetchRemoteImage('https://evil.example.com/cover.jpg', ssrfFetch, undefined, {
        skipDnsLookup: true,
      })
    ).rejects.toThrow('valid public HTTPS URL');

    const privateDnsFetch = async (url: string | URL | Request) => {
      const s = String(url);
      if (s.includes('hop1.example.com')) {
        return new Response(null, {
          status: 302,
          headers: { Location: 'https://internal-dns.example.com/img.jpg' },
        });
      }
      return new Response(VALID_JPEG, { status: 200 });
    };

    await expect(
      fetchRemoteImage('https://hop1.example.com/cover.jpg', privateDnsFetch, undefined, {
        dnsLookupFn: async (host) =>
          host === 'hop1.example.com' ? ['93.184.216.34'] : ['127.0.0.1'],
      })
    ).rejects.toThrow('blocked');

    let hops = 0;
    const loopFetch = async () => {
      hops++;
      return new Response(null, {
        status: 302,
        headers: { Location: `https://loop.example.com/r/${hops}` },
      });
    };

    await expect(
      fetchRemoteImage('https://loop.example.com/start', loopFetch, undefined, {
        skipDnsLookup: true,
      })
    ).rejects.toThrow('redirect limit');
  });
});
