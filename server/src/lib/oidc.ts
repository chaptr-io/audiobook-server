import { createHash, randomBytes } from 'node:crypto';
import { parseJsonStringArray } from './metadata-utils';
import { eq } from 'drizzle-orm';
import type { AppDatabase } from '../db';
import { type SsoProviderRow, users } from '../db/schema';
import {
  type DnsLookupFn,
  fetchWithPinnedDns,
  validateOutboundUrl,
  validateOutboundUrlWithAddresses,
} from './url-safety';

export const SSO_PROVIDER_PRESETS = ['google', 'pocket_id', 'authentik', 'generic'] as const;

export interface OidcDiscoveryDocument {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  userinfo_endpoint?: string;
  jwks_uri: string;
  end_session_endpoint?: string;
}

export interface JwkKey {
  kty: string;
  kid?: string;
  use?: string;
  alg?: string;
  n?: string;
  e?: string;
  crv?: string;
  x?: string;
  y?: string;
}

export interface OidcVerifiedClaims {
  subject: string;
  email: string | null;
  emailVerified: boolean;
  usernameHint: string | null;
  groups: string[];
}

export type SsoPolicyResult =
  | { allowed: true }
  | { allowed: false; code: 'email_not_allowed' | 'domain_not_allowed' | 'group_not_allowed' };

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

const DISCOVERY_CACHE_TTL_MS = 10 * 60 * 1000;
const JWKS_CACHE_TTL_MS = 10 * 60 * 1000;
const HTTP_TIMEOUT_MS = 10_000;
export const MAX_OIDC_CACHE_ENTRIES = 100;

const discoveryCache = new Map<string, { doc: OidcDiscoveryDocument; expiresAtMs: number }>();
const jwksCache = new Map<string, { keys: JwkKey[]; expiresAtMs: number }>();

function setBoundedCacheEntry<T extends { expiresAtMs: number }>(
  cache: Map<string, T>,
  key: string,
  value: T,
  nowMs: number,
  maxEntries = MAX_OIDC_CACHE_ENTRIES
): void {
  if (cache.has(key)) {
    cache.delete(key);
  }
  if (cache.size >= maxEntries) {
    for (const [k, entry] of cache) {
      if (entry.expiresAtMs <= nowMs) {
        cache.delete(k);
      }
    }
  }
  while (cache.size >= maxEntries) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    cache.delete(oldestKey);
  }
  cache.set(key, value);
}

export function getOidcCacheSizes(): { discovery: number; jwks: number } {
  return { discovery: discoveryCache.size, jwks: jwksCache.size };
}

export function clearOidcCaches(): void {
  discoveryCache.clear();
  jwksCache.clear();
}

export interface OidcNetworkOptions {
  dnsLookupFn?: DnsLookupFn;
  skipDnsLookup?: boolean;
}

async function validateOidcEndpointUrl(
  rawUrl: string,
  label: string,
  fetchFn: FetchLike,
  options?: OidcNetworkOptions
): Promise<string> {
  const parsed = await validateOutboundUrl(rawUrl, {
    allowedProtocols: ['https:', 'http:'],
    allowPrivate: true,
    label,
    privateHint: '',
    dnsLookupFn: options?.dnsLookupFn,
    skipDnsLookup: options?.skipDnsLookup ?? (fetchFn !== fetch && !options?.dnsLookupFn),
  });
  return parsed.toString();
}

export function normalizeIssuerUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Issuer URL must be a valid http(s) URL');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Issuer URL must use http:// or https://');
  }
  return parsed.toString().replace(/\/+$/, '');
}

export function normalizeSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

export function parseStringListJson(raw: string | null | undefined): string[] {
  return parseJsonStringArray(raw, { trim: true });
}

export function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = randomBytes(32).toString('base64url');
  const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url');
  return { codeVerifier, codeChallenge };
}

export function generateOidcToken(bytes = 24): string {
  return randomBytes(bytes).toString('base64url');
}

