import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { eq } from 'drizzle-orm';
import { type UserPreference, userPreferences } from '../db/schema';
import { createAuthMiddleware } from '../middleware/auth';
import type { AppDependencies, HonoEnv } from '../types';
import {
  BuiltinVisualThemeSchema,
  CustomSearchLinkSchema,
  CustomVisualThemeSchema,
  EqBandsSchema,
  EqPresetSchema,
  ErrorSchema,
  PlayerPreferencesSchema,
  SavedCustomVisualThemeSchema,
  ShakeIntensityInputSchema,
  ShakeResetWindowSecSchema,
  SingleTonePresetSchema,
  SleepTimerKindSchema,
  TonePresetSchema,
  VisualThemeSchema,
} from './schemas';

export type TonePreset = z.infer<typeof TonePresetSchema>;
export type SingleTonePreset = z.infer<typeof SingleTonePresetSchema>;
export type VisualTheme = z.infer<typeof VisualThemeSchema>;
export type CustomVisualTheme = z.infer<typeof CustomVisualThemeSchema>;
export type SavedCustomVisualTheme = z.infer<typeof SavedCustomVisualThemeSchema>;
export type EqPreset = z.infer<typeof EqPresetSchema>;
export type CustomSearchLink = z.infer<typeof CustomSearchLinkSchema>;

const VALID_TONE_PRESETS = new Set<string>(TonePresetSchema.options);
const VALID_SINGLE_TONE_PRESETS = new Set<string>(SingleTonePresetSchema.options);
const VALID_BUILTIN_VISUAL_THEMES = new Set<string>(BuiltinVisualThemeSchema.options);
const CUSTOM_THEME_ID_RE = /^custom:[a-zA-Z0-9_-]{1,64}$/;
const MAX_CUSTOM_THEMES = 20;
const VALID_EQ_PRESETS = new Set<string>(EqPresetSchema.options);
const DEFAULT_EQ_BANDS: number[] = [0, 0, 0, 0, 0];
const DEFAULT_CUSTOM_SEARCH_LINKS: CustomSearchLink[] = [];
const DEFAULT_CUSTOM_THEMES: SavedCustomVisualTheme[] = [];
const MAX_CUSTOM_SEARCH_LINKS = 10;

const DEFAULT_PLAYER_PREFERENCES = {
  useChapterTrack: true,
  showChapterSkipButtons: false,
  rewindSec: 15,
  forwardSec: 15,
  smartRewindEnabled: false,
  smartRewindMaxSec: 30,
  sleepTimerKind: 'off' as 'off' | 'minutes' | 'end_of_chapter',
  sleepTimerMinutes: null as number | null,
  shakeToResetSleepTimer: false,
  shakeToResetIntensity: 50,
  shakeToResetWindowSec: 0,
  sleepTimerResetToneEnabled: true,
  sleepTimerResetTonePreset: 'soft_chime' as TonePreset,
  sleepTimerResetToneLoudness: null as number | null,
  sleepTimerWarningToneEnabled: false,
  sleepTimerWarningLeadSec: 30,
  sleepTimerWarningTonePreset: 'soft_chime' as TonePreset,
  sleepTimerWarningToneLoudness: null as number | null,
  headsetRewindToneEnabled: false,
  headsetRewindTonePreset: 'soft_ping' as SingleTonePreset,
  headsetRewindToneLoudness: null as number | null,
  pageTransitionMs: 0,
  theme: 'oled-black' as VisualTheme,
  customTheme: null as CustomVisualTheme | null,
  customThemes: [...DEFAULT_CUSTOM_THEMES],
  eqPreset: 'off' as EqPreset,
  eqBands: [...DEFAULT_EQ_BANDS],
  defaultPlaybackRate: 1,
  defaultVolumeBoostDb: 0,
  autoNormalizeEnabled: true,
  drcEnabled: false,
  customSearchLinks: [...DEFAULT_CUSTOM_SEARCH_LINKS],
  dailyGoalMinutes: 30,
  annualBooksGoal: 0,
};

function normalizeSleepTimerKind(raw: unknown): 'off' | 'minutes' | 'end_of_chapter' {
  if (raw === 'minutes' || raw === 'end_of_chapter') return raw;
  return 'off';
}

