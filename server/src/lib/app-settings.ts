import { eq } from 'drizzle-orm';
import type { AppConfig } from '../config';
import type { AppDatabase } from '../db';
import { appSettings } from '../db/schema';
import { AUDIBLE_REGIONS, type AudibleRegion } from './audible';
import { decryptSecret, encryptSecret, generateId } from './crypto';
import {
  EBOOK_METADATA_PROVIDERS,
  type EbookMetadataProvider,
  METADATA_PROVIDERS,
  type MetadataProvider,
} from './metadata-providers/types';
import {
  DEFAULT_LIBRARY_ORGANIZATION_CONFIG,
  type LibraryOrganizationConfig,
  mergeLibraryOrganizationConfig,
  parseLibraryOrganizationConfig,
  serializeLibraryOrganizationConfig,
  validateLibraryOrganizationConfig,
} from './organizer-template';

const ALLOW_REGISTRATION_KEY = 'allow_registration';
const DISABLE_LOCAL_LOGIN_KEY = 'disable_local_login';
const INBOX_CONFIG_KEY = 'inbox_config';
const BOOK_HISTORY_ENABLED_KEY = 'book_history_enabled';
export const SCAN_USE_PATH_FALLBACK_KEY = 'scan_use_path_fallback';
export const WRITE_SIDECAR_METADATA_KEY = 'write_sidecar_metadata';
export const WRITE_SIDECAR_COVER_KEY = 'write_sidecar_cover';
const GOOGLE_BOOKS_SETTINGS_KEY = 'google_books_settings';
const GOOGLE_BOOKS_API_KEY_PURPOSE = 'google-books-api-key';
const AUDIO_IDENTIFY_SETTINGS_KEY = 'audio_identify_settings';
const AUDIO_IDENTIFY_API_KEY_PURPOSE = 'audio-identify-api-key';

export const INBOX_ROUTING_RULE_FIELDS = [
  'title',
  'subtitle',
  'genre',
  'tag',
  'author',
  'narrator',
  'series',
  'publisher',
  'keyword',
] as const;
export type InboxRoutingRuleField = (typeof INBOX_ROUTING_RULE_FIELDS)[number];

export interface InboxRoutingRule {
  id: string;
  libraryId: string;
  field: InboxRoutingRuleField;
  pattern: string;
  enabled: boolean;
}

export interface InboxConfig {
  inboxPath: string | null;
  defaultLibraryId: string | null;
  audibleRegion: AudibleRegion;
  autoQuickMatch: boolean;
  excludeTranslators: boolean;
  analyzeLoudness: boolean;
  routingRules: InboxRoutingRule[];
}

export function normalizeInboxRoutingRules(raw: unknown): InboxRoutingRule[] {
  if (!Array.isArray(raw)) return [];
  const out: InboxRoutingRule[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const obj = entry as Record<string, unknown>;
    const libraryId = typeof obj.libraryId === 'string' ? obj.libraryId.trim() : '';
    const field =
      typeof obj.field === 'string' &&
      (INBOX_ROUTING_RULE_FIELDS as readonly string[]).includes(obj.field)
        ? (obj.field as InboxRoutingRuleField)
        : null;
    const pattern = typeof obj.pattern === 'string' ? obj.pattern.trim() : '';
    if (!libraryId || !field || !pattern) continue;

    const id =
      typeof obj.id === 'string' && obj.id.trim().length > 0 ? obj.id.trim() : generateId();
    const enabled = typeof obj.enabled === 'boolean' ? obj.enabled : true;

    out.push({
      id,
      libraryId,
      field,
      pattern: pattern.slice(0, 200),
      enabled,
    });
    if (out.length >= 100) break;
  }
  return out;
}

function getDefaultInboxConfig(config: AppConfig): InboxConfig {
  const envInbox = config.INBOX_DIR?.trim();
  return {
    inboxPath: envInbox && envInbox.length > 0 ? envInbox : null,
    defaultLibraryId: null,
    audibleRegion: 'us',
    autoQuickMatch: true,
    excludeTranslators: true,
    analyzeLoudness: true,
    routingRules: [],
  };
}

export function getAllowRegistration(db: AppDatabase, config: AppConfig): boolean {
  const row = db
    .select({ valueJson: appSettings.valueJson })
    .from(appSettings)
    .where(eq(appSettings.key, ALLOW_REGISTRATION_KEY))
    .get();

  if (row) {
    try {
      const parsed: unknown = JSON.parse(row.valueJson);
      if (typeof parsed === 'boolean') {
        return parsed;
      }
    } catch {
      // Fall back to config default if stored JSON is invalid
    }
  }

  return config.ALLOW_REGISTRATION;
}

