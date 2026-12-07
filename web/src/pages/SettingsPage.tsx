import {
  Bell,
  BookOpen,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  Headphones,
  KeyRound,
  Laptop,
  Loader2,
  Plus,
  Search,
  Settings,
  SlidersHorizontal,
  Smartphone,
  Trash2,
  Volume2,
} from 'lucide-react';
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ConnectedAudioSettingsSection } from '../components/admin/AudioSettingsSection';
import { CustomSearchLinksSection } from '../components/admin/CustomSearchLinksSection';
import { ConnectedPlaybackSettingsSection } from '../components/admin/PlaybackSettingsSection';
import { ConnectedToneSettingsSection } from '../components/admin/ToneSettingsSection';
import { PageHeader } from '../components/layout/PageHeader';
import { HardcoverSettingsTab } from '../components/settings/HardcoverSettingsTab';
import { PresetSwatchPicker } from '../components/settings/PresetSwatchPicker';
import {
  DARK_VISUAL_THEMES,
  getThemesForTab,
  getThemeTabForSelection,
  LIGHT_VISUAL_THEMES,
  type VisualThemeTab,
} from '../components/settings/visual-theme-tabs';
import { ClearableInput } from '../components/ui/ClearableInput';
import { ConfirmModal } from '../components/ui/ConfirmModal';
import { SegmentedTabs } from '../components/ui/SegmentedTabs';
import { useAuth } from '../context/AuthContext';
import type { PlayerPreferencesPatch } from '../context/PlayerContext';
import { ApiError, api } from '../lib/api';
import { formatRelativeTime } from '../lib/format';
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
import type { CustomSearchLink, Session } from '../types/api';

const PAGE_TRANSITION_PRESETS = [0, 150, 300, 600, 1000, 1300, 1500, 2000];

export type SettingsTab =
  | 'playback'
  | 'audio'
  | 'sleep-timer'
  | 'display'
  | 'search-links'
  | 'hardcover'
  | 'devices'
  | 'password';

function parseSettingsTab(raw: string | null): SettingsTab {
  if (raw === 'tones') return 'sleep-timer';
  if (
    raw === 'audio' ||
    raw === 'sleep-timer' ||
    raw === 'display' ||
    raw === 'search-links' ||
    raw === 'hardcover' ||
    raw === 'devices' ||
    raw === 'password'
  ) {
    return raw;
  }
  return 'playback';
}

function parseTimestampMs(iso: string): number {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function sortSessionsByLastActive(list: Session[]): Session[] {
  return [...list].sort((a, b) => {
    const lastDiff = parseTimestampMs(b.lastUsedAt) - parseTimestampMs(a.lastUsedAt);
    if (lastDiff !== 0) return lastDiff;
    return parseTimestampMs(b.createdAt) - parseTimestampMs(a.createdAt);
  });
}

export interface SettingsPageProps {
  pageTransitionMs: number;
  theme: VisualThemeId;
  customThemes: SavedCustomVisualTheme[];
  customSearchLinks: CustomSearchLink[];
  onUpdatePreferences: (patch: PlayerPreferencesPatch) => void;
}

interface PasswordInputProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  show: boolean;
  onToggleShow: () => void;
  autoComplete: string;
  placeholder: string;
  minLength?: number;
}

