import { afterEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createConfig } from './config';

describe('createConfig JWT_SECRET handling', () => {
  const tempDirs: string[] = [];

  function makeTempDataDir(): string {
    const dir = mkdtempSync(join(tmpdir(), 'audiobook-config-test-'));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('auto-generates and persists a 64-char hex secret with 0600 permissions when JWT_SECRET is omitted', () => {
    const dataDir = makeTempDataDir();
    const config = createConfig({
      NODE_ENV: 'test',
      DATA_DIR: dataDir,
    });

    expect(config.JWT_SECRET).toMatch(/^[0-9a-f]{64}$/);
    const secretPath = join(dataDir, '.jwt-secret');
    expect(existsSync(secretPath)).toBe(true);
    expect(readFileSync(secretPath, 'utf8').trim()).toBe(config.JWT_SECRET);
    expect(statSync(secretPath).mode & 0o777).toBe(0o600);
  });

  it('treats blank or whitespace-only JWT_SECRET as omitted and reuses persisted secret', () => {
    const dataDir = makeTempDataDir();
    const first = createConfig({
      NODE_ENV: 'test',
      DATA_DIR: dataDir,
      JWT_SECRET: '   ',
    });
    const second = createConfig({
      NODE_ENV: 'test',
      DATA_DIR: dataDir,
      JWT_SECRET: '',
    });

    expect(second.JWT_SECRET).toBe(first.JWT_SECRET);
  });

  it('works in production without manually configuring JWT_SECRET', () => {
    const dataDir = makeTempDataDir();
    const originalInfo = console.info;
    const logs: string[] = [];
    console.info = (...args: unknown[]) => {
      logs.push(args.map(String).join(' '));
    };

    try {
      const first = createConfig({
        NODE_ENV: 'production',
        DATA_DIR: dataDir,
        CORS_ORIGINS: 'https://books.example.com',
      });
      const second = createConfig({
        NODE_ENV: 'production',
        DATA_DIR: dataDir,
        CORS_ORIGINS: 'https://books.example.com',
      });

      expect(first.JWT_SECRET).toMatch(/^[0-9a-f]{64}$/);
      expect(second.JWT_SECRET).toBe(first.JWT_SECRET);
      expect(logs.length).toBe(1);
      expect(logs[0]).not.toContain(first.JWT_SECRET);
    } finally {
      console.info = originalInfo;
    }
  });

  it('prefers an explicit JWT_SECRET over a persisted file and does not create one', () => {
    const dataDir = makeTempDataDir();
    const explicit = 'explicit-super-secret-value-at-least-32-chars';
    const config = createConfig({
      NODE_ENV: 'production',
      DATA_DIR: dataDir,
      JWT_SECRET: explicit,
      CORS_ORIGINS: 'https://books.example.com',
    });

    expect(config.JWT_SECRET).toBe(explicit);
    expect(existsSync(join(dataDir, '.jwt-secret'))).toBe(false);
  });

  it('rejects explicit secrets that are too short or known placeholders', () => {
    const dataDir = makeTempDataDir();

    expect(() =>
      createConfig({
        NODE_ENV: 'development',
        DATA_DIR: dataDir,
        JWT_SECRET: 'too-short',
      })
    ).toThrow('JWT_SECRET must be at least 16 characters');

    expect(() =>
      createConfig({
        NODE_ENV: 'production',
        DATA_DIR: dataDir,
        JWT_SECRET: 'short-prod-secret-24char',
        CORS_ORIGINS: 'https://books.example.com',
      })
    ).toThrow('JWT_SECRET must be at least 32 characters in production');

    expect(() =>
      createConfig({
        NODE_ENV: 'production',
        DATA_DIR: dataDir,
        JWT_SECRET: 'change-me-to-a-long-random-secret-at-least-32-chars',
        CORS_ORIGINS: 'https://books.example.com',
      })
    ).toThrow('JWT_SECRET cannot use a default development placeholder in production');
  });

  it('rejects a corrupted or too-short persisted .jwt-secret file', () => {
    const dataDir = makeTempDataDir();
    writeFileSync(join(dataDir, '.jwt-secret'), 'too-short\n', 'utf8');

    expect(() =>
      createConfig({
        NODE_ENV: 'test',
        DATA_DIR: dataDir,
      })
    ).toThrow('Persisted JWT secret');
  });

  it('supports COOKIE_SECURE auto, true, and false with auto default in production', () => {
    const dataDir = makeTempDataDir();

    expect(createConfig({ NODE_ENV: 'production', DATA_DIR: dataDir }).COOKIE_SECURE).toBe('auto');
    expect(createConfig({ NODE_ENV: 'development', DATA_DIR: dataDir }).COOKIE_SECURE).toBe(false);
    expect(
      createConfig({ NODE_ENV: 'production', DATA_DIR: dataDir, COOKIE_SECURE: 'auto' })
        .COOKIE_SECURE
    ).toBe('auto');
    expect(
      createConfig({ NODE_ENV: 'production', DATA_DIR: dataDir, COOKIE_SECURE: 'true' })
        .COOKIE_SECURE
    ).toBe(true);
    expect(
      createConfig({ NODE_ENV: 'production', DATA_DIR: dataDir, COOKIE_SECURE: 'false' })
        .COOKIE_SECURE
    ).toBe(false);
    expect(() =>
      createConfig({ NODE_ENV: 'production', DATA_DIR: dataDir, COOKIE_SECURE: 'maybe' })
    ).toThrow('Invalid COOKIE_SECURE value');
  });

  it('defaults TRUST_PROXY to false and allows explicit private or true opt-in', () => {
    const dataDir = makeTempDataDir();

    const defaultCfg = createConfig({ NODE_ENV: 'production', DATA_DIR: dataDir });
    expect(defaultCfg.TRUST_PROXY).toBe(false);
    expect(defaultCfg.trustProxyPolicy.enabled).toBe(false);

    const privateCfg = createConfig({
      NODE_ENV: 'production',
      DATA_DIR: dataDir,
      TRUST_PROXY: 'private',
    });
    expect(privateCfg.TRUST_PROXY).toBe(true);
    expect(privateCfg.trustProxyPolicy.enabled).toBe(true);
    expect(privateCfg.trustProxyPolicy.trustCfHeader).toBe(false);
    expect(privateCfg.trustProxyPolicy.cidrs.length).toBeGreaterThan(0);
  });
});
