import { randomBytes } from 'node:crypto';
import {
  accessSync,
  constants,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import {
  type CookieSecureMode,
  parseTrustProxyEnv,
  type TrustProxyPolicy,
} from './lib/request-security';

const emptyToUndefined = (val: unknown) =>
  typeof val === 'string' && val.trim() === '' ? undefined : val;

const optionalTrimmedString = z.preprocess(
  emptyToUndefined,
  z
    .string()
    .transform((v) => v.trim())
    .optional()
);

function strictBoolEnv(name: string, defaultValue: boolean) {
  return z.preprocess(
    emptyToUndefined,
    z
      .union([z.boolean(), z.string()])
      .transform((val) => {
        if (typeof val === 'boolean') return val;
        const normalized = val.trim().toLowerCase();
        if (normalized === 'true' || normalized === '1') return true;
        if (normalized === 'false' || normalized === '0') return false;
        throw new Error(`Invalid ${name} value "${val}". Expected "true", "false", "1", or "0".`);
      })
      .default(defaultValue)
  );
}

const optionalStrictBoolEnv = (name: string) =>
  z.preprocess(
    emptyToUndefined,
    z
      .union([z.boolean(), z.string()])
      .transform((val) => {
        if (typeof val === 'boolean') return val;
        const normalized = val.trim().toLowerCase();
        if (normalized === 'true' || normalized === '1') return true;
        if (normalized === 'false' || normalized === '0') return false;
        throw new Error(`Invalid ${name} value "${val}". Expected "true", "false", "1", or "0".`);
      })
      .optional()
  );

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

const DEV_DEFAULT_CORS_ORIGINS = ['http://localhost:5173', 'http://localhost:3000'];

function parseCorsOriginsList(raw: string): string[] {
  const entries = raw
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  return entries.map((entry) => {
    if (entry === '*') return '*';
    let parsed: URL;
    try {
      parsed = new URL(entry);
    } catch {
      throw new Error(
        `Invalid CORS_ORIGINS entry "${entry}". Expected an http(s):// origin (e.g. https://books.example.com).`
      );
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error(`Invalid CORS_ORIGINS entry "${entry}". Protocol must be http: or https:.`);
    }
    return parsed.origin;
  });
}

const envSchema = z.object({
  PORT: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(65535).default(3000)),
  NODE_ENV: z.preprocess(
    emptyToUndefined,
    z.enum(['development', 'production', 'test']).default('development')
  ),
  JWT_SECRET: z.string().optional(),
  ALLOW_REGISTRATION: strictBoolEnv('ALLOW_REGISTRATION', false),
  ACCESS_TOKEN_TTL_SEC: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(60).max(86_400).default(900)
  ),
  REFRESH_TOKEN_TTL_DAYS: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(1).max(3_650).default(30)
  ),
  REFRESH_GRACE_SEC: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(0).max(600).default(60)
  ),
  COOKIE_SECURE: cookieSecureSchema.optional(),
  ENABLE_API_DOCS: optionalStrictBoolEnv('ENABLE_API_DOCS'),
  ENABLE_ABS_COMPAT: strictBoolEnv('ENABLE_ABS_COMPAT', true),
  LOG_FORMAT: z.preprocess(emptyToUndefined, z.enum(['text', 'json']).default('text')),
  CORS_ORIGINS: z
    .string()
    .optional()
    .transform((val) => {
      if (val === undefined) return undefined;
      return parseCorsOriginsList(val);
    }),
  TRUST_PROXY: z
    .union([z.boolean(), z.string()])
    .optional()
    .transform((val): TrustProxyPolicy => {
      if (val === undefined || (typeof val === 'string' && val.trim() === '')) {
        return parseTrustProxyEnv('false');
      }
      return parseTrustProxyEnv(val);
    }),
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
  DATA_DIR: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .transform((v) => v.trim())
      .pipe(z.string().min(1))
      .default('/data')
  ),
  DATABASE_PATH: optionalTrimmedString,
  AUDIOBOOKS_DIR: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .transform((v) => v.trim())
      .pipe(z.string().min(1))
      .default('/audiobooks')
  ),
  INBOX_DIR: optionalTrimmedString,
  WEB_DIST_DIR: optionalTrimmedString,
  ANDROID_APK_PATH: optionalTrimmedString,
  SCAN_CONCURRENCY: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(1).max(16).default(8)
  ),
  SCAN_WALK_CONCURRENCY: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(1).max(64).default(24)
  ),
  OPUS_ENCODE_WORKERS: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(1).max(32).optional()
  ),
  GOOGLE_BOOKS_API_KEY: optionalTrimmedString,
  DOCKER_PROXY_URL: z
    .string()
    .optional()
    .transform((val) => {
      const trimmed = val?.trim();
      if (!trimmed) return undefined;
      let parsed: URL;
      try {
        parsed = new URL(trimmed);
      } catch {
        throw new Error(`Invalid DOCKER_PROXY_URL "${val}". Expected an http(s):// URL.`);
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error(`Invalid DOCKER_PROXY_URL "${val}". Protocol must be http: or https:.`);
      }
      return parsed.origin;
    }),
  DOCKER_COMPOSE_PROJECT: optionalTrimmedString,
});