async function fetchOidcEndpoint(
  rawUrl: string,
  label: string,
  fetchFn: FetchLike,
  init: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  },
  options?: OidcNetworkOptions
): Promise<Response> {
  const skipDnsLookup = options?.skipDnsLookup ?? (fetchFn !== fetch && !options?.dnsLookupFn);
  const validated = await validateOutboundUrlWithAddresses(rawUrl, {
    allowedProtocols: ['https:', 'http:'],
    allowPrivate: true,
    label,
    privateHint: '',
    dnsLookupFn: options?.dnsLookupFn,
    skipDnsLookup,
  });
  if (fetchFn === fetch && !skipDnsLookup && validated.resolvedAddresses.length > 0) {
    return fetchWithPinnedDns(validated.url, validated.resolvedAddresses, init);
  }
  return fetchFn(rawUrl, {
    ...init,
    redirect: 'error',
  });
}

function createTimeoutSignal(timeoutMs = HTTP_TIMEOUT_MS): AbortSignal {
  return AbortSignal.timeout(timeoutMs);
}

export async function discoverOidcProvider(
  issuerUrl: string,
  fetchFn: FetchLike = fetch,
  bypassCache = false,
  networkOptions?: OidcNetworkOptions
): Promise<OidcDiscoveryDocument> {
  const normalized = normalizeIssuerUrl(issuerUrl);
  await validateOidcEndpointUrl(normalized, 'OIDC issuer URL', fetchFn, networkOptions);
  const nowMs = Date.now();
  if (!bypassCache) {
    const cached = discoveryCache.get(normalized);
    if (cached && cached.expiresAtMs > nowMs) {
      return cached.doc;
    }
  }

  const discoveryUrl = `${normalized}/.well-known/openid-configuration`;
  const response = await fetchOidcEndpoint(
    discoveryUrl,
    'OIDC discovery URL',
    fetchFn,
    {
      headers: { Accept: 'application/json' },
      signal: createTimeoutSignal(),
    },
    networkOptions
  );
  if (!response.ok) {
    throw new Error(`OIDC discovery failed (${response.status}) at ${discoveryUrl}`);
  }

  const json = (await response.json()) as Partial<OidcDiscoveryDocument>;
  if (
    typeof json.issuer !== 'string' ||
    typeof json.authorization_endpoint !== 'string' ||
    typeof json.token_endpoint !== 'string' ||
    typeof json.jwks_uri !== 'string'
  ) {
    throw new Error('OIDC discovery document is missing required endpoints');
  }

  let discoveredIssuer: string;
  try {
    discoveredIssuer = normalizeIssuerUrl(json.issuer);
  } catch {
    throw new Error('OIDC discovery document returned an invalid issuer URL');
  }
  if (discoveredIssuer !== normalized) {
    throw new Error(
      `OIDC discovery issuer mismatch: expected ${normalized}, received ${discoveredIssuer}`
    );
  }

  await validateOidcEndpointUrl(
    json.authorization_endpoint,
    'OIDC authorization_endpoint',
    fetchFn,
    networkOptions
  );
  await validateOidcEndpointUrl(
    json.token_endpoint,
    'OIDC token_endpoint',
    fetchFn,
    networkOptions
  );
  await validateOidcEndpointUrl(json.jwks_uri, 'OIDC jwks_uri', fetchFn, networkOptions);
  if (typeof json.userinfo_endpoint === 'string') {
    await validateOidcEndpointUrl(
      json.userinfo_endpoint,
      'OIDC userinfo_endpoint',
      fetchFn,
      networkOptions
    );
  }
  if (typeof json.end_session_endpoint === 'string') {
    await validateOidcEndpointUrl(
      json.end_session_endpoint,
      'OIDC end_session_endpoint',
      fetchFn,
      networkOptions
    );
  }

  const doc: OidcDiscoveryDocument = {
    issuer: json.issuer,
    authorization_endpoint: json.authorization_endpoint,
    token_endpoint: json.token_endpoint,
    userinfo_endpoint:
      typeof json.userinfo_endpoint === 'string' ? json.userinfo_endpoint : undefined,
    jwks_uri: json.jwks_uri,
    end_session_endpoint:
      typeof json.end_session_endpoint === 'string' ? json.end_session_endpoint : undefined,
  };

  setBoundedCacheEntry(
    discoveryCache,
    normalized,
    {
      doc,
      expiresAtMs: nowMs + DISCOVERY_CACHE_TTL_MS,
    },
    nowMs
  );
  return doc;
}

