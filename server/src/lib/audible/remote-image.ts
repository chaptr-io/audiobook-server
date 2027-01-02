import { ALLOWED_COVER_HOSTS, type FetchLike, MAX_REMOTE_COVER_BYTES } from './core';
import { createAbortError } from '../ffprobe';
import { BodyTooLargeError, readStreamWithLimit } from '../read-body';
import {
  type DnsLookupFn,
  fetchWithPinnedDns,
  isPrivateOrReservedIp,
  validateOutboundUrlWithAddresses,
} from '../url-safety';

const MAX_IMAGE_REDIRECTS = 5;

export function isAllowedAudibleCoverUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (ALLOWED_COVER_HOSTS.has(host)) return true;
    return host.endsWith('.media-amazon.com') || host.endsWith('.ssl-images-amazon.com');
  } catch {
    return false;
  }
}

function detectImageExt(bytes: Uint8Array): '.jpg' | '.png' | '.webp' | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return '.jpg';
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return '.png';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return '.webp';
  }
  return null;
}

export async function fetchAudibleCoverImage(
  coverUrl: string,
  fetchFn: FetchLike = fetch,
  signal?: AbortSignal
): Promise<{ bytes: Uint8Array; ext: '.jpg' | '.png' | '.webp' }> {
  if (signal?.aborted) {
    throw createAbortError('Cover download cancelled');
  }
  if (!isAllowedAudibleCoverUrl(coverUrl)) {
    throw new Error('Cover URL must be an official Amazon/Audible HTTPS image URL.');
  }

  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  signal?.addEventListener('abort', onExternalAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetchFn(coverUrl, {
      method: 'GET',
      headers: { 'User-Agent': 'AudiobookServer/1.0' },
      redirect: 'error',
      signal: controller.signal,
    });
    if (signal?.aborted) {
      throw createAbortError('Cover download cancelled');
    }
    if (!res.ok) {
      throw new Error(`Failed to download Audible cover (HTTP ${res.status})`);
    }
    const contentLength = Number.parseInt(res.headers.get('content-length') ?? '', 10);
    if (Number.isFinite(contentLength) && contentLength > MAX_REMOTE_COVER_BYTES) {
      throw new Error('Remote cover image exceeds maximum allowed size (15 MB).');
    }

    let bytes: Uint8Array;
    try {
      bytes = res.body
        ? await readStreamWithLimit(res.body, MAX_REMOTE_COVER_BYTES, controller.signal)
        : new Uint8Array(await res.arrayBuffer());
    } catch (err) {
      if (err instanceof BodyTooLargeError) {
        throw new Error('Remote cover image exceeds maximum allowed size (15 MB).');
      }
      throw err;
    }
    if (signal?.aborted) {
      throw createAbortError('Cover download cancelled');
    }
    if (bytes.byteLength === 0) {
      throw new Error('Downloaded cover image was empty.');
    }
    if (bytes.byteLength > MAX_REMOTE_COVER_BYTES) {
      throw new Error('Remote cover image exceeds maximum allowed size (15 MB).');
    }

    const ext = detectImageExt(bytes);
    if (!ext) {
      throw new Error('Downloaded file was not a valid JPEG, PNG, or WebP image.');
    }

    return { bytes, ext };
  } catch (err) {
    if (signal?.aborted) {
      throw createAbortError('Cover download cancelled');
    }
    throw err;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onExternalAbort);
  }
}

export function isSafeRemoteImageUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
    if (!host) return false;
    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host.endsWith('.lan') ||
      host.endsWith('.home.arpa')
    ) {
      return false;
    }
    // Reject bracketed IPv6 literals or raw IPv4 private/reserved addresses
    if (host.startsWith('[') || host.includes(':')) return false;
    if (isPrivateOrReservedIp(host)) return false;
    if (!host.includes('.')) return false;
    return true;
  } catch {
    return false;
  }
}