export function setAllowRegistration(db: AppDatabase, allowRegistration: boolean): boolean {
  const nowIso = new Date().toISOString();
  const valueJson = JSON.stringify(allowRegistration);

  db.insert(appSettings)
    .values({
      key: ALLOW_REGISTRATION_KEY,
      valueJson,
      updatedAt: nowIso,
    })
    .onConflictDoUpdate({
      target: appSettings.key,
      set: {
        valueJson,
        updatedAt: nowIso,
      },
    })
    .run();

  return allowRegistration;
}

export function getInboxConfig(db: AppDatabase, config: AppConfig): InboxConfig {
  const defaults = getDefaultInboxConfig(config);
  const row = db
    .select({ valueJson: appSettings.valueJson })
    .from(appSettings)
    .where(eq(appSettings.key, INBOX_CONFIG_KEY))
    .get();

  if (!row) {
    return defaults;
  }

  try {
    const parsed = JSON.parse(row.valueJson) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return defaults;
    }

    const inboxPath =
      parsed.inboxPath === null
        ? null
        : typeof parsed.inboxPath === 'string' && parsed.inboxPath.trim().length > 0
          ? parsed.inboxPath.trim()
          : defaults.inboxPath;

    const defaultLibraryId =
      parsed.defaultLibraryId === null
        ? null
        : typeof parsed.defaultLibraryId === 'string' && parsed.defaultLibraryId.trim().length > 0
          ? parsed.defaultLibraryId.trim()
          : null;

    const audibleRegion =
      typeof parsed.audibleRegion === 'string' &&
      (AUDIBLE_REGIONS as readonly string[]).includes(parsed.audibleRegion)
        ? (parsed.audibleRegion as AudibleRegion)
        : defaults.audibleRegion;

    const autoQuickMatch =
      typeof parsed.autoQuickMatch === 'boolean' ? parsed.autoQuickMatch : defaults.autoQuickMatch;

    const excludeTranslators =
      typeof parsed.excludeTranslators === 'boolean'
        ? parsed.excludeTranslators
        : defaults.excludeTranslators;

    const analyzeLoudness =
      typeof parsed.analyzeLoudness === 'boolean'
        ? parsed.analyzeLoudness
        : defaults.analyzeLoudness;

    const routingRules = normalizeInboxRoutingRules(parsed.routingRules);

    return {
      inboxPath,
      defaultLibraryId,
      audibleRegion,
      autoQuickMatch,
      excludeTranslators,
      analyzeLoudness,
      routingRules,
    };
  } catch {
    return defaults;
  }
}

export function setInboxConfig(
  db: AppDatabase,
  config: AppConfig,
  patch: Partial<InboxConfig>
): InboxConfig {
  const current = getInboxConfig(db, config);
  const next: InboxConfig = {
    inboxPath:
      patch.inboxPath !== undefined
        ? patch.inboxPath && patch.inboxPath.trim().length > 0
          ? patch.inboxPath.trim()
          : null
        : current.inboxPath,
    defaultLibraryId:
      patch.defaultLibraryId !== undefined
        ? patch.defaultLibraryId && patch.defaultLibraryId.trim().length > 0
          ? patch.defaultLibraryId.trim()
          : null
        : current.defaultLibraryId,
    audibleRegion:
      patch.audibleRegion !== undefined &&
      (AUDIBLE_REGIONS as readonly string[]).includes(patch.audibleRegion)
        ? patch.audibleRegion
        : current.audibleRegion,
    autoQuickMatch:
      patch.autoQuickMatch !== undefined ? patch.autoQuickMatch : current.autoQuickMatch,
    excludeTranslators:
      patch.excludeTranslators !== undefined
        ? patch.excludeTranslators
        : current.excludeTranslators,
    analyzeLoudness:
      patch.analyzeLoudness !== undefined ? patch.analyzeLoudness : current.analyzeLoudness,
    routingRules:
      patch.routingRules !== undefined
        ? normalizeInboxRoutingRules(patch.routingRules)
        : current.routingRules,
  };

  const nowIso = new Date().toISOString();
  const valueJson = JSON.stringify(next);

  db.insert(appSettings)
    .values({
      key: INBOX_CONFIG_KEY,
      valueJson,
      updatedAt: nowIso,
    })
    .onConflictDoUpdate({
      target: appSettings.key,
      set: {
        valueJson,
        updatedAt: nowIso,
      },
    })
    .run();

  return next;
}

