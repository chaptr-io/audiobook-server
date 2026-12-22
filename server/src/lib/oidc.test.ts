import { afterEach, describe, expect, it } from 'bun:test';
import {
  buildAuthorizationUrl,
  clearOidcCaches,
  discoverOidcProvider,
  evaluateSsoAccessPolicy,
  extractOidcClaims,
  type FetchLike,
  generatePkcePair,
  getOidcCacheSizes,
  MAX_OIDC_CACHE_ENTRIES,
  normalizeIssuerUrl,
  normalizeSlug,
  verifyIdToken,
} from './oidc';

async function createRsaTestKeyPair() {
  const keyPair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify']
  );
  const publicJwk = (await crypto.subtle.exportKey('jwk', keyPair.publicKey)) as JsonWebKey & {
    kid?: string;
    alg?: string;
    use?: string;
  };
  publicJwk.kid = 'test-key-1';
  publicJwk.alg = 'RS256';
  publicJwk.use = 'sig';

  const signJwt = async (payload: Record<string, unknown>, kid = 'test-key-1') => {
    const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid })).toString(
      'base64url'
    );
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const signingInput = `${header}.${body}`;
    const sigBuf = await crypto.subtle.sign(
      'RSASSA-PKCS1-v1_5',
      keyPair.privateKey,
      new TextEncoder().encode(signingInput)
    );
    const sig = Buffer.from(sigBuf).toString('base64url');
    return `${signingInput}.${sig}`;
  };

  return { publicJwk, signJwt };
}

