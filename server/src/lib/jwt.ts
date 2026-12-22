import { sign, verify } from 'hono/jwt';

export type AccessTokenAudience = 'abs';

export interface AccessTokenPayload {
  sub: string;
  sid: string;
  username: string;
  role: 'admin' | 'user';
  aud?: AccessTokenAudience;
  iat: number;
  exp: number;
}

export async function signAccessToken(
  params: {
    userId: string;
    sessionId: string;
    username: string;
    role: 'admin' | 'user';
    aud?: AccessTokenAudience;
  },
  secret: string,
  ttlSec: number
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const payload: Record<string, unknown> = {
    sub: params.userId,
    sid: params.sessionId,
    username: params.username,
    role: params.role,
    iat: now,
    exp: now + ttlSec,
  };
  if (params.aud) {
    payload.aud = params.aud;
  }
  return sign(payload, secret, 'HS256');
}

export async function verifyAccessToken(
  token: string,
  secret: string
): Promise<AccessTokenPayload | null> {
  try {
    const decoded = await verify(token, secret, 'HS256');
    if (
      typeof decoded.sub !== 'string' ||
      typeof decoded.sid !== 'string' ||
      typeof decoded.username !== 'string' ||
      (decoded.role !== 'admin' && decoded.role !== 'user') ||
      typeof decoded.iat !== 'number' ||
      typeof decoded.exp !== 'number'
    ) {
      return null;
    }
    if (decoded.aud !== undefined && decoded.aud !== 'abs') {
      return null;
    }
    return {
      sub: decoded.sub,
      sid: decoded.sid,
      username: decoded.username,
      role: decoded.role,
      ...(decoded.aud ? { aud: decoded.aud } : {}),
      iat: decoded.iat,
      exp: decoded.exp,
    };
  } catch {
    return null;
  }
}