export function getBookHistoryEnabled(db: AppDatabase): boolean {
  const row = db
    .select({ valueJson: appSettings.valueJson })
    .from(appSettings)
    .where(eq(appSettings.key, BOOK_HISTORY_ENABLED_KEY))
    .get();

  if (row) {
    try {
      const parsed: unknown = JSON.parse(row.valueJson);
      if (typeof parsed === 'boolean') {
        return parsed;
      }
    } catch {
      // Fall back to default true if stored JSON is invalid
    }
  }

  return true;
}

export function setBookHistoryEnabled(db: AppDatabase, enabled: boolean): boolean {
  const nowIso = new Date().toISOString();
  const valueJson = JSON.stringify(enabled);

  db.insert(appSettings)
    .values({
      key: BOOK_HISTORY_ENABLED_KEY,
      valueJson,
      updatedAt: nowIso,
    })
    .onConflictDoUpdate({
      target: appSettings.key,
      set: {
        valueJson,
        updatedAt: nowIso,
      },
    })
    .run();

  return enabled;
}

export function getScanUsePathFallback(
  db: AppDatabase,
  config?: Pick<AppConfig, 'NODE_ENV'>
): boolean {
  const nodeEnv = config?.NODE_ENV ?? process.env.NODE_ENV;
  if (nodeEnv === 'production') {
    return false;
  }

  const row = db
    .select({ valueJson: appSettings.valueJson })
    .from(appSettings)
    .where(eq(appSettings.key, SCAN_USE_PATH_FALLBACK_KEY))
    .get();

  if (row) {
    try {
      const parsed: unknown = JSON.parse(row.valueJson);
      if (typeof parsed === 'boolean') {
        return parsed;
      }
    } catch {
      // Fall back to default false if stored JSON is invalid
    }
  }

  return false;
}

export function setScanUsePathFallback(db: AppDatabase, enabled: boolean): boolean {
  const nowIso = new Date().toISOString();
  const valueJson = JSON.stringify(enabled);

  db.insert(appSettings)
    .values({
      key: SCAN_USE_PATH_FALLBACK_KEY,
      valueJson,
      updatedAt: nowIso,
    })
    .onConflictDoUpdate({
      target: appSettings.key,
      set: {
        valueJson,
        updatedAt: nowIso,
      },
    })
    .run();

  return enabled;
}

function getBooleanAppSetting(db: AppDatabase, key: string, defaultValue: boolean): boolean {
  const row = db
    .select({ valueJson: appSettings.valueJson })
    .from(appSettings)
    .where(eq(appSettings.key, key))
    .get();

  if (row) {
    try {
      const parsed: unknown = JSON.parse(row.valueJson);
      if (typeof parsed === 'boolean') {
        return parsed;
      }
    } catch {
      // Fall back to default if stored JSON is invalid
    }
  }

  return defaultValue;
}

function setBooleanAppSetting(db: AppDatabase, key: string, enabled: boolean): boolean {
  const nowIso = new Date().toISOString();
  const valueJson = JSON.stringify(enabled);

  db.insert(appSettings)
    .values({
      key,
      valueJson,
      updatedAt: nowIso,
    })
    .onConflictDoUpdate({
      target: appSettings.key,
      set: {
        valueJson,
        updatedAt: nowIso,
      },
    })
    .run();

  return enabled;
}

export function getWriteSidecarMetadata(db: AppDatabase): boolean {
  return getBooleanAppSetting(db, WRITE_SIDECAR_METADATA_KEY, true);
}

export function setWriteSidecarMetadata(db: AppDatabase, enabled: boolean): boolean {
  return setBooleanAppSetting(db, WRITE_SIDECAR_METADATA_KEY, enabled);
}

export function getWriteSidecarCover(db: AppDatabase): boolean {
  return getBooleanAppSetting(db, WRITE_SIDECAR_COVER_KEY, true);
}

export function setWriteSidecarCover(db: AppDatabase, enabled: boolean): boolean {
  return setBooleanAppSetting(db, WRITE_SIDECAR_COVER_KEY, enabled);
}

const RECYCLE_BIN_RETENTION_DAYS_KEY = 'recycle_bin_retention_days';
export const DEFAULT_RECYCLE_BIN_RETENTION_DAYS = 30;
export const MAX_RECYCLE_BIN_RETENTION_DAYS = 3650;