function normalizeShakeIntensity(raw: unknown): number {
  if (raw === 'light') return 20;
  if (raw === 'medium') return 50;
  if (raw === 'strong') return 80;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.max(0, Math.min(100, Math.round(raw)));
  }
  if (typeof raw === 'string' && raw.trim() !== '') {
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) {
      return Math.max(0, Math.min(100, Math.round(parsed)));
    }
  }
  return DEFAULT_PLAYER_PREFERENCES.shakeToResetIntensity;
}

function normalizeTonePreset(raw: unknown): TonePreset {
  if (typeof raw === 'string' && VALID_TONE_PRESETS.has(raw)) {
    return raw as TonePreset;
  }
  return 'soft_chime';
}

function normalizeSingleTonePreset(raw: unknown): SingleTonePreset {
  if (typeof raw === 'string' && VALID_SINGLE_TONE_PRESETS.has(raw)) {
    return raw as SingleTonePreset;
  }
  return 'soft_ping';
}

function normalizeOptionalToneLoudness(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
  return Math.max(0, Math.min(100, Math.round(raw)));
}

function normalizeShakeWindowSec(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return DEFAULT_PLAYER_PREFERENCES.shakeToResetWindowSec;
  }
  const rounded = Math.round(raw);
  if (rounded <= 0) return 0;
  return Math.max(5, Math.min(3600, rounded));
}

function normalizeWarningLeadSec(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return DEFAULT_PLAYER_PREFERENCES.sleepTimerWarningLeadSec;
  }
  return Math.max(5, Math.min(3600, Math.round(raw)));
}

function normalizePageTransitionMs(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return DEFAULT_PLAYER_PREFERENCES.pageTransitionMs;
  }
  return Math.max(0, Math.min(2000, Math.round(raw)));
}

function normalizeTheme(raw: unknown): VisualTheme {
  if (
    typeof raw === 'string' &&
    (VALID_BUILTIN_VISUAL_THEMES.has(raw) || CUSTOM_THEME_ID_RE.test(raw))
  ) {
    return raw as VisualTheme;
  }
  return DEFAULT_PLAYER_PREFERENCES.theme;
}

function normalizeCustomTheme(raw: unknown): CustomVisualTheme | null {
  if (raw === null || raw === undefined) return null;
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }
  const result = CustomVisualThemeSchema.safeParse(parsed);
  if (!result.success) return null;
  const d = result.data;
  return {
    mode: d.mode,
    bg: d.bg.toLowerCase(),
    surface: d.surface.toLowerCase(),
    border: d.border.toLowerCase(),
    text: d.text.toLowerCase(),
    muted: d.muted.toLowerCase(),
    accent: d.accent.toLowerCase(),
  };
}

function normalizeCustomThemes(raw: unknown): SavedCustomVisualTheme[] {
  let items: unknown = raw;
  if (typeof items === 'string') {
    const trimmed = items.trim();
    if (!trimmed) return [];
    try {
      items = JSON.parse(trimmed);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(items)) return [];

  const result: SavedCustomVisualTheme[] = [];
  const seenIds = new Set<string>();
  for (const entry of items) {
    const parsed = SavedCustomVisualThemeSchema.safeParse(entry);
    if (!parsed.success) continue;
    const d = parsed.data;
    if (seenIds.has(d.id)) continue;
    seenIds.add(d.id);
    result.push({
      id: d.id,
      name: d.name,
      mode: d.mode,
      bg: d.bg.toLowerCase(),
      surface: d.surface.toLowerCase(),
      border: d.border.toLowerCase(),
      text: d.text.toLowerCase(),
      muted: d.muted.toLowerCase(),
      accent: d.accent.toLowerCase(),
    });
    if (result.length >= MAX_CUSTOM_THEMES) break;
  }
  return result;
}

function extractPalette(saved: SavedCustomVisualTheme): CustomVisualTheme {
  return {
    mode: saved.mode,
    bg: saved.bg,
    surface: saved.surface,
    border: saved.border,
    text: saved.text,
    muted: saved.muted,
    accent: saved.accent,
  };
}

function normalizeEqPreset(raw: unknown): EqPreset {
  if (typeof raw === 'string' && VALID_EQ_PRESETS.has(raw)) {
    return raw as EqPreset;
  }
  return DEFAULT_PLAYER_PREFERENCES.eqPreset;
}

function normalizeEqBands(raw: unknown): number[] {
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return [...DEFAULT_EQ_BANDS];
    }
  }
  if (!Array.isArray(parsed) || parsed.length !== 5) {
    return [...DEFAULT_EQ_BANDS];
  }
  return parsed.map((v) => {
    const n = typeof v === 'number' && Number.isFinite(v) ? v : 0;
    return Math.max(-12, Math.min(12, Math.round(n * 2) / 2));
  });
}

