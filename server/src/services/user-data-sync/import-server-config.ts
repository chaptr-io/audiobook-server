import { eq, inArray } from 'drizzle-orm';
import { appSettings, libraries, ssoProviders } from '../../db/schema';
import { validateAudioIdentifyBaseUrlSyntax } from '../../lib/audio-identify';
import type { ImportExtendedContext } from '../user-data-sync-catalog';
import {
  AUDIO_IDENTIFY_SETTINGS_KEY,
  INBOX_CONFIG_KEY,
  SAFE_SYNC_APP_SETTING_KEYS,
} from '../user-data-sync-catalog-export';
import type { PortableLibraryConfig } from '../user-data-sync-schemas';
import { parseIsoMs } from './book-matching';

export function importServerConfigCategory(ctx: ImportExtendedContext): void {
  const { deps, mode, dryRun, nowIso, categorySet, snapshot, stats, pushChange } = ctx;

  // 17. Server & Organizer Config
  if (categorySet.has('serverConfig') && snapshot.serverConfig) {
    const safeKeySet = new Set<string>(SAFE_SYNC_APP_SETTING_KEYS);
    const existingSettings = deps.db
      .select()
      .from(appSettings)
      .where(
        inArray(appSettings.key, [
          ...SAFE_SYNC_APP_SETTING_KEYS,
          INBOX_CONFIG_KEY,
          AUDIO_IDENTIFY_SETTINGS_KEY,
        ])
      )
      .all();
    const settingByKey = new Map(existingSettings.map((r) => [r.key, r]));
    const enabledSsoCount = deps.db
      .select({ id: ssoProviders.id })
      .from(ssoProviders)
      .where(eq(ssoProviders.enabled, true))
      .all().length;

    for (const [key, entry] of Object.entries(snapshot.serverConfig.appSettings)) {
      if (!safeKeySet.has(key)) continue;
      let parsedValue: unknown;
      try {
        parsedValue = JSON.parse(entry.valueJson);
      } catch {
        stats.serverConfig.skipped++;
        continue;
      }
      if (key === 'disable_local_login' && parsedValue === true && enabledSsoCount === 0) {
        stats.serverConfig.skipped++;
        continue;
      }
      const existing = settingByKey.get(key);
      if (existing && existing.valueJson === entry.valueJson) {
        stats.serverConfig.skipped++;
        continue;
      }
      const srcMs = parseIsoMs(entry.updatedAt);
      const dstMs = parseIsoMs(existing?.updatedAt);
      if (existing && mode === 'merge' && srcMs <= dstMs) {
        stats.serverConfig.skipped++;
        continue;
      }

      const isCreated = !existing;
      if (isCreated) stats.serverConfig.created++;
      else stats.serverConfig.updated++;

      pushChange({
        category: 'serverConfig',
        action: isCreated ? 'created' : 'updated',
        label: `Setting: ${key}`,
      });

      if (!dryRun) {
        const nextUpdatedAt = mode === 'merge' ? entry.updatedAt : nowIso;
        deps.db
          .insert(appSettings)
          .values({ key, valueJson: entry.valueJson, updatedAt: nextUpdatedAt })
          .onConflictDoUpdate({
            target: appSettings.key,
            set: { valueJson: entry.valueJson, updatedAt: nextUpdatedAt },
          })
          .run();
      }
    }

    if (snapshot.serverConfig.audioIdentifySettings) {
      const srcAudioId = snapshot.serverConfig.audioIdentifySettings;
      const existingAudioIdRow = settingByKey.get(AUDIO_IDENTIFY_SETTINGS_KEY);
      let existingParsed: Record<string, unknown> = {};
      if (existingAudioIdRow) {
        try {
          existingParsed = JSON.parse(existingAudioIdRow.valueJson) as Record<string, unknown>;
        } catch {
          existingParsed = {};
        }
      }

      let safeOpenaiBaseUrl =
        typeof existingParsed.openaiBaseUrl === 'string' && existingParsed.openaiBaseUrl.trim()
          ? existingParsed.openaiBaseUrl.trim()
          : 'https://api.openai.com/v1';
      try {
        validateAudioIdentifyBaseUrlSyntax(srcAudioId.openaiBaseUrl);
        safeOpenaiBaseUrl = srcAudioId.openaiBaseUrl.trim();
      } catch (err) {
        console.warn(
          '[user-data-sync-catalog] Ignoring unsafe openaiBaseUrl from sync snapshot:',
          err instanceof Error ? err.message : String(err)
        );
      }

      const mergedAudioId = {
        ...existingParsed,
        enabled: Boolean(existingParsed.enabled),
        apiKeyEncrypted:
          typeof existingParsed.apiKeyEncrypted === 'string'
            ? existingParsed.apiKeyEncrypted
            : null,
        provider: srcAudioId.provider,
        geminiModel: srcAudioId.geminiModel,
        openaiBaseUrl: safeOpenaiBaseUrl,
        openaiModel: srcAudioId.openaiModel,
        introSeconds: Math.max(15, Math.min(180, Math.round(srcAudioId.introSeconds))),
        outroSeconds: Math.max(0, Math.min(120, Math.round(srcAudioId.outroSeconds))),
        autoFallbackInInbox: srcAudioId.autoFallbackInInbox,
      };
      const nextJson = JSON.stringify(mergedAudioId);
      const srcMs = parseIsoMs(srcAudioId.updatedAt);
      const dstMs = parseIsoMs(existingAudioIdRow?.updatedAt);

      if (existingAudioIdRow && existingAudioIdRow.valueJson === nextJson) {
        stats.serverConfig.skipped++;
      } else if (existingAudioIdRow && mode === 'merge' && srcMs <= dstMs) {
        stats.serverConfig.skipped++;
      } else {
        const isCreated = !existingAudioIdRow;
        if (isCreated) stats.serverConfig.created++;
        else stats.serverConfig.updated++;

        pushChange({
          category: 'serverConfig',
          action: isCreated ? 'created' : 'updated',
          label: 'Audio Identify Settings',
        });

        if (!dryRun) {
          const nextUpdatedAt = mode === 'merge' ? srcAudioId.updatedAt : nowIso;
          deps.db
            .insert(appSettings)
            .values({
              key: AUDIO_IDENTIFY_SETTINGS_KEY,
              valueJson: nextJson,
              updatedAt: nextUpdatedAt,
            })
            .onConflictDoUpdate({
              target: appSettings.key,
              set: { valueJson: nextJson, updatedAt: nextUpdatedAt },
            })
            .run();
        }
      }
    }

    const allLibs = deps.db.select().from(libraries).all();
    const libByNameLower = new Map(allLibs.map((l) => [l.name.trim().toLowerCase(), l]));

    // Inbox non-path settings
    if (snapshot.serverConfig.inboxSettings) {
      const srcInbox = snapshot.serverConfig.inboxSettings;
      const existingInboxRow = settingByKey.get(INBOX_CONFIG_KEY);
      let existingParsed: Record<string, unknown> = {};
      if (existingInboxRow) {
        try {
          existingParsed = JSON.parse(existingInboxRow.valueJson) as Record<string, unknown>;
        } catch {
          existingParsed = {};
        }
      }

      const mappedDefaultLibId = srcInbox.defaultLibraryName
        ? (libByNameLower.get(srcInbox.defaultLibraryName.trim().toLowerCase())?.id ??
          (typeof existingParsed.defaultLibraryId === 'string'
            ? existingParsed.defaultLibraryId
            : null))
        : null;
      const mappedRules = srcInbox.routingRules
        .map((r) => {
          const lib = libByNameLower.get(r.libraryName.trim().toLowerCase());
          if (!lib) return null;
          return {
            id: r.id,
            libraryId: lib.id,
            field: r.field,
            pattern: r.pattern,
            enabled: r.enabled,
          };
        })
        .filter((r): r is NonNullable<typeof r> => r !== null);

      const { writeSidecar: _legacyWriteSidecar, ...existingRest } = existingParsed;
      const mergedInbox = {
        ...existingRest,
        // Always preserve local machine's inboxPath (including explicit null)
        inboxPath:
          existingParsed.inboxPath === null
            ? null
            : typeof existingParsed.inboxPath === 'string'
              ? existingParsed.inboxPath
              : '',
        defaultLibraryId: mappedDefaultLibId,
        audibleRegion: srcInbox.audibleRegion,
        autoQuickMatch: srcInbox.autoQuickMatch,
        excludeTranslators: srcInbox.excludeTranslators,
        analyzeLoudness: srcInbox.analyzeLoudness,
        routingRules: mappedRules,
      };
      const nextJson = JSON.stringify(mergedInbox);
      const srcMs = parseIsoMs(srcInbox.updatedAt);
      const dstMs = parseIsoMs(existingInboxRow?.updatedAt);

      if (existingInboxRow && existingInboxRow.valueJson === nextJson) {
        stats.serverConfig.skipped++;
      } else if (existingInboxRow && mode === 'merge' && srcMs <= dstMs) {
        stats.serverConfig.skipped++;
      } else {
        const isCreated = !existingInboxRow;
        if (isCreated) stats.serverConfig.created++;
        else stats.serverConfig.updated++;

        pushChange({
          category: 'serverConfig',
          action: isCreated ? 'created' : 'updated',
          label: 'Inbox Settings',
        });

        if (!dryRun) {
          const nextUpdatedAt = mode === 'merge' ? srcInbox.updatedAt : nowIso;
          deps.db
            .insert(appSettings)
            .values({ key: INBOX_CONFIG_KEY, valueJson: nextJson, updatedAt: nextUpdatedAt })
            .onConflictDoUpdate({
              target: appSettings.key,
              set: { valueJson: nextJson, updatedAt: nextUpdatedAt },
            })
            .run();
        }
      }
    }

    // Library configs (icon, displayOrder, nullable organizationConfigJson)
    // Note: usePathFallback is now a global app_setting ('scan_use_path_fallback').
    const srcLibConfigs: PortableLibraryConfig[] =
      snapshot.serverConfig.libraryConfigs && snapshot.serverConfig.libraryConfigs.length > 0
        ? snapshot.serverConfig.libraryConfigs
        : snapshot.serverConfig.libraryOrganizerConfigs.map((c) => ({
            libraryName: c.libraryName,
            organizationConfigJson: c.organizationConfigJson,
            updatedAt: c.updatedAt,
          }));

    for (const libCfg of srcLibConfigs) {
      const targetLib = libByNameLower.get(libCfg.libraryName.trim().toLowerCase());
      if (!targetLib) {
        stats.serverConfig.unmatched++;
        continue;
      }
      const nextIcon = libCfg.icon ?? targetLib.icon;
      const nextDisplayOrder =
        libCfg.displayOrder !== undefined ? libCfg.displayOrder : targetLib.displayOrder;
      const nextOrgJson =
        libCfg.organizationConfigJson !== undefined
          ? libCfg.organizationConfigJson
          : targetLib.organizationConfigJson;

      const differs =
        targetLib.icon !== nextIcon ||
        targetLib.displayOrder !== nextDisplayOrder ||
        (targetLib.organizationConfigJson ?? null) !== (nextOrgJson ?? null);
      if (!differs) {
        stats.serverConfig.skipped++;
        continue;
      }
      const srcMs = parseIsoMs(libCfg.updatedAt);
      const dstMs = parseIsoMs(targetLib.updatedAt);
      // Only bypass the timestamp guard when bootstrapping a freshly created, never-edited target
      // library; if the target library was explicitly updated later (e.g. clearing custom
      // organization back to server default), an older source must not re-populate it in merge mode.
      const isUneditedTarget = targetLib.updatedAt === targetLib.createdAt;
      const onlyPopulatingOrg =
        isUneditedTarget && !targetLib.organizationConfigJson && Boolean(nextOrgJson);
      if (!onlyPopulatingOrg && mode === 'merge' && srcMs <= dstMs) {
        stats.serverConfig.skipped++;
        continue;
      }

      const isCreated = !targetLib.organizationConfigJson && Boolean(nextOrgJson);
      if (isCreated) stats.serverConfig.created++;
      else stats.serverConfig.updated++;

      pushChange({
        category: 'serverConfig',
        action: isCreated ? 'created' : 'updated',
        label: `Library Config: ${targetLib.name}`,
      });

      if (!dryRun) {
        deps.db
          .update(libraries)
          .set({
            icon: nextIcon,
            displayOrder: nextDisplayOrder,
            organizationConfigJson: nextOrgJson ?? null,
            updatedAt: mode === 'merge' ? libCfg.updatedAt : nowIso,
          })
          .where(eq(libraries.id, targetLib.id))
          .run();
      }
    }
  }
}
