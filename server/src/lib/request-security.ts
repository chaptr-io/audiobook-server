import { isIP } from 'node:net';
import type { Context } from 'hono';

export type CookieSecureMode = 'auto' | boolean;

export interface TrustProxyPolicy {
  enabled: boolean;
  /** Number of trusted reverse-proxy hops (default 1 when enabled). */
  hops: number;
  /** Optional peer IP / CIDR allowlist; when non-empty, forwarded headers are only honored for matching peers. */
  cidrs: string[];
  /** Whether to honor `CF-Connecting-IP` (enabled by `TRUST_PROXY=cloudflare` or including `cloudflare` in the list). */
  trustCfHeader: boolean;
}

const LOOPBACK_CIDRS = ['127.0.0.0/8', '::1/128'];
const PRIVATE_CIDRS = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', 'fc00::/7'];

export const DISABLED_TRUST_PROXY_POLICY: TrustProxyPolicy = {
  enabled: false,
  hops: 0,
  cidrs: [],
  trustCfHeader: false,
};

export function normalizeTrustProxyPolicy(
  input: boolean | TrustProxyPolicy | undefined
): TrustProxyPolicy {
  if (!input) return DISABLED_TRUST_PROXY_POLICY;
  if (typeof input === 'boolean') {
    return { enabled: true, hops: 1, cidrs: [], trustCfHeader: false };
  }
  return input;
}

function parseIpv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number.parseInt(part, 10);
    if (n < 0 || n > 255) return null;
    value = (value << 8) | n;
  }
  return value >>> 0;
}

