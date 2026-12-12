import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { CookieSecureMode } from './lib/request-security';

const boolString = z.union([z.boolean(), z.string()]).transform((val) => {
  if (typeof val === 'boolean') return val;
  return val.toLowerCase() === 'true' || val === '1';
});

const cookieSecureSchema = z
  .union([z.boolean(), z.string()])
  .transform((val): CookieSecureMode | undefined => {
    if (typeof val === 'boolean') return val;
    const normalized = val.trim().toLowerCase();
    if (!normalized) return undefined;
    if (normalized === 'auto') return 'auto';
    if (normalized === 'true' || normalized === '1') return true;
    if (normalized === 'false' || normalized === '0') return false;
    throw new Error(`Invalid COOKIE_SECURE value "${val}". Expected "auto", "true", or "false".`);
  });

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  JWT_SECRET: z.string().optional(),
  ALLOW_REGISTRATION: boolString.default(false),
  ACCESS_TOKEN_TTL_SEC: z.coerce.number().int().min(60).default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).default(30),
  REFRESH_GRACE_SEC: z.coerce.number().int().min(0).max(300).default(20),
  COOKIE_SECURE: cookieSecureSchema.optional(),
  ENABLE_API_DOCS: boolString.optional(),
  ENABLE_ABS_COMPAT: boolString.default(true),
  LOG_FORMAT: z.enum(['text', 'json']).default('text'),
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:5173,http://localhost:3000')
    .transform((s) =>
      s
        .split(',')
        .map((o) => o.trim())
        .filter(Boolean)
    ),
  TRUST_PROXY: boolString.default(false),
  ALLOW_PRIVATE_REMOTE_SYNC: boolString.default(false),
  PUBLIC_URL: z
    .string()
    .optional()
    .transform((val) => {
      const trimmed = val?.trim();
      if (!trimmed) return undefined;
      let parsed: URL;
      try {
        parsed = new URL(trimmed);
      } catch {
        throw new Error(`Invalid PUBLIC_URL "${val}". Expected an http(s):// origin.`);
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error(`Invalid PUBLIC_URL "${val}". Protocol must be http: or https:.`);
      }
      return parsed.origin;
    }),
  DATA_DIR: z.string().min(1).default('/data'),
  DATABASE_PATH: z.string().optional(),
  AUDIOBOOKS_DIR: z.string().min(1).default('/audiobooks'),
  INBOX_DIR: z.string().optional(),
  WEB_DIST_DIR: z.string().optional(),
  ANDROID_APK_PATH: z.string().optional(),
  SCAN_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(8),
  SCAN_WALK_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(24),
  OPUS_ENCODE_WORKERS: z.preprocess(
    (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
    z.coerce.number().int().min(1).max(32).optional()
  ),
  GOOGLE_BOOKS_API_KEY: z.string().optional(),
});

export type AppConfig = Omit<
  z.infer<typeof envSchema>,
  'JWT_SECRET' | 'COOKIE_SECURE' | 'ENABLE_API_DOCS'
> & {
  JWT_SECRET: string;
  COOKIE_SECURE: CookieSecureMode;
  ENABLE_API_DOCS: boolean;
  databasePath: string;
  coversDir: string;
  coverThumbsDir: string;
  backupsDir: string;
};

const JWT_SECRET_FILENAME = '.jwt-secret';

const KNOWN_DEV_SECRETS = new Set([
  'dev-only-secret-change-in-production-32chars',
  'change-me-to-a-long-random-secret-at-least-32-chars',
  'change-me-in-production',
  'secret',
  'changeme',
]);

function isNodeErrorWithCode(err: unknown, code: string): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === code
  );
}

function validateExplicitJwtSecret(
  secret: string,
  nodeEnv: 'development' | 'production' | 'test'
): string {
  if (secret.length < 16) {
    throw new Error('JWT_SECRET must be at least 16 characters');
  }
  if (nodeEnv === 'production') {
    if (secret.length < 32) {
      throw new Error('JWT_SECRET must be at least 32 characters in production');
    }
    if (KNOWN_DEV_SECRETS.has(secret)) {
      throw new Error('JWT_SECRET cannot use a default development placeholder in production');
    }
  }
  return secret;
}

function readPersistedJwtSecret(secretPath: string): string | null {
  let raw: string;
  try {
    raw = readFileSync(secretPath, 'utf8');
  } catch (err) {
    if (isNodeErrorWithCode(err, 'ENOENT')) {
      return null;
    }
    throw err;
  }
  const trimmed = raw.trim();
  if (trimmed.length < 32) {
    throw new Error(
      `Persisted JWT secret at ${secretPath} is invalid (must be at least 32 characters)`
    );
  }
  return trimmed;
}

function loadOrCreatePersistedJwtSecret(
  dataDir: string,
  nodeEnv: 'development' | 'production' | 'test'
): string {
  const secretPath = join(dataDir, JWT_SECRET_FILENAME);
  const existing = readPersistedJwtSecret(secretPath);
  if (existing) {
    return existing;
  }

  mkdirSync(dataDir, { recursive: true });
  const generated = randomBytes(32).toString('hex');
  try {
    writeFileSync(secretPath, `${generated}\n`, {
      encoding: 'utf8',
      mode: 0o600,
      flag: 'wx',
    });
  } catch (err) {
    if (isNodeErrorWithCode(err, 'EEXIST')) {
      const raced = readPersistedJwtSecret(secretPath);
      if (raced) {
        return raced;
      }
    }
    throw err;
  }

  if (nodeEnv !== 'test') {
    console.info(`Generated and persisted JWT_SECRET at ${secretPath}`);
  }
  return generated;
}

function resolveJwtSecret(
  rawEnvSecret: string | undefined,
  dataDir: string,
  nodeEnv: 'development' | 'production' | 'test'
): string {
  const trimmed = rawEnvSecret?.trim();
  if (trimmed) {
    return validateExplicitJwtSecret(trimmed, nodeEnv);
  }
  return loadOrCreatePersistedJwtSecret(dataDir, nodeEnv);
}

export function createConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const parsed = envSchema.parse(env);
  if (parsed.NODE_ENV === 'production' && parsed.CORS_ORIGINS.includes('*')) {
    throw new Error(
      'CORS_ORIGINS cannot contain wildcard "*" in production when credentials are enabled'
    );
  }
  const jwtSecret = resolveJwtSecret(parsed.JWT_SECRET, parsed.DATA_DIR, parsed.NODE_ENV);
  const cookieSecure: CookieSecureMode =
    parsed.COOKIE_SECURE ?? (parsed.NODE_ENV === 'production' ? 'auto' : false);
  const enableApiDocs = parsed.ENABLE_API_DOCS ?? parsed.NODE_ENV !== 'production';
  const databasePath = parsed.DATABASE_PATH ?? `${parsed.DATA_DIR}/audiobooks.sqlite`;
  const coversDir = `${parsed.DATA_DIR}/covers`;
  const coverThumbsDir = `${coversDir}/thumbs`;
  const backupsDir = `${parsed.DATA_DIR}/backups`;
  return {
    ...parsed,
    JWT_SECRET: jwtSecret,
    COOKIE_SECURE: cookieSecure,
    ENABLE_API_DOCS: enableApiDocs,
    databasePath,
    coversDir,
    coverThumbsDir,
    backupsDir,
  };
}