export function getRecycleBinRetentionDays(db: AppDatabase): number {
  const row = db
    .select({ valueJson: appSettings.valueJson })
    .from(appSettings)
    .where(eq(appSettings.key, RECYCLE_BIN_RETENTION_DAYS_KEY))
    .get();

  if (row) {
    try {
      const parsed: unknown = JSON.parse(row.valueJson);
      if (
        typeof parsed === 'number' &&
        Number.isInteger(parsed) &&
        parsed >= 0 &&
        parsed <= MAX_RECYCLE_BIN_RETENTION_DAYS
      ) {
        return parsed;
      }
    } catch {
      // Fall back to default
    }
  }

  return DEFAULT_RECYCLE_BIN_RETENTION_DAYS;
}

export function getDisableLocalLogin(db: AppDatabase): boolean {
  const row = db
    .select({ valueJson: appSettings.valueJson })
    .from(appSettings)
    .where(eq(appSettings.key, DISABLE_LOCAL_LOGIN_KEY))
    .get();

  if (row) {
    try {
      const parsed: unknown = JSON.parse(row.valueJson);
      if (typeof parsed === 'boolean') {
        return parsed;
      }
    } catch {
      // Fall back to default
    }
  }

  return false;
}

export function setDisableLocalLogin(db: AppDatabase, disableLocalLogin: boolean): boolean {
  const nowIso = new Date().toISOString();
  const valueJson = JSON.stringify(disableLocalLogin);

  db.insert(appSettings)
    .values({
      key: DISABLE_LOCAL_LOGIN_KEY,
      valueJson,
      updatedAt: nowIso,
    })
    .onConflictDoUpdate({
      target: appSettings.key,
      set: {
        valueJson,
        updatedAt: nowIso,
      },
    })
    .run();

  return disableLocalLogin;
}

export function setRecycleBinRetentionDays(db: AppDatabase, days: number): number {
  const clamped = Math.max(0, Math.min(MAX_RECYCLE_BIN_RETENTION_DAYS, Math.trunc(days)));
  const nowIso = new Date().toISOString();
  const valueJson = JSON.stringify(clamped);

  db.insert(appSettings)
    .values({
      key: RECYCLE_BIN_RETENTION_DAYS_KEY,
      valueJson,
      updatedAt: nowIso,
    })
    .onConflictDoUpdate({
      target: appSettings.key,
      set: {
        valueJson,
        updatedAt: nowIso,
      },
    })
    .run();

  return clamped;
}

export interface GoogleBooksSettingsSummary {
  hasApiKey: boolean;
  configured: boolean;
  source: 'db' | 'env' | 'none';
}

function readStoredGoogleBooksApiKeyEncrypted(db: AppDatabase): string | null {
  const row = db
    .select({ valueJson: appSettings.valueJson })
    .from(appSettings)
    .where(eq(appSettings.key, GOOGLE_BOOKS_SETTINGS_KEY))
    .get();
  if (!row) return null;
  try {
    const parsed = JSON.parse(row.valueJson) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return null;
    const encrypted =
      typeof parsed.apiKeyEncrypted === 'string' && parsed.apiKeyEncrypted.trim().length > 0
        ? parsed.apiKeyEncrypted.trim()
        : null;
    return encrypted;
  } catch {
    return null;
  }
}

