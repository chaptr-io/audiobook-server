import { afterEach, describe, expect, it } from 'bun:test';
import { createTestContext, registerUser, type TestContext } from '../../tests/helpers/test-app';
import { activityLog } from '../db/schema';
import {
  BACKUP_UPLOAD_MAX_BODY_BYTES,
  DEFAULT_MAX_BODY_BYTES,
  IMAGE_UPLOAD_MAX_BODY_BYTES,
  INBOX_UPLOAD_MAX_BODY_BYTES,
  resolveRouteBodyLimit,
  USER_DATA_IMPORT_MAX_BODY_BYTES,
} from './body-limit';

describe('body-limit middleware', () => {
  const contexts: TestContext[] = [];

  function makeCtx(): TestContext {
    const ctx = createTestContext();
    contexts.push(ctx);
    return ctx;
  }

  afterEach(() => {
    for (const ctx of contexts) ctx.cleanup();
    contexts.length = 0;
  });

  it('resolves per-route body size limits accurately', () => {
    expect(resolveRouteBodyLimit('POST', '/api/inbox/upload')).toEqual({
      maxBytes: INBOX_UPLOAD_MAX_BODY_BYTES,
      streamingPassthrough: true,
    });
    expect(resolveRouteBodyLimit('POST', '/api/admin/backups/restore-upload')).toEqual({
      maxBytes: BACKUP_UPLOAD_MAX_BODY_BYTES,
      streamingPassthrough: true,
    });
    expect(resolveRouteBodyLimit('POST', '/api/admin/backups/restore-upload/start')).toEqual({
      maxBytes: BACKUP_UPLOAD_MAX_BODY_BYTES,
      streamingPassthrough: true,
    });
    expect(resolveRouteBodyLimit('POST', '/api/user-data/import')).toEqual({
      maxBytes: USER_DATA_IMPORT_MAX_BODY_BYTES,
      streamingPassthrough: false,
    });
    expect(resolveRouteBodyLimit('PUT', '/api/books/book-1/cover')).toEqual({
      maxBytes: IMAGE_UPLOAD_MAX_BODY_BYTES,
      streamingPassthrough: false,
    });
    expect(resolveRouteBodyLimit('PUT', '/api/authors/auth-1/image')).toEqual({
      maxBytes: IMAGE_UPLOAD_MAX_BODY_BYTES,
      streamingPassthrough: false,
    });
    expect(resolveRouteBodyLimit('POST', '/api/auth/login')).toEqual({
      maxBytes: DEFAULT_MAX_BODY_BYTES,
      streamingPassthrough: false,
    });
  });

  it('rejects oversized default JSON bodies with 413 for both Content-Length and chunked streams', async () => {
    const ctx = makeCtx();
    const oversizedPayload = JSON.stringify({
      username: 'attacker',
      password: 'x'.repeat(DEFAULT_MAX_BODY_BYTES + 1024),
    });

    // 1. With Content-Length header
    const withLengthRes = await ctx.app.request('/api/auth/login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': String(Buffer.byteLength(oversizedPayload)),
      },
      body: oversizedPayload,
    });
    expect(withLengthRes.status).toBe(413);

    // 2. Without Content-Length (streamed / chunked)
    const encoded = new TextEncoder().encode(oversizedPayload);
    const streamBody = new ReadableStream<Uint8Array>({
      start(controller) {
        const chunkSize = 256 * 1024;
        for (let i = 0; i < encoded.byteLength; i += chunkSize) {
          controller.enqueue(encoded.subarray(i, i + chunkSize));
        }
        controller.close();
      },
    });
    const chunkedRes = await ctx.app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: streamBody,
    });
    expect(chunkedRes.status).toBe(413);
  });

  it('allows payloads above 2 MiB on /api/user-data/import (up to 32 MiB) and skips >64 KiB audit cloning cleanly', async () => {
    const ctx = makeCtx();
    const admin = await registerUser(ctx.app, 'admin', 'Password123!');

    // Create > 64 KiB JSON payload on a classified mutation route (/api/preferences)
    // and ensure downstream handler still receives the full JSON body cleanly.
    const bigCustomOrder = Array.from({ length: 2000 }, (_, i) => `section-${i}-${'x'.repeat(30)}`);
    const prefRes = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        homeLayout: {
          order: bigCustomOrder,
          hidden: [],
        },
      }),
    });
    // Preferences schema may accept or validate homeLayout, either way it must NOT 500 or break body parsing
    expect(prefRes.status).toBeLessThan(500);

    // Also verify /api/user-data/import accepts > 2 MiB (e.g. 2.5 MiB) without hitting default 2 MiB 413
    const importPayload = JSON.stringify({
      snapshot: {
        format: 'audiobook-server-user-data',
        version: 1,
        exportedAt: new Date().toISOString(),
        source: { username: 'admin' },
        books: {},
        notes: {
          content: 'a'.repeat(2_500_000),
          updatedAt: new Date().toISOString(),
        },
      },
      mode: 'merge',
      dryRun: true,
    });
    expect(Buffer.byteLength(importPayload)).toBeGreaterThan(DEFAULT_MAX_BODY_BYTES);
    const importRes = await ctx.app.request('/api/user-data/import', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: importPayload,
    });
    expect(importRes.status).toBe(200);

    // Ensure preferences audit row was still logged cleanly without body changedKeys crashing
    const logs = ctx.deps.db.select().from(activityLog).all();
    expect(logs.length).toBeGreaterThan(0);
  });
});
