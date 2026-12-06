import { z } from 'zod';

const boolString = z.union([z.boolean(), z.string()]).transform((val) => {
  if (typeof val === 'boolean') return val;
  return val.toLowerCase() === 'true' || val === '1';
});

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  JWT_SECRET: z.string().min(16, 'JWT_SECRET must be at least 16 characters'),
  ALLOW_REGISTRATION: boolString.default(true),
  ACCESS_TOKEN_TTL_SEC: z.coerce.number().int().min(60).default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).default(30),
  REFRESH_GRACE_SEC: z.coerce.number().int().min(0).max(300).default(20),
  COOKIE_SECURE: boolString.optional(),
  ENABLE_API_DOCS: boolString.optional(),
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
  DATA_DIR: z.string().min(1).default('/data'),
  DATABASE_PATH: z.string().optional(),
  AUDIOBOOKS_DIR: z.string().min(1).default('/audiobooks'),
  INBOX_DIR: z.string().optional(),
  WEB_DIST_DIR: z.string().optional(),
  ANDROID_APK_PATH: z.string().optional(),
  SCAN_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(8),
  SCAN_WALK_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(24),
});

export type AppConfig = Omit<z.infer<typeof envSchema>, 'COOKIE_SECURE' | 'ENABLE_API_DOCS'> & {
  COOKIE_SECURE: boolean;
  ENABLE_API_DOCS: boolean;
  databasePath: string;
  coversDir: string;
  coverThumbsDir: string;
};

const KNOWN_DEV_SECRETS = new Set([
  'dev-only-secret-change-in-production-32chars',
  'change-me-in-production',
  'secret',
  'changeme',
]);

export function createConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const parsed = envSchema.parse(env);
  if (parsed.NODE_ENV === 'production') {
    if (parsed.JWT_SECRET.length < 32) {
      throw new Error('JWT_SECRET must be at least 32 characters in production');
    }
    if (KNOWN_DEV_SECRETS.has(parsed.JWT_SECRET.trim())) {
      throw new Error('JWT_SECRET cannot use a default development placeholder in production');
    }
    if (parsed.CORS_ORIGINS.includes('*')) {
      throw new Error(
        'CORS_ORIGINS cannot contain wildcard "*" in production when credentials are enabled'
      );
    }
  }
  const cookieSecure = parsed.COOKIE_SECURE ?? parsed.NODE_ENV === 'production';
  const enableApiDocs = parsed.ENABLE_API_DOCS ?? parsed.NODE_ENV !== 'production';
  const databasePath = parsed.DATABASE_PATH ?? `${parsed.DATA_DIR}/audiobooks.sqlite`;
  const coversDir = `${parsed.DATA_DIR}/covers`;
  const coverThumbsDir = `${coversDir}/thumbs`;
  return {
    ...parsed,
    COOKIE_SECURE: cookieSecure,
    ENABLE_API_DOCS: enableApiDocs,
    databasePath,
    coversDir,
    coverThumbsDir,
  };
}
