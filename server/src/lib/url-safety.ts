import { lookup } from 'node:dns/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import { Readable } from 'node:stream';

export type DnsLookupFn = (hostname: string) => Promise<string[]>;

export class OutboundUrlError extends Error {
  readonly code:
    | 'INVALID_URL'
    | 'DISALLOWED_PROTOCOL'
    | 'CREDENTIALS_NOT_ALLOWED'
    | 'BLOCKED_HOST'
    | 'DNS_RESOLUTION_FAILED';

  constructor(
    message: string,
    code:
      | 'INVALID_URL'
      | 'DISALLOWED_PROTOCOL'
      | 'CREDENTIALS_NOT_ALLOWED'
      | 'BLOCKED_HOST'
      | 'DNS_RESOLUTION_FAILED'
  ) {
    super(message);
    this.name = 'OutboundUrlError';
    this.code = code;
  }
}

export interface ValidateOutboundUrlOptions {
  /** Allow RFC1918 / CGNAT / ULA / LAN hostnames (loopback & link-local/metadata remain blocked). */
  allowPrivate?: boolean;
  /** Allowed URL protocols (default: ['http:', 'https:']). */
  allowedProtocols?: ReadonlyArray<'http:' | 'https:'>;
  /** Custom DNS resolver (useful for deterministic unit tests). */
  dnsLookupFn?: DnsLookupFn;
  /** Skip live DNS lookup (only for mocked fetch test environments). */
  skipDnsLookup?: boolean;
  /** Human-readable label for error messages (default: 'Remote server URL'). */
  label?: string;
  /** Optional suffix appended to private-network rejection errors. */
  privateHint?: string;
  /** Optional explicit origins (`http(s)://host:port`) to deny even when `allowPrivate` is true. */
  blockedOrigins?: readonly string[];
}

const blockedInternalHostPorts = new Set<string>();

function normalizeHostPortKey(rawUrlOrOrigin: string): string | null {
  try {
    const parsed = new URL(rawUrlOrOrigin.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const host = parsed.hostname
      .toLowerCase()
      .replace(/^\[|\]$/g, '')
      .replace(/\.+$/, '');
    if (!host) return null;
    const port = parsed.port || (parsed.protocol === 'https:' ? '443' : '80');
    return `${host}:${port}`;
  } catch {
    return null;
  }
}

/**
 * Registers internal service URLs (such as `DOCKER_PROXY_URL`) that non-Docker outbound callers
 * must never be allowed to reach even when `allowPrivate: true`.
 */
export function setBlockedInternalOrigins(urls: readonly (string | undefined | null)[]): void {
  blockedInternalHostPorts.clear();
  for (const raw of urls) {
    if (!raw) continue;
    const key = normalizeHostPortKey(raw);
    if (key) blockedInternalHostPorts.add(key);
  }
}

const ALWAYS_BLOCKED_HOST_SUFFIXES = ['.localhost'];
const PRIVATE_HOST_SUFFIXES = ['.local', '.internal', '.lan', '.home.arpa'];

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  const match = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!match) return null;
  const a = Number.parseInt(match[1]!, 10);
  const b = Number.parseInt(match[2]!, 10);
  const c = Number.parseInt(match[3]!, 10);
  const d = Number.parseInt(match[4]!, 10);
  if ([a, b, c, d].some((n) => !Number.isFinite(n) || n < 0 || n > 255)) {
    return null;
  }
  return [a, b, c, d];
}

function isAlwaysBlockedIpv4Octets(a: number, b: number, c: number, _d: number): boolean {
  if (a === 0) return true; // 0.0.0.0/8 unspecified / current network
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 192 && b === 88 && c === 99) return true; // 192.88.99.0/24 6to4 relay anycast
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved + broadcast
  return false;
}

function isPrivateLanIpv4Octets(a: number, b: number, c: number, _d: number): boolean {
  if (a === 10) return true; // 10.0.0.0/8 RFC1918
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT / Tailscale
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 IETF protocol assignments
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 TEST-NET-1
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 TEST-NET-3
  return false;
}

