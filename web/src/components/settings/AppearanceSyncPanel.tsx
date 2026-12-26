import { CheckCircle2, Cloud, CloudOff, Monitor, Smartphone } from 'lucide-react';
import { useState } from 'react';
import {
  type AppearanceSyncMode,
  areAppearancesEqual,
  resolveRemoteAppearanceForMode,
} from '../../context/player/preferences';
import { isNativeAndroid } from '../../lib/native-bridge';
import type { ThemeStyleSettings } from '../../lib/theme-style';
import {
  getVisualThemeDefinition,
  type SavedCustomVisualTheme,
  type VisualThemeId,
} from '../../lib/themes';
import type { PlayerPreferences } from '../../types/api';
import { RadioButtonOption, RadioGroup } from '../ui/RadioGroup';
import { SettingsPanel } from './SettingsPanel';

export function getAppearanceSyncLabel(mode: AppearanceSyncMode, isAndroid: boolean): string {
  switch (mode) {
    case 'all':
      return 'All devices';
    case 'platform':
      return isAndroid ? 'Android only' : 'Web only';
    case 'local':
      return 'This device only';
  }
}

export function getAppearanceSyncDescription(mode: AppearanceSyncMode, isAndroid: boolean): string {
  switch (mode) {
    case 'all':
      return 'Theme and style sync across all your Web and Android devices; favorites and custom themes sync across your account.';
    case 'platform':
      return isAndroid
        ? 'Theme and style sync across your Android devices (separate from Web); favorites and custom themes sync across your account.'
        : 'Theme and style sync across your Web browsers (separate from Android); favorites and custom themes sync across your account.';
    case 'local':
      return 'Theme and style are saved locally on this device; favorites and custom themes sync across your account.';
  }
}

export interface AppearanceSyncPanelProps {
  mode: AppearanceSyncMode;
  theme: VisualThemeId;
  themeStyle: ThemeStyleSettings;
  customThemes: SavedCustomVisualTheme[];
  remotePreferencesSnapshot: PlayerPreferences | null;
  onSetMode: (mode: AppearanceSyncMode, strategy?: 'pull' | 'push') => void;
}

export function AppearanceSyncPanel({
  mode,
  theme,
  themeStyle,
  customThemes,
  remotePreferencesSnapshot,
  onSetMode,
}: AppearanceSyncPanelProps) {
  const isAndroid = isNativeAndroid();
  const [pendingMode, setPendingMode] = useState<Exclude<AppearanceSyncMode, 'local'> | null>(null);

  const handleSelectMode = (nextMode: AppearanceSyncMode) => {
    if (nextMode === mode) {
      setPendingMode(null);
      return;
    }
    if (nextMode === 'local') {
      setPendingMode(null);
      onSetMode('local');
      return;
    }
    if (remotePreferencesSnapshot) {
      const remoteAppearance = resolveRemoteAppearanceForMode(
        remotePreferencesSnapshot,
        isAndroid,
        nextMode
      );
      if (!areAppearancesEqual(remoteAppearance, { theme, themeStyle })) {
        setPendingMode(nextMode);
        return;
      }
    }
    setPendingMode(null);
    onSetMode(nextMode, 'pull');
  };

  const pendingRemoteAppearance =
    pendingMode && remotePreferencesSnapshot
      ? resolveRemoteAppearanceForMode(remotePreferencesSnapshot, isAndroid, pendingMode)
      : null;
  const pendingRemoteThemeDef = pendingRemoteAppearance
    ? getVisualThemeDefinition(pendingRemoteAppearance.theme, customThemes)
    : null;
  const currentThemeDef = getVisualThemeDefinition(theme, customThemes);

  const PlatformIcon = isAndroid ? Smartphone : Monitor;
  const platformLabel = isAndroid ? 'Android only' : 'Web only';
  const platformHint = isAndroid
    ? 'Sync theme & style across Android devices, separate from Web.'
    : 'Sync theme & style across Web browsers, separate from Android.';

  const options: {
    id: AppearanceSyncMode;
    label: string;
    description: string;
    Icon: typeof Cloud;
  }[] = [
    {
      id: 'all',
      label: 'All devices',
      description: 'Sync theme & style across both Web and Android.',
      Icon: Cloud,
    },
    {
      id: 'platform',
      label: platformLabel,
      description: platformHint,
      Icon: PlatformIcon,
    },
    {
      id: 'local',
      label: 'This device only',
      description: 'Keep theme & style local to this device.',
      Icon: CloudOff,
    },
  ];

  return (
    <SettingsPanel
      title="Appearance Sync"
      summary={getAppearanceSyncLabel(mode, isAndroid)}
      bodyClassName="space-y-3 p-4"
    >
      <p className="text-xs text-stone-400">
        Choose how your color theme and surface style sync on this device. Custom themes and
        favorites always sync across your account.
      </p>

      <RadioGroup
        value={pendingMode ?? mode}
        onValueChange={handleSelectMode}
        ariaLabel="Appearance sync scope"
        className="grid grid-cols-1 gap-2 sm:grid-cols-3"
      >
        {options.map(({ id, label, description, Icon }) => {
          const isSelected = (pendingMode ?? mode) === id;
          return (
            <RadioButtonOption
              key={id}
              value={id}
              className={`flex cursor-pointer flex-col gap-1.5 rounded-xl border p-3 text-left transition ${
                isSelected
                  ? 'border-amber-500 bg-amber-500/10 ring-1 ring-amber-500/30'
                  : 'border-stone-800 bg-stone-950/60 hover:border-stone-700 hover:bg-stone-900/80'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-stone-100">
                  <Icon
                    className={`h-3.5 w-3.5 shrink-0 ${
                      isSelected ? 'text-amber-400' : 'text-stone-400'
                    }`}
                    aria-hidden="true"
                  />
                  <span>{label}</span>
                </span>
                {mode === id && (
                  <CheckCircle2
                    className="h-3.5 w-3.5 shrink-0 text-amber-400"
                    aria-hidden="true"
                  />
                )}
              </div>
              <p className="text-[11px] leading-relaxed text-stone-400">{description}</p>
            </RadioButtonOption>
          );
        })}
      </RadioGroup>

      {pendingMode && pendingRemoteThemeDef && (
        <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 space-y-2.5">
          <p className="text-xs leading-relaxed text-stone-200">
            Your synced{' '}
            <span className="font-semibold">{getAppearanceSyncLabel(pendingMode, isAndroid)}</span>{' '}
            look uses{' '}
            <span className="font-semibold text-amber-300">{pendingRemoteThemeDef.name}</span>,
            while this device is using{' '}
            <span className="font-semibold text-stone-100">{currentThemeDef.name}</span>. Which
            would you like to keep?
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const target = pendingMode;
                setPendingMode(null);
                onSetMode(target, 'pull');
              }}
              className="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400"
            >
              Use synced look ({pendingRemoteThemeDef.name})
            </button>
            <button
              type="button"
              onClick={() => {
                const target = pendingMode;
                setPendingMode(null);
                onSetMode(target, 'push');
              }}
              className="rounded-lg border border-stone-700 bg-stone-900 px-3 py-1.5 text-xs font-medium text-stone-100 transition hover:border-amber-500/50 hover:text-amber-300"
            >
              Push this device&apos;s look
            </button>
            <button
              type="button"
              onClick={() => setPendingMode(null)}
              className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-stone-400 transition hover:text-stone-200"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </SettingsPanel>
  );
}