export function buildAuthorizationUrl(params: {
  authorizationEndpoint: string;
  clientId: string;
  redirectUri: string;
  scopes: string;
  state: string;
  nonce: string;
  codeChallenge: string;
}): string {
  const url = new URL(params.authorizationEndpoint);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('OIDC authorization_endpoint must use http:// or https://');
  }
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('scope', params.scopes.trim() || 'openid email profile');
  url.searchParams.set('state', params.state);
  url.searchParams.set('nonce', params.nonce);
  url.searchParams.set('code_challenge', params.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.toString();
}

export interface TokenExchangeResult {
  accessToken?: string;
  idToken: string;
  tokenType?: string;
}

export async function exchangeAuthorizationCode(
  params: {
    tokenEndpoint: string;
    code: string;
    redirectUri: string;
    clientId: string;
    clientSecret: string | null;
    codeVerifier: string;
  },
  fetchFn: FetchLike = fetch,
  networkOptions?: OidcNetworkOptions
): Promise<TokenExchangeResult> {
  await validateOidcEndpointUrl(
    params.tokenEndpoint,
    'OIDC token_endpoint',
    fetchFn,
    networkOptions
  );
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code: params.code,
    redirect_uri: params.redirectUri,
    client_id: params.clientId,
    code_verifier: params.codeVerifier,
  });
  if (params.clientSecret) {
    body.set('client_secret', params.clientSecret);
  }

  const response = await fetchOidcEndpoint(
    params.tokenEndpoint,
    'OIDC token_endpoint',
    fetchFn,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: body.toString(),
      signal: createTimeoutSignal(),
    },
    networkOptions
  );

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`OIDC token exchange failed (${response.status}): ${text.slice(0, 200)}`);
  }

  const json = (await response.json()) as {
    access_token?: string;
    id_token?: string;
    token_type?: string;
  };
  if (typeof json.id_token !== 'string' || json.id_token.length === 0) {
    throw new Error('OIDC token response did not include an id_token');
  }

  return {
    accessToken: typeof json.access_token === 'string' ? json.access_token : undefined,
    idToken: json.id_token,
    tokenType: typeof json.token_type === 'string' ? json.token_type : undefined,
  };
}

function decodeBase64UrlJson<T>(segment: string): T {
  const jsonText = Buffer.from(segment, 'base64url').toString('utf8');
  return JSON.parse(jsonText) as T;
}

async function fetchJwks(
  jwksUri: string,
  fetchFn: FetchLike = fetch,
  bypassCache = false,
  networkOptions?: OidcNetworkOptions
): Promise<JwkKey[]> {
  await validateOidcEndpointUrl(jwksUri, 'OIDC jwks_uri', fetchFn, networkOptions);
  const nowMs = Date.now();
  if (!bypassCache) {
    const cached = jwksCache.get(jwksUri);
    if (cached && cached.expiresAtMs > nowMs) {
      return cached.keys;
    }
  }

  const response = await fetchOidcEndpoint(
    jwksUri,
    'OIDC jwks_uri',
    fetchFn,
    {
      headers: { Accept: 'application/json' },
      signal: createTimeoutSignal(),
    },
    networkOptions
  );
  if (!response.ok) {
    throw new Error(`Failed to fetch JWKS (${response.status})`);
  }

  const json = (await response.json()) as { keys?: JwkKey[] };
  const keys = Array.isArray(json.keys) ? json.keys : [];
  setBoundedCacheEntry(jwksCache, jwksUri, { keys, expiresAtMs: nowMs + JWKS_CACHE_TTL_MS }, nowMs);
  return keys;
}

