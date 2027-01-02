import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { DEFAULT_READER_SETTINGS, type ReaderSettingsValue } from '../../lib/reader-settings';
import { LockableSlider } from '../settings/LockableSlider';
import { Modal } from '../ui/Modal';

export { DEFAULT_READER_SETTINGS, type ReaderSettingsValue };

interface ReaderSettingsModalProps {
  isOpen: boolean;
  value: ReaderSettingsValue;
  hasAudio?: boolean;
  isFixedLayout?: boolean;
  onChange: (next: ReaderSettingsValue) => void;
  onClose: () => void;
}

export function ReaderSettingsModal({
  isOpen,
  value,
  hasAudio = true,
  isFixedLayout = false,
  onChange,
  onClose,
}: ReaderSettingsModalProps) {
  const { t } = useTranslation('book');
  const update = <K extends keyof ReaderSettingsValue>(key: K, val: ReaderSettingsValue[K]) => {
    onChange({ ...value, [key]: val });
  };

  if (!isOpen) return null;

  return (
    <Modal
      onClose={onClose}
      ariaLabel={t('reader.settingsTitle')}
      variant="sheet"
      backdropClassName="animate-backdrop-in"
      panelClassName="animate-modal-in max-w-md rounded-t-2xl border border-stone-800 bg-stone-900 theme-sheet-shadow sm:rounded-2xl"
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-stone-800 px-4 py-3">
        <span className="text-sm font-semibold text-stone-100">{t('reader.settingsTitle')}</span>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('reader.closeSettings')}
          className="inline-flex h-8 w-8 items-center justify-center rounded-full text-stone-400 transition hover:bg-stone-800 hover:text-stone-100"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4 text-sm text-stone-200">
        {/* Theme Mode */}
        <div className="space-y-2">
          <span className="block text-xs font-semibold uppercase tracking-wide text-stone-400">
            {t('reader.pageTheme')}
          </span>
          <div className="grid grid-cols-4 gap-2">
            {(
              [
                ['app', t('reader.themeApp')],
                ['sepia', t('reader.themeSepia')],
                ['light', t('reader.themeLight')],
                ['dark', t('reader.themeDark')],
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                onClick={() => update('themeMode', mode)}
                className={`rounded-xl border px-3 py-2 text-xs font-medium transition ${
                  value.themeMode === mode
                    ? 'border-amber-500 bg-amber-500/15 text-amber-300'
                    : 'border-stone-800 bg-stone-900/70 text-stone-300 hover:border-stone-700'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Reflowable Typography & Layout Controls (hidden for fixed-layout PDF / CBZ) */}
        {!isFixedLayout && (
          <>
            {/* Font Family */}
            <div className="space-y-2">
              <span className="block text-xs font-semibold uppercase tracking-wide text-stone-400">
                {t('reader.fontFamily')}
              </span>
              <div className="grid grid-cols-4 gap-2">
                {(
                  [
                    ['serif', t('reader.fontSerif')],
                    ['sans', t('reader.fontSans')],
                    ['mono', t('reader.fontMono')],
                    ['publisher', t('reader.fontPublisher')],
                  ] as const
                ).map(([family, label]) => (
                  <button
                    key={family}
                    type="button"
                    onClick={() => update('fontFamily', family)}
                    className={`rounded-xl border px-3 py-2 text-xs font-medium transition ${
                      value.fontFamily === family
                        ? 'border-amber-500 bg-amber-500/15 text-amber-300'
                        : 'border-stone-800 bg-stone-900/70 text-stone-300 hover:border-stone-700'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Font Size */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="reader-font-size"
                  className="text-xs font-semibold uppercase tracking-wide text-stone-400"
                >
                  {t('reader.fontSize')}
                </label>
                <span className="text-xs font-medium tabular-nums text-stone-300">
                  {value.fontSize}%
                </span>
              </div>
              <LockableSlider
                id="reader-font-size"
                min={70}
                max={200}
                step={5}
                value={value.fontSize}
                onChange={(e) => update('fontSize', Number(e.target.value))}
                lockLabel={t('reader.fontSizeLockLabel')}
                size="sm"
              />
            </div>

            {/* Line Height */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="reader-line-height"
                  className="text-xs font-semibold uppercase tracking-wide text-stone-400"
                >
                  {t('reader.lineSpacing')}
                </label>
                <span className="text-xs font-medium tabular-nums text-stone-300">
                  {value.lineHeight.toFixed(1)}×
                </span>
              </div>
              <LockableSlider
                id="reader-line-height"
                min={1.2}
                max={2.2}
                step={0.1}
                value={value.lineHeight}
                onChange={(e) => update('lineHeight', Number(e.target.value))}
                lockLabel={t('reader.lineSpacingLockLabel')}
                size="sm"
              />
            </div>

            {/* Layout & Margins */}
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <span className="block text-xs font-semibold uppercase tracking-wide text-stone-400">
                  {t('reader.readingFlow')}
                </span>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      ['paginated', t('reader.flowPages')],
                      ['scrolled', t('reader.flowScroll')],
                    ] as const
                  ).map(([flow, label]) => (
                    <button
                      key={flow}
                      type="button"
                      onClick={() => update('flow', flow)}
                      className={`rounded-xl border px-2.5 py-2 text-xs font-medium transition ${
                        value.flow === flow
                          ? 'border-amber-500 bg-amber-500/15 text-amber-300'
                          : 'border-stone-800 bg-stone-900/70 text-stone-300 hover:border-stone-700'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <span className="block text-xs font-semibold uppercase tracking-wide text-stone-400">
                  {t('reader.margins')}
                </span>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      ['narrow', t('reader.marginSmall')],
                      ['medium', t('reader.marginMedium')],
                      ['wide', t('reader.marginLarge')],
                    ] as const
                  ).map(([margin, label]) => (
                    <button
                      key={margin}
                      type="button"
                      onClick={() => update('marginSize', margin)}
                      className={`rounded-xl border px-2 py-2 text-xs font-medium transition ${
                        value.marginSize === margin
                          ? 'border-amber-500 bg-amber-500/15 text-amber-300'
                          : 'border-stone-800 bg-stone-900/70 text-stone-300 hover:border-stone-700'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </>
        )}

        {/* Audio Sync Mode */}
        {hasAudio && (
          <div className="space-y-2 border-t border-stone-800 pt-4">
            <span className="block text-xs font-semibold uppercase tracking-wide text-stone-400">
              {t('reader.audioSyncTitle')}
            </span>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  ['off', t('reader.audioSyncOff')],
                  ['forward', t('reader.audioSyncForward')],
                  ['bidirectional', t('reader.audioSyncBidirectional')],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => update('autoSync', mode)}
                  className={`rounded-xl border px-2.5 py-2 text-xs font-medium transition ${
                    value.autoSync === mode
                      ? 'border-amber-500 bg-amber-500/15 text-amber-300'
                      : 'border-stone-800 bg-stone-900/70 text-stone-300 hover:border-stone-700'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <p className="text-xs text-stone-400">
              {value.autoSync === 'off'
                ? t('reader.audioSyncOffHelp')
                : value.autoSync === 'forward'
                  ? t('reader.audioSyncForwardHelp')
                  : t('reader.audioSyncBidirectionalHelp')}
            </p>
          </div>
        )}
      </div>
    </Modal>
  );
}
