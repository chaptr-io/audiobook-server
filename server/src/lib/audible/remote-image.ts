import { createAbortError } from '../ffprobe';
import { BodyTooLargeError, readStreamWithLimit } from '../read-body';
import { ALLOWED_COVER_HOSTS, MAX_REMOTE_COVER_BYTES, type FetchLike } from '../audible';

const USER_AGENT = 'AudiobookServer/1.0 (+https://github.com/audiobook-server)';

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

function detectImageExt(bytes: Uint8Array, contentType: string | null): '.jpg' | '.png' | '.webp' | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return '.jpg';
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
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
  const mime = contentType?.split(';')[0]?.trim().toLowerCase();
  if (mime === 'image/jpeg' || mime === 'image/jpg') return '.jpg';
  if (mime === 'image/png') return '.png';
  if (mime === 'image/webp') return '.webp';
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

    const ext = detectImageExt(bytes, res.headers.get('content-type'));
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

function isPrivateOrReservedIpv4(host: string): boolean {
  const match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!match) return false;
  const [a, b, c, d] = match.slice(1).map((n) => Number.parseInt(n, 10));
  if ([a, b, c, d].some((n) => n === undefined || !Number.isFinite(n) || n < 0 || n > 255)) {
    return true;
  }
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b! >= 16 && b! <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b! >= 64 && b! <= 127) return true;
  if (a! >= 224) return true;
  return false;
}

export function isSafeRemoteImageUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    if (!host) return false;
    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal')
    ) {
      return false;
    }
    // Reject bracketed IPv6 literals or raw IPv4 private/reserved addresses
    if (host.startsWith('[') || host.includes(':')) return false;
    if (isPrivateOrReservedIpv4(host)) return false;
    if (!host.includes('.')) return false;
    return true;
  } catch {
    return false;
  }
}


export async function fetchRemoteImage(
  imageUrl: string,
  fetchFn: FetchLike = fetch,
  signal?: AbortSignal
): Promise<{ bytes: Uint8Array; ext: '.jpg' | '.png' | '.webp' }> {
  if (signal?.aborted) {
    throw createAbortError('Image download cancelled');
  }
  if (!isSafeRemoteImageUrl(imageUrl)) {
    throw new Error('Image URL must be a valid public HTTPS URL.');
  }

  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  signal?.addEventListener('abort', onExternalAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetchFn(imageUrl, {
      method: 'GET',
      headers: { 'User-Agent': 'AudiobookServer/1.0' },
      redirect: 'error',
      signal: controller.signal,
    });
    if (signal?.aborted) {
      throw createAbortError('Image download cancelled');
    }
    if (!res.ok) {
      throw new Error(`Failed to download remote image (HTTP ${res.status})`);
    }
    const contentLength = Number.parseInt(res.headers.get('content-length') ?? '', 10);
    if (Number.isFinite(contentLength) && contentLength > MAX_REMOTE_COVER_BYTES) {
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

    const ext = detectImageExt(bytes, res.headers.get('content-type'));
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