function getWebCryptoAlgorithm(alg: string): {
  importParams: RsaHashedImportParams | EcKeyImportParams | AlgorithmIdentifier;
  verifyParams: AlgorithmIdentifier | RsaPssParams | EcdsaParams;
} | null {
  switch (alg) {
    case 'RS256':
      return {
        importParams: { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
        verifyParams: 'RSASSA-PKCS1-v1_5',
      };
    case 'RS384':
      return {
        importParams: { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-384' },
        verifyParams: 'RSASSA-PKCS1-v1_5',
      };
    case 'RS512':
      return {
        importParams: { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-512' },
        verifyParams: 'RSASSA-PKCS1-v1_5',
      };
    case 'PS256':
      return {
        importParams: { name: 'RSA-PSS', hash: 'SHA-256' },
        verifyParams: { name: 'RSA-PSS', saltLength: 32 },
      };
    case 'PS384':
      return {
        importParams: { name: 'RSA-PSS', hash: 'SHA-384' },
        verifyParams: { name: 'RSA-PSS', saltLength: 48 },
      };
    case 'PS512':
      return {
        importParams: { name: 'RSA-PSS', hash: 'SHA-512' },
        verifyParams: { name: 'RSA-PSS', saltLength: 64 },
      };
    case 'ES256':
      return {
        importParams: { name: 'ECDSA', namedCurve: 'P-256' },
        verifyParams: { name: 'ECDSA', hash: 'SHA-256' },
      };
    case 'ES384':
      return {
        importParams: { name: 'ECDSA', namedCurve: 'P-384' },
        verifyParams: { name: 'ECDSA', hash: 'SHA-384' },
      };
    case 'ES512':
      return {
        importParams: { name: 'ECDSA', namedCurve: 'P-521' },
        verifyParams: { name: 'ECDSA', hash: 'SHA-512' },
      };
    case 'EdDSA':
      return {
        importParams: { name: 'Ed25519' },
        verifyParams: { name: 'Ed25519' },
      };
    default:
      return null;
  }
}

async function verifyJwtWithJwk(
  jwk: JwkKey,
  alg: string,
  signingInput: string,
  signatureBytes: Uint8Array
): Promise<boolean> {
  const algo = getWebCryptoAlgorithm(alg);
  if (!algo) return false;
  try {
    const cryptoKey = await crypto.subtle.importKey(
      'jwk',
      jwk as JsonWebKey,
      algo.importParams,
      false,
      ['verify']
    );
    return await crypto.subtle.verify(
      algo.verifyParams,
      cryptoKey,
      new Uint8Array(signatureBytes),
      new TextEncoder().encode(signingInput)
    );
  } catch {
    return false;
  }
}

export async function verifyIdToken(
  params: {
    idToken: string;
    expectedIssuer: string;
    expectedAudience: string;
    expectedNonce: string;
    jwksUri: string;
    nowSec?: number;
  },
  fetchFn: FetchLike = fetch,
  networkOptions?: OidcNetworkOptions
): Promise<Record<string, unknown>> {
  const parts = params.idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed OIDC id_token');
  }
  const [headerB64, payloadB64, sigB64] = parts as [string, string, string];
  const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerB64);
  const payload = decodeBase64UrlJson<Record<string, unknown>>(payloadB64);

  if (typeof header.alg !== 'string' || !getWebCryptoAlgorithm(header.alg)) {
    throw new Error(`Unsupported OIDC id_token algorithm: ${String(header.alg)}`);
  }

  const signingInput = `${headerB64}.${payloadB64}`;
  const signatureBytes = Buffer.from(sigB64, 'base64url');

  const tryVerify = async (bypassCache: boolean): Promise<boolean> => {
    const keys = await fetchJwks(params.jwksUri, fetchFn, bypassCache, networkOptions);
    const matchingKeys = header.kid ? keys.filter((k) => k.kid === header.kid) : keys;
    const candidates = matchingKeys.length > 0 ? matchingKeys : keys;
    for (const key of candidates) {
      if (await verifyJwtWithJwk(key, header.alg!, signingInput, signatureBytes)) {
        return true;
      }
    }
    return false;
  };

  let verified = await tryVerify(false);
  if (!verified) {
    // Key rotation retry with fresh JWKS
    verified = await tryVerify(true);
  }
  if (!verified) {
    throw new Error('OIDC id_token signature verification failed');
  }

  const normExpectedIss = params.expectedIssuer.replace(/\/+$/, '');
  const tokenIss = typeof payload.iss === 'string' ? payload.iss.replace(/\/+$/, '') : '';
  if (!tokenIss || tokenIss !== normExpectedIss) {
    throw new Error('OIDC id_token issuer mismatch');
  }

  const aud = payload.aud;
  const audValid =
    typeof aud === 'string'
      ? aud === params.expectedAudience
      : Array.isArray(aud) && aud.includes(params.expectedAudience);
  if (!audValid) {
    throw new Error('OIDC id_token audience mismatch');
  }
  if (payload.azp !== undefined && payload.azp !== params.expectedAudience) {
    throw new Error('OIDC id_token authorized party (azp) mismatch');
  }
  if (Array.isArray(aud) && aud.length > 1 && payload.azp !== params.expectedAudience) {
    throw new Error('OIDC id_token missing required authorized party (azp) for multiple audiences');
  }

  const nowSec = params.nowSec ?? Math.floor(Date.now() / 1000);
  const clockSkewSec = 60;
  if (typeof payload.exp !== 'number' || payload.exp + clockSkewSec <= nowSec) {
    throw new Error('OIDC id_token has expired');
  }
  if (typeof payload.nbf === 'number' && payload.nbf - clockSkewSec > nowSec) {
    throw new Error('OIDC id_token is not yet valid');
  }

  if (typeof payload.nonce !== 'string' || payload.nonce !== params.expectedNonce) {
    throw new Error('OIDC id_token nonce mismatch');
  }

  if (typeof payload.sub !== 'string' || payload.sub.trim().length === 0) {
    throw new Error('OIDC id_token missing subject (sub)');
  }

  return payload;
}

export async function fetchOidcUserInfo(
  userInfoEndpoint: string,
  accessToken: string,
  fetchFn: FetchLike = fetch,
  networkOptions?: OidcNetworkOptions
): Promise<Record<string, unknown> | null> {
  try {
    const response = await fetchOidcEndpoint(
      userInfoEndpoint,
      'OIDC userinfo_endpoint',
      fetchFn,
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
        },
        signal: createTimeoutSignal(),
      },
      networkOptions
    );
    if (!response.ok) return null;
    const json = (await response.json()) as unknown;
    if (!json || typeof json !== 'object' || Array.isArray(json)) return null;
    return json as Record<string, unknown>;
  } catch {
    return null;
  }
}

