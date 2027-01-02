import type { FetchLike } from '../audible';
import { readStreamWithLimit } from '../read-body';
import {
  fetchWithPinnedDns,
  isAlwaysBlockedIp,
  OutboundUrlError,
  validateOutboundUrlWithAddresses,
} from '../url-safety';
import { API_REQUEST_TIMEOUT_MS, AudioIdentifyError, MAX_API_RESPONSE_BYTES } from './types';

/**
 * Synchronous syntactic + literal-IP SSRF guard for OpenAI-compatible base URLs.
 * Allows private LAN/Docker hostnames (e.g. `http://whisper:8000/v1`) while blocking
 * non-HTTP(S) schemes, embedded credentials, loopback, link-local/metadata IPs, and `localhost`.
 */
export function validateAudioIdentifyBaseUrlSyntax(
  rawUrl: string,
  options?: { allowQuery?: boolean }
): URL {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new OutboundUrlError('OpenAI-compatible base URL is required.', 'INVALID_URL');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new OutboundUrlError('Invalid OpenAI-compatible base URL.', 'INVALID_URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new OutboundUrlError('Base URL must use http:// or https://.', 'DISALLOWED_PROTOCOL');
  }
  if (parsed.username || parsed.password) {
    throw new OutboundUrlError(
      'Base URL must not contain embedded credentials.',
      'CREDENTIALS_NOT_ALLOWED'
    );
  }
  if (parsed.hash || trimmed.includes('#')) {
    throw new OutboundUrlError('Base URL must not contain URL fragments.', 'INVALID_URL');
  }
  if (!options?.allowQuery && (parsed.search || trimmed.includes('?'))) {
    throw new OutboundUrlError(
      'Base URL must not contain query parameters or URL fragments.',
      'INVALID_URL'
    );
  }
  const host = parsed.hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost')) {
    throw new OutboundUrlError(
      'Base URL must not target localhost or loopback addresses.',
      'BLOCKED_HOST'
    );
  }
  if (isAlwaysBlockedIp(host)) {
    throw new OutboundUrlError(
      'Base URL must not target loopback, link-local, or cloud metadata addresses.',
      'BLOCKED_HOST'
    );
  }
  return parsed;
}

export async function readBoundedText(
  res: Response,
  maxBytes = MAX_API_RESPONSE_BYTES
): Promise<string> {
  if (res.body) {
    const bytes = await readStreamWithLimit(res.body, maxBytes);
    return new TextDecoder().decode(bytes);
  }
  const text = await res.text();
  if (Buffer.byteLength(text, 'utf8') > maxBytes) {
    throw new AudioIdentifyError('Upstream response exceeded maximum allowed size');
  }
  return text;
}

export async function readBoundedJson<T>(
  res: Response,
  maxBytes = MAX_API_RESPONSE_BYTES
): Promise<T> {
  const text = await readBoundedText(res, maxBytes);
  return JSON.parse(text) as T;
}

export async function fetchOpenAICompatibleSafe(
  endpointUrl: string,
  init: {
    method: 'GET' | 'POST';
    headers?: Record<string, string>;
    body?: FormData;
    signal?: AbortSignal;
  },
  customFetchFn?: FetchLike
): Promise<Response> {
  validateAudioIdentifyBaseUrlSyntax(endpointUrl, { allowQuery: true });

  if (customFetchFn) {
    return customFetchFn(endpointUrl, {
      method: init.method,
      headers: init.headers,
      body: init.body,
      redirect: 'error',
      signal: init.signal,
    });
  }

  const validated = await validateOutboundUrlWithAddresses(endpointUrl, {
    allowPrivate: true,
    label: 'Audio identify endpoint URL',
  });

  const headers: Record<string, string> = { ...init.headers };
  let bodyBytes: Uint8Array | undefined;
  if (init.body) {
    const encoded = new Response(init.body);
    const ct = encoded.headers.get('content-type');
    if (ct) {
      headers['Content-Type'] = ct;
    }
    bodyBytes = new Uint8Array(await encoded.arrayBuffer());
  }

  return fetchWithPinnedDns(validated.url, validated.resolvedAddresses, {
    method: init.method,
    headers,
    body: bodyBytes,
    signal: init.signal,
  });
}

export function formatSampleSizeKb(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function buildCombinedSignal(
  parentSignal?: AbortSignal,
  timeoutMs = API_REQUEST_TIMEOUT_MS
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  parentSignal?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      parentSignal?.removeEventListener('abort', onAbort);
    },
  };
}
