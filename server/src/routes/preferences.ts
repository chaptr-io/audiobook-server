import { createRoute, OpenAPIHono } from '@hono/zod-openapi';
import { eq } from 'drizzle-orm';
import { userPreferences } from '../db/schema';
import {
  buildPreferencesRow,
  serializePreferences,
  UpdatePreferencesBodySchema,
} from '../lib/preferences-normalizers';
import { createAuthMiddleware } from '../middleware/auth';
import type { AppDependencies, HonoEnv } from '../types';
import { ErrorSchema, PlayerPreferencesSchema } from './schemas';

export * from '../lib/preferences-normalizers';

export const getPreferencesRoute = createRoute({
  method: 'get',
  path: '/',
  tags: ['Preferences'],
  summary: 'Get per-user player preferences',
  security: [{ BearerAuth: [] }],
  responses: {
    200: {
      description: 'Player preferences',
      content: { 'application/json': { schema: PlayerPreferencesSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

export const patchPreferencesRoute = createRoute({
  method: 'patch',
  path: '/',
  tags: ['Preferences'],
  summary: 'Update per-user player preferences (synced across devices)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      content: { 'application/json': { schema: UpdatePreferencesBodySchema } },
      required: true,
    },
  },
  responses: {
    200: {
      description: 'Updated player preferences',
      content: { 'application/json': { schema: PlayerPreferencesSchema } },
    },
    400: {
      description: 'Validation error',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

export function createPreferenceRoutes(deps: AppDependencies) {
  const router = new OpenAPIHono<HonoEnv>();
  const requireAuth = createAuthMiddleware(deps);

  router.use('*', requireAuth);

  router.openapi(getPreferencesRoute, (c) => {
    const auth = c.get('auth');
    const existing = deps.db
      .select()
      .from(userPreferences)
      .where(eq(userPreferences.userId, auth.userId))
      .get();

    return c.json(serializePreferences(existing), 200);
  });

  router.openapi(patchPreferencesRoute, (c) => {
    const auth = c.get('auth');
    const body = c.req.valid('json');

    const existing = deps.db
      .select()
      .from(userPreferences)
      .where(eq(userPreferences.userId, auth.userId))
      .get();

    const nowIso = new Date().toISOString();
    const nextRow = buildPreferencesRow(auth.userId, existing, body, nowIso);

    if (existing) {
      deps.db
        .update(userPreferences)
        .set({
          useChapterTrack: nextRow.useChapterTrack,
          showChapterSkipButtons: nextRow.showChapterSkipButtons,
          rewindSec: nextRow.rewindSec,
          forwardSec: nextRow.forwardSec,
          longRewindSec: nextRow.longRewindSec,
          longForwardSec: nextRow.longForwardSec,
          smartRewindEnabled: nextRow.smartRewindEnabled,
          smartRewindMaxSec: nextRow.smartRewindMaxSec,
          autoPlayNextInSeries: nextRow.autoPlayNextInSeries,
          autoPlayNextIncludeDecimals: nextRow.autoPlayNextIncludeDecimals,
          shakeToResetSleepTimer: nextRow.shakeToResetSleepTimer,
          shakeToResetIntensity: nextRow.shakeToResetIntensity,
          shakeToResetWindowSec: nextRow.shakeToResetWindowSec,
          sleepTimerResetToneEnabled: nextRow.sleepTimerResetToneEnabled,
          sleepTimerResetTonePreset: nextRow.sleepTimerResetTonePreset,
          sleepTimerResetToneLoudness: nextRow.sleepTimerResetToneLoudness,
          sleepTimerResetToneDuckPercent: nextRow.sleepTimerResetToneDuckPercent,
          sleepTimerWarningToneEnabled: nextRow.sleepTimerWarningToneEnabled,
          sleepTimerWarningLeadSec: nextRow.sleepTimerWarningLeadSec,
          sleepTimerWarningTonePreset: nextRow.sleepTimerWarningTonePreset,
          sleepTimerWarningToneLoudness: nextRow.sleepTimerWarningToneLoudness,
          sleepTimerWarningToneDuckPercent: nextRow.sleepTimerWarningToneDuckPercent,
          sleepTimerFadeOutEnabled: nextRow.sleepTimerFadeOutEnabled,
          sleepTimerFadeOutSec: nextRow.sleepTimerFadeOutSec,
          headsetRewindToneEnabled: nextRow.headsetRewindToneEnabled,
          headsetRewindTonePreset: nextRow.headsetRewindTonePreset,
          headsetRewindToneLoudness: nextRow.headsetRewindToneLoudness,
          headsetRewindToneDuckPercent: nextRow.headsetRewindToneDuckPercent,
          pageTransitionMs: nextRow.pageTransitionMs,
          theme: nextRow.theme,
          customThemes: nextRow.customThemes,
          favoriteThemes: nextRow.favoriteThemes,
          themeStyle: nextRow.themeStyle,
          androidTheme: nextRow.androidTheme,
          androidThemeStyle: nextRow.androidThemeStyle,
          eqPreset: nextRow.eqPreset,
          eqBands: nextRow.eqBands,
          defaultPlaybackRate: nextRow.defaultPlaybackRate,
          defaultVolumeBoostDb: nextRow.defaultVolumeBoostDb,
          autoNormalizeEnabled: nextRow.autoNormalizeEnabled,
          drcEnabled: nextRow.drcEnabled,
          customSearchLinks: nextRow.customSearchLinks,
          searchLinksLayout: nextRow.searchLinksLayout,
          searchAllLibraries: nextRow.searchAllLibraries,
          narratorDiscoveryIncludeHardcover: nextRow.narratorDiscoveryIncludeHardcover,
          dailyGoalMinutes: nextRow.dailyGoalMinutes,
          annualBooksGoal: nextRow.annualBooksGoal,
          homeLayout: nextRow.homeLayout,
          uiLocale: nextRow.uiLocale,
          readerSettings: nextRow.readerSettings,
          updatedAt: nextRow.updatedAt,
        })
        .where(eq(userPreferences.userId, auth.userId))
        .run();
    } else {
      deps.db.insert(userPreferences).values(nextRow).run();
    }

    const serialized = serializePreferences(nextRow);
    deps.events.emitPreferencesUpdated(auth.userId, auth.sessionId, serialized);

    return c.json(serialized, 200);
  });

  return router;
}
