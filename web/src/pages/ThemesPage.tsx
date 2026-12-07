import {
  CheckCircle2,
  ChevronDown,
  Copy,
  Palette,
  Plus,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PageHeader } from '../components/layout/PageHeader';
import { PresetSwatchPicker } from '../components/settings/PresetSwatchPicker';
import { ThemeStyleControls } from '../components/settings/ThemeStyleControls';
import {
  DARK_VISUAL_THEMES,
  getGroupedThemesForTab,
  getThemeTabForSelection,
  LIGHT_VISUAL_THEMES,
  parseVisualThemeTab,
  type VisualThemeTab,
} from '../components/settings/visual-theme-tabs';
import { ClearableInput } from '../components/ui/ClearableInput';
import { ConfirmModal } from '../components/ui/ConfirmModal';
import type { PlayerPreferencesPatch } from '../context/PlayerContext';
import { isNativeAndroid } from '../lib/native-bridge';
import {
  DEFAULT_THEME_STYLE,
  getThemeStyleSummaryParts,
  isDefaultThemeStyle,
  resolveEffectiveThemeStyle,
  type ThemeStyleSettings,
} from '../lib/theme-style';
import {
  type CustomVisualTheme,
  DEFAULT_CUSTOM_VISUAL_THEME,
  DEFAULT_VISUAL_THEME,
  generateCustomThemeSlug,
  getVisualThemeDefinition,
  isCustomThemeId,
  isValidHexColor,
  MAX_CUSTOM_VISUAL_THEMES,
  makeCustomThemeId,
  resolveCustomVisualTheme,
  type SavedCustomVisualTheme,
  VISUAL_THEMES,
  type VisualThemeId,
} from '../lib/themes';
import {
  readStoredThemesPanelState,
  type ThemesPanelState,
  writeStoredThemesPanelState,
} from '../lib/themes-panel-state';

export interface ThemesPageProps {
  theme: VisualThemeId;
  customThemes: SavedCustomVisualTheme[];
  themeStyle: ThemeStyleSettings;
  onUpdatePreferences: (patch: PlayerPreferencesPatch) => void;
}

