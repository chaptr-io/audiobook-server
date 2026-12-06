import { afterEach, describe, expect, it } from 'bun:test';
import {
  clearOidcCaches,
  evaluateSsoAccessPolicy,
  extractOidcClaims,
  type FetchLike,
  generatePkcePair,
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
});
