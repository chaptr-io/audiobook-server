import { Tabs } from '@base-ui/react/tabs';
import {
  Check,
  ChevronDown,
  ChevronRight,
  FileAudio,
  Folder,
  FolderSync,
  Info,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  buildOrganizationExamples,
  DEFAULT_ORGANIZATION_CONFIG,
  detectMatchingPresetId,
  isCustomOrganizationConfig,
  ORGANIZATION_PRESETS,
} from '../../lib/organizer-preview';
import type { BookNumberPadding, LibraryOrganizationConfig } from '../../types/api';
import { OrganizationTemplateEditor } from './LibraryOrganizationTemplatesPanel';

const PADDING_OPTIONS: Array<{ value: BookNumberPadding; label: string; hint: string }> = [
  { value: 'auto', label: 'Auto', hint: '01 / 001 (100+)' },
  { value: '2', label: '2 Digits', hint: '01, 01.5, 10' },
  { value: '3', label: '3 Digits', hint: '001, 001.5, 010' },
  { value: 'none', label: 'None', hint: '1, 1.5, 10' },
];

export function hasCustomTemplates(organization: LibraryOrganizationConfig): boolean {
  return detectMatchingPresetId(organization) === 'custom';
}

export function getSchemaSummarySubtitle(
  organization: LibraryOrganizationConfig,
  activePresetId: string,
  firstExamplePath?: string
): string {
  const preset = ORGANIZATION_PRESETS.find((p) => p.id === activePresetId);
  if (preset) return preset.description;
  return firstExamplePath || organization.seriesFolderTemplate;
}

interface LibraryOrganizationSchemaSectionProps {
  organization: LibraryOrganizationConfig;
  onChange: (
    updater:
      | LibraryOrganizationConfig
      | ((prev: LibraryOrganizationConfig) => LibraryOrganizationConfig)
  ) => void;
  expanded: boolean;
  onToggleExpanded: () => void;
  libraryNamePreview: string;
  validationError: string | null;
}

