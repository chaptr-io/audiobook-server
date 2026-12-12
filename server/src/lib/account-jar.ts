import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { AppDependencies, HonoEnv } from '../types';
import { isRequestSecure } from './request-security';

export const SAVED_ACCOUNTS_COOKIE_NAME = 'ab_saved_accounts';

export interface SavedAccountCookieEntry {
  sessionId: string;
  refreshToken: string;
}

export type SavedAccountJar = Record<string, SavedAccountCookieEntry>;

function deriveKey(secret: string): Buffer {
  return createHash('sha256').update(`ab_saved_accounts_v1:${secret}`).digest();
}

export function encryptAccountJar(jar: SavedAccountJar, secret: string): string {
  const key = deriveKey(secret);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(jar), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]).toString('base64url');
}

export function decryptAccountJar(raw: string | undefined, secret: string): SavedAccountJar {
  if (!raw) return {};
  try {
    const buf = Buffer.from(raw, 'base64url');
    if (buf.length < 12 + 16 + 2) return {};
    const iv = buf.subarray(0, 12);
    const tag = buf.subarray(12, 28);
    const ciphertext = buf.subarray(28);
    const key = deriveKey(secret);
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString(
      'utf8'
    );
    const parsed = JSON.parse(decrypted) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const result: SavedAccountJar = {};
    for (const [userId, entry] of Object.entries(parsed as Record<string, unknown>)) {
      if (
        entry &&
        typeof entry === 'object' &&
        typeof (entry as SavedAccountCookieEntry).sessionId === 'string' &&
        typeof (entry as SavedAccountCookieEntry).refreshToken === 'string'
      ) {
        result[userId] = {
          sessionId: (entry as SavedAccountCookieEntry).sessionId,
          refreshToken: (entry as SavedAccountCookieEntry).refreshToken,
        };
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function readSavedAccountJar(c: Context<HonoEnv>, deps: AppDependencies): SavedAccountJar {
  return decryptAccountJar(getCookie(c, SAVED_ACCOUNTS_COOKIE_NAME), deps.config.JWT_SECRET);
}

export function writeSavedAccountJar(
  c: Context<HonoEnv>,
  deps: AppDependencies,
  jar: SavedAccountJar
): void {
  const secure = isRequestSecure(c, deps.config);
  const keys = Object.keys(jar);
  if (keys.length === 0) {
    deleteCookie(c, SAVED_ACCOUNTS_COOKIE_NAME, { path: '/api/auth', secure, sameSite: 'Lax' });
    deleteCookie(c, SAVED_ACCOUNTS_COOKIE_NAME, { path: '/', secure, sameSite: 'Lax' });
    return;
  }
  // Clear any legacy root-scoped cookie before setting the /api/auth-scoped cookie
  deleteCookie(c, SAVED_ACCOUNTS_COOKIE_NAME, { path: '/', secure, sameSite: 'Lax' });
  const encrypted = encryptAccountJar(jar, deps.config.JWT_SECRET);
  setCookie(c, SAVED_ACCOUNTS_COOKIE_NAME, encrypted, {
    httpOnly: true,
    secure,
    sameSite: 'Lax',
    path: '/api/auth',
    maxAge: deps.config.REFRESH_TOKEN_TTL_DAYS * 86400,
  });
}

export function upsertSavedAccountInJar(
  c: Context<HonoEnv>,
  deps: AppDependencies,
  userId: string,
  entry: SavedAccountCookieEntry
): void {
  const jar = readSavedAccountJar(c, deps);
  jar[userId] = entry;
  writeSavedAccountJar(c, deps, jar);
}

export function removeSavedAccountFromJar(
  c: Context<HonoEnv>,
  deps: AppDependencies,
  userId: string
): SavedAccountCookieEntry | null {
  const jar = readSavedAccountJar(c, deps);
  const removed = jar[userId] ?? null;
  if (removed) {
    delete jar[userId];
    writeSavedAccountJar(c, deps, jar);
  }
  return removed;
}