function parseIpv6Groups(rawIp: string): number[] | null {
  let ip = rawIp.trim().toLowerCase();
  if (ip.startsWith('[') && ip.endsWith(']')) {
    ip = ip.slice(1, -1);
  }
  const zoneIdx = ip.indexOf('%');
  if (zoneIdx !== -1) {
    ip = ip.slice(0, zoneIdx);
  }
  if (!ip.includes(':')) return null;

  // Handle trailing dotted-quad IPv4 (e.g. ::ffff:127.0.0.1)
  const lastColon = ip.lastIndexOf(':');
  const tail = ip.slice(lastColon + 1);
  if (tail.includes('.')) {
    const octets = parseIpv4Octets(tail);
    if (!octets) return null;
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    ip = `${ip.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const doubleColonParts = ip.split('::');
  if (doubleColonParts.length > 2) return null;

  const parseSegmentList = (part: string): number[] | null => {
    if (!part) return [];
    const segs = part.split(':');
    const out: number[] = [];
    for (const seg of segs) {
      if (!/^[0-9a-f]{1,4}$/.test(seg)) return null;
      out.push(Number.parseInt(seg, 16));
    }
    return out;
  };

  if (doubleColonParts.length === 1) {
    const groups = parseSegmentList(doubleColonParts[0]!);
    return groups && groups.length === 8 ? groups : null;
  }

  const left = parseSegmentList(doubleColonParts[0]!);
  const right = parseSegmentList(doubleColonParts[1]!);
  if (!left || !right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function extractEmbeddedIpv4FromIpv6(groups: number[]): [number, number, number, number] | null {
  const g0 = groups[0]!;
  const g1 = groups[1]!;
  const g2 = groups[2]!;
  const g3 = groups[3]!;
  const g4 = groups[4]!;
  const g5 = groups[5]!;
  const g6 = groups[6]!;
  const g7 = groups[7]!;

  // ::ffff:0:0/96 (IPv4-mapped)
  const isIpv4Mapped = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff;
  // ::ffff:0:0:0/96 (SIIT IPv4-translated)
  const isIpv4Translated =
    g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0xffff && g5 === 0;
  // 64:ff9b::/96 (NAT64 well-known prefix)
  const isNat64WellKnown =
    g0 === 0x0064 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0;
  // 64:ff9b:1::/48 (NAT64 local-use prefix, RFC 8215)
  const isNat64LocalUse = g0 === 0x0064 && g1 === 0xff9b && g2 === 1;
  // ::/96 (deprecated IPv4-compatible, excluding :: and ::1)
  const isIpv4Compatible =
    g0 === 0 &&
    g1 === 0 &&
    g2 === 0 &&
    g3 === 0 &&
    g4 === 0 &&
    g5 === 0 &&
    !(g6 === 0 && (g7 === 0 || g7 === 1));

  if (isIpv4Mapped || isIpv4Translated || isNat64WellKnown || isNat64LocalUse || isIpv4Compatible) {
    return [(g6 >> 8) & 0xff, g6 & 0xff, (g7 >> 8) & 0xff, g7 & 0xff];
  }

  // 2002::/16 (6to4, RFC 3056 — embeds IPv4 in g1..g2)
  if (g0 === 0x2002) {
    return [(g1 >> 8) & 0xff, g1 & 0xff, (g2 >> 8) & 0xff, g2 & 0xff];
  }

  // 2001::/32 (Teredo, RFC 4380 — embeds bitwise-inverted client IPv4 in g6..g7)
  if (g0 === 0x2001 && g1 === 0x0000) {
    return [
      ((g6 >> 8) & 0xff) ^ 0xff,
      (g6 & 0xff) ^ 0xff,
      ((g7 >> 8) & 0xff) ^ 0xff,
      (g7 & 0xff) ^ 0xff,
    ];
  }

  return null;
}

function isAlwaysBlockedIpv6Groups(groups: number[]): boolean {
  const g0 = groups[0]!;
  const allZeroPrefix =
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0 &&
    groups[6] === 0;

  // :: (unspecified) and ::1 (loopback)
  if (allZeroPrefix && (groups[7] === 0 || groups[7] === 1)) {
    return true;
  }
  // 0100::/64 discard prefix (RFC 6666)
  if (g0 === 0x0100 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0) {
    return true;
  }
  // fe80::/10 link-local
  if ((g0 & 0xffc0) === 0xfe80) {
    return true;
  }
  // ff00::/8 multicast
  if ((g0 & 0xff00) === 0xff00) {
    return true;
  }

  const embedded = extractEmbeddedIpv4FromIpv6(groups);
  if (embedded) {
    return isAlwaysBlockedIpv4Octets(embedded[0], embedded[1], embedded[2], embedded[3]);
  }
  return false;
}

function isPrivateLanIpv6Groups(groups: number[]): boolean {
  const g0 = groups[0]!;
  const g1 = groups[1]!;

  // fc00::/7 Unique Local Address (ULA)
  if ((g0 & 0xfe00) === 0xfc00) {
    return true;
  }
  // fec0::/10 deprecated site-local
  if ((g0 & 0xffc0) === 0xfec0) {
    return true;
  }
  // 2001:db8::/32 documentation
  if (g0 === 0x2001 && g1 === 0x0db8) {
    return true;
  }
  // 64:ff9b:1::/48 local-use NAT64
  if (g0 === 0x0064 && g1 === 0xff9b && groups[2] === 1) {
    return true;
  }

  const embedded = extractEmbeddedIpv4FromIpv6(groups);
  if (embedded) {
    return isPrivateLanIpv4Octets(embedded[0], embedded[1], embedded[2], embedded[3]);
  }
  return false;
}

function stripBracketsAndZone(raw: string): string {
  let host = raw.trim().toLowerCase();
  if (host.startsWith('[') && host.endsWith(']')) {
    host = host.slice(1, -1);
  }
  const zoneIdx = host.indexOf('%');
  if (zoneIdx !== -1) {
    host = host.slice(0, zoneIdx);
  }
  return host;
}

/**
 * Returns true if the IP address is loopback, unspecified, link-local/metadata,
 * or multicast/reserved (never safe for outbound user-controlled requests).
 */
export function isAlwaysBlockedIp(rawIp: string): boolean {
  const ip = stripBracketsAndZone(rawIp);
  const v4 = parseIpv4Octets(ip);
  if (v4) {
    return isAlwaysBlockedIpv4Octets(v4[0], v4[1], v4[2], v4[3]);
  }
  const v6 = parseIpv6Groups(ip);
  if (v6) {
    return isAlwaysBlockedIpv6Groups(v6);
  }
  return false;
}

/**
 * Returns true if the IP address is always-blocked OR falls in a private/LAN/reserved range
 * (RFC1918, CGNAT, ULA, documentation, benchmarking, etc.).
 */
export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = stripBracketsAndZone(rawIp);
  const v4 = parseIpv4Octets(ip);
  if (v4) {
    return (
      isAlwaysBlockedIpv4Octets(v4[0], v4[1], v4[2], v4[3]) ||
      isPrivateLanIpv4Octets(v4[0], v4[1], v4[2], v4[3])
    );
  }
  const v6 = parseIpv6Groups(ip);
  if (v6) {
    return isAlwaysBlockedIpv6Groups(v6) || isPrivateLanIpv6Groups(v6);
  }
  return false;
}

function isIpLiteralHost(hostname: string): boolean {
  const bare = stripBracketsAndZone(hostname);
  return isIP(bare) !== 0 || parseIpv4Octets(bare) !== null || parseIpv6Groups(bare) !== null;
}

async function defaultDnsLookup(hostname: string): Promise<string[]> {
  const results = await lookup(hostname, { all: true, verbatim: true });
  return results.map((entry) => entry.address);
}

/**
 * Validates that an outbound URL is safe to request:
 * - Restricts protocol to http/https (or allowedProtocols)
 * - Rejects embedded userinfo credentials
 * - Always blocks loopback, unspecified, link-local/cloud metadata, and multicast IPs/hosts
 * - Blocks RFC1918 / LAN / Docker / ULA addresses unless `allowPrivate` is true
 * - Resolves DNS (unless `skipDnsLookup` is set) and checks every resolved IP against the policy
 */
export interface ValidatedOutboundUrl {
  url: URL;
  resolvedAddresses: string[];
}

function getOriginPort(rawUrlOrOrigin: string): string | null {
  try {
    const parsed = new URL(rawUrlOrOrigin.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.port || (parsed.protocol === 'https:' ? '443' : '80');
  } catch {
    return null;
  }
}

function collectBlockedHostsForPort(
  targetPort: string,
  extraOrigins?: readonly string[]
): string[] {
  const hosts = new Set<string>();
  for (const key of blockedInternalHostPorts) {
    const sep = key.lastIndexOf(':');
    if (sep > 0 && key.slice(sep + 1) === targetPort) {
      hosts.add(key.slice(0, sep));
    }
  }
  if (extraOrigins?.length) {
    for (const origin of extraOrigins) {
      const key = normalizeHostPortKey(origin);
      if (!key) continue;
      const sep = key.lastIndexOf(':');
      if (sep > 0 && key.slice(sep + 1) === targetPort) {
        hosts.add(key.slice(0, sep));
      }
    }
  }
  return Array.from(hosts);
}

async function assertNotBlockedResolvedIp(
  label: string,
  targetPort: string,
  targetAddresses: readonly string[],
  extraOrigins: readonly string[] | undefined,
  resolveFn: DnsLookupFn,
  skipDnsLookup: boolean | undefined
): Promise<void> {
  if (targetAddresses.length === 0) return;
  const blockedHosts = collectBlockedHostsForPort(targetPort, extraOrigins);
  if (blockedHosts.length === 0) return;

  const targetSet = new Set(targetAddresses.map((ip) => stripBracketsAndZone(ip).toLowerCase()));
  for (const blockedHost of blockedHosts) {
    if (isIpLiteralHost(blockedHost)) {
      if (targetSet.has(stripBracketsAndZone(blockedHost).toLowerCase())) {
        throw new OutboundUrlError(
          `${label} cannot target an internal control endpoint.`,
          'BLOCKED_HOST'
        );
      }
      continue;
    }
    if (skipDnsLookup) continue;
    let blockedIps: string[];
    try {
      blockedIps = await resolveFn(blockedHost);
    } catch {
      continue;
    }
    for (const ip of blockedIps) {
      if (targetSet.has(stripBracketsAndZone(ip).toLowerCase())) {
        throw new OutboundUrlError(
          `${label} cannot target an internal control endpoint.`,
          'BLOCKED_HOST'
        );
      }
    }
  }
}

/**
 * Validates an outbound URL and returns both the parsed URL and validated resolved IP addresses
 * so callers can pin DNS resolution and prevent DNS-rebinding TOCTOU attacks.
 */
export async function validateOutboundUrlWithAddresses(
  rawUrl: string,
  options: ValidateOutboundUrlOptions = {}
): Promise<ValidatedOutboundUrl> {
  const label = options.label ?? 'Remote server URL';
  const privateHint = options.privateHint ?? '';
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new OutboundUrlError(`${label} is required.`, 'INVALID_URL');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new OutboundUrlError(`${label} must be a valid http:// or https:// URL.`, 'INVALID_URL');
  }

  const allowedProtocols = options.allowedProtocols ?? ['http:', 'https:'];
  if (!allowedProtocols.includes(parsed.protocol as 'http:' | 'https:')) {
    throw new OutboundUrlError(
      `${label} must use ${allowedProtocols.join(' or ')}.`,
      'DISALLOWED_PROTOCOL'
    );
  }

  if (parsed.username || parsed.password) {
    throw new OutboundUrlError(
      `${label} must not contain embedded credentials.`,
      'CREDENTIALS_NOT_ALLOWED'
    );
  }

  const rawHost = parsed.hostname.toLowerCase();
  const normalizedHost = rawHost.replace(/\.+$/, '');
  if (!normalizedHost) {
    throw new OutboundUrlError(`${label} must include a valid hostname.`, 'INVALID_URL');
  }

  const targetHostPort = normalizeHostPortKey(parsed.toString());
  if (targetHostPort) {
    if (blockedInternalHostPorts.has(targetHostPort)) {
      throw new OutboundUrlError(
        `${label} cannot target an internal control endpoint.`,
        'BLOCKED_HOST'
      );
    }
    if (options.blockedOrigins?.length) {
      for (const blocked of options.blockedOrigins) {
        if (normalizeHostPortKey(blocked) === targetHostPort) {
          throw new OutboundUrlError(
            `${label} cannot target an internal control endpoint.`,
            'BLOCKED_HOST'
          );
        }
      }
    }
  }

  const allowPrivate = options.allowPrivate ?? false;
  const resolveFn = options.dnsLookupFn ?? defaultDnsLookup;
  const targetPort = getOriginPort(parsed.toString());

  if (
    normalizedHost === 'localhost' ||
    ALWAYS_BLOCKED_HOST_SUFFIXES.some((suffix) => normalizedHost.endsWith(suffix))
  ) {
    throw new OutboundUrlError(
      `${label} cannot target loopback or localhost addresses.`,
      'BLOCKED_HOST'
    );
  }

  if (isIpLiteralHost(normalizedHost)) {
    const bareIp = stripBracketsAndZone(normalizedHost);
    if (isAlwaysBlockedIp(bareIp)) {
      throw new OutboundUrlError(
        `${label} cannot target loopback, link-local, metadata, or reserved addresses.`,
        'BLOCKED_HOST'
      );
    }
    if (!allowPrivate && isPrivateOrReservedIp(bareIp)) {
      throw new OutboundUrlError(
        `${label} cannot target private network addresses${privateHint}.`,
        'BLOCKED_HOST'
      );
    }
    if (allowPrivate && targetPort) {
      await assertNotBlockedResolvedIp(
        label,
        targetPort,
        [bareIp],
        options.blockedOrigins,
        resolveFn,
        options.skipDnsLookup
      );
    }
    return { url: parsed, resolvedAddresses: [bareIp] };
  }

  if (!allowPrivate) {
    if (
      PRIVATE_HOST_SUFFIXES.some((suffix) => normalizedHost.endsWith(suffix)) ||
      !normalizedHost.includes('.')
    ) {
      throw new OutboundUrlError(
        `${label} cannot target local or private network hostnames${privateHint}.`,
        'BLOCKED_HOST'
      );
    }
  }

  if (options.skipDnsLookup) {
    return { url: parsed, resolvedAddresses: [] };
  }

  let addresses: string[];
  try {
    addresses = await resolveFn(normalizedHost);
  } catch {
    throw new OutboundUrlError(
      `Could not resolve ${label.toLowerCase()} hostname.`,
      'DNS_RESOLUTION_FAILED'
    );
  }

  if (addresses.length === 0) {
    throw new OutboundUrlError(
      `Could not resolve ${label.toLowerCase()} hostname.`,
      'DNS_RESOLUTION_FAILED'
    );
  }

  const resolvedAddresses: string[] = [];
  for (const addr of addresses) {
    const bareAddr = stripBracketsAndZone(addr);
    if (isAlwaysBlockedIp(bareAddr)) {
      throw new OutboundUrlError(
        `${label} hostname resolves to a blocked loopback, link-local, or reserved address.`,
        'BLOCKED_HOST'
      );
    }
    if (!allowPrivate && isPrivateOrReservedIp(bareAddr)) {
      throw new OutboundUrlError(
        `${label} hostname resolves to a private network address${privateHint}.`,
        'BLOCKED_HOST'
      );
    }
    resolvedAddresses.push(bareAddr);
  }

  if (allowPrivate && targetPort) {
    await assertNotBlockedResolvedIp(
      label,
      targetPort,
      resolvedAddresses,
      options.blockedOrigins,
      resolveFn,
      options.skipDnsLookup
    );
  }

  return { url: parsed, resolvedAddresses };
}