export function getGoogleBooksApiKey(
  db: AppDatabase,
  config: AppConfig
): { apiKey: string | null; source: 'db' | 'env' | 'none' } {
  const encrypted = readStoredGoogleBooksApiKeyEncrypted(db);
  if (encrypted) {
    try {
      const apiKey = decryptSecret(encrypted, config.JWT_SECRET, GOOGLE_BOOKS_API_KEY_PURPOSE);
      if (apiKey) return { apiKey, source: 'db' };
    } catch (err) {
      // Fall back to env if decryption fails (e.g. JWT_SECRET rotated)
      console.warn(
        '[app-settings] Failed to decrypt stored Google Books API key; falling back to env:',
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  const envKey = config.GOOGLE_BOOKS_API_KEY?.trim() || null;
  if (envKey) {
    return { apiKey: envKey, source: 'env' };
  }

  return { apiKey: null, source: 'none' };
}

export function getGoogleBooksSettingsSummary(
  db: AppDatabase,
  config: AppConfig
): GoogleBooksSettingsSummary {
  const { apiKey, source } = getGoogleBooksApiKey(db, config);
  const hasApiKey = Boolean(apiKey);
  return {
    hasApiKey,
    configured: hasApiKey,
    source,
  };
}

export function setGoogleBooksApiKey(
  db: AppDatabase,
  config: AppConfig,
  input: { apiKey?: string; clear?: boolean }
): GoogleBooksSettingsSummary {
  if (input.clear || (input.apiKey !== undefined && input.apiKey.trim().length === 0)) {
    db.delete(appSettings).where(eq(appSettings.key, GOOGLE_BOOKS_SETTINGS_KEY)).run();
    return getGoogleBooksSettingsSummary(db, config);
  }

  if (input.apiKey !== undefined) {
    const nowIso = new Date().toISOString();
    const apiKeyEncrypted = encryptSecret(
      input.apiKey.trim(),
      config.JWT_SECRET,
      GOOGLE_BOOKS_API_KEY_PURPOSE
    );
    const valueJson = JSON.stringify({ apiKeyEncrypted });
    db.insert(appSettings)
      .values({
        key: GOOGLE_BOOKS_SETTINGS_KEY,
        valueJson,
        updatedAt: nowIso,
      })
      .onConflictDoUpdate({
        target: appSettings.key,
        set: {
          valueJson,
          updatedAt: nowIso,
        },
      })
      .run();
  }

  return getGoogleBooksSettingsSummary(db, config);
}

// --- Auto Match Settings ---

export interface AutoMatchProviderEntry {
  id: MetadataProvider;
  enabled: boolean;
}

export interface EbookAutoMatchProviderEntry {
  id: EbookMetadataProvider;
  enabled: boolean;
}

export interface AutoMatchSettings {
  providers: AutoMatchProviderEntry[];
  ebookProviders: EbookAutoMatchProviderEntry[];
  enrichAudibleWithAudnexus: boolean;
  minConfidence: number;
  confidentMatchThreshold: number;
}

export const AUTO_MATCH_SETTINGS_KEY = 'auto_match_settings';

export const DEFAULT_AUTO_MATCH_SETTINGS: AutoMatchSettings = {
  providers: [
    { id: 'audible', enabled: true },
    { id: 'hardcover', enabled: true },
    { id: 'itunes', enabled: true },
    { id: 'google_books', enabled: true },
    { id: 'open_library', enabled: true },
    { id: 'librivox', enabled: false },
    { id: 'internet_archive', enabled: false },
  ],
  ebookProviders: [
    { id: 'hardcover', enabled: true },
    { id: 'itunes', enabled: true },
    { id: 'google_books', enabled: true },
    { id: 'open_library', enabled: true },
  ],
  enrichAudibleWithAudnexus: true,
  minConfidence: 60,
  confidentMatchThreshold: 85,
};

const VALID_PROVIDER_SET = new Set<string>(METADATA_PROVIDERS);
const DEFAULT_ENABLED_MAP = new Map<MetadataProvider, boolean>(
  DEFAULT_AUTO_MATCH_SETTINGS.providers.map((p) => [p.id, p.enabled])
);
const VALID_EBOOK_PROVIDER_SET = new Set<string>(EBOOK_METADATA_PROVIDERS);
const DEFAULT_EBOOK_ENABLED_MAP = new Map<EbookMetadataProvider, boolean>(
  DEFAULT_AUTO_MATCH_SETTINGS.ebookProviders.map((p) => [p.id, p.enabled])
);

export function normalizeAutoMatchSettings(
  raw: Partial<AutoMatchSettings> | null | undefined
): AutoMatchSettings {
  const seen = new Set<MetadataProvider>();
  const providers: AutoMatchProviderEntry[] = [];

  if (Array.isArray(raw?.providers)) {
    for (const entry of raw.providers) {
      if (!entry || typeof entry !== 'object') continue;
      const id = (entry as { id?: unknown }).id;
      if (typeof id !== 'string' || !VALID_PROVIDER_SET.has(id)) continue;
      const typedId = id as MetadataProvider;
      if (seen.has(typedId)) continue;
      seen.add(typedId);
      providers.push({
        id: typedId,
        enabled:
          typeof (entry as { enabled?: unknown }).enabled === 'boolean'
            ? (entry as { enabled: boolean }).enabled
            : (DEFAULT_ENABLED_MAP.get(typedId) ?? false),
      });
    }
  }

  for (const def of DEFAULT_AUTO_MATCH_SETTINGS.providers) {
    if (!seen.has(def.id)) {
      seen.add(def.id);
      providers.push({ id: def.id, enabled: def.enabled });
    }
  }

  if (!providers.some((p) => p.enabled)) {
    const audible = providers.find((p) => p.id === 'audible');
    if (audible) {
      audible.enabled = true;
    } else if (providers[0]) {
      providers[0].enabled = true;
    }
  }

  const seenEbook = new Set<EbookMetadataProvider>();
  const ebookProviders: EbookAutoMatchProviderEntry[] = [];

  if (Array.isArray(raw?.ebookProviders)) {
    for (const entry of raw.ebookProviders) {
      if (!entry || typeof entry !== 'object') continue;
      const id = (entry as { id?: unknown }).id;
      if (typeof id !== 'string' || !VALID_EBOOK_PROVIDER_SET.has(id)) continue;
      const typedId = id as EbookMetadataProvider;
      if (seenEbook.has(typedId)) continue;
      seenEbook.add(typedId);
      ebookProviders.push({
        id: typedId,
        enabled:
          typeof (entry as { enabled?: unknown }).enabled === 'boolean'
            ? (entry as { enabled: boolean }).enabled
            : (DEFAULT_EBOOK_ENABLED_MAP.get(typedId) ?? true),
      });
    }
  }

  for (const def of DEFAULT_AUTO_MATCH_SETTINGS.ebookProviders) {
    if (!seenEbook.has(def.id)) {
      seenEbook.add(def.id);
      ebookProviders.push({ id: def.id, enabled: def.enabled });
    }
  }

  if (!ebookProviders.some((p) => p.enabled)) {
    const hardcover = ebookProviders.find((p) => p.id === 'hardcover');
    if (hardcover) {
      hardcover.enabled = true;
    } else if (ebookProviders[0]) {
      ebookProviders[0].enabled = true;
    }
  }

  const enrichAudibleWithAudnexus =
    typeof raw?.enrichAudibleWithAudnexus === 'boolean'
      ? raw.enrichAudibleWithAudnexus
      : DEFAULT_AUTO_MATCH_SETTINGS.enrichAudibleWithAudnexus;

  const rawMin = raw?.minConfidence;
  const minConfidence =
    typeof rawMin === 'number' && Number.isFinite(rawMin) && rawMin > 0
      ? Math.max(40, Math.min(95, Math.round(rawMin)))
      : DEFAULT_AUTO_MATCH_SETTINGS.minConfidence;

  const rawConfident = raw?.confidentMatchThreshold;
  const confidentMatchThreshold =
    typeof rawConfident === 'number' && Number.isFinite(rawConfident) && rawConfident > 0
      ? Math.max(50, Math.min(95, Math.round(rawConfident)))
      : DEFAULT_AUTO_MATCH_SETTINGS.confidentMatchThreshold;

  return {
    providers,
    ebookProviders,
    enrichAudibleWithAudnexus,
    minConfidence,
    confidentMatchThreshold,
  };
}

export function getAutoMatchSettings(db: AppDatabase): AutoMatchSettings {
  const row = db
    .select({ valueJson: appSettings.valueJson })
    .from(appSettings)
    .where(eq(appSettings.key, AUTO_MATCH_SETTINGS_KEY))
    .get();
  if (!row) {
    return normalizeAutoMatchSettings(DEFAULT_AUTO_MATCH_SETTINGS);
  }
  try {
    const parsed = JSON.parse(row.valueJson) as Partial<AutoMatchSettings>;
    return normalizeAutoMatchSettings(parsed);
  } catch {
    return normalizeAutoMatchSettings(DEFAULT_AUTO_MATCH_SETTINGS);
  }
}

export function setAutoMatchSettings(
  db: AppDatabase,
  input: Partial<AutoMatchSettings>
): AutoMatchSettings {
  const current = getAutoMatchSettings(db);
  const next = normalizeAutoMatchSettings({
    providers: input.providers ?? current.providers,
    ebookProviders: input.ebookProviders ?? current.ebookProviders,
    enrichAudibleWithAudnexus: input.enrichAudibleWithAudnexus ?? current.enrichAudibleWithAudnexus,
    minConfidence: input.minConfidence ?? current.minConfidence,
    confidentMatchThreshold: input.confidentMatchThreshold ?? current.confidentMatchThreshold,
  });

  const nowIso = new Date().toISOString();
  const valueJson = JSON.stringify(next);
  db.insert(appSettings)
    .values({
      key: AUTO_MATCH_SETTINGS_KEY,
      valueJson,
      updatedAt: nowIso,
    })
    .onConflictDoUpdate({
      target: appSettings.key,
      set: {
        valueJson,
        updatedAt: nowIso,
      },
    })
    .run();

  return next;
}

export type AudioIdentifyProvider = 'gemini' | 'openai_compatible';

export interface AudioIdentifySettings {
  enabled: boolean;
  provider: AudioIdentifyProvider;
  geminiModel: string;
  openaiBaseUrl: string;
  openaiModel: string;
  introSeconds: number;
  outroSeconds: number;
  autoFallbackInInbox: boolean;
  hasApiKey: boolean;
  configured: boolean;
}

export interface AudioIdentifyResolvedConfig extends AudioIdentifySettings {
  apiKey: string | null;
}

export interface AudioIdentifySettingsPatch {
  enabled?: boolean;
  provider?: AudioIdentifyProvider;
  geminiModel?: string;
  openaiBaseUrl?: string;
  openaiModel?: string;
  introSeconds?: number;
  outroSeconds?: number;
  autoFallbackInInbox?: boolean;
  apiKey?: string;
  clearApiKey?: boolean;
}

export const DEFAULT_AUDIO_IDENTIFY_SETTINGS: Omit<
  AudioIdentifySettings,
  'hasApiKey' | 'configured'
> = {
  enabled: false,
  provider: 'gemini',
  geminiModel: 'gemini-3.5-flash-lite',
  openaiBaseUrl: 'https://api.openai.com/v1',
  openaiModel: 'whisper-1',
  introSeconds: 60,
  outroSeconds: 45,
  autoFallbackInInbox: false,
};

interface StoredAudioIdentifyRecord {
  enabled?: boolean;
  provider?: AudioIdentifyProvider;
  geminiModel?: string;
  openaiBaseUrl?: string;
  openaiModel?: string;
  introSeconds?: number;
  outroSeconds?: number;
  autoFallbackInInbox?: boolean;
  apiKeyEncrypted?: string | null;
}

function readStoredAudioIdentifyRecord(db: AppDatabase): StoredAudioIdentifyRecord {
  const row = db
    .select({ valueJson: appSettings.valueJson })
    .from(appSettings)
    .where(eq(appSettings.key, AUDIO_IDENTIFY_SETTINGS_KEY))
    .get();
  if (!row) return {};
  try {
    const parsed = JSON.parse(row.valueJson) as StoredAudioIdentifyRecord;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function normalizeAudioIdentifyFields(
  raw: StoredAudioIdentifyRecord,
  apiKey: string | null
): AudioIdentifyResolvedConfig {
  const provider: AudioIdentifyProvider =
    raw.provider === 'openai_compatible' ? 'openai_compatible' : 'gemini';
  const geminiModel =
    typeof raw.geminiModel === 'string' && raw.geminiModel.trim().length > 0
      ? raw.geminiModel.trim().slice(0, 120)
      : DEFAULT_AUDIO_IDENTIFY_SETTINGS.geminiModel;
  const openaiBaseUrl =
    typeof raw.openaiBaseUrl === 'string' && raw.openaiBaseUrl.trim().length > 0
      ? raw.openaiBaseUrl.trim().slice(0, 300)
      : DEFAULT_AUDIO_IDENTIFY_SETTINGS.openaiBaseUrl;
  const openaiModel =
    typeof raw.openaiModel === 'string' && raw.openaiModel.trim().length > 0
      ? raw.openaiModel.trim().slice(0, 120)
      : DEFAULT_AUDIO_IDENTIFY_SETTINGS.openaiModel;
  const introSeconds =
    typeof raw.introSeconds === 'number' && Number.isFinite(raw.introSeconds)
      ? Math.max(15, Math.min(180, Math.round(raw.introSeconds)))
      : DEFAULT_AUDIO_IDENTIFY_SETTINGS.introSeconds;
  const outroSeconds =
    typeof raw.outroSeconds === 'number' && Number.isFinite(raw.outroSeconds)
      ? Math.max(0, Math.min(120, Math.round(raw.outroSeconds)))
      : DEFAULT_AUDIO_IDENTIFY_SETTINGS.outroSeconds;
  const enabled = Boolean(raw.enabled);
  const autoFallbackInInbox = Boolean(raw.autoFallbackInInbox);
  const hasApiKey = Boolean(apiKey);
  const configured = provider === 'gemini' ? hasApiKey : openaiBaseUrl.length > 0;

  return {
    enabled,
    provider,
    geminiModel,
    openaiBaseUrl,
    openaiModel,
    introSeconds,
    outroSeconds,
    autoFallbackInInbox,
    hasApiKey,
    configured,
    apiKey,
  };
}

export function getAudioIdentifyResolvedConfig(
  db: AppDatabase,
  config: AppConfig
): AudioIdentifyResolvedConfig {
  const stored = readStoredAudioIdentifyRecord(db);
  let apiKey: string | null = null;
  if (typeof stored.apiKeyEncrypted === 'string' && stored.apiKeyEncrypted.trim().length > 0) {
    try {
      apiKey = decryptSecret(
        stored.apiKeyEncrypted.trim(),
        config.JWT_SECRET,
        AUDIO_IDENTIFY_API_KEY_PURPOSE
      );
    } catch (err) {
      console.warn(
        '[app-settings] Failed to decrypt stored Audio Identify API key:',
        err instanceof Error ? err.message : String(err)
      );
    }
  }
  return normalizeAudioIdentifyFields(stored, apiKey);
}

export function getAudioIdentifySettings(
  db: AppDatabase,
  config: AppConfig
): AudioIdentifySettings {
  const { apiKey: _redacted, ...summary } = getAudioIdentifyResolvedConfig(db, config);
  return summary;
}

export function setAudioIdentifySettings(
  db: AppDatabase,
  config: AppConfig,
  patch: AudioIdentifySettingsPatch
): AudioIdentifySettings {
  const stored = readStoredAudioIdentifyRecord(db);
  let nextEncrypted = stored.apiKeyEncrypted ?? null;

  if (patch.clearApiKey) {
    nextEncrypted = null;
  } else if (patch.apiKey !== undefined) {
    const trimmed = patch.apiKey.trim();
    nextEncrypted =
      trimmed.length > 0
        ? encryptSecret(trimmed, config.JWT_SECRET, AUDIO_IDENTIFY_API_KEY_PURPOSE)
        : null;
  }

  const merged: StoredAudioIdentifyRecord = {
    enabled: patch.enabled ?? stored.enabled ?? DEFAULT_AUDIO_IDENTIFY_SETTINGS.enabled,
    provider: patch.provider ?? stored.provider ?? DEFAULT_AUDIO_IDENTIFY_SETTINGS.provider,
    geminiModel:
      patch.geminiModel ?? stored.geminiModel ?? DEFAULT_AUDIO_IDENTIFY_SETTINGS.geminiModel,
    openaiBaseUrl:
      patch.openaiBaseUrl ?? stored.openaiBaseUrl ?? DEFAULT_AUDIO_IDENTIFY_SETTINGS.openaiBaseUrl,
    openaiModel:
      patch.openaiModel ?? stored.openaiModel ?? DEFAULT_AUDIO_IDENTIFY_SETTINGS.openaiModel,
    introSeconds:
      patch.introSeconds ?? stored.introSeconds ?? DEFAULT_AUDIO_IDENTIFY_SETTINGS.introSeconds,
    outroSeconds:
      patch.outroSeconds ?? stored.outroSeconds ?? DEFAULT_AUDIO_IDENTIFY_SETTINGS.outroSeconds,
    autoFallbackInInbox:
      patch.autoFallbackInInbox ??
      stored.autoFallbackInInbox ??
      DEFAULT_AUDIO_IDENTIFY_SETTINGS.autoFallbackInInbox,
    apiKeyEncrypted: nextEncrypted,
  };

  const nowIso = new Date().toISOString();
  const valueJson = JSON.stringify(merged);
  db.insert(appSettings)
    .values({
      key: AUDIO_IDENTIFY_SETTINGS_KEY,
      valueJson,
      updatedAt: nowIso,
    })
    .onConflictDoUpdate({
      target: appSettings.key,
      set: {
        valueJson,
        updatedAt: nowIso,
      },
    })
    .run();

  return getAudioIdentifySettings(db, config);
}

export const DEFAULT_ORGANIZATION_CONFIG_KEY = 'default_organization_config';

export function getDefaultOrganizationConfig(db: AppDatabase): LibraryOrganizationConfig {
  const row = db
    .select({ valueJson: appSettings.valueJson })
    .from(appSettings)
    .where(eq(appSettings.key, DEFAULT_ORGANIZATION_CONFIG_KEY))
    .get();
  return parseLibraryOrganizationConfig(row?.valueJson, DEFAULT_LIBRARY_ORGANIZATION_CONFIG);
}

export function setDefaultOrganizationConfig(
  db: AppDatabase,
  patch: Partial<LibraryOrganizationConfig>
): LibraryOrganizationConfig {
  const current = getDefaultOrganizationConfig(db);
  const next = mergeLibraryOrganizationConfig(current, patch);
  const err = validateLibraryOrganizationConfig(next);
  if (err !== null) {
    throw new Error(err);
  }
  const nowIso = new Date().toISOString();
  const valueJson = serializeLibraryOrganizationConfig(next);
  db.insert(appSettings)
    .values({
      key: DEFAULT_ORGANIZATION_CONFIG_KEY,
      valueJson,
      updatedAt: nowIso,
    })
    .onConflictDoUpdate({
      target: appSettings.key,
      set: {
        valueJson,
        updatedAt: nowIso,
      },
    })
    .run();
  return next;
}
