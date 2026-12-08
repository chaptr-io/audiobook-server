import { eq } from 'drizzle-orm';
import type { AppConfig } from '../config';
import type { AppDatabase } from '../db';
import { appSettings } from '../db/schema';
import { AUDIBLE_REGIONS, type AudibleRegion } from './audible';
import { generateId } from './crypto';

const ALLOW_REGISTRATION_KEY = 'allow_registration';
const DISABLE_LOCAL_LOGIN_KEY = 'disable_local_login';
const INBOX_CONFIG_KEY = 'inbox_config';
const BOOK_HISTORY_ENABLED_KEY = 'book_history_enabled';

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
  writeSidecar: boolean;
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
    writeSidecar: true,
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

    const writeSidecar =
      typeof parsed.writeSidecar === 'boolean' ? parsed.writeSidecar : defaults.writeSidecar;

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
      writeSidecar,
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
    writeSidecar: patch.writeSidecar !== undefined ? patch.writeSidecar : current.writeSidecar,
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