export async function validateOutboundUrl(
  rawUrl: string,
  options: ValidateOutboundUrlOptions = {}
): Promise<URL> {
  const result = await validateOutboundUrlWithAddresses(rawUrl, options);
  return result.url;
}

/**
 * Issues a single HTTP/HTTPS request pinned to previously validated IP addresses
 * (preventing DNS-rebinding TOCTOU) with TLS SNI preserved and no automatic redirects.
 */
export async function fetchWithPinnedDns(
  url: URL | string,
  resolvedAddresses: readonly string[],
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string | Uint8Array;
    signal?: AbortSignal;
  }
): Promise<Response> {
  const parsed = typeof url === 'string' ? new URL(url) : url;
  if (resolvedAddresses.length === 0) {
    throw new OutboundUrlError(
      'Cannot perform pinned request without resolved IP addresses.',
      'DNS_RESOLUTION_FAILED'
    );
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new OutboundUrlError(
      'Pinned request only supports http: and https:.',
      'DISALLOWED_PROTOCOL'
    );
  }

  const method = (init?.method ?? 'GET').toUpperCase();
  const isHttps = parsed.protocol === 'https:';
  const defaultPort = isHttps ? 443 : 80;
  const port = parsed.port ? Number.parseInt(parsed.port, 10) : defaultPort;
  const bareHostname = stripBracketsAndZone(parsed.hostname);
  const hostHeader = parsed.port ? `${parsed.hostname}:${parsed.port}` : parsed.hostname;
  const reqHeaders: Record<string, string> = {
    Host: hostHeader,
    ...init?.headers,
  };
  if (
    init?.body !== undefined &&
    !Object.keys(reqHeaders).some((k) => k.toLowerCase() === 'content-length')
  ) {
    reqHeaders['Content-Length'] = String(
      typeof init.body === 'string' ? Buffer.byteLength(init.body, 'utf8') : init.body.byteLength
    );
  }

  const entries = resolvedAddresses.map((rawAddr) => {
    const address = stripBracketsAndZone(rawAddr);
    return {
      address,
      family: address.includes(':') ? (6 as const) : (4 as const),
    };
  });

  const pinnedLookup = (
    _hostname: string,
    opts: unknown,
    cb: (
      err: NodeJS.ErrnoException | null,
      address: string | Array<{ address: string; family: number }>,
      family?: number
    ) => void
  ) => {
    if (opts && typeof opts === 'object' && 'all' in opts && opts.all) {
      cb(null, entries);
    } else {
      cb(null, entries[0]!.address, entries[0]!.family);
    }
  };

  return new Promise<Response>((resolve, reject) => {
    const signal = init?.signal;
    if (signal?.aborted) {
      reject(
        signal.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError')
      );
      return;
    }

    let settled = false;
    let activeRes: import('node:http').IncomingMessage | null = null;
    const reqFn = isHttps ? httpsRequest : httpRequest;
    const isIpLiteral = isIP(bareHostname) !== 0;
    const req = reqFn(
      {
        protocol: parsed.protocol,
        hostname: bareHostname,
        port,
        path: `${parsed.pathname}${parsed.search}`,
        method,
        headers: reqHeaders,
        ...(isHttps && !isIpLiteral ? { servername: bareHostname } : {}),
        lookup: pinnedLookup as never,
      },
      (res) => {
        if (settled) {
          res.destroy();
          return;
        }
        settled = true;
        activeRes = res;

        const headers = new Headers();
        for (const [key, value] of Object.entries(res.headers)) {
          if (value === undefined) continue;
          if (Array.isArray(value)) {
            for (const v of value) headers.append(key, v);
          } else {
            headers.set(key, value);
          }
        }

        const status = res.statusCode ?? 500;
        const noBodyStatus =
          status === 204 || status === 205 || status === 304 || method === 'HEAD';
        let body: ReadableStream<Uint8Array> | null = null;
        if (!noBodyStatus) {
          // Keep the abort listener attached until the response stream finishes/closes so
          // timeouts or cancellations during a stalled response body destroy the socket.
          res.once('close', cleanupAbort);
          res.once('end', cleanupAbort);
          body = Readable.toWeb(res) as unknown as ReadableStream<Uint8Array>;
        } else {
          cleanupAbort();
          res.resume();
        }
        resolve(
          new Response(body, {
            status,
            statusText: res.statusMessage ?? '',
            headers,
          })
        );
      }
    );

    const onAbort = () => {
      const reason =
        signal?.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError');
      if (activeRes && !activeRes.destroyed) {
        activeRes.destroy(reason);
      }
      req.destroy(reason);
      if (!settled) {
        settled = true;
        reject(reason);
      }
    };
    const cleanupAbort = () => {
      signal?.removeEventListener('abort', onAbort);
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    req.on('error', (err) => {
      cleanupAbort();
      if (!settled) {
        settled = true;
        reject(err);
      }
    });

    if (init?.body !== undefined) {
      req.end(init.body);
    } else {
      req.end();
    }
  });
}