export async function fetchRemoteImage(
  imageUrl: string,
  fetchFn: FetchLike = fetch,
  signal?: AbortSignal,
  options?: { dnsLookupFn?: DnsLookupFn; skipDnsLookup?: boolean }
): Promise<{ bytes: Uint8Array; ext: '.jpg' | '.png' | '.webp' }> {
  if (signal?.aborted) {
    throw createAbortError('Image download cancelled');
  }

  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  signal?.addEventListener('abort', onExternalAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    let currentUrl = imageUrl;
    let res: Response | null = null;

    for (let hop = 0; hop <= MAX_IMAGE_REDIRECTS; hop++) {
      if (signal?.aborted) {
        throw createAbortError('Image download cancelled');
      }
      if (!isSafeRemoteImageUrl(currentUrl)) {
        throw new Error('Image URL must be a valid public HTTPS URL.');
      }
      const validated = await validateOutboundUrlWithAddresses(currentUrl, {
        allowedProtocols: ['https:'],
        allowPrivate: false,
        label: 'Image URL',
        privateHint: '',
        dnsLookupFn: options?.dnsLookupFn,
        skipDnsLookup: options?.skipDnsLookup ?? (fetchFn !== fetch && !options?.dnsLookupFn),
      });

      const usePinned = fetchFn === fetch && validated.resolvedAddresses.length > 0;
      const attempt = usePinned
        ? await fetchWithPinnedDns(validated.url, validated.resolvedAddresses, {
            method: 'GET',
            headers: { 'User-Agent': 'AudiobookServer/1.0' },
            signal: controller.signal,
          })
        : await fetchFn(currentUrl, {
            method: 'GET',
            headers: { 'User-Agent': 'AudiobookServer/1.0' },
            redirect: 'manual',
            signal: controller.signal,
          });

      if (signal?.aborted) {
        await attempt.body?.cancel().catch(() => {});
        throw createAbortError('Image download cancelled');
      }

      if (
        attempt.status === 301 ||
        attempt.status === 302 ||
        attempt.status === 303 ||
        attempt.status === 307 ||
        attempt.status === 308
      ) {
        const location = attempt.headers.get('location');
        await attempt.body?.cancel().catch(() => {});
        if (!location) {
          throw new Error(
            `Remote image redirect (HTTP ${attempt.status}) missing Location header.`
          );
        }
        if (hop >= MAX_IMAGE_REDIRECTS) {
          throw new Error('Remote image exceeded maximum redirect limit.');
        }
        try {
          currentUrl = new URL(location, validated.url).href;
        } catch {
          throw new Error('Remote image redirect Location header was invalid.');
        }
        continue;
      }

      res = attempt;
      break;
    }

    if (!res) {
      throw new Error('Remote image exceeded maximum redirect limit.');
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw new Error(`Failed to download remote image (HTTP ${res.status})`);
    }
    const contentLength = Number.parseInt(res.headers.get('content-length') ?? '', 10);
    if (Number.isFinite(contentLength) && contentLength > MAX_REMOTE_COVER_BYTES) {
      await res.body?.cancel().catch(() => {});
      throw new Error('Remote image exceeds maximum allowed size (15 MB).');
    }

    let bytes: Uint8Array;
    try {
      bytes = res.body
        ? await readStreamWithLimit(res.body, MAX_REMOTE_COVER_BYTES, controller.signal)
        : new Uint8Array(await res.arrayBuffer());
    } catch (err) {
      if (err instanceof BodyTooLargeError) {
        throw new Error('Remote image exceeds maximum allowed size (15 MB).');
      }
      throw err;
    }
    if (signal?.aborted) {
      throw createAbortError('Image download cancelled');
    }
    if (bytes.byteLength === 0) {
      throw new Error('Downloaded image was empty.');
    }
    if (bytes.byteLength > MAX_REMOTE_COVER_BYTES) {
      throw new Error('Remote image exceeds maximum allowed size (15 MB).');
    }

    const ext = detectImageExt(bytes);
    if (!ext) {
      throw new Error('Downloaded file was not a valid JPEG, PNG, or WebP image.');
    }

    return { bytes, ext };
  } catch (err) {
    if (signal?.aborted) {
      throw createAbortError('Image download cancelled');
    }
    throw err;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onExternalAbort);
  }
}
