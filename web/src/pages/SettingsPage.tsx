import {
  ArrowRight,
  Bell,
  BookOpen,
  CheckCircle2,
  Eye,
  EyeOff,
  Globe,
  Headphones,
  KeyRound,
  Laptop,
  Loader2,
  Palette,
  Search,
  SlidersHorizontal,
  Smartphone,
  Trash2,
  Volume2,
} from 'lucide-react';
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { ConnectedAudioSettingsSection } from '../components/admin/AudioSettingsSection';
import { CustomSearchLinksSection } from '../components/admin/CustomSearchLinksSection';
import { ConnectedPlaybackSettingsSection } from '../components/admin/PlaybackSettingsSection';
import { ConnectedToneSettingsSection } from '../components/admin/ToneSettingsSection';
import {
  getAppearanceSyncDescription,
  getAppearanceSyncLabel,
} from '../components/settings/AppearanceSyncPanel';
import { HardcoverSettingsTab } from '../components/settings/HardcoverSettingsTab';
import { SettingsPanel } from '../components/settings/SettingsPanel';
import { SegmentedTabs } from '../components/ui/SegmentedTabs';
import { Select, type SelectOption } from '../components/ui/Select';
import { PageHeader } from '../components/ui/PageHeader';
import { useAuth } from '../context/AuthContext';
import type { PlayerPreferencesPatch } from '../context/PlayerContext';
import type { AppearanceSyncMode } from '../context/player/preferences';
import {
  getActiveResolvedLocale,
  LOCALE_ENDONYMS,
  SUPPORTED_LOCALES,
  type UiLocalePreference,
} from '../i18n';
import { localizeServerError } from '../i18n/server-messages';
import { authApi } from '../lib/api/auth';
import { ApiError } from '../lib/api/client';
import { useFormAriaInvalid } from '../lib/form-validation';
import { formatRelativeTime } from '../lib/format';
import { isNativeAndroid } from '../lib/native-bridge';
import { useAppQuery, useAppQueryClient } from '../lib/query-client';
import { queryKeys } from '../lib/query-keys';
import {
  setReloadDiagnosticsEnabled,
  useReloadDiagnosticsEnabled,
} from '../lib/reload-diagnostics';
import {
  getVisualThemeDefinition,
  loadVisualThemePresets,
  type SavedCustomVisualTheme,
  type VisualThemeId,
} from '../lib/themes';
import type { BatchJob, CustomSearchLink, SearchLinkLayoutItem, Session } from '../types/api';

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
  uiLocale: UiLocalePreference;
  theme: VisualThemeId;
  customThemes: SavedCustomVisualTheme[];
  appearanceSyncMode: AppearanceSyncMode;
  customSearchLinks: CustomSearchLink[];
  searchLinksLayout: SearchLinkLayoutItem[] | null;
  onUpdatePreferences: (patch: PlayerPreferencesPatch) => void;
  onBatchJobStarted?: (job: BatchJob) => void;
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
  uiLocale,
  theme,
  customThemes,
  appearanceSyncMode,
  customSearchLinks,
  searchLinksLayout,
  onUpdatePreferences,
  onBatchJobStarted,
}: SettingsPageProps) {
  const { t } = useTranslation(['settings', 'common']);
  const { user, logout } = useAuth();
  const queryClient = useAppQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = parseSettingsTab(searchParams.get('tab'));
  const transitionInputId = useId();
  const uiLocaleSelectId = useId();
  const reloadDiagnosticsInputId = useId();
  const reloadDiagnosticsEnabled = useReloadDiagnosticsEnabled();

  // Display preferences state
  const [transitionInput, setTransitionInput] = useState(String(pageTransitionMs));
  const [transitionError, setTransitionError] = useState<string | null>(null);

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
  const sessionsQuery = useAppQuery<Session[]>({
    queryKey: queryKeys.settings.sessions(),
    queryFn: async () => sortSessionsByLastActive((await authApi.listSessions()).sessions),
    staleTime: 0,
  });
  const sessions = sessionsQuery.data ?? [];
  const loading = sessionsQuery.isLoading && !sessionsQuery.data;
  const [, setThemePresetsReady] = useState(false);

  useEffect(() => {
    let active = true;
    void loadVisualThemePresets().then(() => {
      if (active) setThemePresetsReady(true);
    });
    return () => {
      active = false;
    };
  }, []);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [actionSessionsError, setActionSessionsError] = useState<string | null>(null);
  const sessionsError =
    actionSessionsError ??
    (sessionsQuery.isError
      ? sessionsQuery.error instanceof ApiError
        ? sessionsQuery.error.message
        : 'Failed to load sessions'
      : null);

  // Change password state
  const [currentPassword, setCurrentPassword] = useState('');
  const passwordFormRef = useRef<HTMLFormElement>(null);
  useFormAriaInvalid(passwordFormRef);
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

  const handleRevoke = async (session: Session) => {
    setRevokingId(session.id);
    setActionSessionsError(null);
    try {
      await authApi.revokeSession(session.id);
      if (session.isCurrent) {
        await logout();
        return;
      }
      queryClient.setQueryData<Session[]>(queryKeys.settings.sessions(), (prev) =>
        (prev ?? []).filter((s) => s.id !== session.id)
      );
    } catch (err) {
      setActionSessionsError(err instanceof ApiError ? err.message : 'Failed to revoke session');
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
      const res = await authApi.changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      queryClient.setQueryData<Session[]>(queryKeys.settings.sessions(), (prev) =>
        (prev ?? []).filter((s) => s.isCurrent)
      );
      setPasswordSuccess(
        res.revokedOtherSessions > 0
          ? `Password updated. Signed out of ${res.revokedOtherSessions} other ${
              res.revokedOtherSessions === 1 ? 'device' : 'devices'
            }.`
          : 'Password updated.'
      );
    } catch (err) {
      setPasswordError(
        err instanceof ApiError
          ? localizeServerError(err.code, err.message)
          : 'Failed to update password'
      );
    } finally {
      setChangingPassword(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        singleRow
        innerClassName="mx-auto max-w-6xl"
        left={
          <>
            <h1 className="truncate text-lg font-bold text-stone-100">{t('settings:title')}</h1>
            {user && (
              <span className="rounded-full bg-stone-800 px-2 py-0.5 text-[11px] font-medium text-stone-300">
                {user.username}
              </span>
            )}
          </>
        }
      />

      <div className="mx-auto max-w-6xl space-y-5">
        <SegmentedTabs
          ariaLabel={t('settings:title')}
          activeTab={activeTab}
          onChange={setActiveTab}
          listClassName="grid-cols-3 sm:grid-cols-5 xl:grid-cols-9"
          tabs={[
            {
              id: 'playback',
              label: t('settings:tabs.playback'),
              icon: <Headphones className="h-3.5 w-3.5 shrink-0 text-amber-400" />,
            },
            {
              id: 'audio',
              label: t('settings:tabs.audio'),
              icon: <Volume2 className="h-3.5 w-3.5 shrink-0 text-amber-400" />,
            },
            {
              id: 'sleep-timer',
              label: t('settings:tabs.sleepTimer'),
              icon: <Bell className="h-3.5 w-3.5 shrink-0 text-amber-400" />,
            },
            {
              id: 'display',
              label: t('settings:tabs.display'),
              icon: <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-amber-400" />,
            },
            {
              id: 'search-links',
              label: t('settings:tabs.searchLinks'),
              icon: <Search className="h-3.5 w-3.5 shrink-0 text-amber-400" />,
            },
            {
              id: 'hardcover',
              label: t('settings:tabs.hardcover'),
              icon: <BookOpen className="h-3.5 w-3.5 shrink-0 text-amber-400" />,
            },
            {
              id: 'devices',
              label: t('settings:tabs.devices'),
              icon: <Laptop className="h-3.5 w-3.5 shrink-0 text-amber-400" />,
            },
            {
              id: 'password',
              label: t('settings:tabs.password'),
              icon: <KeyRound className="h-3.5 w-3.5 shrink-0 text-amber-400" />,
            },
          ]}
        />

        {/* Active Tab Content */}
        {activeTab === 'playback' ? (
          <ConnectedPlaybackSettingsSection />
        ) : activeTab === 'audio' ? (
          <ConnectedAudioSettingsSection onBatchJobStarted={onBatchJobStarted} />
        ) : activeTab === 'sleep-timer' ? (
          <ConnectedToneSettingsSection />
        ) : activeTab === 'search-links' ? (
          <CustomSearchLinksSection
            links={customSearchLinks}
            layout={searchLinksLayout}
            onChange={onUpdatePreferences}
          />
        ) : activeTab === 'hardcover' ? (
          <HardcoverSettingsTab />
        ) : activeTab === 'display' ? (
          <div className="space-y-4">
            <SettingsPanel
              title={t('settings:display.languageTitle')}
              summary={
                uiLocale === 'auto'
                  ? getActiveResolvedLocale().toUpperCase()
                  : uiLocale === 'pseudo'
                    ? 'PSEUDO'
                    : uiLocale.toUpperCase()
              }
              bodyClassName="space-y-3 p-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <Globe className="h-4 w-4 shrink-0 text-amber-400" />
                    <label
                      htmlFor={uiLocaleSelectId}
                      className="text-sm font-medium text-stone-100"
                    >
                      {t('settings:display.languageLabel')}
                    </label>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-stone-400">
                    {t('settings:display.languageDescription')}
                  </p>
                </div>
                <Select<UiLocalePreference>
                  id={uiLocaleSelectId}
                  value={uiLocale}
                  onChange={(value) => onUpdatePreferences({ uiLocale: value })}
                  size="sm"
                  align="right"
                  ariaLabel={t('settings:display.languageLabel')}
                  options={
                    [
                      {
                        value: 'auto',
                        label: t('settings:display.languageAuto', {
                          resolved: LOCALE_ENDONYMS[getActiveResolvedLocale()],
                        }),
                      },
                      ...SUPPORTED_LOCALES.map((loc) => ({
                        value: loc,
                        label: LOCALE_ENDONYMS[loc],
                      })),
                      ...(import.meta.env.DEV
                        ? [
                            {
                              value: 'pseudo' as const,
                              label: t('settings:display.languagePseudo'),
                            },
                          ]
                        : []),
                    ] satisfies ReadonlyArray<SelectOption<UiLocalePreference>>
                  }
                />
              </div>
            </SettingsPanel>

            <SettingsPanel
              title={t('settings:display.pageTransitionsTitle')}
              summary={pageTransitionMs === 0 ? 'Off' : `${pageTransitionMs}ms`}
              bodyClassName="space-y-3 p-4"
            >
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
                  disabled={
                    !transitionInput.trim() || Number(transitionInput.trim()) === pageTransitionMs
                  }
                  className="rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1 text-xs font-medium text-stone-200 transition hover:border-amber-500/50 hover:text-amber-300 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Apply
                </button>
              </form>
              {transitionError && <p className="text-xs text-rose-300">{transitionError}</p>}
              <p className="text-[11px] leading-relaxed text-stone-500">
                System Reduced Motion preferences always disable page animations regardless of this
                setting.
              </p>
            </SettingsPanel>

            {(() => {
              const activeThemeDef = getVisualThemeDefinition(theme, customThemes);
              const { swatch } = activeThemeDef;
              return (
                <SettingsPanel
                  title={t('settings:display.visualThemeTitle')}
                  summary={activeThemeDef.name}
                  bodyClassName="p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <span
                        className="relative flex h-9 w-9 shrink-0 items-end justify-end overflow-hidden rounded-lg p-1"
                        style={{
                          backgroundColor: swatch.bg,
                          border: `1px solid ${swatch.border}`,
                        }}
                      >
                        <span
                          className="absolute inset-x-0 bottom-0 h-3"
                          style={{ backgroundColor: swatch.surface }}
                        />
                        <span
                          className="relative h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: swatch.accent }}
                        />
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-medium text-stone-100">
                            {t('settings:display.visualThemeLabel')}
                          </p>
                          <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-300">
                            {activeThemeDef.name}
                          </span>
                          <span className="rounded-full border border-stone-700/80 bg-stone-950/70 px-2 py-0.5 text-[11px] font-medium text-stone-300">
                            {getAppearanceSyncLabel(appearanceSyncMode, isNativeAndroid())}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs leading-relaxed text-stone-400">
                          {activeThemeDef.description}.{' '}
                          {getAppearanceSyncDescription(appearanceSyncMode, isNativeAndroid())}
                        </p>
                      </div>
                    </div>
                    <Link
                      to="/themes"
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-950 px-3 py-1.5 text-xs font-medium text-stone-200 transition hover:border-amber-500/50 hover:text-amber-300"
                    >
                      <Palette className="h-3.5 w-3.5 text-amber-400" />
                      <span>{t('settings:display.openThemes')}</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                </SettingsPanel>
              );
            })()}

            <SettingsPanel
              title={t('settings:display.diagnosticsTitle')}
              summary={
                reloadDiagnosticsEnabled ? t('settings:display.on') : t('settings:display.off')
              }
              bodyClassName="p-4"
            >
              <label
                htmlFor={reloadDiagnosticsInputId}
                className="flex cursor-pointer items-start justify-between gap-4"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium text-stone-100">
                    {t('settings:display.reloadDiagnosticsHeading')}
                  </p>
                  <p className="mt-0.5 text-xs leading-relaxed text-stone-400">
                    {t('settings:display.reloadDiagnosticsBody')}
                  </p>
                </div>
                <span className="relative mt-0.5 inline-flex shrink-0 items-center">
                  <input
                    id={reloadDiagnosticsInputId}
                    name="reloadDiagnosticsEnabled"
                    type="checkbox"
                    checked={reloadDiagnosticsEnabled}
                    onChange={(e) => setReloadDiagnosticsEnabled(e.target.checked)}
                    className="peer sr-only"
                  />
                  <span className="h-6 w-11 rounded-full border border-stone-700 bg-stone-950 transition peer-checked:border-amber-500/60 peer-checked:bg-amber-500/80 peer-focus-visible:ring-2 peer-focus-visible:ring-amber-400/50" />
                  <span className="pointer-events-none absolute left-0.5 h-5 w-5 rounded-full bg-stone-300 shadow transition-transform peer-checked:translate-x-5 peer-checked:bg-stone-950" />
                </span>
              </label>
            </SettingsPanel>
          </div>
        ) : activeTab === 'devices' ? (
          <SettingsPanel
            title={t('settings:devices.title')}
            summary={loading ? '…' : `${sessions.length}`}
            bodyClassName="space-y-3 p-4"
          >
            {sessionsError && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
                {sessionsError}
              </div>
            )}

            {loading ? (
              <div className="flex h-32 items-center justify-center">
                <Loader2 className="h-6 w-6 animate-spin text-amber-400" />
              </div>
            ) : sessions.length === 0 ? (
              <p className="py-8 text-center text-sm text-stone-400">
                {t('settings:devices.empty')}
              </p>
            ) : (
              <div className="space-y-2.5">
                {sessions.map((s) => {
                  const name = s.deviceName || t('settings:devices.unnamed');
                  const isMobile = /iphone|ipad|android|mobile|ios/i.test(
                    `${name} ${s.userAgent ?? ''}`
                  );
                  return (
                    <div
                      key={s.id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-stone-800 bg-stone-950/60 px-4 py-3"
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
                                {t('settings:devices.thisDevice')}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-stone-500">
                            {t('settings:devices.lastActive', {
                              last: formatRelativeTime(s.lastUsedAt),
                              created: formatRelativeTime(s.createdAt),
                            })}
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
                        {t('settings:devices.revoke')}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </SettingsPanel>
        ) : (
          <SettingsPanel title={t('settings:password.title')} bodyClassName="p-4 sm:p-5">
            <form
              ref={passwordFormRef}
              onSubmit={handleChangePassword}
              className="max-w-lg space-y-4"
            >
              <PasswordField
                label={t('settings:password.currentLabel')}
                value={currentPassword}
                onChange={setCurrentPassword}
                show={showCurrent}
                onToggleShow={() => setShowCurrent((v) => !v)}
                autoComplete="current-password"
                placeholder="••••••••"
              />

              <PasswordField
                label={t('settings:password.newLabel')}
                value={newPassword}
                onChange={setNewPassword}
                show={showNew}
                onToggleShow={() => setShowNew((v) => !v)}
                autoComplete="new-password"
                placeholder={t('settings:password.newPlaceholder')}
                minLength={8}
              />

              <PasswordField
                label={t('settings:password.confirmLabel')}
                value={confirmPassword}
                onChange={setConfirmPassword}
                show={showConfirm}
                onToggleShow={() => setShowConfirm((v) => !v)}
                autoComplete="new-password"
                placeholder={t('settings:password.confirmPlaceholder')}
                minLength={8}
              />

              <p className="text-xs text-stone-400">{t('settings:password.signOutNote')}</p>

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
                {t('settings:password.updateButton')}
              </button>
            </form>
          </SettingsPanel>
        )}
      </div>
    </div>
  );
}