export function ThemesPage({
  theme,
  customThemes,
  themeStyle,
  onUpdatePreferences,
}: ThemesPageProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const effectiveCustomThemes = customThemes;
  const selectedThemeTab = getThemeTabForSelection(theme, effectiveCustomThemes);
  const urlTab = parseVisualThemeTab(searchParams.get('tab'));
  const activeThemeTab: VisualThemeTab = urlTab ?? selectedThemeTab;

  const setActiveThemeTab = (tab: VisualThemeTab) => {
    if (tab === activeThemeTab && urlTab === tab) return;
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('tab', tab);
      return next;
    });
  };

  const [confirmDeleteCustomThemeOpen, setConfirmDeleteCustomThemeOpen] = useState(false);
  const [panelState, setPanelState] = useState<ThemesPanelState>(() =>
    readStoredThemesPanelState({
      surfaceOpen: !isDefaultThemeStyle(themeStyle),
      themePickerOpen: true,
    })
  );
  const surfaceControlsOpen = panelState.surfaceOpen;
  const themePickerOpen = panelState.themePickerOpen;

  const toggleSurfaceControls = () => {
    setPanelState((prev) => {
      const next: ThemesPanelState = { ...prev, surfaceOpen: !prev.surfaceOpen };
      writeStoredThemesPanelState(next);
      return next;
    });
  };

  const toggleThemePicker = () => {
    setPanelState((prev) => {
      const next: ThemesPanelState = { ...prev, themePickerOpen: !prev.themePickerOpen };
      writeStoredThemesPanelState(next);
      return next;
    });
  };
  const [globalStyleDraft, setGlobalStyleDraft] = useState<ThemeStyleSettings>(themeStyle);
  const globalStyleSaveTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setGlobalStyleDraft(themeStyle);
  }, [themeStyle]);

  useEffect(() => {
    return () => {
      if (globalStyleSaveTimerRef.current !== null) {
        window.clearTimeout(globalStyleSaveTimerRef.current);
      }
    };
  }, []);

  const scheduleGlobalStyleSave = (next: ThemeStyleSettings, immediate = false) => {
    setGlobalStyleDraft(next);
    if (globalStyleSaveTimerRef.current !== null) {
      window.clearTimeout(globalStyleSaveTimerRef.current);
      globalStyleSaveTimerRef.current = null;
    }
    if (immediate) {
      onUpdatePreferences({ themeStyle: next });
    } else {
      globalStyleSaveTimerRef.current = window.setTimeout(() => {
        globalStyleSaveTimerRef.current = null;
        onUpdatePreferences({ themeStyle: next });
      }, 150);
    }
  };

  const activeCustomTheme = isCustomThemeId(theme)
    ? resolveCustomVisualTheme(theme, effectiveCustomThemes)
    : null;
  const activeCustomPalette: CustomVisualTheme = activeCustomTheme
    ? {
        mode: activeCustomTheme.mode,
        bg: activeCustomTheme.bg,
        surface: activeCustomTheme.surface,
        border: activeCustomTheme.border,
        text: activeCustomTheme.text,
        muted: activeCustomTheme.muted,
        accent: activeCustomTheme.accent,
        ...(activeCustomTheme.style ? { style: activeCustomTheme.style } : {}),
      }
    : DEFAULT_CUSTOM_VISUAL_THEME;

  const [customDraft, setCustomDraft] = useState<CustomVisualTheme>(activeCustomPalette);
  const [customNameDraft, setCustomNameDraft] = useState<string>(
    activeCustomTheme?.name ?? 'Custom'
  );
  const [hexInputs, setHexInputs] = useState<
    Record<keyof Omit<CustomVisualTheme, 'mode' | 'style'>, string>
  >({
    bg: activeCustomPalette.bg,
    surface: activeCustomPalette.surface,
    border: activeCustomPalette.border,
    text: activeCustomPalette.text,
    muted: activeCustomPalette.muted,
    accent: activeCustomPalette.accent,
  });
  const customSaveTimerRef = useRef<number | null>(null);
  const activeCustomStyleKey = JSON.stringify(activeCustomPalette.style ?? null);

  useEffect(() => {
    setCustomDraft(activeCustomPalette);
    setCustomNameDraft(activeCustomTheme?.name ?? 'Custom');
    setHexInputs({
      bg: activeCustomPalette.bg,
      surface: activeCustomPalette.surface,
      border: activeCustomPalette.border,
      text: activeCustomPalette.text,
      muted: activeCustomPalette.muted,
      accent: activeCustomPalette.accent,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    activeCustomTheme?.id,
    activeCustomTheme?.name,
    activeCustomPalette.mode,
    activeCustomPalette.bg,
    activeCustomPalette.surface,
    activeCustomPalette.border,
    activeCustomPalette.text,
    activeCustomPalette.muted,
    activeCustomPalette.accent,
    activeCustomStyleKey,
  ]);

  useEffect(() => {
    return () => {
      if (customSaveTimerRef.current !== null) {
        window.clearTimeout(customSaveTimerRef.current);
      }
    };
  }, []);

  const commitActiveCustomThemeUpdate = (
    targetId: string,
    nextName: string,
    nextPalette: CustomVisualTheme
  ) => {
    const trimmedName = nextName.trim().slice(0, 40) || 'Custom';
    const nextEntry: SavedCustomVisualTheme = {
      id: targetId,
      name: trimmedName,
      ...nextPalette,
    };
    const exists = effectiveCustomThemes.some((t) => t.id === targetId);
    const nextList = exists
      ? effectiveCustomThemes.map((t) => (t.id === targetId ? nextEntry : t))
      : [...effectiveCustomThemes, nextEntry];
    onUpdatePreferences({
      theme: makeCustomThemeId(targetId),
      customThemes: nextList,
    });
  };

  const scheduleCustomThemeSave = (
    next: CustomVisualTheme,
    immediate = false,
    nameOverride?: string
  ) => {
    const targetId = activeCustomTheme?.id ?? 'default';
    const nextName = nameOverride ?? customNameDraft;
    setCustomDraft(next);
    setHexInputs({
      bg: next.bg,
      surface: next.surface,
      border: next.border,
      text: next.text,
      muted: next.muted,
      accent: next.accent,
    });
    if (customSaveTimerRef.current !== null) {
      window.clearTimeout(customSaveTimerRef.current);
      customSaveTimerRef.current = null;
    }
    if (immediate) {
      commitActiveCustomThemeUpdate(targetId, nextName, next);
    } else {
      customSaveTimerRef.current = window.setTimeout(() => {
        customSaveTimerRef.current = null;
        commitActiveCustomThemeUpdate(targetId, nextName, next);
      }, 180);
    }
  };

  const handleSelectSavedCustomTheme = (saved: SavedCustomVisualTheme) => {
    if (customSaveTimerRef.current !== null) {
      window.clearTimeout(customSaveTimerRef.current);
      customSaveTimerRef.current = null;
    }
    onUpdatePreferences({
      theme: makeCustomThemeId(saved.id),
      customThemes: effectiveCustomThemes,
    });
  };

  const handleCreateCustomTheme = () => {
    if (effectiveCustomThemes.length >= MAX_CUSTOM_VISUAL_THEMES) return;
    if (customSaveTimerRef.current !== null) {
      window.clearTimeout(customSaveTimerRef.current);
      customSaveTimerRef.current = null;
    }
    const currentDef = getVisualThemeDefinition(theme, effectiveCustomThemes);
    const basePalette: CustomVisualTheme = {
      mode: currentDef.mode,
      bg: currentDef.swatch.bg,
      surface: currentDef.swatch.surface,
      border: currentDef.swatch.border,
      text: currentDef.swatch.text,
      muted: currentDef.swatch.muted,
      accent: currentDef.swatch.accent,
    };
    const id = generateCustomThemeSlug();
    const existingNames = new Set(effectiveCustomThemes.map((t) => t.name.toLowerCase()));
    let num = effectiveCustomThemes.length + 1;
    let name = `Custom ${num}`;
    while (existingNames.has(name.toLowerCase())) {
      num += 1;
      name = `Custom ${num}`;
    }
    const nextEntry: SavedCustomVisualTheme = { id, name, ...basePalette };
    setActiveThemeTab('custom');
    onUpdatePreferences({
      theme: makeCustomThemeId(id),
      customThemes: [...effectiveCustomThemes, nextEntry],
    });
  };

  const handleDuplicateCustomTheme = () => {
    if (!activeCustomTheme || effectiveCustomThemes.length >= MAX_CUSTOM_VISUAL_THEMES) return;
    if (customSaveTimerRef.current !== null) {
      window.clearTimeout(customSaveTimerRef.current);
      customSaveTimerRef.current = null;
    }
    const id = generateCustomThemeSlug();
    const baseName = `${customNameDraft.trim() || activeCustomTheme.name} copy`.slice(0, 40);
    const nextEntry: SavedCustomVisualTheme = {
      id,
      name: baseName,
      ...customDraft,
    };
    setActiveThemeTab('custom');
    onUpdatePreferences({
      theme: makeCustomThemeId(id),
      customThemes: [...effectiveCustomThemes, nextEntry],
    });
  };

  const handleDeleteCustomTheme = () => {
    if (!activeCustomTheme) return;
    if (customSaveTimerRef.current !== null) {
      window.clearTimeout(customSaveTimerRef.current);
      customSaveTimerRef.current = null;
    }
    const remaining = effectiveCustomThemes.filter((t) => t.id !== activeCustomTheme.id);
    if (remaining.length > 0) {
      const nextActive = remaining[0]!;
      onUpdatePreferences({
        theme: makeCustomThemeId(nextActive.id),
        customThemes: remaining,
      });
    } else {
      onUpdatePreferences({
        theme: DEFAULT_VISUAL_THEME,
        customThemes: [],
      });
    }
  };

  const handleCopyFromPreset = (presetId: string) => {
    const preset = VISUAL_THEMES.find((p) => p.id === presetId);
    if (!preset) return;
    scheduleCustomThemeSave(
      {
        mode: preset.mode,
        bg: preset.swatch.bg,
        surface: preset.swatch.surface,
        border: preset.swatch.border,
        text: preset.swatch.text,
        muted: preset.swatch.muted,
        accent: preset.swatch.accent,
        ...(customDraft.style ? { style: customDraft.style } : {}),
      },
      true
    );
  };

  const activeThemeDef = getVisualThemeDefinition(theme, effectiveCustomThemes);
  const activeCustomHasStyleOverride = Boolean(
    activeCustomTheme?.style && Object.keys(activeCustomTheme.style).length > 0
  );
  const customDraftHasStyleOverride = Boolean(
    customDraft.style && Object.keys(customDraft.style).length > 0
  );
  const effectiveCustomDraftStyle = resolveEffectiveThemeStyle(globalStyleDraft, customDraft.style);
  const surfaceSummaryParts = getThemeStyleSummaryParts(globalStyleDraft);

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <PageHeader
        title="Themes"
        titleBadge={
          <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-semibold text-amber-300">
            {activeThemeDef.name}
          </span>
        }
        subtitle={`${activeThemeDef.description} ${
          isNativeAndroid()
            ? 'Synced across your Android devices.'
            : 'Synced across your web browsers.'
        }`}
        icon={<Palette className="h-5 w-5" />}
      />

      {/* Global Surface & Elevation Controls */}
      <div className="overflow-hidden rounded-xl border border-stone-800 bg-stone-900/60">
        <div className="flex items-stretch">
          <button
            type="button"
            aria-expanded={surfaceControlsOpen}
            onClick={toggleSurfaceControls}
            className="flex min-w-0 flex-1 cursor-pointer flex-col gap-2.5 px-4 py-3 text-left transition hover:bg-stone-800/40"
          >
            <div className="flex w-full min-w-0 items-center justify-between gap-3">
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-stone-800 bg-stone-950/70 text-amber-400">
                  <SlidersHorizontal className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-stone-100">
                      Surface &amp; Style
                    </span>
                    {surfaceSummaryParts.length === 0 && (
                      <span className="whitespace-nowrap rounded-full bg-stone-950/60 px-2 py-0.5 text-[11px] font-medium text-stone-400">
                        Default
                      </span>
                    )}
                  </div>
                  <p className="truncate text-xs text-stone-400">
                    Borders, shadows, corner radius, and ambient glow for all themes.
                  </p>
                </div>
              </div>
              <ChevronDown
                className={`h-4 w-4 shrink-0 text-stone-400 transition-transform ${
                  surfaceControlsOpen ? 'rotate-180' : ''
                }`}
              />
            </div>
            {surfaceSummaryParts.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {surfaceSummaryParts.map((part) => (
                  <span
                    key={part}
                    className="whitespace-nowrap rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-300"
                  >
                    {part}
                  </span>
                ))}
              </div>
            )}
          </button>
        </div>

        {surfaceControlsOpen && (
          <div className="space-y-3 border-t border-stone-800 p-4">
            {activeCustomHasStyleOverride && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                The active custom theme (
                <span className="font-semibold">{activeThemeDef.name}</span>) has its own surface
                override enabled. Edit it below in the Custom tab, or switch it back to global
                style.
              </div>
            )}
            <ThemeStyleControls
              idPrefix="global-theme-style"
              value={globalStyleDraft}
              accentHex={activeThemeDef.swatch.accent}
              onChange={(next, immediate) => scheduleGlobalStyleSave(next, immediate)}
              onReset={() => scheduleGlobalStyleSave({ ...DEFAULT_THEME_STYLE }, true)}
              resetLabel="Reset global style"
            />
          </div>
        )}
      </div>

      {/* Theme Selection Panel */}
      <div className="overflow-hidden rounded-xl border border-stone-800 bg-stone-900/60">
        <div className="flex items-stretch">
          <button
            type="button"
            aria-expanded={themePickerOpen}
            onClick={toggleThemePicker}
            className="flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-stone-800/40"
          >
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-stone-800 bg-stone-950/70 text-amber-400">
                <Palette className="h-4 w-4" />
              </span>
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-stone-100">Color Theme</span>
                  <span className="max-w-full truncate rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-300">
                    {activeThemeDef.name}
                  </span>
                  <span className="whitespace-nowrap rounded-full bg-stone-950/60 px-2 py-0.5 text-[11px] font-medium capitalize text-stone-400">
                    {selectedThemeTab}
                  </span>
                </div>
                <p className="truncate text-xs text-stone-400">
                  Choose a built-in dark or light preset, or customize your own.
                </p>
              </div>
            </div>
            <ChevronDown
              className={`h-4 w-4 shrink-0 text-stone-400 transition-transform ${
                themePickerOpen ? 'rotate-180' : ''
              }`}
            />
          </button>
        </div>

        {themePickerOpen && (
          <div className="space-y-4 border-t border-stone-800 p-4">
            <div
              role="tablist"
              aria-label="Theme categories"
              className="grid grid-cols-3 gap-1 rounded-xl border border-stone-800 bg-stone-950/70 p-1"
            >
              {(
                [
                  { id: 'dark', label: 'Dark', count: DARK_VISUAL_THEMES.length },
                  { id: 'light', label: 'Light', count: LIGHT_VISUAL_THEMES.length },
                  { id: 'custom', label: 'Custom', count: effectiveCustomThemes.length },
                ] as const
              ).map((tab) => {
                const isActiveTab = activeThemeTab === tab.id;
                const holdsSelectedTheme = selectedThemeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={isActiveTab}
                    onClick={() => setActiveThemeTab(tab.id)}
                    className={`flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                      isActiveTab
                        ? 'bg-stone-800 text-stone-100 shadow-sm'
                        : 'text-stone-400 hover:bg-stone-900/70 hover:text-stone-200'
                    }`}
                  >
                    {holdsSelectedTheme && (
                      <span
                        aria-hidden="true"
                        className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400"
                      />
                    )}
                    <span>{tab.label}</span>
                    <span
                      className={`rounded-full px-1.5 py-0.2 text-[10px] font-semibold ${
                        isActiveTab
                          ? 'bg-stone-700/80 text-stone-200'
                          : 'bg-stone-900 text-stone-500'
                      }`}
                    >
                      {tab.count}
                    </span>
                  </button>
                );
              })}
            </div>

            {activeThemeTab !== 'custom' ? (
              <div
                role="radiogroup"
                aria-label={`${activeThemeTab === 'dark' ? 'Dark' : 'Light'} visual themes`}
                className="space-y-4"
              >
                {getGroupedThemesForTab(activeThemeTab).map((section) => (
                  <div key={section.id} className="space-y-2">
                    <div className="flex items-center justify-between px-0.5">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">
                        {section.label}
                      </span>
                      <span className="text-[10px] font-medium text-stone-500">
                        {section.themes.length}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                      {section.themes.map((preset) => {
                        const active = theme === preset.id;
                        const { swatch } = preset;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            title={`${preset.name} (${preset.mode}) — ${preset.description}`}
                            onClick={() => onUpdatePreferences({ theme: preset.id })}
                            className={`group flex items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left transition ${
                              active
                                ? 'border-amber-500 bg-amber-500/10 ring-1 ring-amber-500/30'
                                : 'border-stone-800 bg-stone-950/60 hover:border-stone-700 hover:bg-stone-900/80'
                            }`}
                          >
                            <span
                              className="relative flex h-7 w-7 shrink-0 items-end justify-end overflow-hidden rounded-md p-0.5"
                              style={{
                                backgroundColor: swatch.bg,
                                border: `1px solid ${swatch.border}`,
                              }}
                            >
                              <span
                                className="absolute inset-x-0 bottom-0 h-2.5"
                                style={{ backgroundColor: swatch.surface }}
                              />
                              <span
                                className="relative h-2 w-2 rounded-full"
                                style={{ backgroundColor: swatch.accent }}
                              />
                            </span>
                            <span className="min-w-0 flex-1 truncate text-xs font-medium text-stone-100">
                              {preset.name}
                            </span>
                            {active && (
                              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            ) : effectiveCustomThemes.length === 0 ? (
              <button
                type="button"
                onClick={handleCreateCustomTheme}
                className="group flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-stone-700 bg-stone-950/40 px-4 py-6 text-xs font-medium text-stone-300 transition hover:border-amber-500/60 hover:bg-stone-900/60 hover:text-amber-300"
              >
                <Plus className="h-4 w-4" />
                <span>Create your first custom theme</span>
              </button>
            ) : (
              <div
                role="radiogroup"
                aria-label="Custom visual themes"
                className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4"
              >
                {effectiveCustomThemes.map((saved) => {
                  const active = activeCustomTheme?.id === saved.id;
                  const swatch = active ? customDraft : saved;
                  const displayName = active ? customNameDraft.trim() || saved.name : saved.name;
                  return (
                    <button
                      key={saved.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      title={`${displayName} (${swatch.mode}) — Custom color palette`}
                      onClick={() => handleSelectSavedCustomTheme(saved)}
                      className={`group flex items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left transition ${
                        active
                          ? 'border-amber-500 bg-amber-500/10 ring-1 ring-amber-500/30'
                          : 'border-stone-800 bg-stone-950/60 hover:border-stone-700 hover:bg-stone-900/80'
                      }`}
                    >
                      <span
                        className="relative flex h-7 w-7 shrink-0 items-end justify-end overflow-hidden rounded-md p-0.5"
                        style={{
                          backgroundColor: swatch.bg,
                          border: `1px solid ${swatch.border}`,
                        }}
                      >
                        <span
                          className="absolute inset-x-0 bottom-0 h-2.5"
                          style={{ backgroundColor: swatch.surface }}
                        />
                        <span
                          className="relative h-2 w-2 rounded-full"
                          style={{ backgroundColor: swatch.accent }}
                        />
                      </span>
                      <span className="min-w-0 flex-1 truncate text-xs font-medium text-stone-100">
                        {displayName}
                      </span>
                      {active && <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-amber-400" />}
                    </button>
                  );
                })}

                {effectiveCustomThemes.length < MAX_CUSTOM_VISUAL_THEMES && (
                  <button
                    type="button"
                    onClick={handleCreateCustomTheme}
                    className="group flex items-center gap-2.5 rounded-lg border border-dashed border-stone-700 bg-stone-950/40 px-2.5 py-2 text-left transition hover:border-amber-500/60 hover:bg-stone-900/60"
                  >
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-stone-700 bg-stone-900 text-stone-300 transition group-hover:border-amber-500/50 group-hover:text-amber-300">
                      <Plus className="h-3.5 w-3.5" />
                    </span>
                    <span className="min-w-0 flex-1 truncate text-xs font-medium text-stone-300 group-hover:text-amber-300">
                      New custom
                    </span>
                  </button>
                )}
              </div>
            )}

            {activeThemeTab === 'custom' && activeCustomTheme && (
              <div className="mt-2 space-y-2.5 rounded-xl border border-stone-800 bg-stone-950/60 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold text-stone-100">Custom theme editor</p>
                    <p className="text-[11px] text-stone-400">
                      Applies live to both Web and the Android player.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <div className="inline-flex rounded-lg border border-stone-800 bg-stone-900 p-0.5">
                      {(['dark', 'light'] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => scheduleCustomThemeSave({ ...customDraft, mode: m }, true)}
                          className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize transition ${
                            customDraft.mode === m
                              ? 'bg-amber-500/20 text-amber-300'
                              : 'text-stone-400 hover:text-stone-200'
                          }`}
                        >
                          {m}
                        </button>
                      ))}
                    </div>
                    {effectiveCustomThemes.length < MAX_CUSTOM_VISUAL_THEMES && (
                      <button
                        type="button"
                        onClick={handleDuplicateCustomTheme}
                        title="Duplicate this custom theme"
                        className="inline-flex items-center gap-1 rounded-lg border border-stone-800 bg-stone-900 px-2.5 py-1 text-xs font-medium text-stone-300 transition hover:border-stone-700 hover:text-stone-100"
                      >
                        <Copy className="h-3.5 w-3.5" />
                        Duplicate
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => scheduleCustomThemeSave(DEFAULT_CUSTOM_VISUAL_THEME, true)}
                      className="rounded-lg border border-stone-800 bg-stone-900 px-2.5 py-1 text-xs font-medium text-stone-300 transition hover:border-stone-700 hover:text-stone-100"
                    >
                      Reset
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteCustomThemeOpen(true)}
                      title="Delete this custom theme"
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-xs font-medium text-rose-300 transition hover:border-rose-500/50 hover:bg-rose-500/20"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Delete
                    </button>
                  </div>
                </div>

                <div className="grid gap-2.5 sm:grid-cols-2">
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="custom-theme-name"
                      className="text-xs font-medium text-stone-400"
                    >
                      Theme name
                    </label>
                    <ClearableInput
                      id="custom-theme-name"
                      name="customThemeName"
                      type="text"
                      clearSize="sm"
                      maxLength={40}
                      value={customNameDraft}
                      onChange={(e) => {
                        const nextName = e.target.value;
                        setCustomNameDraft(nextName);
                        if (nextName.trim()) {
                          scheduleCustomThemeSave(customDraft, false, nextName);
                        }
                      }}
                      onClear={() => setCustomNameDraft('')}
                      onBlur={() => {
                        const trimmed = customNameDraft.trim().slice(0, 40) || 'Custom';
                        setCustomNameDraft(trimmed);
                        scheduleCustomThemeSave(customDraft, true, trimmed);
                      }}
                      placeholder="My Custom Theme"
                      className="w-full min-w-0 rounded-lg border border-stone-800 bg-stone-900 px-2.5 py-1.5 text-xs text-stone-100 focus:border-amber-500/60 focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="custom-theme-preset-copy"
                      className="text-xs font-medium text-stone-400"
                    >
                      Start from preset
                    </label>
                    <PresetSwatchPicker
                      id="custom-theme-preset-copy"
                      onSelectPreset={handleCopyFromPreset}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                  {(
                    [
                      { key: 'bg', label: 'Background' },
                      { key: 'surface', label: 'Surface' },
                      { key: 'border', label: 'Border' },
                      { key: 'text', label: 'Text' },
                      { key: 'muted', label: 'Muted text' },
                      { key: 'accent', label: 'Accent' },
                    ] as const
                  ).map(({ key, label }) => (
                    <div
                      key={key}
                      className="flex flex-col gap-1.5 rounded-lg border border-stone-800 bg-stone-900/70 p-2.5"
                    >
                      <span className="text-[11px] font-medium text-stone-300">{label}</span>
                      <div className="flex items-center gap-2">
                        <input
                          id={`custom-theme-color-${key}`}
                          name={`customThemeColor_${key}`}
                          type="color"
                          aria-label={`${label} color`}
                          value={customDraft[key]}
                          onChange={(e) => {
                            const val = e.target.value.toLowerCase();
                            if (isValidHexColor(val)) {
                              scheduleCustomThemeSave({ ...customDraft, [key]: val });
                            }
                          }}
                          className="h-8 w-8 shrink-0 cursor-pointer rounded border border-stone-700 bg-transparent p-0"
                        />
                        <ClearableInput
                          id={`custom-theme-hex-${key}`}
                          name={`customThemeHex_${key}`}
                          type="text"
                          clearSize="sm"
                          wrapperClassName="min-w-0 flex-1"
                          aria-label={`${label} hex value`}
                          value={hexInputs[key]}
                          maxLength={7}
                          spellCheck={false}
                          onChange={(e) => {
                            const raw = e.target.value;
                            setHexInputs((prev) => ({ ...prev, [key]: raw }));
                            const normalized = raw.trim().toLowerCase();
                            if (isValidHexColor(normalized)) {
                              scheduleCustomThemeSave({ ...customDraft, [key]: normalized });
                            }
                          }}
                          onClear={() => setHexInputs((prev) => ({ ...prev, [key]: '' }))}
                          onBlur={() => {
                            const normalized = hexInputs[key].trim().toLowerCase();
                            if (!isValidHexColor(normalized)) {
                              setHexInputs((prev) => ({ ...prev, [key]: customDraft[key] }));
                            }
                          }}
                          className="w-full min-w-0 rounded-md border border-stone-800 bg-stone-950 px-2 py-1 font-mono text-xs text-stone-200 focus:border-amber-500/60 focus:outline-none"
                        />
                      </div>
                    </div>
                  ))}
                </div>

                {/* Per-custom-theme surface & elevation overrides */}
                <div className="space-y-2.5 border-t border-stone-800/80 pt-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold text-stone-100">
                        Surface &amp; elevation for this theme
                      </p>
                      <p className="text-[11px] text-stone-400">
                        Inherit your global Surface &amp; Style settings or customize them per
                        theme.
                      </p>
                    </div>
                    <div
                      role="radiogroup"
                      aria-label="Custom theme surface mode"
                      className="inline-flex rounded-lg border border-stone-800 bg-stone-900 p-0.5"
                    >
                      <button
                        type="button"
                        role="radio"
                        aria-checked={!customDraftHasStyleOverride}
                        onClick={() => {
                          const { style: _removed, ...rest } = customDraft;
                          scheduleCustomThemeSave(rest, true);
                        }}
                        className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition ${
                          !customDraftHasStyleOverride
                            ? 'bg-amber-500/20 text-amber-300'
                            : 'text-stone-400 hover:text-stone-200'
                        }`}
                      >
                        Use global
                      </button>
                      <button
                        type="button"
                        role="radio"
                        aria-checked={customDraftHasStyleOverride}
                        onClick={() => {
                          scheduleCustomThemeSave(
                            {
                              ...customDraft,
                              style: { ...effectiveCustomDraftStyle },
                            },
                            true
                          );
                        }}
                        className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition ${
                          customDraftHasStyleOverride
                            ? 'bg-amber-500/20 text-amber-300'
                            : 'text-stone-400 hover:text-stone-200'
                        }`}
                      >
                        Custom
                      </button>
                    </div>
                  </div>

                  {customDraftHasStyleOverride && (
                    <ThemeStyleControls
                      idPrefix="custom-theme-style"
                      compact
                      value={effectiveCustomDraftStyle}
                      accentHex={customDraft.accent}
                      onChange={(next, immediate) =>
                        scheduleCustomThemeSave({ ...customDraft, style: next }, immediate)
                      }
                      onReset={() =>
                        scheduleCustomThemeSave(
                          { ...customDraft, style: { ...DEFAULT_THEME_STYLE } },
                          true
                        )
                      }
                      resetLabel="Reset overrides"
                    />
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {confirmDeleteCustomThemeOpen && activeCustomTheme && (
        <ConfirmModal
          title="Delete custom theme?"
          message={`Delete "${customNameDraft.trim() || activeCustomTheme.name}"? This cannot be undone.`}
          confirmLabel="Delete"
          tone="danger"
          onConfirm={() => {
            handleDeleteCustomTheme();
            setConfirmDeleteCustomThemeOpen(false);
          }}
          onClose={() => setConfirmDeleteCustomThemeOpen(false)}
        />
      )}
    </div>
  );
}