describe('oidc lib', () => {
  afterEach(() => {
    clearOidcCaches();
  });

  it('generates valid S256 PKCE pairs and normalizes slugs/issuers', () => {
    const { codeVerifier, codeChallenge } = generatePkcePair();
    expect(codeVerifier.length).toBeGreaterThanOrEqual(40);
    expect(codeChallenge.length).toBeGreaterThanOrEqual(40);
    expect(codeVerifier).not.toBe(codeChallenge);

    expect(normalizeSlug('  My Pocket_ID!  ')).toBe('my-pocket-id');
    expect(normalizeIssuerUrl('https://accounts.google.com///')).toBe(
      'https://accounts.google.com'
    );
    expect(() => normalizeIssuerUrl('ftp://invalid.example.com')).toThrow();
  });

  it('verifies a valid RS256 id_token against JWKS and rejects tampered/invalid tokens', async () => {
    const { publicJwk, signJwt } = await createRsaTestKeyPair();
    const mockFetch: FetchLike = async () =>
      new Response(JSON.stringify({ keys: [publicJwk] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });

    const nowSec = Math.floor(Date.now() / 1000);
    const validToken = await signJwt({
      iss: 'https://idp.example.com',
      aud: 'client-123',
      sub: 'sub-42',
      nonce: 'nonce-abc',
      exp: nowSec + 300,
      email: 'alice@example.com',
      email_verified: true,
    });

    const verified = await verifyIdToken(
      {
        idToken: validToken,
        expectedIssuer: 'https://idp.example.com',
        expectedAudience: 'client-123',
        expectedNonce: 'nonce-abc',
        jwksUri: 'https://idp.example.com/.well-known/jwks.json',
        nowSec,
      },
      mockFetch
    );
    expect(verified.sub).toBe('sub-42');

    // Wrong nonce
    await expect(
      verifyIdToken(
        {
          idToken: validToken,
          expectedIssuer: 'https://idp.example.com',
          expectedAudience: 'client-123',
          expectedNonce: 'wrong-nonce',
          jwksUri: 'https://idp.example.com/.well-known/jwks.json',
          nowSec,
        },
        mockFetch
      )
    ).rejects.toThrow('nonce mismatch');

    // Expired token
    const expiredToken = await signJwt({
      iss: 'https://idp.example.com',
      aud: 'client-123',
      sub: 'sub-42',
      nonce: 'nonce-abc',
      exp: nowSec - 120,
    });
    await expect(
      verifyIdToken(
        {
          idToken: expiredToken,
          expectedIssuer: 'https://idp.example.com',
          expectedAudience: 'client-123',
          expectedNonce: 'nonce-abc',
          jwksUri: 'https://idp.example.com/.well-known/jwks.json',
          nowSec,
        },
        mockFetch
      )
    ).rejects.toThrow('expired');
  });

  it('evaluates allowedEmails, allowedDomains, and allowedGroups policies', () => {
    const baseProvider = {
      allowedEmailsJson: '[]',
      allowedDomainsJson: '[]',
      allowedGroupsJson: '[]',
    };

    const verifiedClaims = extractOidcClaims(
      {
        sub: 'u1',
        email: 'Alice@Example.com',
        email_verified: true,
        groups: ['audiobooks', 'family'],
      },
      null,
      'groups'
    );

    expect(evaluateSsoAccessPolicy(baseProvider, verifiedClaims)).toEqual({ allowed: true });

    expect(
      evaluateSsoAccessPolicy(
        { ...baseProvider, allowedEmailsJson: JSON.stringify(['alice@example.com']) },
        verifiedClaims
      )
    ).toEqual({ allowed: true });

    expect(
      evaluateSsoAccessPolicy(
        { ...baseProvider, allowedEmailsJson: JSON.stringify(['bob@example.com']) },
        verifiedClaims
      )
    ).toEqual({ allowed: false, code: 'email_not_allowed' });

    // Unverified email must fail allowedEmails/allowedDomains
    expect(
      evaluateSsoAccessPolicy(
        { ...baseProvider, allowedDomainsJson: JSON.stringify(['example.com']) },
        { ...verifiedClaims, emailVerified: false }
      )
    ).toEqual({ allowed: false, code: 'domain_not_allowed' });

    expect(
      evaluateSsoAccessPolicy(
        { ...baseProvider, allowedGroupsJson: JSON.stringify(['audiobooks']) },
        verifiedClaims
      )
    ).toEqual({ allowed: true });

    expect(
      evaluateSsoAccessPolicy(
        { ...baseProvider, allowedGroupsJson: JSON.stringify(['admins-only']) },
        verifiedClaims
      )
    ).toEqual({ allowed: false, code: 'group_not_allowed' });
  });

  it('rejects malicious discovery endpoints, non-http authorization URLs, and bounds discovery cache', async () => {
    const publicDns = async () => ['93.184.216.34'];
    let capturedRedirect: RequestRedirect | undefined;

    // 1. Discovery document with javascript: authorization_endpoint is rejected
    const evilAuthFetch: FetchLike = async (_url, init) => {
      capturedRedirect = init?.redirect;
      return new Response(
        JSON.stringify({
          issuer: 'https://evil-idp.example.com',
          authorization_endpoint: 'javascript:alert(1)',
          token_endpoint: 'https://evil-idp.example.com/token',
          jwks_uri: 'https://evil-idp.example.com/jwks',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };
    await expect(
      discoverOidcProvider('https://evil-idp.example.com', evilAuthFetch, false, {
        dnsLookupFn: publicDns,
      })
    ).rejects.toThrow();
    expect(capturedRedirect).toBe('error');

    // 2. Discovery document pointing jwks_uri to AWS metadata / link-local IP is rejected
    const metadataJwksFetch: FetchLike = async () =>
      new Response(
        JSON.stringify({
          issuer: 'https://meta-idp.example.com',
          authorization_endpoint: 'https://meta-idp.example.com/auth',
          token_endpoint: 'https://meta-idp.example.com/token',
          jwks_uri: 'http://169.254.169.254/latest/meta-data/',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    await expect(
      discoverOidcProvider('https://meta-idp.example.com', metadataJwksFetch, false, {
        dnsLookupFn: publicDns,
      })
    ).rejects.toThrow(/blocked|metadata|link-local|private/i);

    // 3. buildAuthorizationUrl guards against non-http(s) endpoints
    expect(() =>
      buildAuthorizationUrl({
        authorizationEndpoint: 'javascript:alert(1)',
        clientId: 'cid',
        redirectUri: 'https://app.example.com/cb',
        scopes: 'openid',
        state: 's',
        nonce: 'n',
        codeChallenge: 'c',
      })
    ).toThrow(/http/i);

    // 4. Discovery cache is bounded to MAX_OIDC_CACHE_ENTRIES
    clearOidcCaches();
    const okFetch: FetchLike = async (url) => {
      const origin = new URL(String(url)).origin;
      return new Response(
        JSON.stringify({
          issuer: origin,
          authorization_endpoint: `${origin}/auth`,
          token_endpoint: `${origin}/token`,
          jwks_uri: `${origin}/jwks`,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };
    for (let i = 0; i < MAX_OIDC_CACHE_ENTRIES + 15; i += 1) {
      await discoverOidcProvider(`https://idp-${i}.example.com`, okFetch, false, {
        dnsLookupFn: publicDns,
      });
    }
    expect(getOidcCacheSizes().discovery).toBeLessThanOrEqual(MAX_OIDC_CACHE_ENTRIES);
  });

  it('extractOidcClaims pairs email_verified with the source of email', () => {
    // Explicit email_verified=false in ID token must not be overridden by UserInfo
    const mismatched = extractOidcClaims(
      { sub: 'u1', email: 'unverified@example.com', email_verified: false },
      { sub: 'u1', email: 'verified@example.com', email_verified: true }
    );
    expect(mismatched.email).toBe('unverified@example.com');
    expect(mismatched.emailVerified).toBe(false);

    // ID token omits email_verified, UserInfo has a DIFFERENT email -> stays false
    const diffEmail = extractOidcClaims(
      { sub: 'u1', email: 'a@example.com' },
      { sub: 'u1', email: 'b@example.com', email_verified: true }
    );
    expect(diffEmail.email).toBe('a@example.com');
    expect(diffEmail.emailVerified).toBe(false);

    // ID token omits email_verified, UserInfo matches same email case-insensitively -> true
    const sameEmail = extractOidcClaims(
      { sub: 'u1', email: 'User@Example.com' },
      { sub: 'u1', email: 'user@example.com', email_verified: true }
    );
    expect(sameEmail.email).toBe('User@Example.com');
    expect(sameEmail.emailVerified).toBe(true);
  });
});