function parseIpv6ToBigInt(ip: string): bigint | null {
  let addr = ip.toLowerCase();
  const zoneIdx = addr.indexOf('%');
  if (zoneIdx !== -1) addr = addr.slice(0, zoneIdx);

  // Handle IPv4-mapped IPv6 like ::ffff:127.0.0.1
  const lastColon = addr.lastIndexOf(':');
  if (lastColon !== -1 && addr.includes('.')) {
    const v4 = parseIpv4ToInt(addr.slice(lastColon + 1));
    if (v4 === null) return null;
    const hi = ((v4 >>> 16) & 0xffff).toString(16);
    const lo = (v4 & 0xffff).toString(16);
    addr = `${addr.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const halves = addr.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  if (halves.length === 1 && left.length !== 8) return null;
  if (halves.length === 2 && left.length + right.length >= 8) return null;

  const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0;
  const groups = [...left, ...Array.from({ length: missing }, () => '0'), ...right];
  if (groups.length !== 8) return null;

  let result = 0n;
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    result = (result << 16n) | BigInt(Number.parseInt(g, 16));
  }
  return result;
}

function normalizePeerIp(raw: string): string {
  const trimmed = raw.trim();
  const mapped = trimmed.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  return mapped ? mapped[1]! : trimmed;
}

function isValidCidrOrIp(token: string): boolean {
  const slashIdx = token.indexOf('/');
  const addr = slashIdx === -1 ? token : token.slice(0, slashIdx);
  const ipVersion = isIP(addr);
  if (ipVersion === 0) return false;
  if (slashIdx === -1) return true;
  const prefixStr = token.slice(slashIdx + 1);
  if (!/^\d{1,3}$/.test(prefixStr)) return false;
  const prefix = Number.parseInt(prefixStr, 10);
  return ipVersion === 4 ? prefix >= 0 && prefix <= 32 : prefix >= 0 && prefix <= 128;
}

export function isIpInCidr(rawIp: string, rawCidr: string): boolean {
  const ip = normalizePeerIp(rawIp);
  const slashIdx = rawCidr.indexOf('/');
  const netAddr = normalizePeerIp(slashIdx === -1 ? rawCidr : rawCidr.slice(0, slashIdx));
  const ipVer = isIP(ip);
  const netVer = isIP(netAddr);
  if (ipVer === 0 || netVer === 0 || ipVer !== netVer) return false;

  if (ipVer === 4) {
    const ipInt = parseIpv4ToInt(ip);
    const netInt = parseIpv4ToInt(netAddr);
    if (ipInt === null || netInt === null) return false;
    const prefix = slashIdx === -1 ? 32 : Number.parseInt(rawCidr.slice(slashIdx + 1), 10);
    if (prefix === 0) return true;
    const mask = (~0 << (32 - prefix)) >>> 0;
    return (ipInt & mask) === (netInt & mask);
  }

  const ipBig = parseIpv6ToBigInt(ip);
  const netBig = parseIpv6ToBigInt(netAddr);
  if (ipBig === null || netBig === null) return false;
  const prefix = slashIdx === -1 ? 128 : Number.parseInt(rawCidr.slice(slashIdx + 1), 10);
  if (prefix === 0) return true;
  const shift = BigInt(128 - prefix);
  return ipBig >> shift === netBig >> shift;
}

export function extractPeerAddress(c: Context): string | null {
  const env = c.env as
    | {
        remoteAddress?: unknown;
        requestIP?: (req: Request) => { address?: unknown } | null | undefined;
      }
    | undefined;
  if (typeof env?.remoteAddress === 'string' && env.remoteAddress.trim()) {
    return env.remoteAddress.trim();
  }
  if (typeof env?.requestIP === 'function') {
    const addr = env.requestIP(c.req.raw)?.address;
    if (typeof addr === 'string' && addr.trim()) {
      return addr.trim();
    }
  }
  return null;
}

export function isPeerTrustedProxy(peerIp: string | null, policy: TrustProxyPolicy): boolean {
  if (!policy.enabled) return false;
  if (policy.cidrs.length === 0) return true;
  if (!peerIp || peerIp === 'direct') return false;
  return policy.cidrs.some((cidr) => isIpInCidr(peerIp, cidr));
}

/**
 * Parses `TRUST_PROXY` supporting:
 * - `"false"` / `"0"` / `""` -> disabled
 * - `"true"` / `"1"` -> enabled (1 trusted hop)
 * - integer `"2"`..`"10"` -> enabled with N trusted hops (e.g. Cloudflare -> Nginx = 2)
 * - `"cloudflare"` -> enabled + honors `CF-Connecting-IP`
 * - comma-separated IPs/CIDRs or shorthands (`loopback`, `private`, `cloudflare`, or hop count)
 */
export function parseTrustProxyEnv(raw: boolean | string | undefined): TrustProxyPolicy {
  if (raw === undefined || raw === false) return DISABLED_TRUST_PROXY_POLICY;
  if (raw === true) return { enabled: true, hops: 1, cidrs: [], trustCfHeader: false };

  const trimmed = raw.trim();
  if (!trimmed) return DISABLED_TRUST_PROXY_POLICY;

  const lower = trimmed.toLowerCase();
  if (lower === 'false' || lower === '0') return DISABLED_TRUST_PROXY_POLICY;
  if (lower === 'true' || lower === '1') {
    return { enabled: true, hops: 1, cidrs: [], trustCfHeader: false };
  }
  if (/^\d+$/.test(trimmed)) {
    const hops = Number.parseInt(trimmed, 10);
    if (hops >= 1 && hops <= 10) {
      return { enabled: true, hops, cidrs: [], trustCfHeader: false };
    }
    throw new Error(`Invalid TRUST_PROXY hop count "${raw}". Expected 1..10.`);
  }

  const tokens = trimmed
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
  let hops = 1;
  let trustCfHeader = false;
  const cidrs: string[] = [];

  for (const token of tokens) {
    const tokLower = token.toLowerCase();
    if (tokLower === 'cloudflare') {
      trustCfHeader = true;
    } else if (tokLower === 'loopback') {
      cidrs.push(...LOOPBACK_CIDRS);
    } else if (tokLower === 'private') {
      cidrs.push(...PRIVATE_CIDRS);
    } else if (/^\d+$/.test(token)) {
      const parsedHops = Number.parseInt(token, 10);
      if (parsedHops < 1 || parsedHops > 10) {
        throw new Error(`Invalid TRUST_PROXY hop count "${token}". Expected 1..10.`);
      }
      hops = parsedHops;
    } else if (isValidCidrOrIp(token)) {
      cidrs.push(token);
    } else {
      throw new Error(
        `Invalid TRUST_PROXY value "${raw}". Expected "false", "true", hop count (1-10), "cloudflare", "loopback", "private", or comma-separated IP/CIDR entries.`
      );
    }
  }

  return { enabled: true, hops, cidrs, trustCfHeader };
}

function selectForwardedHopValue(headerValue: string | undefined, hops: number): string | null {
  if (!headerValue) return null;
  const parts = headerValue
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;
  const idx = Math.max(0, parts.length - Math.max(1, hops));
  return parts[idx] ?? null;
}

/**
 * Determines whether the incoming request arrived over HTTPS.
 *
 * - `COOKIE_SECURE === true` always returns `true`.
 * - `COOKIE_SECURE === false` always returns `false`.
 * - `COOKIE_SECURE === 'auto'` returns `true` when the request URL uses `https://`,
 *   when `PUBLIC_URL` uses `https://`, or when `TRUST_PROXY` is enabled and the trusted
 *   hop's `X-Forwarded-Proto` value is `https`.
 */
export function isRequestSecure(
  c: Context,
  config: {
    COOKIE_SECURE: CookieSecureMode;
    TRUST_PROXY?: boolean;
    trustProxyPolicy?: TrustProxyPolicy;
    PUBLIC_URL?: string;
  }
): boolean {
  if (config.COOKIE_SECURE === true) return true;
  if (config.COOKIE_SECURE === false) return false;

  if (c.req.url.toLowerCase().startsWith('https://')) {
    return true;
  }

  if (config.PUBLIC_URL?.toLowerCase().startsWith('https://')) {
    return true;
  }

  const policy = normalizeTrustProxyPolicy(config.trustProxyPolicy ?? config.TRUST_PROXY);
  if (policy.enabled && isPeerTrustedProxy(extractPeerAddress(c), policy)) {
    const hopProto = selectForwardedHopValue(c.req.header('x-forwarded-proto'), policy.hops);
    if (hopProto?.toLowerCase() === 'https') {
      return true;
    }
  }

  return false;
}

const SAFE_HOST_RE =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*|\[[0-9a-f:.]+\])(?::\d{1,5})?$/i;

function sanitizeHostHeader(raw: string | undefined): string | null {
  if (!raw) return null;
  const candidate = raw.trim();
  if (!candidate || candidate.length > 255 || !SAFE_HOST_RE.test(candidate)) {
    return null;
  }
  return candidate;
}

/**
 * Resolves the external origin (`scheme://host`) of a request, honoring
 * `PUBLIC_URL` (if configured) or validated rightmost/hop-selected
 * `X-Forwarded-Proto`/`X-Forwarded-Host` when `TRUST_PROXY` is enabled.
 */
export function getRequestOrigin(
  c: Context,
  config: {
    COOKIE_SECURE: CookieSecureMode;
    TRUST_PROXY?: boolean;
    trustProxyPolicy?: TrustProxyPolicy;
    PUBLIC_URL?: string;
  }
): string {
  if (config.PUBLIC_URL) {
    return config.PUBLIC_URL;
  }

  const parsed = new URL(c.req.url);
  let proto = parsed.protocol.replace(/:$/, '');
  let host = sanitizeHostHeader(c.req.header('host')) ?? parsed.host;
  let protoFromHeader = false;

  const policy = normalizeTrustProxyPolicy(config.trustProxyPolicy ?? config.TRUST_PROXY);
  if (policy.enabled && isPeerTrustedProxy(extractPeerAddress(c), policy)) {
    const forwardedProto = selectForwardedHopValue(
      c.req.header('x-forwarded-proto'),
      policy.hops
    )?.toLowerCase();
    if (forwardedProto === 'https' || forwardedProto === 'http') {
      proto = forwardedProto;
      protoFromHeader = true;
    }
    const forwardedHost = sanitizeHostHeader(
      selectForwardedHopValue(c.req.header('x-forwarded-host'), policy.hops) ?? undefined
    );
    if (forwardedHost) {
      host = forwardedHost;
    }
  }

  if (!protoFromHeader && config.COOKIE_SECURE === true) {
    proto = 'https';
  }

  return `${proto}://${host}`;
}