function normalizeSmartRewindMaxSec(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return DEFAULT_PLAYER_PREFERENCES.smartRewindMaxSec;
  }
  return Math.max(5, Math.min(120, Math.round(raw)));
}

function normalizeCustomSearchLinks(raw: unknown): CustomSearchLink[] {
  let items: unknown = raw;
  if (typeof items === 'string') {
    try {
      items = JSON.parse(items);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(items)) return [];

  const result: CustomSearchLink[] = [];
  const seenIds = new Set<string>();
  for (const entry of items) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const rawId = typeof obj.id === 'string' ? obj.id.trim().slice(0, 64) : '';
    const label = typeof obj.label === 'string' ? obj.label.trim().slice(0, 40) : '';
    const urlTemplate =
      typeof obj.urlTemplate === 'string' ? obj.urlTemplate.trim().slice(0, 500) : '';
    if (!label || !urlTemplate) continue;
    if (!/^https?:\/\//i.test(urlTemplate)) continue;
    if (!/\{(?:title|author|author_first|author_last|series|sequence)\}/.test(urlTemplate)) {
      continue;
    }

    // Validate URL structure with a dummy query substitution
    try {
      const testUrl = new URL(
        urlTemplate.replace(
          /\{(?:title|author|author_first|author_last|series|sequence)\}/g,
          'test'
        )
      );
      if (testUrl.protocol !== 'http:' && testUrl.protocol !== 'https:') continue;
    } catch {
      continue;
    }

    const id = rawId || `custom-${result.length + 1}`;
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    result.push({ id, label, urlTemplate });
    if (result.length >= MAX_CUSTOM_SEARCH_LINKS) break;
  }
  return result;
}

function serializePreferences(row: UserPreference | undefined) {
  if (!row) {
    return {
      useChapterTrack: DEFAULT_PLAYER_PREFERENCES.useChapterTrack,
      showChapterSkipButtons: DEFAULT_PLAYER_PREFERENCES.showChapterSkipButtons,
      rewindSec: DEFAULT_PLAYER_PREFERENCES.rewindSec,
      forwardSec: DEFAULT_PLAYER_PREFERENCES.forwardSec,
      smartRewindEnabled: DEFAULT_PLAYER_PREFERENCES.smartRewindEnabled,
      smartRewindMaxSec: DEFAULT_PLAYER_PREFERENCES.smartRewindMaxSec,
      sleepTimerKind: DEFAULT_PLAYER_PREFERENCES.sleepTimerKind,
      sleepTimerMinutes: DEFAULT_PLAYER_PREFERENCES.sleepTimerMinutes,
      shakeToResetSleepTimer: DEFAULT_PLAYER_PREFERENCES.shakeToResetSleepTimer,
      shakeToResetIntensity: DEFAULT_PLAYER_PREFERENCES.shakeToResetIntensity,
      shakeToResetWindowSec: DEFAULT_PLAYER_PREFERENCES.shakeToResetWindowSec,
      sleepTimerResetToneEnabled: DEFAULT_PLAYER_PREFERENCES.sleepTimerResetToneEnabled,
      sleepTimerResetTonePreset: DEFAULT_PLAYER_PREFERENCES.sleepTimerResetTonePreset,
      sleepTimerResetToneLoudness: DEFAULT_PLAYER_PREFERENCES.sleepTimerResetToneLoudness,
      sleepTimerWarningToneEnabled: DEFAULT_PLAYER_PREFERENCES.sleepTimerWarningToneEnabled,
      sleepTimerWarningLeadSec: DEFAULT_PLAYER_PREFERENCES.sleepTimerWarningLeadSec,
      sleepTimerWarningTonePreset: DEFAULT_PLAYER_PREFERENCES.sleepTimerWarningTonePreset,
      sleepTimerWarningToneLoudness: DEFAULT_PLAYER_PREFERENCES.sleepTimerWarningToneLoudness,
      headsetRewindToneEnabled: DEFAULT_PLAYER_PREFERENCES.headsetRewindToneEnabled,
      headsetRewindTonePreset: DEFAULT_PLAYER_PREFERENCES.headsetRewindTonePreset,
      headsetRewindToneLoudness: DEFAULT_PLAYER_PREFERENCES.headsetRewindToneLoudness,
      pageTransitionMs: DEFAULT_PLAYER_PREFERENCES.pageTransitionMs,
      theme: DEFAULT_PLAYER_PREFERENCES.theme,
      customTheme: DEFAULT_PLAYER_PREFERENCES.customTheme,
      customThemes: [...DEFAULT_CUSTOM_THEMES],
      eqPreset: DEFAULT_PLAYER_PREFERENCES.eqPreset,
      eqBands: [...DEFAULT_EQ_BANDS],
      defaultPlaybackRate: DEFAULT_PLAYER_PREFERENCES.defaultPlaybackRate,
      defaultVolumeBoostDb: DEFAULT_PLAYER_PREFERENCES.defaultVolumeBoostDb,
      autoNormalizeEnabled: DEFAULT_PLAYER_PREFERENCES.autoNormalizeEnabled,
      drcEnabled: DEFAULT_PLAYER_PREFERENCES.drcEnabled,
      customSearchLinks: [...DEFAULT_CUSTOM_SEARCH_LINKS],
      dailyGoalMinutes: DEFAULT_PLAYER_PREFERENCES.dailyGoalMinutes,
      annualBooksGoal: DEFAULT_PLAYER_PREFERENCES.annualBooksGoal,
      updatedAt: null,
    };
  }
  const kind = normalizeSleepTimerKind(row.sleepTimerKind);
  const minutes =
    kind === 'minutes' &&
    typeof row.sleepTimerMinutes === 'number' &&
    Number.isInteger(row.sleepTimerMinutes)
      ? Math.max(1, Math.min(720, row.sleepTimerMinutes))
      : null;
  const normalizedCustomTheme = normalizeCustomTheme(row.customTheme);
  let normalizedCustomThemes = normalizeCustomThemes(row.customThemes);
  if (normalizedCustomThemes.length === 0 && normalizedCustomTheme) {
    normalizedCustomThemes = [
      {
        id: 'default',
        name: 'Custom',
        ...normalizedCustomTheme,
      },
    ];
  }
  const normalizedTheme = normalizeTheme(row.theme);
  return {
    useChapterTrack: row.useChapterTrack,
    showChapterSkipButtons: Boolean(row.showChapterSkipButtons),
    rewindSec: row.rewindSec,
    forwardSec: row.forwardSec,
    smartRewindEnabled: Boolean(row.smartRewindEnabled),
    smartRewindMaxSec: normalizeSmartRewindMaxSec(row.smartRewindMaxSec),
    sleepTimerKind: minutes === null && kind === 'minutes' ? 'off' : kind,
    sleepTimerMinutes: minutes,
    shakeToResetSleepTimer: Boolean(row.shakeToResetSleepTimer),
    shakeToResetIntensity: normalizeShakeIntensity(row.shakeToResetIntensity),
    shakeToResetWindowSec: normalizeShakeWindowSec(row.shakeToResetWindowSec),
    sleepTimerResetToneEnabled:
      row.sleepTimerResetToneEnabled === undefined
        ? DEFAULT_PLAYER_PREFERENCES.sleepTimerResetToneEnabled
        : Boolean(row.sleepTimerResetToneEnabled),
    sleepTimerResetTonePreset: normalizeTonePreset(row.sleepTimerResetTonePreset),
    sleepTimerResetToneLoudness: normalizeOptionalToneLoudness(row.sleepTimerResetToneLoudness),
    sleepTimerWarningToneEnabled: Boolean(row.sleepTimerWarningToneEnabled),
    sleepTimerWarningLeadSec: normalizeWarningLeadSec(row.sleepTimerWarningLeadSec),
    sleepTimerWarningTonePreset: normalizeTonePreset(row.sleepTimerWarningTonePreset),
    sleepTimerWarningToneLoudness: normalizeOptionalToneLoudness(row.sleepTimerWarningToneLoudness),
    headsetRewindToneEnabled: Boolean(row.headsetRewindToneEnabled),
    headsetRewindTonePreset: normalizeSingleTonePreset(row.headsetRewindTonePreset),
    headsetRewindToneLoudness: normalizeOptionalToneLoudness(row.headsetRewindToneLoudness),
    pageTransitionMs: normalizePageTransitionMs(row.pageTransitionMs),
    theme: normalizedTheme,
    customTheme: normalizedCustomTheme,
    customThemes: normalizedCustomThemes,
    eqPreset: normalizeEqPreset(row.eqPreset),
    eqBands: normalizeEqBands(row.eqBands),
    defaultPlaybackRate:
      typeof row.defaultPlaybackRate === 'number' && Number.isFinite(row.defaultPlaybackRate)
        ? Math.max(0.5, Math.min(3, Math.round(row.defaultPlaybackRate * 40) / 40))
        : DEFAULT_PLAYER_PREFERENCES.defaultPlaybackRate,
    defaultVolumeBoostDb:
      typeof row.defaultVolumeBoostDb === 'number' && Number.isFinite(row.defaultVolumeBoostDb)
        ? Math.max(0, Math.min(12, Math.round(row.defaultVolumeBoostDb)))
        : DEFAULT_PLAYER_PREFERENCES.defaultVolumeBoostDb,
    autoNormalizeEnabled:
      row.autoNormalizeEnabled === undefined
        ? DEFAULT_PLAYER_PREFERENCES.autoNormalizeEnabled
        : Boolean(row.autoNormalizeEnabled),
    drcEnabled:
      row.drcEnabled === undefined
        ? DEFAULT_PLAYER_PREFERENCES.drcEnabled
        : Boolean(row.drcEnabled),
    customSearchLinks: normalizeCustomSearchLinks(row.customSearchLinks),
    dailyGoalMinutes:
      typeof row.dailyGoalMinutes === 'number' && Number.isFinite(row.dailyGoalMinutes)
        ? Math.max(0, Math.min(600, Math.round(row.dailyGoalMinutes)))
        : DEFAULT_PLAYER_PREFERENCES.dailyGoalMinutes,
    annualBooksGoal:
      typeof row.annualBooksGoal === 'number' && Number.isFinite(row.annualBooksGoal)
        ? Math.max(0, Math.min(500, Math.round(row.annualBooksGoal)))
        : DEFAULT_PLAYER_PREFERENCES.annualBooksGoal,
    updatedAt: row.updatedAt,
  };
}

const UpdatePreferencesBodySchema = z
  .object({
    useChapterTrack: z.boolean().optional(),
    showChapterSkipButtons: z.boolean().optional(),
    rewindSec: z.number().int().min(1).max(300).optional(),
    forwardSec: z.number().int().min(1).max(300).optional(),
    smartRewindEnabled: z.boolean().optional(),
    smartRewindMaxSec: z.number().int().min(5).max(120).optional(),
    sleepTimerKind: SleepTimerKindSchema.optional(),
    sleepTimerMinutes: z.number().int().min(1).max(720).nullable().optional(),
    shakeToResetSleepTimer: z.boolean().optional(),
    shakeToResetIntensity: ShakeIntensityInputSchema.optional(),
    shakeToResetWindowSec: ShakeResetWindowSecSchema.optional(),
    sleepTimerResetToneEnabled: z.boolean().optional(),
    sleepTimerResetTonePreset: TonePresetSchema.optional(),
    sleepTimerResetToneLoudness: z.number().int().min(0).max(100).nullable().optional(),
    sleepTimerWarningToneEnabled: z.boolean().optional(),
    sleepTimerWarningLeadSec: z.number().int().min(5).max(3600).optional(),
    sleepTimerWarningTonePreset: TonePresetSchema.optional(),
    sleepTimerWarningToneLoudness: z.number().int().min(0).max(100).nullable().optional(),
    headsetRewindToneEnabled: z.boolean().optional(),
    headsetRewindTonePreset: SingleTonePresetSchema.optional(),
    headsetRewindToneLoudness: z.number().int().min(0).max(100).nullable().optional(),
    pageTransitionMs: z.number().int().min(0).max(2000).optional(),
    theme: VisualThemeSchema.optional(),
    customTheme: CustomVisualThemeSchema.nullable().optional(),
    customThemes: z.array(SavedCustomVisualThemeSchema).max(MAX_CUSTOM_THEMES).optional(),
    eqPreset: EqPresetSchema.optional(),
    eqBands: EqBandsSchema.optional(),
    defaultPlaybackRate: z.number().min(0.5).max(3).optional(),
    defaultVolumeBoostDb: z.number().int().min(0).max(12).optional(),
    autoNormalizeEnabled: z.boolean().optional(),
    drcEnabled: z.boolean().optional(),
    customSearchLinks: z.array(CustomSearchLinkSchema).max(MAX_CUSTOM_SEARCH_LINKS).optional(),
    dailyGoalMinutes: z.number().int().min(0).max(600).optional(),
    annualBooksGoal: z.number().int().min(0).max(500).optional(),
  })
  .openapi('UpdatePlayerPreferencesRequest');

const getPreferencesRoute = createRoute({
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

const patchPreferencesRoute = createRoute({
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
    const nextSleepTimerKind =
      body.sleepTimerKind ??
      (existing
        ? normalizeSleepTimerKind(existing.sleepTimerKind)
        : DEFAULT_PLAYER_PREFERENCES.sleepTimerKind);
    let nextSleepTimerMinutes: number | null = null;
    if (nextSleepTimerKind === 'minutes') {
      nextSleepTimerMinutes =
        body.sleepTimerMinutes !== undefined
          ? body.sleepTimerMinutes
          : (existing?.sleepTimerMinutes ?? null);
      if (nextSleepTimerMinutes === null) {
        return c.json(
          { error: 'sleepTimerMinutes is required when sleepTimerKind is "minutes"' },
          400
        );
      }
    }

    const nextRow: UserPreference = {
      userId: auth.userId,
      useChapterTrack:
        body.useChapterTrack ??
        existing?.useChapterTrack ??
        DEFAULT_PLAYER_PREFERENCES.useChapterTrack,
      showChapterSkipButtons:
        body.showChapterSkipButtons ??
        existing?.showChapterSkipButtons ??
        DEFAULT_PLAYER_PREFERENCES.showChapterSkipButtons,
      rewindSec: body.rewindSec ?? existing?.rewindSec ?? DEFAULT_PLAYER_PREFERENCES.rewindSec,
      forwardSec: body.forwardSec ?? existing?.forwardSec ?? DEFAULT_PLAYER_PREFERENCES.forwardSec,
      smartRewindEnabled:
        body.smartRewindEnabled ??
        existing?.smartRewindEnabled ??
        DEFAULT_PLAYER_PREFERENCES.smartRewindEnabled,
      smartRewindMaxSec:
        body.smartRewindMaxSec ??
        (existing
          ? normalizeSmartRewindMaxSec(existing.smartRewindMaxSec)
          : DEFAULT_PLAYER_PREFERENCES.smartRewindMaxSec),
      sleepTimerKind: nextSleepTimerKind,
      sleepTimerMinutes: nextSleepTimerMinutes,
      shakeToResetSleepTimer:
        body.shakeToResetSleepTimer ??
        existing?.shakeToResetSleepTimer ??
        DEFAULT_PLAYER_PREFERENCES.shakeToResetSleepTimer,
      shakeToResetIntensity: String(
        body.shakeToResetIntensity !== undefined
          ? normalizeShakeIntensity(body.shakeToResetIntensity)
          : existing
            ? normalizeShakeIntensity(existing.shakeToResetIntensity)
            : DEFAULT_PLAYER_PREFERENCES.shakeToResetIntensity
      ),
      shakeToResetWindowSec:
        body.shakeToResetWindowSec ??
        (existing
          ? normalizeShakeWindowSec(existing.shakeToResetWindowSec)
          : DEFAULT_PLAYER_PREFERENCES.shakeToResetWindowSec),
      sleepTimerResetToneEnabled:
        body.sleepTimerResetToneEnabled ??
        existing?.sleepTimerResetToneEnabled ??
        DEFAULT_PLAYER_PREFERENCES.sleepTimerResetToneEnabled,
      sleepTimerResetTonePreset:
        body.sleepTimerResetTonePreset ??
        (existing
          ? normalizeTonePreset(existing.sleepTimerResetTonePreset)
          : DEFAULT_PLAYER_PREFERENCES.sleepTimerResetTonePreset),
      sleepTimerResetToneLoudness:
        body.sleepTimerResetToneLoudness !== undefined
          ? normalizeOptionalToneLoudness(body.sleepTimerResetToneLoudness)
          : existing
            ? normalizeOptionalToneLoudness(existing.sleepTimerResetToneLoudness)
            : null,
      sleepTimerWarningToneEnabled:
        body.sleepTimerWarningToneEnabled ??
        existing?.sleepTimerWarningToneEnabled ??
        DEFAULT_PLAYER_PREFERENCES.sleepTimerWarningToneEnabled,
      sleepTimerWarningLeadSec:
        body.sleepTimerWarningLeadSec ??
        (existing
          ? normalizeWarningLeadSec(existing.sleepTimerWarningLeadSec)
          : DEFAULT_PLAYER_PREFERENCES.sleepTimerWarningLeadSec),
      sleepTimerWarningTonePreset:
        body.sleepTimerWarningTonePreset ??
        (existing
          ? normalizeTonePreset(existing.sleepTimerWarningTonePreset)
          : DEFAULT_PLAYER_PREFERENCES.sleepTimerWarningTonePreset),
      sleepTimerWarningToneLoudness:
        body.sleepTimerWarningToneLoudness !== undefined
          ? normalizeOptionalToneLoudness(body.sleepTimerWarningToneLoudness)
          : existing
            ? normalizeOptionalToneLoudness(existing.sleepTimerWarningToneLoudness)
            : null,
      headsetRewindToneEnabled:
        body.headsetRewindToneEnabled ??
        existing?.headsetRewindToneEnabled ??
        DEFAULT_PLAYER_PREFERENCES.headsetRewindToneEnabled,
      headsetRewindTonePreset:
        body.headsetRewindTonePreset ??
        (existing
          ? normalizeSingleTonePreset(existing.headsetRewindTonePreset)
          : DEFAULT_PLAYER_PREFERENCES.headsetRewindTonePreset),
      headsetRewindToneLoudness:
        body.headsetRewindToneLoudness !== undefined
          ? normalizeOptionalToneLoudness(body.headsetRewindToneLoudness)
          : existing
            ? normalizeOptionalToneLoudness(existing.headsetRewindToneLoudness)
            : null,
      pageTransitionMs:
        body.pageTransitionMs ??
        (existing
          ? normalizePageTransitionMs(existing.pageTransitionMs)
          : DEFAULT_PLAYER_PREFERENCES.pageTransitionMs),
      ...(() => {
        const nextTheme =
          body.theme ??
          (existing ? normalizeTheme(existing.theme) : DEFAULT_PLAYER_PREFERENCES.theme);
        const existingCustomTheme = existing ? normalizeCustomTheme(existing.customTheme) : null;
        let nextCustomThemes =
          body.customThemes !== undefined
            ? normalizeCustomThemes(body.customThemes)
            : existing
              ? normalizeCustomThemes(existing.customThemes)
              : [];
        if (
          body.customThemes === undefined &&
          nextCustomThemes.length === 0 &&
          existingCustomTheme
        ) {
          nextCustomThemes = [{ id: 'default', name: 'Custom', ...existingCustomTheme }];
        }
        let nextCustom =
          body.customTheme !== undefined
            ? normalizeCustomTheme(body.customTheme)
            : existingCustomTheme;
        if (nextTheme.startsWith('custom:')) {
          const activeId = nextTheme.slice('custom:'.length);
          const matched = nextCustomThemes.find((t) => t.id === activeId);
          if (matched) {
            nextCustom = extractPalette(matched);
          }
        } else if (
          nextTheme === 'custom' &&
          nextCustomThemes.length > 0 &&
          body.customTheme === undefined
        ) {
          nextCustom = extractPalette(nextCustomThemes[0]!);
        }
        return {
          theme: nextTheme,
          customTheme: nextCustom ? JSON.stringify(nextCustom) : null,
          customThemes: JSON.stringify(nextCustomThemes),
        };
      })(),
      eqPreset:
        body.eqPreset ??
        (existing ? normalizeEqPreset(existing.eqPreset) : DEFAULT_PLAYER_PREFERENCES.eqPreset),
      eqBands: JSON.stringify(
        body.eqBands !== undefined
          ? normalizeEqBands(body.eqBands)
          : existing
            ? normalizeEqBands(existing.eqBands)
            : DEFAULT_EQ_BANDS
      ),
      defaultPlaybackRate:
        body.defaultPlaybackRate !== undefined
          ? Math.max(0.5, Math.min(3, Math.round(body.defaultPlaybackRate * 40) / 40))
          : existing &&
              typeof existing.defaultPlaybackRate === 'number' &&
              Number.isFinite(existing.defaultPlaybackRate)
            ? Math.max(0.5, Math.min(3, Math.round(existing.defaultPlaybackRate * 40) / 40))
            : DEFAULT_PLAYER_PREFERENCES.defaultPlaybackRate,
      defaultVolumeBoostDb:
        body.defaultVolumeBoostDb !== undefined
          ? Math.max(0, Math.min(12, Math.round(body.defaultVolumeBoostDb)))
          : existing &&
              typeof existing.defaultVolumeBoostDb === 'number' &&
              Number.isFinite(existing.defaultVolumeBoostDb)
            ? Math.max(0, Math.min(12, Math.round(existing.defaultVolumeBoostDb)))
            : DEFAULT_PLAYER_PREFERENCES.defaultVolumeBoostDb,
      autoNormalizeEnabled:
        body.autoNormalizeEnabled ??
        (existing
          ? Boolean(existing.autoNormalizeEnabled)
          : DEFAULT_PLAYER_PREFERENCES.autoNormalizeEnabled),
      drcEnabled:
        body.drcEnabled ??
        (existing ? Boolean(existing.drcEnabled) : DEFAULT_PLAYER_PREFERENCES.drcEnabled),
      customSearchLinks: JSON.stringify(
        body.customSearchLinks !== undefined
          ? normalizeCustomSearchLinks(body.customSearchLinks)
          : existing
            ? normalizeCustomSearchLinks(existing.customSearchLinks)
            : DEFAULT_CUSTOM_SEARCH_LINKS
      ),
      dailyGoalMinutes:
        body.dailyGoalMinutes !== undefined
          ? Math.max(0, Math.min(600, Math.round(body.dailyGoalMinutes)))
          : existing &&
              typeof existing.dailyGoalMinutes === 'number' &&
              Number.isFinite(existing.dailyGoalMinutes)
            ? Math.max(0, Math.min(600, Math.round(existing.dailyGoalMinutes)))
            : DEFAULT_PLAYER_PREFERENCES.dailyGoalMinutes,
      annualBooksGoal:
        body.annualBooksGoal !== undefined
          ? Math.max(0, Math.min(500, Math.round(body.annualBooksGoal)))
          : existing &&
              typeof existing.annualBooksGoal === 'number' &&
              Number.isFinite(existing.annualBooksGoal)
            ? Math.max(0, Math.min(500, Math.round(existing.annualBooksGoal)))
            : DEFAULT_PLAYER_PREFERENCES.annualBooksGoal,
      updatedAt: nowIso,
    };

    if (existing) {
      deps.db
        .update(userPreferences)
        .set({
          useChapterTrack: nextRow.useChapterTrack,
          showChapterSkipButtons: nextRow.showChapterSkipButtons,
          rewindSec: nextRow.rewindSec,
          forwardSec: nextRow.forwardSec,
          smartRewindEnabled: nextRow.smartRewindEnabled,
          smartRewindMaxSec: nextRow.smartRewindMaxSec,
          sleepTimerKind: nextRow.sleepTimerKind,
          sleepTimerMinutes: nextRow.sleepTimerMinutes,
          shakeToResetSleepTimer: nextRow.shakeToResetSleepTimer,
          shakeToResetIntensity: nextRow.shakeToResetIntensity,
          shakeToResetWindowSec: nextRow.shakeToResetWindowSec,
          sleepTimerResetToneEnabled: nextRow.sleepTimerResetToneEnabled,
          sleepTimerResetTonePreset: nextRow.sleepTimerResetTonePreset,
          sleepTimerResetToneLoudness: nextRow.sleepTimerResetToneLoudness,
          sleepTimerWarningToneEnabled: nextRow.sleepTimerWarningToneEnabled,
          sleepTimerWarningLeadSec: nextRow.sleepTimerWarningLeadSec,
          sleepTimerWarningTonePreset: nextRow.sleepTimerWarningTonePreset,
          sleepTimerWarningToneLoudness: nextRow.sleepTimerWarningToneLoudness,
          headsetRewindToneEnabled: nextRow.headsetRewindToneEnabled,
          headsetRewindTonePreset: nextRow.headsetRewindTonePreset,
          headsetRewindToneLoudness: nextRow.headsetRewindToneLoudness,
          pageTransitionMs: nextRow.pageTransitionMs,
          theme: nextRow.theme,
          customTheme: nextRow.customTheme,
          customThemes: nextRow.customThemes,
          eqPreset: nextRow.eqPreset,
          eqBands: nextRow.eqBands,
          defaultPlaybackRate: nextRow.defaultPlaybackRate,
          defaultVolumeBoostDb: nextRow.defaultVolumeBoostDb,
          autoNormalizeEnabled: nextRow.autoNormalizeEnabled,
          drcEnabled: nextRow.drcEnabled,
          customSearchLinks: nextRow.customSearchLinks,
          dailyGoalMinutes: nextRow.dailyGoalMinutes,
          annualBooksGoal: nextRow.annualBooksGoal,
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
