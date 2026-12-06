import { afterEach, describe, expect, it } from 'bun:test';
import { Hono } from 'hono';
import { createConfig } from '../config';
import { createDatabase, runMigrations } from '../db';
import { sessions, users } from '../db/schema';
import { signAccessToken } from '../lib/jwt';
import type { AppDependencies, HonoEnv } from '../types';
import {
  clearAuthCache,
  createAuthMiddleware,
  invalidateAuthCacheForSession,
  invalidateAuthCacheForUser,
} from './auth';

afterEach(() => {
  clearAuthCache();
});

describe('auth middleware short-lived session cache', () => {
  it('reuses cached session across rapid requests and invalidates immediately by sessionId and userId', async () => {
    const conn = createDatabase(':memory:');
    runMigrations(conn.db);

    const config = createConfig({
      NODE_ENV: 'test',
      JWT_SECRET: 'test-secret-for-auth-cache-unit-tests-32chars',
      DATA_DIR: '/tmp/test-auth-cache',
      AUDIOBOOKS_DIR: '/tmp/test-auth-cache-books',
    });

    const userId = '11111111-1111-4111-8111-111111111111';
    const sessionId = '22222222-2222-4222-8222-222222222222';
    const nowIso = new Date().toISOString();
    const futureIso = new Date(Date.now() + 60 * 60 * 1000).toISOString();

    conn.db
      .insert(users)
      .values({
        id: userId,
        username: 'alice',
        usernameLower: 'alice',
        passwordHash: 'hash',
        role: 'admin',
        isActive: true,
        canAccessAllLibraries: true,
        canDownload: true,
        canAccessExplicit: true,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();

    conn.db
      .insert(sessions)
      .values({
        id: sessionId,
        userId,
        refreshTokenHash: 'refresh-hash',
        deviceName: 'Test',
        expiresAt: futureIso,
        createdAt: nowIso,
        lastUsedAt: nowIso,
      })
      .run();

    const token = await signAccessToken(
      { userId, sessionId, username: 'alice', role: 'admin' },
      config.JWT_SECRET,
      900
    );

    const deps = { config, db: conn.db, sqlite: conn.sqlite } as unknown as AppDependencies;
    const app = new Hono<HonoEnv>();
    app.use('/protected', createAuthMiddleware(deps));
    app.get('/protected', (c) => c.json({ userId: c.get('auth').userId }));

    // 1. First request populates cache
    const res1 = await app.request('/protected', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res1.status).toBe(200);

    // 2. Revoke in DB without invalidating cache: still hits cache within TTL
    conn.db.update(sessions).set({ revokedAt: nowIso }).run();
    const res2 = await app.request('/protected', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res2.status).toBe(200);

    // 3. Explicit session invalidation immediately rejects revoked session
    invalidateAuthCacheForSession(sessionId);
    const res3 = await app.request('/protected', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res3.status).toBe(401);

    // 4. Unrevoke, repopulate cache, then invalidate by userId
    conn.db.update(sessions).set({ revokedAt: null }).run();
    const res4 = await app.request('/protected', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res4.status).toBe(200);

    conn.db.update(users).set({ isActive: false }).run();
    invalidateAuthCacheForUser(userId);
    const res5 = await app.request('/protected', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res5.status).toBe(401);

    conn.close();
  });
});
