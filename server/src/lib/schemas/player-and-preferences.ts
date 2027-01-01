import { z } from '@hono/zod-openapi';
import { nullableRef } from './helpers';

export const ProgressSchema = z
  .object({
    bookId: z.string().uuid(),
    trackId: z.string().uuid().nullable(),
    positionSec: z.number().nonnegative(),
    overallPositionSec: z.number().nonnegative().optional(),
    isFinished: z.boolean(),
    finishedAt: z.string().datetime().nullable(),
    playbackRate: z.number().min(0.5).max(3).nullable().optional(),
    volumeBoostDb: z.number().int().min(0).max(12).nullable().optional(),
    autoNormalizeEnabled: z.boolean().nullable().optional(),
    drcEnabled: z.boolean().nullable().optional(),
    eqPreset: z
      .enum(['off', 'vocal_clarity', 'reduce_bass', 'treble_boost', 'warm', 'custom'])
      .nullable()
      .optional(),
    eqBands: z.array(z.number().min(-12).max(12)).length(5).nullable().optional(),
    clientUpdatedAt: z.string().datetime(),
    serverUpdatedAt: z.string().datetime(),
  })
  .openapi('Progress');

export const PlaybackPositionHistoryReasonSchema = z.enum([
  'seek',
  'chapter',
  'skip',
  'pause',
  'pause_noisy',
  'pause_audio_focus',
  'pause_media_button',
  'pause_sleep_timer',
  'pause_remote',
  'pause_keyboard',
  'resume',
  'resume_media_button',
  'resume_audio_focus',
  'resume_remote',
  'resume_keyboard',
  'sleep_timer_shake_reset',
  'sleep_timer_warning',
  'history_jump',
  'remote_sync',
]);

export const PlaybackPositionHistoryEntrySchema = z
  .object({
    id: z.string().uuid(),
    bookId: z.string().uuid(),
    trackId: z.string().uuid().nullable(),
    positionSec: z.number().nonnegative(),
    chapterTitle: z.string().nullable(),
    reason: PlaybackPositionHistoryReasonSchema,
    createdAt: z.string().datetime(),
  })
  .openapi('PlaybackPositionHistoryEntry');

export const TrackSchema = z
  .object({
    id: z.string().uuid(),
    bookId: z.string().uuid(),
    filename: z.string(),
    relativePath: z.string(),
    fullPath: z.string(),
    title: z.string().nullable(),
    trackIndex: z.number().int().nonnegative(),
    discNumber: z.number().int().nullable(),
    trackNumber: z.number().int().nullable(),
    durationSec: z.number().nonnegative(),
    sizeBytes: z.number().int().nonnegative(),
    mimeType: z.string(),
    codec: z.string().nullable(),
    bitrate: z.number().int().nullable(),
    sampleRate: z.number().int().nullable(),
    channels: z.number().int().nullable(),
    fingerprint: z.string(),
    streamUrl: z.string(),
    downloadUrl: z.string(),
  })
  .openapi('Track');

export const DownloadCheckRequestSchema = z
  .object({
    bookIds: z.array(z.string().uuid()).max(200),
  })
  .openapi('DownloadCheckRequest');

export const DownloadCheckTrackSchema = z
  .object({
    id: z.string().uuid(),
    fingerprint: z.string(),
    sizeBytes: z.number().int().nonnegative(),
    durationSec: z.number().nonnegative(),
  })
  .openapi('DownloadCheckTrack');

export const DownloadCheckEbookSchema = z
  .object({
    id: z.string(),
    sha256: z.string(),
    filename: z.string(),
    sizeBytes: z.number().int().nonnegative(),
  })
  .openapi('DownloadCheckEbook');

export const DownloadCheckItemSchema = z
  .object({
    status: z.enum(['ok', 'missing']),
    updatedAt: z.string().datetime().nullable(),
    coverUrl: z.string().nullable(),
    title: z.string().nullable(),
    author: z.string().nullable(),
    durationSec: z.number().nonnegative(),
    tracks: z.array(DownloadCheckTrackSchema),
    ebooks: z.array(DownloadCheckEbookSchema).optional(),
  })
  .openapi('DownloadCheckItem');