export function LibraryOrganizationSchemaSection({
  organization,
  onChange,
  expanded,
  onToggleExpanded,
  libraryNamePreview,
  validationError,
}: LibraryOrganizationSchemaSectionProps) {
  const activePresetId = useMemo(() => detectMatchingPresetId(organization), [organization]);
  const orgExamples = useMemo(
    () => buildOrganizationExamples(organization, libraryNamePreview),
    [organization, libraryNamePreview]
  );

  const [mode, setMode] = useState<'presets' | 'custom'>(() =>
    hasCustomTemplates(organization) || validationError ? 'custom' : 'presets'
  );
  const [showAllPreviewExamples, setShowAllPreviewExamples] = useState(false);
  const [showSmartTitleInfo, setShowSmartTitleInfo] = useState(false);

  const isOpen = expanded || Boolean(validationError);
  const activeMode: 'presets' | 'custom' = validationError ? 'custom' : mode;
  const activePreset = ORGANIZATION_PRESETS.find((p) => p.id === activePresetId);
  const summarySubtitle = getSchemaSummarySubtitle(
    organization,
    activePresetId,
    orgExamples[0]?.folderPath
  );

  // Split live preview into core examples (Series Book #1 + Standalone) and optional edge cases
  const { primaryExamples, edgeCaseExamples } = useMemo(() => {
    const isPrimary = (label: string) =>
      label.startsWith('Series Book #1') || label === 'Standalone Book';
    const primary = orgExamples.filter((ex) => isPrimary(ex.label));
    const edgeCases = orgExamples.filter((ex) => !isPrimary(ex.label));
    return { primaryExamples: primary, edgeCaseExamples: edgeCases };
  }, [orgExamples]);

  const visibleExamples = showAllPreviewExamples ? orgExamples : primaryExamples;

  return (
    <div className="overflow-hidden rounded-xl border border-stone-800 bg-stone-900/40">
      {/* Accordion Header */}
      <button
        type="button"
        onClick={onToggleExpanded}
        aria-expanded={isOpen}
        className="flex w-full items-center justify-between gap-3 px-3.5 py-3 text-left transition hover:bg-stone-900/70"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <FolderSync className="h-4 w-4 shrink-0 text-amber-400" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-stone-200">
                Folder &amp; File Organization
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                  activePresetId === 'custom'
                    ? 'bg-amber-500/15 text-amber-300'
                    : 'bg-stone-800 text-stone-300'
                }`}
              >
                {activePreset?.label ?? 'Custom'}
              </span>
              {validationError && (
                <span className="rounded-full bg-rose-500/20 px-2 py-0.5 text-[10px] font-medium text-rose-300">
                  Invalid
                </span>
              )}
            </div>
            <p className="mt-0.5 truncate text-[11px] text-stone-400">{summarySubtitle}</p>
          </div>
        </div>
        {isOpen ? (
          <ChevronDown className="h-4 w-4 shrink-0 text-stone-400" />
        ) : (
          <ChevronRight className="h-4 w-4 shrink-0 text-stone-400" />
        )}
      </button>

      {isOpen && (
        <div className="space-y-5 border-t border-stone-800/80 p-4">
          {/* 1. Mode Switcher + Reset */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Tabs.Root
              value={activeMode}
              onValueChange={(value) => {
                if (value === 'presets' || value === 'custom') setMode(value);
              }}
            >
              <Tabs.List
                aria-label="Organization editing mode"
                className="inline-flex rounded-xl border border-stone-800 bg-stone-950/70 p-0.5"
              >
                <Tabs.Tab
                  value="presets"
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60 ${
                    activeMode === 'presets'
                      ? 'bg-amber-500/15 text-amber-200 shadow-xs'
                      : 'text-stone-400 hover:text-stone-200'
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Presets
                </Tabs.Tab>
                <Tabs.Tab
                  value="custom"
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60 ${
                    activeMode === 'custom'
                      ? 'bg-amber-500/15 text-amber-200 shadow-xs'
                      : 'text-stone-400 hover:text-stone-200'
                  }`}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  Custom Templates
                  {activePresetId === 'custom' && (
                    <span
                      className="h-1.5 w-1.5 rounded-full bg-amber-400"
                      aria-label="Custom templates active"
                    />
                  )}
                </Tabs.Tab>
              </Tabs.List>
            </Tabs.Root>

            {isCustomOrganizationConfig(organization) && (
              <button
                type="button"
                onClick={() => {
                  onChange({ ...DEFAULT_ORGANIZATION_CONFIG });
                  setMode('presets');
                }}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-stone-800 bg-stone-950/70 px-2.5 py-1 text-[11px] font-medium text-stone-400 transition hover:border-amber-500/40 hover:text-amber-300"
              >
                <RotateCcw className="h-3 w-3" />
                Reset defaults
              </button>
            )}
          </div>

          {validationError && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-300">
              {validationError}
            </div>
          )}

          {/* 2. Mode Content: Presets OR Custom Templates */}
          {activeMode === 'presets' ? (
            <div className="space-y-2.5">
              {activePresetId === 'custom' ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
                  <span>
                    <strong>Using custom templates.</strong> Clicking any preset below will replace
                    your custom patterns.
                  </span>
                  <button
                    type="button"
                    onClick={() => setMode('custom')}
                    className="shrink-0 font-semibold text-amber-300 underline underline-offset-2 transition hover:text-amber-100"
                  >
                    Edit custom templates
                  </button>
                </div>
              ) : (
                <p className="text-[11px] text-stone-400">
                  Pick how folders and audio files are named when importing or running Organize
                  Files. Switch to{' '}
                  <button
                    type="button"
                    onClick={() => setMode('custom')}
                    className="font-medium text-amber-400 underline-offset-2 transition hover:text-amber-300 hover:underline"
                  >
                    Custom Templates
                  </button>{' '}
                  to fine-tune the raw patterns.
                </p>
              )}

              {showSmartTitleInfo && (
                <div
                  id="smart-title-info-panel"
                  className="space-y-2.5 rounded-xl border border-amber-500/30 bg-stone-950/90 p-3.5 text-[11px] text-stone-300"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-1.5 font-semibold text-amber-300">
                      <Info className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        How Smart Title (
                        <code className="font-mono text-amber-200">{'{distinct_title}'}</code>)
                        works
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowSmartTitleInfo(false)}
                      aria-label="Close Smart Title explanation"
                      className="rounded-md p-0.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-200"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <p className="leading-relaxed text-stone-400">
                    In series folders,{' '}
                    <code className="font-mono text-stone-200">{'{distinct_title}'}</code>{' '}
                    automatically strips out redundant parts of a book&apos;s title—such as the
                    series name, book number, and common genre tags (like &ldquo;Book 1&rdquo; or
                    &ldquo;A LitRPG Adventure&rdquo;). If nothing unique remains, the{' '}
                    <code className="font-mono text-stone-200">- Title</code> suffix is omitted
                    completely so folder names stay clean.
                  </p>

                  <div className="space-y-1.5 rounded-lg border border-stone-800/90 bg-stone-900/50 p-2.5">
                    <div>
                      <div className="font-medium text-stone-200">
                        1. Redundant title &rarr; omitted
                      </div>
                      <div className="text-[10px] text-stone-400">
                        Series: <span className="text-stone-300">He Who Fights with Monsters</span>,
                        Book 1, Title:{' '}
                        <span className="text-stone-300">He Who Fights with Monsters, Book 1</span>
                      </div>
                      <code className="mt-0.5 block break-words font-mono text-[10px] text-amber-300/90">
                        Author / He Who Fights with Monsters / He Who Fights with Monsters 01
                      </code>
                    </div>

                    <div className="border-t border-stone-800/80 pt-1.5">
                      <div className="font-medium text-stone-200">
                        2. Redundant prefix &rarr; stripped
                      </div>
                      <div className="text-[10px] text-stone-400">
                        Series: <span className="text-stone-300">Dune</span>, Book 2, Title:{' '}
                        <span className="text-stone-300">Dune 02: Dune Messiah</span>
                      </div>
                      <code className="mt-0.5 block break-words font-mono text-[10px] text-amber-300/90">
                        Author / Dune / Dune 02 - Dune Messiah
                      </code>
                    </div>

                    <div className="border-t border-stone-800/80 pt-1.5">
                      <div className="font-medium text-stone-200">
                        3. Distinct title &rarr; kept
                      </div>
                      <div className="text-[10px] text-stone-400">
                        Series: <span className="text-stone-300">Harry Potter</span>, Book 1, Title:{' '}
                        <span className="text-stone-300">The Sorcerer&apos;s Stone</span>
                      </div>
                      <code className="mt-0.5 block break-words font-mono text-[10px] text-amber-300/90">
                        Author / Harry Potter / Harry Potter 01 - The Sorcerer&apos;s Stone
                      </code>
                    </div>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {ORGANIZATION_PRESETS.map((preset) => {
                  const active = activePresetId === preset.id;
                  const isSmartTitlePreset = preset.id === 'series_smart_title';
                  return (
                    <div key={preset.id} className="relative">
                      <button
                        type="button"
                        onClick={() =>
                          onChange((prev) => ({
                            ...prev,
                            seriesFolderTemplate: preset.seriesFolderTemplate,
                            standaloneFolderTemplate: preset.standaloneFolderTemplate,
                            singleFileTemplate: preset.singleFileTemplate,
                            multiFileTemplate: preset.multiFileTemplate,
                          }))
                        }
                        className={`group flex h-full w-full flex-col items-start rounded-xl border px-3 py-2.5 text-left transition ${
                          active
                            ? 'border-amber-500/60 bg-amber-500/10'
                            : 'border-stone-800 bg-stone-950/60 hover:border-stone-700 hover:bg-stone-900/70'
                        }`}
                      >
                        <div
                          className={`flex w-full items-center justify-between gap-2 ${
                            isSmartTitlePreset ? 'pr-7' : ''
                          }`}
                        >
                          <span
                            className={`text-xs font-semibold ${
                              active
                                ? 'text-amber-200'
                                : 'text-stone-200 group-hover:text-stone-100'
                            }`}
                          >
                            {preset.label}
                          </span>
                          {active && <Check className="h-3.5 w-3.5 shrink-0 text-amber-400" />}
                        </div>
                        <span className="mt-0.5 text-[11px] text-stone-400">
                          {preset.description}
                        </span>
                      </button>

                      {isSmartTitlePreset && (
                        <button
                          type="button"
                          onClick={() => setShowSmartTitleInfo((v) => !v)}
                          aria-label="Learn how Smart Title works"
                          aria-expanded={showSmartTitleInfo}
                          aria-controls="smart-title-info-panel"
                          title="What does Smart Title / omits redundant title mean?"
                          className={`absolute top-2 right-2 flex h-6 w-6 items-center justify-center rounded-full border transition ${
                            showSmartTitleInfo
                              ? 'border-amber-500/60 bg-amber-500/20 text-amber-300'
                              : 'border-stone-700/80 bg-stone-900/80 text-stone-400 hover:border-amber-500/50 hover:text-amber-300'
                          }`}
                        >
                          <Info className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="rounded-lg border border-stone-800/80 bg-stone-950/60 px-3 py-2 text-[11px] text-stone-400">
                {activePreset ? (
                  <>
                    Currently using the{' '}
                    <strong className="text-stone-200">{activePreset.label}</strong> preset. Editing
                    any pattern below switches this library to{' '}
                    <strong className="text-amber-300">Custom</strong>.
                  </>
                ) : (
                  <>
                    <strong className="text-amber-300">Using custom templates.</strong> Switch to{' '}
                    <button
                      type="button"
                      onClick={() => setMode('presets')}
                      className="font-medium text-amber-400 underline-offset-2 transition hover:text-amber-300 hover:underline"
                    >
                      Presets
                    </button>{' '}
                    at any time to replace them with a built-in layout.
                  </>
                )}
              </div>
              <OrganizationTemplateEditor
                organization={organization}
                onChange={onChange}
                libraryNamePreview={libraryNamePreview}
              />
            </div>
          )}

          {/* 3. Live Preview (Folder + Audio Files Tree) */}
          <div className="space-y-2.5 rounded-xl border border-stone-800 bg-stone-950/80 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-stone-400">
                Live Preview
              </span>
              {edgeCaseExamples.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowAllPreviewExamples((v) => !v)}
                  className="text-[11px] font-medium text-amber-400/90 transition hover:text-amber-300"
                >
                  {showAllPreviewExamples
                    ? 'Show fewer examples'
                    : `Show ${edgeCaseExamples.length} more edge cases`}
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {visibleExamples.map((ex) => (
                <div
                  key={ex.label}
                  className="space-y-1.5 rounded-lg border border-stone-800/70 bg-stone-900/40 px-2.5 py-2"
                >
                  <div className="text-[10px] font-medium text-stone-400">{ex.label}</div>
                  <div className="flex items-start gap-1.5">
                    <Folder className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                    <span className="break-all font-mono text-[11px] text-amber-300/90">
                      {ex.folderPath}
                    </span>
                  </div>
                  {organization.renameAudioFiles && ex.sampleFiles.length > 0 ? (
                    <div className="ml-1.5 space-y-1 border-l border-stone-800 pl-2.5">
                      {ex.sampleFiles.map((file) => (
                        <div key={file} className="flex items-start gap-1.5">
                          <FileAudio className="mt-0.5 h-3 w-3 shrink-0 text-stone-500" />
                          <span className="break-all font-mono text-[10px] text-stone-400">
                            {file}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="ml-1.5 border-l border-stone-800 pl-2.5 text-[10px] italic text-stone-500">
                      Audio files kept with original names
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* 4. Shared Options (Padding + Behavior) */}
          <div className="space-y-4 border-t border-stone-800/70 pt-4">
            <div className="space-y-1.5">
              <span className="block text-xs font-semibold text-stone-200">
                Book Number Leading Zeros
              </span>
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                {PADDING_OPTIONS.map((opt) => {
                  const active = organization.bookNumberPadding === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() =>
                        onChange((prev) => ({ ...prev, bookNumberPadding: opt.value }))
                      }
                      className={`rounded-lg border px-2.5 py-1.5 text-left transition ${
                        active
                          ? 'border-amber-500/60 bg-amber-500/10 text-stone-100'
                          : 'border-stone-800 bg-stone-950/60 text-stone-400 hover:border-stone-700 hover:text-stone-200'
                      }`}
                    >
                      <div className="text-[11px] font-semibold">{opt.label}</div>
                      <div className="font-mono text-[10px] text-stone-500">{opt.hint}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="divide-y divide-stone-800/70 rounded-xl border border-stone-800/80 bg-stone-950/40">
              <label className="flex cursor-pointer items-start gap-2.5 px-3 py-2.5 text-xs">
                <input
                  id="library-form-rename-audio-files"
                  name="renameAudioFiles"
                  type="checkbox"
                  checked={organization.renameAudioFiles}
                  onChange={(e) =>
                    onChange((prev) => ({
                      ...prev,
                      renameAudioFiles: e.target.checked,
                    }))
                  }
                  className="mt-0.5 h-4 w-4 rounded border-stone-700 bg-stone-900 accent-amber-500"
                />
                <span>
                  <strong className="block text-xs font-medium text-stone-200">
                    Rename audio files inside book folders
                  </strong>
                  <span className="text-[11px] text-stone-500">
                    Matches audio filenames to their parent folder while preserving file extensions.
                  </span>
                </span>
              </label>

              <label className="flex cursor-pointer items-start gap-2.5 px-3 py-2.5 text-xs">
                <input
                  id="library-form-group-multi-author-series"
                  name="groupMultiAuthorSeries"
                  type="checkbox"
                  checked={organization.groupMultiAuthorSeries}
                  onChange={(e) =>
                    onChange((prev) => ({
                      ...prev,
                      groupMultiAuthorSeries: e.target.checked,
                    }))
                  }
                  className="mt-0.5 h-4 w-4 rounded border-stone-700 bg-stone-900 accent-amber-500"
                />
                <span>
                  <strong className="block text-xs font-medium text-stone-200">
                    Group multi-author series under one author
                  </strong>
                  <span className="text-[11px] text-stone-500">
                    Keeps books in a shared series together under the series&apos;s most common
                    primary author.
                  </span>
                </span>
              </label>

              <label className="flex cursor-pointer items-start gap-2.5 px-3 py-2.5 text-xs">
                <input
                  id="library-form-clean-empty-folders"
                  name="cleanEmptyFolders"
                  type="checkbox"
                  checked={organization.cleanEmptyFolders}
                  onChange={(e) =>
                    onChange((prev) => ({
                      ...prev,
                      cleanEmptyFolders: e.target.checked,
                    }))
                  }
                  className="mt-0.5 h-4 w-4 rounded border-stone-700 bg-stone-900 accent-amber-500"
                />
                <span>
                  <strong className="block text-xs font-medium text-stone-200">
                    Clean up empty source folders after moving
                  </strong>
                  <span className="text-[11px] text-stone-500">
                    Removes empty directories left behind after books are reorganized.
                  </span>
                </span>
              </label>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