export type AppConfig = Omit<
  z.infer<typeof envSchema>,
  'JWT_SECRET' | 'COOKIE_SECURE' | 'ENABLE_API_DOCS' | 'CORS_ORIGINS' | 'TRUST_PROXY'
> & {
  JWT_SECRET: string;
  COOKIE_SECURE: CookieSecureMode;
  ENABLE_API_DOCS: boolean;
  CORS_ORIGINS: string[];
  TRUST_PROXY: boolean;
  trustProxyPolicy: TrustProxyPolicy;
  databasePath: string;
  coversDir: string;
  coverThumbsDir: string;
  ebooksDir: string;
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

function formatUidGidHint(): string {
  const uid = typeof process.getuid === 'function' ? process.getuid() : 'unknown';
  const gid = typeof process.getgid === 'function' ? process.getgid() : 'unknown';
  return `uid=${uid} gid=${gid}`;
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

function readPersistedJwtSecret(
  secretPath: string,
  nodeEnv: 'development' | 'production' | 'test'
): string | null {
  let raw: string;
  try {
    raw = readFileSync(secretPath, 'utf8');
  } catch (err) {
    if (isNodeErrorWithCode(err, 'ENOENT')) {
      return null;
    }
    if (isNodeErrorWithCode(err, 'EACCES') || isNodeErrorWithCode(err, 'EPERM')) {
      throw new Error(
        `Permission denied reading ${secretPath} (running as ${formatUidGidHint()}). Ensure the host data folder is owned by your container user (e.g. chown -R <uid>:<gid> ./data).`
      );
    }
    throw err;
  }
  if (nodeEnv !== 'test') {
    try {
      const mode = statSync(secretPath).mode & 0o777;
      if ((mode & 0o077) !== 0) {
        console.warn(
          `[config] Security warning: ${secretPath} has overly permissive mode ${mode.toString(8)}. Recommend restricting it to 0600 (chmod 600 ${secretPath}).`
        );
      }
    } catch {
      // ignore stat errors
    }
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
  const existing = readPersistedJwtSecret(secretPath, nodeEnv);
  if (existing) {
    return existing;
  }

  try {
    mkdirSync(dataDir, { recursive: true });
  } catch (err) {
    if (
      isNodeErrorWithCode(err, 'EACCES') ||
      isNodeErrorWithCode(err, 'EPERM') ||
      isNodeErrorWithCode(err, 'EROFS')
    ) {
      throw new Error(
        `Cannot create DATA_DIR "${dataDir}" (${(err as NodeJS.ErrnoException).code}, running as ${formatUidGidHint()}). Create the directory on the host and set matching ownership (chown -R <uid>:<gid> ./data) or adjust Docker "user:".`
      );
    }
    throw err;
  }

  const generated = randomBytes(32).toString('hex');
  try {
    writeFileSync(secretPath, `${generated}\n`, {
      encoding: 'utf8',
      mode: 0o600,
      flag: 'wx',
    });
  } catch (err) {
    if (isNodeErrorWithCode(err, 'EEXIST')) {
      const raced = readPersistedJwtSecret(secretPath, nodeEnv);
      if (raced) {
        return raced;
      }
    }
    if (
      isNodeErrorWithCode(err, 'EACCES') ||
      isNodeErrorWithCode(err, 'EPERM') ||
      isNodeErrorWithCode(err, 'EROFS')
    ) {
      throw new Error(
        `Cannot write ${secretPath} (${(err as NodeJS.ErrnoException).code}, running as ${formatUidGidHint()}). Ensure DATA_DIR "${dataDir}" is writable by your container UID:GID (avoid Docker auto-creating root-owned ./data).`
      );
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
  const corsOrigins =
    parsed.CORS_ORIGINS ?? (parsed.NODE_ENV === 'production' ? [] : [...DEV_DEFAULT_CORS_ORIGINS]);

  if (parsed.NODE_ENV === 'production' && corsOrigins.includes('*')) {
    throw new Error(
      'CORS_ORIGINS cannot contain wildcard "*" in production when credentials are enabled'
    );
  }

  const cookieSecure: CookieSecureMode =
    parsed.COOKIE_SECURE ?? (parsed.NODE_ENV === 'production' ? 'auto' : false);

  if (cookieSecure === true && parsed.PUBLIC_URL?.startsWith('http://')) {
    throw new Error(
      `Contradictory configuration: COOKIE_SECURE=true cannot be combined with plain HTTP PUBLIC_URL "${parsed.PUBLIC_URL}". Use https:// or set COOKIE_SECURE=auto.`
    );
  }

  const trustProxyPolicy = parsed.TRUST_PROXY;
  const trustProxy = trustProxyPolicy.enabled;

  if (parsed.NODE_ENV === 'production') {
    if (cookieSecure === false) {
      console.warn(
        '[config] Warning: COOKIE_SECURE=false in production disables Secure cookies and HSTS. Prefer COOKIE_SECURE=auto.'
      );
    }
    if (trustProxy && !parsed.PUBLIC_URL) {
      console.warn(
        '[config] Note: TRUST_PROXY is enabled without PUBLIC_URL. Set PUBLIC_URL=https://your.domain for canonical OIDC/SSO callback URLs.'
      );
    }
    if (!trustProxy && parsed.PUBLIC_URL?.startsWith('https://')) {
      console.warn(
        `[config] Warning: PUBLIC_URL is "${parsed.PUBLIC_URL}" (https://) while TRUST_PROXY is disabled. If running behind a reverse proxy, set TRUST_PROXY (e.g. "private", proxy CIDR, or "cloudflare") so client IPs and rate limits work accurately.`
      );
    }
    try {
      if (!existsSync(parsed.AUDIOBOOKS_DIR)) {
        console.warn(
          `[config] Warning: AUDIOBOOKS_DIR "${parsed.AUDIOBOOKS_DIR}" does not exist yet (running as ${formatUidGidHint()}).`
        );
      } else {
        accessSync(parsed.AUDIOBOOKS_DIR, constants.R_OK);
        try {
          accessSync(parsed.AUDIOBOOKS_DIR, constants.W_OK);
        } catch {
          console.warn(
            `[config] Note: AUDIOBOOKS_DIR "${parsed.AUDIOBOOKS_DIR}" is read-only for ${formatUidGidHint()}; sidecar writes, embedding, organizing, and conversions will fail.`
          );
        }
      }
    } catch {
      console.warn(
        `[config] Warning: AUDIOBOOKS_DIR "${parsed.AUDIOBOOKS_DIR}" is not readable for ${formatUidGidHint()}; check volume mount and UID:GID ownership.`
      );
    }
  }

  const jwtSecret = resolveJwtSecret(parsed.JWT_SECRET, parsed.DATA_DIR, parsed.NODE_ENV);
  const enableApiDocs = parsed.ENABLE_API_DOCS ?? parsed.NODE_ENV !== 'production';
  const databasePath = parsed.DATABASE_PATH ?? `${parsed.DATA_DIR}/audiobooks.sqlite`;
  const coversDir = `${parsed.DATA_DIR}/covers`;
  const coverThumbsDir = `${coversDir}/thumbs`;
  const ebooksDir = `${parsed.DATA_DIR}/ebooks`;
  const backupsDir = `${parsed.DATA_DIR}/backups`;
  return {
    ...parsed,
    JWT_SECRET: jwtSecret,
    COOKIE_SECURE: cookieSecure,
    ENABLE_API_DOCS: enableApiDocs,
    CORS_ORIGINS: corsOrigins,
    TRUST_PROXY: trustProxy,
    trustProxyPolicy,
    databasePath,
    coversDir,
    coverThumbsDir,
    ebooksDir,
    backupsDir,
  };
}