export const DownloadCheckResponseSchema = z
  .object({
    items: z.record(z.string().uuid(), DownloadCheckItemSchema),
  })
  .openapi('DownloadCheckResponse');

export const LibraryFileTypeSchema = z
  .enum(['audio', 'image', 'metadata', 'document', 'unknown'])
  .openapi('LibraryFileType');

export const LibraryFileSchema = z
  .object({
    filename: z.string(),
    relativePath: z.string(),
    fullPath: z.string().optional(),
    sizeBytes: z.number().int().nonnegative(),
    fileType: LibraryFileTypeSchema,
    downloadUrl: z.string(),
  })
  .openapi('LibraryFile');

export const LibraryDirectoryEntrySchema = z
  .object({
    name: z.string(),
    relativePath: z.string(),
    fullPath: z.string(),
    kind: z.enum(['directory', 'file']),
    sizeBytes: z.number().int().nonnegative().nullable(),
    fileType: nullableRef(LibraryFileTypeSchema),
  })
  .openapi('LibraryDirectoryEntry');

export const LibraryParentDirectorySchema = z
  .object({
    name: z.string(),
    relativePath: z.string(),
    fullPath: z.string(),
    entries: z.array(LibraryDirectoryEntrySchema),
  })
  .openapi('LibraryParentDirectory');

export const ChapterSchema = z
  .object({
    id: z.string().uuid(),
    bookId: z.string().uuid(),
    trackId: z.string().uuid(),
    chapterIndex: z.number().int().nonnegative(),
    title: z.string(),
    startSec: z.number().nonnegative(),
    endSec: z.number().nonnegative(),
  })
  .openapi('Chapter');

