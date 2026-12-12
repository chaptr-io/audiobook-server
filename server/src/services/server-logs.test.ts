import { describe, expect, test } from 'bun:test';
import {
  createConsoleLogWrapper,
  extractLogScope,
  formatServerLogAsJson,
  formatServerLogsAsText,
  redactSecrets,
  ServerLogBuffer,
} from './server-logs';

describe('server-logs', () => {
  test('redactSecrets scrubs Bearer tokens, JWTs, and password/secret key-value pairs', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc123def456';
    const input = `Auth failed: Bearer super_secret_token_123 jwt=${jwt} password="myPassword!" api_key=abc123`;
    const redacted = redactSecrets(input);
    expect(redacted).not.toContain('super_secret_token_123');
    expect(redacted).not.toContain(jwt);
    expect(redacted).not.toContain('myPassword!');
    expect(redacted).not.toContain('abc123');
    expect(redacted).toContain('Bearer [REDACTED]');
    expect(redacted).toContain('[REDACTED_JWT]');
  });

  test('redactSecrets scrubs camelCase and JSON-quoted secret keys', () => {
    const jsonLog = JSON.stringify({
      refreshToken: 'rt_super_secret',
      accessToken: 'at_super_secret',
      clientSecret: 'cs_super_secret',
      idToken: 'id_super_secret',
      apiKey: 'ak_super_secret',
      safeField: 'keep_me',
    });
    const redacted = redactSecrets(jsonLog);
    expect(redacted).not.toContain('rt_super_secret');
    expect(redacted).not.toContain('at_super_secret');
    expect(redacted).not.toContain('cs_super_secret');
    expect(redacted).not.toContain('id_super_secret');
    expect(redacted).not.toContain('ak_super_secret');
    expect(redacted).toContain('keep_me');
  });

  test('createConsoleLogWrapper redacts secrets in text mode stdout output', () => {
    const emitted: unknown[][] = [];
    const buf = new ServerLogBuffer(20);
    const wrapped = createConsoleLogWrapper('info', (...args) => emitted.push(args), 'text', buf);
    wrapped('[Auth] Login failed:', { refreshToken: 'tok_secret_999', clientSecret: 'sec_abc' });
    expect(emitted).toHaveLength(1);
    const printed = String(emitted[0]?.[0] ?? '');
    expect(printed).toContain('[Auth]');
    expect(printed).not.toContain('tok_secret_999');
    expect(printed).not.toContain('sec_abc');
    expect(printed).toContain('[REDACTED]');
    expect(buf.getAll()[0]?.message).not.toContain('tok_secret_999');
  });

  test('extractLogScope parses leading bracketed scope tags', () => {
    expect(extractLogScope('[Scanner] Finished scan')).toEqual({
      scope: 'scanner',
      cleanedMessage: 'Finished scan',
    });
    expect(extractLogScope('Plain server message')).toEqual({
      scope: 'server',
      cleanedMessage: 'Plain server message',
    });
  });

  test('ServerLogBuffer enforces maxEntries and supports level/scope/q/afterSeq filtering', () => {
    const buf = new ServerLogBuffer(10);
    for (let i = 1; i <= 15; i++) {
      buf.push(i % 2 === 0 ? 'error' : 'info', `[scanner] message #${i}`);
    }
    const all = buf.query();
    expect(all.totalBuffered).toBe(10);
    expect(all.entries[0]!.seq).toBe(6);
    expect(all.latestSeq).toBe(15);
    expect(all.scopes).toEqual(['scanner']);

    const errorsOnly = buf.query({ level: 'error' });
    expect(errorsOnly.entries.every((e) => e.level === 'error')).toBe(true);
    expect(errorsOnly.entries.length).toBe(5);

    const incremental = buf.query({ afterSeq: 12 });
    expect(incremental.entries.map((e) => e.seq)).toEqual([13, 14, 15]);

    const searched = buf.query({ q: '#14' });
    expect(searched.entries.length).toBe(1);
    expect(searched.entries[0]!.message).toBe('message #14');

    const text = formatServerLogsAsText(searched.entries);
    expect(text).toContain('[ERROR] [scanner] message #14');

    const jsonLine = formatServerLogAsJson(searched.entries[0]!);
    const parsed = JSON.parse(jsonLine) as Record<string, unknown>;
    expect(parsed.level).toBe('error');
    expect(parsed.scope).toBe('scanner');
    expect(parsed.message).toBe('message #14');

    buf.clear();
    expect(buf.query().totalBuffered).toBe(0);
  });
});