function PasswordField({
  label,
  value,
  onChange,
  show,
  onToggleShow,
  autoComplete,
  placeholder,
  minLength,
}: PasswordInputProps) {
  const inputId = useId();
  return (
    <div>
      <label htmlFor={inputId} className="mb-1.5 block text-xs font-medium text-stone-300">
        {label}
      </label>
      <div className="relative">
        <input
          id={inputId}
          type={show ? 'text' : 'password'}
          required
          minLength={minLength}
          autoComplete={autoComplete}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className="w-full rounded-xl border border-stone-700/80 bg-stone-900 px-3.5 py-2.5 pr-10 text-sm text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/70 focus:ring-2 focus:ring-amber-500/20"
        />
        <button
          type="button"
          onClick={onToggleShow}
          className="absolute right-3 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-200"
          aria-label={show ? 'Hide password' : 'Show password'}
        >
          {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </button>
      </div>
    </div>
  );
}

export function SettingsPage({
  pageTransitionMs,
  theme,
  customThemes,
  customSearchLinks,
  onUpdatePreferences,
}: SettingsPageProps) {
  const { user, logout } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = parseSettingsTab(searchParams.get('tab'));
  const transitionInputId = useId();

  // Display preferences state
  const [transitionInput, setTransitionInput] = useState(String(pageTransitionMs));
  const [transitionError, setTransitionError] = useState<string | null>(null);

  const effectiveCustomThemes = customThemes;
  const selectedThemeTab = getThemeTabForSelection(theme, effectiveCustomThemes);
  const [activeThemeTab, setActiveThemeTab] = useState<VisualThemeTab>(() => selectedThemeTab);
  const [confirmDeleteCustomThemeOpen, setConfirmDeleteCustomThemeOpen] = useState(false);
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
      }
    : DEFAULT_CUSTOM_VISUAL_THEME;

  const [customDraft, setCustomDraft] = useState<CustomVisualTheme>(activeCustomPalette);
  const [customNameDraft, setCustomNameDraft] = useState<string>(
    activeCustomTheme?.name ?? 'Custom'
  );
  const [hexInputs, setHexInputs] = useState<Record<keyof Omit<CustomVisualTheme, 'mode'>, string>>(
    {
      bg: activeCustomPalette.bg,
      surface: activeCustomPalette.surface,
      border: activeCustomPalette.border,
      text: activeCustomPalette.text,
      muted: activeCustomPalette.muted,
      accent: activeCustomPalette.accent,
    }
  );
  const customSaveTimerRef = useRef<number | null>(null);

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
      },
      true
    );
  };

  useEffect(() => {
    setTransitionInput(String(pageTransitionMs));
    setTransitionError(null);
  }, [pageTransitionMs]);

  const commitPageTransitionMs = (raw: string) => {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) {
      setTransitionError('Enter a whole number between 0 and 2000 ms.');
      return;
    }
    const parsed = Number.parseInt(trimmed, 10);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 2000) {
      setTransitionError('Enter a whole number between 0 and 2000 ms.');
      return;
    }
    setTransitionError(null);
    setTransitionInput(String(parsed));
    if (parsed !== pageTransitionMs) {
      onUpdatePreferences({ pageTransitionMs: parsed });
    }
  };

  const handleTransitionSubmit = (e: FormEvent) => {
    e.preventDefault();
    commitPageTransitionMs(transitionInput);
  };

  // Devices / sessions state
  const [sessions, setSessions] = useState<Session[]>([]);
  const [loading, setLoading] = useState(true);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [sessionsError, setSessionsError] = useState<string | null>(null);

  // Change password state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordSuccess, setPasswordSuccess] = useState<string | null>(null);

  const setActiveTab = (tab: SettingsTab) => {
    if (tab === activeTab) return;
    if (tab === 'password') {
      setPasswordError(null);
    }
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (tab === 'playback') {
        next.delete('tab');
      } else {
        next.set('tab', tab);
      }
      return next;
    });
  };

  useEffect(() => {
    let active = true;
    api
      .listSessions()
      .then((res) => {
        if (active) setSessions(sortSessionsByLastActive(res.sessions));
      })
      .catch((err) => {
        if (active) {
          setSessionsError(err instanceof ApiError ? err.message : 'Failed to load sessions');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleRevoke = async (session: Session) => {
    setRevokingId(session.id);
    setSessionsError(null);
    try {
      await api.revokeSession(session.id);
      if (session.isCurrent) {
        await logout();
        return;
      }
      setSessions((prev) => prev.filter((s) => s.id !== session.id));
    } catch (err) {
      setSessionsError(err instanceof ApiError ? err.message : 'Failed to revoke session');
    } finally {
      setRevokingId(null);
    }
  };

  const handleChangePassword = async (e: FormEvent) => {
    e.preventDefault();
    setPasswordError(null);
    setPasswordSuccess(null);

    if (newPassword.length < 8) {
      setPasswordError('New password must be at least 8 characters');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('New passwords do not match');
      return;
    }
    if (newPassword === currentPassword) {
      setPasswordError('New password must be different from your current password');
      return;
    }

    setChangingPassword(true);
    try {
      const res = await api.changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setSessions((prev) => prev.filter((s) => s.isCurrent));
      setPasswordSuccess(
        res.revokedOtherSessions > 0
          ? `Password updated. Signed out of ${res.revokedOtherSessions} other ${
              res.revokedOtherSessions === 1 ? 'device' : 'devices'
            }.`
          : 'Password updated.'
      );
    } catch (err) {
      setPasswordError(err instanceof ApiError ? err.message : 'Failed to update password');
    } finally {
      setChangingPassword(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <PageHeader
        title="Settings"
        titleBadge={
          user && (
            <span className="rounded-full bg-stone-800 px-2 py-0.5 text-[11px] font-medium text-stone-300">
              {user.username}
            </span>
          )
        }
        subtitle="Synced playback, display & search link preferences, active devices, and password."
        icon={<Settings className="h-5 w-5" />}
      />

      <SegmentedTabs
        ariaLabel="Settings sections"
        activeTab={activeTab}
        onChange={setActiveTab}
        listClassName="grid-cols-3 sm:grid-cols-4 xl:grid-cols-8"
        tabs={[
          {
            id: 'playback',
            label: 'Playback',
            icon: <Headphones className="h-3.5 w-3.5 shrink-0 text-amber-400" />,
          },
          {
            id: 'audio',
            label: 'Audio',
            icon: <Volume2 className="h-3.5 w-3.5 shrink-0 text-amber-400" />,
          },
          {
            id: 'sleep-timer',
            label: 'Sleep Timer',
            icon: <Bell className="h-3.5 w-3.5 shrink-0 text-amber-400" />,
          },
          {
            id: 'display',
            label: 'Display',
            icon: <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-amber-400" />,
          },
          {
            id: 'search-links',
            label: 'Search Links',
            icon: <Search className="h-3.5 w-3.5 shrink-0 text-amber-400" />,
          },
          {
            id: 'hardcover',
            label: 'Hardcover',
            icon: <BookOpen className="h-3.5 w-3.5 shrink-0 text-amber-400" />,
          },
          {
            id: 'devices',
            label: 'Devices',
            icon: <Laptop className="h-3.5 w-3.5 shrink-0 text-amber-400" />,
          },
          {
            id: 'password',
            label: 'Password',
            icon: <KeyRound className="h-3.5 w-3.5 shrink-0 text-amber-400" />,
          },
        ]}
      />

      {/* Active Tab Content */}
      {activeTab === 'playback' ? (
        <ConnectedPlaybackSettingsSection />
      ) : activeTab === 'audio' ? (
        <ConnectedAudioSettingsSection />
      ) : activeTab === 'sleep-timer' ? (
        <ConnectedToneSettingsSection />
      ) : activeTab === 'search-links' ? (
        <CustomSearchLinksSection
          links={customSearchLinks}
          onChange={(links) => onUpdatePreferences({ customSearchLinks: links })}
        />
      ) : activeTab === 'hardcover' ? (
        <HardcoverSettingsTab />
      ) : activeTab === 'display' ? (
        <div className="space-y-4">
          <div className="space-y-3 rounded-xl border border-stone-800 bg-stone-900/60 p-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-sm font-medium text-stone-100">Page transition fade-in</p>
                <p className="mt-0.5 text-xs leading-relaxed text-stone-400">
                  Controls the fade-in duration when navigating between pages. Set to 0ms for
                  instant page loads. Synced to your account across devices.
                </p>
              </div>
              <span className="shrink-0 rounded-full bg-amber-500/15 px-2.5 py-0.5 font-mono text-xs font-semibold text-amber-300">
                {pageTransitionMs === 0 ? 'Off' : `${pageTransitionMs}ms`}
              </span>
            </div>

            <div className="grid grid-cols-4 gap-1.5">
              {PAGE_TRANSITION_PRESETS.map((ms) => {
                const active = pageTransitionMs === ms;
                return (
                  <button
                    key={ms}
                    type="button"
                    onClick={() => onUpdatePreferences({ pageTransitionMs: ms })}
                    className={`rounded-lg py-1.5 font-mono text-xs transition ${
                      active
                        ? 'bg-amber-500 font-semibold text-stone-950'
                        : 'bg-stone-950 text-stone-300 hover:bg-stone-800'
                    }`}
                  >
                    {ms === 0 ? 'Off (0ms)' : `${ms}ms`}
                  </button>
                );
              })}
            </div>

            <form onSubmit={handleTransitionSubmit} className="flex items-center gap-2 pt-1">
              <label htmlFor={transitionInputId} className="text-xs text-stone-400">
                Custom (0–2000ms)
              </label>
              <input
                id={transitionInputId}
                type="number"
                min={0}
                max={2000}
                step={1}
                value={transitionInput}
                onChange={(e) => {
                  setTransitionInput(e.target.value);
                  setTransitionError(null);
                }}
                onBlur={() => commitPageTransitionMs(transitionInput)}
                className="w-20 rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1 text-center font-mono text-xs text-stone-100 outline-none focus:border-amber-500"
              />
              <button
                type="submit"
                className="rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1 text-xs font-medium text-stone-200 transition hover:border-amber-500/50 hover:text-amber-300"
              >
                Apply
              </button>
            </form>
            {transitionError && <p className="text-xs text-rose-300">{transitionError}</p>}
            <p className="text-[11px] leading-relaxed text-stone-500">
              System Reduced Motion preferences always disable page animations regardless of this
              setting.
            </p>
          </div>

          <div className="space-y-3 rounded-xl border border-stone-800 bg-stone-900/60 p-4">
            {(() => {
              const activeThemeDef = getVisualThemeDefinition(theme, effectiveCustomThemes);
              return (
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-stone-100">Visual theme</p>
                    <p className="mt-0.5 text-xs leading-relaxed text-stone-400">
                      {activeThemeDef.description} Synced across devices.
                    </p>
                  </div>
                  <span className="shrink-0 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-semibold text-amber-300">
                    {activeThemeDef.name}
                  </span>
                </div>
              );
            })()}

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
                className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-4"
              >
                {getThemesForTab(activeThemeTab).map((preset) => {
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
                      className={`group flex items-center gap-2 rounded-lg border px-2 py-1.5 text-left transition ${
                        active
                          ? 'border-amber-500 bg-amber-500/10 ring-1 ring-amber-500/30'
                          : 'border-stone-800 bg-stone-950/60 hover:border-stone-700 hover:bg-stone-900/80'
                      }`}
                    >
                      <span
                        className="relative flex h-6 w-6 shrink-0 items-end justify-end overflow-hidden rounded-md p-0.5"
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
                      {active && <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-amber-400" />}
                    </button>
                  );
                })}
              </div>
            ) : effectiveCustomThemes.length === 0 ? (
              <button
                type="button"
                onClick={handleCreateCustomTheme}
                className="group flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-stone-700 bg-stone-950/40 px-4 py-5 text-xs font-medium text-stone-300 transition hover:border-amber-500/60 hover:bg-stone-900/60 hover:text-amber-300"
              >
                <Plus className="h-4 w-4" />
                <span>Create your first custom theme</span>
              </button>
            ) : (
              <div
                role="radiogroup"
                aria-label="Custom visual themes"
                className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-4"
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
                      className={`group flex items-center gap-2 rounded-lg border px-2 py-1.5 text-left transition ${
                        active
                          ? 'border-amber-500 bg-amber-500/10 ring-1 ring-amber-500/30'
                          : 'border-stone-800 bg-stone-950/60 hover:border-stone-700 hover:bg-stone-900/80'
                      }`}
                    >
                      <span
                        className="relative flex h-6 w-6 shrink-0 items-end justify-end overflow-hidden rounded-md p-0.5"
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
                    className="group flex items-center gap-2 rounded-lg border border-dashed border-stone-700 bg-stone-950/40 px-2 py-1.5 text-left transition hover:border-amber-500/60 hover:bg-stone-900/60"
                  >
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-stone-700 bg-stone-900 text-stone-300 transition group-hover:border-amber-500/50 group-hover:text-amber-300">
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
              </div>
            )}
          </div>
        </div>
      ) : activeTab === 'devices' ? (
        <>
          {sessionsError && (
            <div className="mb-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
              {sessionsError}
            </div>
          )}

          {loading ? (
            <div className="flex h-32 items-center justify-center">
              <Loader2 className="h-6 w-6 animate-spin text-amber-400" />
            </div>
          ) : sessions.length === 0 ? (
            <p className="py-8 text-center text-sm text-stone-400">No active sessions found.</p>
          ) : (
            <div className="space-y-2.5">
              {sessions.map((s) => {
                const name = s.deviceName || 'Unnamed Device';
                const isMobile = /iphone|ipad|android|mobile|ios/i.test(
                  `${name} ${s.userAgent ?? ''}`
                );
                return (
                  <div
                    key={s.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-stone-800 bg-stone-900/60 px-4 py-3"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-stone-800 text-amber-400">
                        {isMobile ? (
                          <Smartphone className="h-4 w-4" />
                        ) : (
                          <Laptop className="h-4 w-4" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <p className="truncate text-sm font-medium text-stone-100">{name}</p>
                          {s.isCurrent && (
                            <span className="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                              This device
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-stone-500">
                          Last active {formatRelativeTime(s.lastUsedAt)} • Signed in{' '}
                          {formatRelativeTime(s.createdAt)}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={revokingId === s.id}
                      onClick={() => handleRevoke(s)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-stone-700 px-2.5 py-1.5 text-xs font-medium text-stone-300 transition hover:border-rose-500/50 hover:bg-rose-500/10 hover:text-rose-300 disabled:opacity-50"
                    >
                      {revokingId === s.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="h-3.5 w-3.5" />
                      )}
                      Revoke
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </>
      ) : (
        <div className="rounded-2xl border border-stone-800/90 bg-stone-900/50 p-4 shadow-xl sm:p-5">
          <form onSubmit={handleChangePassword} className="max-w-lg space-y-4">
            <PasswordField
              label="Current Password"
              value={currentPassword}
              onChange={setCurrentPassword}
              show={showCurrent}
              onToggleShow={() => setShowCurrent((v) => !v)}
              autoComplete="current-password"
              placeholder="••••••••"
            />

            <PasswordField
              label="New Password"
              value={newPassword}
              onChange={setNewPassword}
              show={showNew}
              onToggleShow={() => setShowNew((v) => !v)}
              autoComplete="new-password"
              placeholder="At least 8 characters"
              minLength={8}
            />

            <PasswordField
              label="Confirm New Password"
              value={confirmPassword}
              onChange={setConfirmPassword}
              show={showConfirm}
              onToggleShow={() => setShowConfirm((v) => !v)}
              autoComplete="new-password"
              placeholder="Re-enter new password"
              minLength={8}
            />

            <p className="text-xs text-stone-400">
              Changing your password will sign out all other devices while keeping this device
              signed in.
            </p>

            {passwordError && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
                {passwordError}
              </div>
            )}

            {passwordSuccess && (
              <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-300">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>{passwordSuccess}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={changingPassword}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-60"
            >
              {changingPassword && <Loader2 className="h-4 w-4 animate-spin" />}
              Update Password
            </button>
          </form>
        </div>
      )}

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