export const BookmarkSchema = z
  .object({
    id: z.string().uuid(),
    bookId: z.string().uuid(),
    trackId: z.string().uuid().nullable(),
    positionSec: z.number().nonnegative(),
    timeSec: z.number().nonnegative(),
    title: z.string(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .openapi('Bookmark');

export const ShakeIntensitySchema = z.number().int().min(0).max(100);
export const TonePresetSchema = z.enum([
  'soft_chime',
  'warm_bell',
  'gentle_pulse',
  'crystal_harp',
  'wood_marimba',
  'music_box',
  'deep_gong',
  'soft_triple',
]);
export const SingleTonePresetSchema = z.enum([
  'soft_ping',
  'warm_bell',
  'wood_tap',
  'crisp_blip',
  'gentle_pulse',
  'crystal_tick',
  'music_box',
  'deep_bowl',
]);
export const ShakeResetWindowSecSchema = z
  .number()
  .int()
  .refine((v) => v === 0 || (v >= 5 && v <= 3600), {
    message: 'Must be 0 (anytime) or between 5 and 3600 seconds',
  });

export const BuiltinVisualThemeSchema = z.enum([
  'oled-black',
  'warm-stone',
  'graphite',
  'gunmetal',
  'ash-amber',
  'midnight-blue',
  'deep-forest',
  'nordic-frost',
  'velvet-plum',
  'crimson-study',
  'sunset-copper',
  'slate-dusk',
  'warm-taupe',
  'overcast',
  'sandstone',
  'warm-paper',
  'clean-light',
  'sage-mist',
  'rose-quartz',
  'lavender-cloud',
  'coastal-breeze',
  'solarized-cream',
  'nordic-snow',
  'dracula',
  'tokyo-night',
  'catppuccin-mocha',
  'gruvbox-dark',
  'one-dark',
  'monokai-pro',
  'solarized-dark',
  'github-dark',
  'rose-pine',
  'kanagawa',
  'vscode-dark',
  'phosphor-terminal',
  'catppuccin-latte',
  'gruvbox-light',
  'github-light',
  'rose-pine-dawn',
  'synthwave-84',
  'cyberpunk',
  'pipboy-amber',
  'matrix',
  'gameboy-dmg',
  'vaporwave',
  'espresso',
  'kyoto-dusk',
  'ocean-abyss',
  'autumn-library',
  'matcha',
  'desert-mirage',
  'nord',
  'everforest-dark',
  'ayu-mirage',
  'catppuccin-macchiato',
  'everforest-light',
  'flexoki-light',
  'walkman-sport',
  'hifi-vinyl',
  'teenage-op1',
  'eink-paper',
  'blueprint',
  'risograph',
  'chalkboard',
  'manuscript',
  'lcars',
  'nostromo',
  'arrakis',
  'ghibli-meadow',
  'oled-pitch',
  'high-contrast-dark',
  'high-contrast-light',
  'cupertino-light',
  'cupertino-dark',
  'space-black',
  'mac-aqua',
  'ipod-classic',
  'mac-classic',
  'paperback',
  'art-deco',
  'bauhaus',
  'braun',
  'thinkpad',
  'analog-synth',
  'nothing-glyph',
  'night-vision',
  'fireside',
  'aurora',
  'rainy-cafe',
  'win95',
  'commodore',
  'teletext',
  'flexoki-dark',
  'tokyo-night-day',
  'fog',
  'concrete',
  'pewter',
  'basalt',
  'oat-milk',
  'caramel-latte',
  'kraft-paper',
  'mocha-suede',
  'sepia',
  'mushroom',
  'chai-cream',
  'biscuit',
  'adobe-clay',
  'safari-khaki',
  'raw-linen',
  'toffee',
  'almond-milk',
  'starlight',
  'natural-titanium',
  'desert-titanium',
  'space-gray',
  'midnight-aluminum',
  'bondi-blue',
  'custom',
]);

export const VisualThemeSchema = z.union([
  BuiltinVisualThemeSchema,
  z.string().regex(/^custom:[a-zA-Z0-9_-]{1,64}$/, 'Expected built-in theme ID or custom:<id>'),
]);

const HexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Expected #RRGGBB hex color');

export const BorderStylePresetSchema = z
  .enum(['default', 'subtle', 'minimal', 'none'])
  .openapi('BorderStylePreset');

export const ComponentBorderPresetSchema = z
  .enum(['none', 'subtle', 'default'])
  .openapi('ComponentBorderPreset');

export const BorderComponentOverridesSchema = z
  .object({
    cards: ComponentBorderPresetSchema.optional(),
    panels: ComponentBorderPresetSchema.optional(),
    inputs: ComponentBorderPresetSchema.optional(),
    modals: ComponentBorderPresetSchema.optional(),
    popovers: ComponentBorderPresetSchema.optional(),
    headers: ComponentBorderPresetSchema.optional(),
    sidebar: ComponentBorderPresetSchema.optional(),
  })
  .openapi('BorderComponentOverrides');

export const ShadowStylePresetSchema = z
  .enum(['none', 'subtle', 'default', 'dramatic'])
  .openapi('ShadowStylePreset');

export const RadiusStylePresetSchema = z
  .enum(['sharp', 'default', 'rounded'])
  .openapi('RadiusStylePreset');

export const ShadowTintSchema = z
  .union([z.literal('default'), z.literal('accent'), HexColorSchema])
  .openapi('ShadowTint');

export const SurfaceEffectPresetSchema = z
  .enum([
    'auto',
    'none',
    'scanlines',
    'paper-grain',
    'neon-glow',
    'dot-matrix',
    'blueprint-grid',
    'film-grain',
  ])
  .openapi('SurfaceEffectPreset');

export const ChameleonModeSchema = z.enum(['off', 'accent', 'full']).openapi('ChameleonMode');

export const ChromeStylePresetSchema = z.enum(['glass', 'classic']).openapi('ChromeStylePreset');
export const FloatingMobileChromeShapeSchema = z
  .enum(['pill', 'squircle'])
  .openapi('FloatingMobileChromeShape');

export const SectionChromeStyleSchema = z.enum(['glass', 'classic']);
export const SectionChromeStyleInputSchema = z.enum(['glass', 'classic', 'solid']);
export const HeaderBackdropModeSchema = z.enum(['translucent', 'solid', 'hidden']);
export const BarBackdropModeSchema = z.enum(['translucent', 'solid']);

export const ComponentShadowOverrideSchema = z
  .object({
    shadows: ShadowStylePresetSchema.optional(),
    shadowStrength: z.number().int().min(0).max(200).optional(),
    shadowTint: ShadowTintSchema.optional(),
  })
  .openapi('ComponentShadowOverride');

export const ShadowComponentOverridesSchema = z
  .object({
    cards: ComponentShadowOverrideSchema.optional(),
    covers: ComponentShadowOverrideSchema.optional(),
    modals: ComponentShadowOverrideSchema.optional(),
    popovers: ComponentShadowOverrideSchema.optional(),
    sheets: ComponentShadowOverrideSchema.optional(),
    toolbars: ComponentShadowOverrideSchema.optional(),
  })
  .openapi('ShadowComponentOverrides');

export const ThemeStyleSchema = z
  .object({
    borders: BorderStylePresetSchema,
    borderStrength: z.number().int().min(0).max(150),
    borderOverrides: BorderComponentOverridesSchema,
    shadows: ShadowStylePresetSchema,
    shadowStrength: z.number().int().min(0).max(200),
    shadowTint: ShadowTintSchema,
    shadowOverrides: ShadowComponentOverridesSchema,
    radius: RadiusStylePresetSchema,
    ambientGlow: z.number().int().min(0).max(150),
    pageAmbientBackdrop: z.boolean().optional(),
    pageAmbientIntensity: z.number().int().min(0).max(200).optional(),
    pageAmbientSize: z.number().int().min(50).max(180).optional(),
    pageAmbientPosition: z.number().int().min(-100).max(100).optional(),
    chromeStyle: ChromeStylePresetSchema.optional(),
    headerChromeStyle: SectionChromeStyleSchema.optional(),
    playerChromeStyle: SectionChromeStyleSchema.optional(),
    bottomChromeStyle: SectionChromeStyleSchema.optional(),
    classicTopHeaderBackdrop: HeaderBackdropModeSchema.optional(),
    classicTopHeaderBorder: z.boolean().optional(),
    classicStickyHeaderBackdrop: HeaderBackdropModeSchema.optional(),
    classicStickyHeaderBorder: z.boolean().optional(),
    classicStickyHeaderShadow: z.boolean().optional(),
    classicPlayerBackdrop: BarBackdropModeSchema.optional(),
    playerShadow: z.boolean().optional(),
    classicBottomBackdrop: HeaderBackdropModeSchema.optional(),
    navMenuBorder: z.boolean().optional(),
    headerGlassOpacity: z.number().int().min(0).max(100).optional(),
    headerGlassBlur: z.number().int().min(0).max(56).optional(),
    headerGlassBorder: z.number().int().min(0).max(100).optional(),
    headerGlassSheen: z.number().int().min(0).max(150).optional(),
    headerGlassSaturation: z.number().int().min(40).max(240).optional(),
    headerGlassFrost: z.number().int().min(0).max(100).optional(),
    headerGlassNoise: z.number().int().min(0).max(100).optional(),
    headerGlassBrightness: z.number().int().min(70).max(130).optional(),
    headerGlassContrast: z.number().int().min(60).max(120).optional(),
    headerGlassPill: z.boolean().optional(),
    bottomGlassOpacity: z.number().int().min(0).max(100).optional(),
    bottomGlassBlur: z.number().int().min(0).max(56).optional(),
    bottomGlassBorder: z.number().int().min(0).max(100).optional(),
    bottomGlassSheen: z.number().int().min(0).max(150).optional(),
    bottomGlassSaturation: z.number().int().min(40).max(240).optional(),
    bottomGlassFrost: z.number().int().min(0).max(100).optional(),
    bottomGlassNoise: z.number().int().min(0).max(100).optional(),
    bottomGlassBrightness: z.number().int().min(70).max(130).optional(),
    bottomGlassContrast: z.number().int().min(60).max(120).optional(),
    playerGlassOpacity: z.number().int().min(0).max(100).optional(),
    playerGlassBlur: z.number().int().min(0).max(56).optional(),
    playerGlassBorder: z.number().int().min(0).max(100).optional(),
    playerGlassSheen: z.number().int().min(0).max(150).optional(),
    playerGlassSaturation: z.number().int().min(40).max(240).optional(),
    playerGlassFrost: z.number().int().min(0).max(100).optional(),
    playerGlassNoise: z.number().int().min(0).max(100).optional(),
    playerGlassBrightness: z.number().int().min(70).max(130).optional(),
    playerGlassContrast: z.number().int().min(60).max(120).optional(),
    floatingMobileChrome: z.boolean().optional(),
    floatingMobileChromeShape: FloatingMobileChromeShapeSchema.optional(),
    floatingMobileChromeCompact: z.boolean().optional(),
    surfaceEffect: SurfaceEffectPresetSchema.optional(),
    surfaceEffectStrength: z.number().int().min(0).max(150).optional(),
    chameleonMode: ChameleonModeSchema.optional(),
    circadianEnabled: z.boolean().optional(),
    circadianDayTheme: VisualThemeSchema.optional(),
    circadianNightTheme: VisualThemeSchema.optional(),
    circadianDayStartHour: z.number().int().min(0).max(23).optional(),
    circadianNightStartHour: z.number().int().min(0).max(23).optional(),
  })
  .openapi('ThemeStyle');

export const ThemeStyleOverrideSchema = ThemeStyleSchema.partial().openapi('ThemeStyleOverride');

export const ThemeStylePatchSchema = ThemeStyleSchema.partial().extend({
  borderOverrides: nullableRef(BorderComponentOverridesSchema).optional(),
  shadowOverrides: nullableRef(ShadowComponentOverridesSchema).optional(),
  headerChromeStyle: SectionChromeStyleInputSchema.optional(),
  playerChromeStyle: SectionChromeStyleInputSchema.optional(),
  bottomChromeStyle: SectionChromeStyleInputSchema.optional(),
});

export const CustomVisualThemeSchema = z
  .object({
    mode: z.enum(['dark', 'light']),
    bg: HexColorSchema,
    surface: HexColorSchema,
    border: HexColorSchema,
    text: HexColorSchema,
    muted: HexColorSchema,
    accent: HexColorSchema,
    accentSecondary: HexColorSchema.optional(),
    style: ThemeStyleOverrideSchema.optional(),
  })
  .openapi('CustomVisualTheme');

export const SavedCustomVisualThemeSchema = CustomVisualThemeSchema.extend({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/, 'Expected alphanumeric/dash/underscore id'),
  name: z.string().trim().min(1).max(40),
}).openapi('SavedCustomVisualTheme');

export const CustomVisualThemeInputSchema = CustomVisualThemeSchema.extend({
  style: ThemeStylePatchSchema.optional(),
});

export const SavedCustomVisualThemeInputSchema = CustomVisualThemeInputSchema.extend({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/, 'Expected alphanumeric/dash/underscore id'),
  name: z.string().trim().min(1).max(40),
});

export const EqPresetSchema = z.enum([
  'off',
  'vocal_clarity',
  'reduce_bass',
  'treble_boost',
  'warm',
  'custom',
]);

export const EqBandsSchema = z.array(z.number().min(-12).max(12)).length(5);

export const CustomSearchLinkSchema = z
  .object({
    id: z.string().min(1).max(64),
    label: z.string().min(1).max(40),
    urlTemplate: z.string().min(1).max(500),
  })
  .openapi('CustomSearchLink');

export const SearchLinkLayoutItemSchema = z
  .object({
    id: z.string().min(1).max(80),
    enabled: z.boolean(),
  })
  .openapi('SearchLinkLayoutItem');

export const HomeSectionItemSchema = z
  .object({
    id: z.string().min(1).max(120),
    visible: z.boolean(),
    allLibraries: z.boolean().optional(),
  })
  .openapi('HomeSectionItem');

export const ReaderSettingsSchema = z
  .object({
    fontFamily: z.enum(['serif', 'sans', 'mono', 'publisher']).default('serif'),
    fontSize: z.number().int().min(70).max(200).default(100),
    lineHeight: z.number().min(1.2).max(2.2).default(1.6),
    marginSize: z.enum(['narrow', 'medium', 'wide']).default('medium'),
    flow: z.enum(['paginated', 'scrolled']).default('paginated'),
    themeMode: z.enum(['app', 'sepia', 'light', 'dark']).default('app'),
    autoSync: z.enum(['off', 'forward', 'bidirectional']).default('off'),
  })
  .openapi('ReaderSettings');

export type ReaderSettings = z.infer<typeof ReaderSettingsSchema>;

export const PlayerPreferencesSchema = z
  .object({
    useChapterTrack: z.boolean(),
    showChapterSkipButtons: z.boolean(),
    rewindSec: z.number().int().min(1).max(300),
    forwardSec: z.number().int().min(1).max(300),
    longRewindSec: z.number().int().min(1).max(3600),
    longForwardSec: z.number().int().min(1).max(3600),
    smartRewindEnabled: z.boolean(),
    smartRewindMaxSec: z.number().int().min(5).max(120),
    autoPlayNextInSeries: z.boolean(),
    autoPlayNextIncludeDecimals: z.boolean(),
    shakeToResetSleepTimer: z.boolean(),
    shakeToResetIntensity: ShakeIntensitySchema,
    shakeToResetWindowSec: ShakeResetWindowSecSchema,
    sleepTimerResetToneEnabled: z.boolean(),
    sleepTimerResetTonePreset: TonePresetSchema,
    sleepTimerResetToneLoudness: z.number().int().min(0).max(100).nullable(),
    sleepTimerResetToneDuckPercent: z.number().int().min(0).max(100),
    sleepTimerWarningToneEnabled: z.boolean(),
    sleepTimerWarningLeadSec: z.number().int().min(5).max(3600),
    sleepTimerWarningTonePreset: TonePresetSchema,
    sleepTimerWarningToneLoudness: z.number().int().min(0).max(100).nullable(),
    sleepTimerWarningToneDuckPercent: z.number().int().min(0).max(100),
    sleepTimerFadeOutEnabled: z.boolean(),
    sleepTimerFadeOutSec: z.number().int().min(5).max(300),
    headsetRewindToneEnabled: z.boolean(),
    headsetRewindTonePreset: SingleTonePresetSchema,
    headsetRewindToneLoudness: z.number().int().min(0).max(100).nullable(),
    headsetRewindToneDuckPercent: z.number().int().min(0).max(100),
    pageTransitionMs: z.number().int().min(0).max(2000),
    theme: VisualThemeSchema,
    customThemes: z.array(SavedCustomVisualThemeSchema).max(20),
    favoriteThemes: z.array(VisualThemeSchema).max(200),
    themeStyle: ThemeStyleSchema,
    androidTheme: VisualThemeSchema.nullable().optional(),
    androidThemeStyle: ThemeStyleSchema.nullable().optional(),
    eqPreset: EqPresetSchema,
    eqBands: EqBandsSchema,
    defaultPlaybackRate: z.number().min(0.5).max(3),
    defaultVolumeBoostDb: z.number().int().min(0).max(12),
    autoNormalizeEnabled: z.boolean(),
    drcEnabled: z.boolean(),
    customSearchLinks: z.array(CustomSearchLinkSchema),
    searchLinksLayout: z.array(SearchLinkLayoutItemSchema).max(30).nullable(),
    searchAllLibraries: z.boolean(),
    narratorDiscoveryIncludeHardcover: z.boolean(),
    dailyGoalMinutes: z.number().int().min(0).max(600),
    annualBooksGoal: z.number().int().min(0).max(500),
    homeLayout: z.array(HomeSectionItemSchema).max(60).nullable(),
    uiLocale: z.string().min(1).max(32),
    readerSettings: nullableRef(ReaderSettingsSchema).optional(),
    updatedAt: z.string().datetime().nullable(),
  })
  .openapi('PlayerPreferences');