function readClaimGroups(payload: Record<string, unknown> | null, groupsClaim: string): string[] {
  if (!payload || !groupsClaim) return [];
  const raw = payload[groupsClaim];
  if (Array.isArray(raw)) {
    return raw.filter((v): v is string => typeof v === 'string').map((v) => v.trim());
  }
  if (typeof raw === 'string' && raw.trim().length > 0) {
    return raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

export function extractOidcClaims(
  idTokenPayload: Record<string, unknown>,
  userInfoPayload: Record<string, unknown> | null,
  groupsClaim = 'groups'
): OidcVerifiedClaims {
  const subject = String(idTokenPayload.sub).trim();
  const safeUserInfo =
    userInfoPayload &&
    (userInfoPayload.sub === undefined ||
      ((typeof userInfoPayload.sub === 'string' || typeof userInfoPayload.sub === 'number') &&
        String(userInfoPayload.sub).trim() === subject))
      ? userInfoPayload
      : null;

  const idTokenEmail =
    typeof idTokenPayload.email === 'string' && idTokenPayload.email.trim()
      ? idTokenPayload.email.trim()
      : null;
  const userInfoEmail =
    typeof safeUserInfo?.email === 'string' && safeUserInfo.email.trim()
      ? safeUserInfo.email.trim()
      : null;
  const rawEmail = idTokenEmail ?? userInfoEmail;

  const isTrueClaim = (val: unknown): boolean => val === true || val === 'true';
  let emailVerified = false;
  if (idTokenEmail) {
    if (idTokenPayload.email_verified !== undefined) {
      emailVerified = isTrueClaim(idTokenPayload.email_verified);
    } else if (
      safeUserInfo &&
      (!userInfoEmail || userInfoEmail.toLowerCase() === idTokenEmail.toLowerCase())
    ) {
      emailVerified = isTrueClaim(safeUserInfo.email_verified);
    }
  } else if (userInfoEmail) {
    emailVerified = isTrueClaim(safeUserInfo?.email_verified);
  }

  const preferred =
    typeof idTokenPayload.preferred_username === 'string' &&
    idTokenPayload.preferred_username.trim()
      ? idTokenPayload.preferred_username.trim()
      : typeof safeUserInfo?.preferred_username === 'string' &&
          safeUserInfo.preferred_username.trim()
        ? safeUserInfo.preferred_username.trim()
        : typeof idTokenPayload.name === 'string' && idTokenPayload.name.trim()
          ? idTokenPayload.name.trim()
          : typeof safeUserInfo?.name === 'string' && safeUserInfo.name.trim()
            ? safeUserInfo.name.trim()
            : null;

  const groupsSet = new Set<string>([
    ...readClaimGroups(idTokenPayload, groupsClaim),
    ...readClaimGroups(safeUserInfo, groupsClaim),
  ]);

  return {
    subject,
    email: rawEmail,
    emailVerified,
    usernameHint: preferred,
    groups: [...groupsSet],
  };
}

export function evaluateSsoAccessPolicy(
  provider: Pick<SsoProviderRow, 'allowedEmailsJson' | 'allowedDomainsJson' | 'allowedGroupsJson'>,
  claims: Pick<OidcVerifiedClaims, 'email' | 'emailVerified' | 'groups'>
): SsoPolicyResult {
  const allowedEmails = parseStringListJson(provider.allowedEmailsJson).map((e) => e.toLowerCase());
  const allowedDomains = parseStringListJson(provider.allowedDomainsJson).map((d) =>
    d.replace(/^@/, '').toLowerCase()
  );
  const allowedGroups = parseStringListJson(provider.allowedGroupsJson).map((g) => g.toLowerCase());

  if (allowedEmails.length > 0) {
    const emailLower = claims.emailVerified && claims.email ? claims.email.toLowerCase() : null;
    if (!emailLower || !allowedEmails.includes(emailLower)) {
      return { allowed: false, code: 'email_not_allowed' };
    }
  }

  if (allowedDomains.length > 0) {
    const emailLower = claims.emailVerified && claims.email ? claims.email.toLowerCase() : null;
    const domain = emailLower?.includes('@') ? emailLower.split('@').pop() : null;
    if (!domain || !allowedDomains.includes(domain)) {
      return { allowed: false, code: 'domain_not_allowed' };
    }
  }

  if (allowedGroups.length > 0) {
    const userGroupsLower = new Set(claims.groups.map((g) => g.toLowerCase()));
    const hasMatch = allowedGroups.some((g) => userGroupsLower.has(g));
    if (!hasMatch) {
      return { allowed: false, code: 'group_not_allowed' };
    }
  }

  return { allowed: true };
}

export function deriveUniqueUsername(
  db: AppDatabase,
  usernameHint: string | null,
  email: string | null
): string {
  const emailLocal = email?.includes('@') ? (email.split('@')[0] ?? '') : '';
  const rawBase = (usernameHint || emailLocal || 'user')
    .trim()
    .replace(/\s+/g, '.')
    .replace(/[^a-zA-Z0-9._-]/g, '')
    .slice(0, 48);

  const base = rawBase.length >= 3 ? rawBase : `user_${rawBase || 'sso'}`;

  let candidate = base;
  for (let suffix = 0; suffix < 100; suffix++) {
    if (suffix > 0) {
      candidate = `${base.slice(0, 56)}_${suffix}`;
    }
    const existing = db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.usernameLower, candidate.toLowerCase()))
      .get();
    if (!existing) {
      return candidate;
    }
  }

  return `user_${randomBytes(4).toString('hex')}`;
}
