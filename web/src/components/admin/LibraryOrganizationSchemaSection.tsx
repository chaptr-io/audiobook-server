import {
  Check,
  ChevronDown,
  ChevronRight,
  Filter,
  FolderSync,
  Info,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  buildOrganizationExamples,
  DEFAULT_ORGANIZATION_CONFIG,
  detectMatchingPresetId,
  isCustomOrganizationConfig,
  MULTI_FILE_TOKENS,
  normalizeDistinctTitleFiltersClient,
  ORGANIZATION_PRESETS,
  SERIES_FOLDER_TOKENS,
  SINGLE_FILE_TOKENS,
  STANDALONE_FOLDER_TOKENS,
} from '../../lib/organizer-preview';
import type { BookNumberPadding, LibraryOrganizationConfig } from '../../types/api';
import { ClearableInput } from '../ui/ClearableInput';
import { DistinctTitleFiltersEditor } from './DistinctTitleFiltersEditor';

type TemplateFieldKey =
  | 'seriesFolderTemplate'
  | 'standaloneFolderTemplate'
  | 'singleFileTemplate'
  | 'multiFileTemplate';

const TOKEN_DESCRIPTIONS: Record<string, string> = {
  '{author}': 'Primary author (or series primary author)',
  '{book_author}': "This book's specific author",
  '{authors}': 'All authors',
  '{author_sort}': 'Author sort name (Last, First)',
  '{series}': 'Series name',
  '{book_number}': 'Padded book number (e.g. 01)',
  '{title}': 'Full book title',
  '{distinct_title}': 'Smart title without redundant series/number',
  '{subtitle}': 'Book subtitle',
  '{year}': 'Published year',
  '{narrator}': 'Primary narrator',
  '{asin}': 'Audible ASIN',
  '{parent_folder}': "Matches the book's folder name",
  '{track_number}': 'Padded track number (required)',
  '{disc_number}': 'Disc number (multi-disc)',
  '{track_title}': 'Embedded track title',
};

const PADDING_OPTIONS: Array<{ value: BookNumberPadding; label: string; hint: string }> = [
  { value: 'auto', label: 'Auto', hint: '01 / 001 (100+)' },
  { value: '2', label: '2 Digits', hint: '01, 01.5, 10' },
  { value: '3', label: '3 Digits', hint: '001, 001.5, 010' },
  { value: 'none', label: 'None', hint: '1, 1.5, 10' },
];

export function hasCustomTemplatesOrFilters(organization: LibraryOrganizationConfig): boolean {
  const filters = normalizeDistinctTitleFiltersClient(organization.distinctTitleFilters);
  return (
    detectMatchingPresetId(organization) === 'custom' ||
    filters.ignoredPhrases.length > 0 ||
    filters.extraGenreKeywords.length > 0
  );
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
  const libTitleFilters = useMemo(
    () => normalizeDistinctTitleFiltersClient(organization.distinctTitleFilters),
    [organization.distinctTitleFilters]
  );
  const orgExamples = useMemo(
    () => buildOrganizationExamples(organization, libraryNamePreview),
    [organization, libraryNamePreview]
  );

  const [advancedExpanded, setAdvancedExpanded] = useState<boolean>(() =>
    hasCustomTemplatesOrFilters(organization)
  );
  const [titleFiltersExpanded, setTitleFiltersExpanded] = useState<boolean>(
    () => libTitleFilters.ignoredPhrases.length > 0 || libTitleFilters.extraGenreKeywords.length > 0
  );
  const [showAllPreviewExamples, setShowAllPreviewExamples] = useState(false);
  const [showSmartTitleInfo, setShowSmartTitleInfo] = useState(false);
  const [openTokenField, setOpenTokenField] = useState<TemplateFieldKey | null>(null);

  const isAdvancedOpen = advancedExpanded || Boolean(validationError);
  const activeFilterCount =
    libTitleFilters.ignoredPhrases.length + libTitleFilters.extraGenreKeywords.length;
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

  const insertToken = (field: TemplateFieldKey, token: string) => {
    onChange((prev) => ({
      ...prev,
      [field]: `${prev[field]}${token}`,
    }));
  };

  const renderTemplateField = ({
    field,
    id,
    name,
    label,
    hint,
    tokens,
  }: {
    field: TemplateFieldKey;
    id: string;
    name: string;
    label: string;
    hint?: string;
    tokens: readonly string[];
  }) => {
    const pickerOpen = openTokenField === field;
    return (
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor={id} className="text-[11px] font-medium text-stone-300">
            {label}
            {hint && <span className="ml-1 font-normal text-stone-500">({hint})</span>}
          </label>
          <button
            type="button"
            onClick={() => setOpenTokenField((curr) => (curr === field ? null : field))}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-medium transition ${
              pickerOpen
                ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                : 'border-stone-800 bg-stone-950/80 text-stone-400 hover:border-stone-700 hover:text-stone-200'
            }`}
          >
            <Plus className="h-3 w-3" />
            Insert variable
          </button>
        </div>

        <ClearableInput
          id={id}
          name={name}
          type="text"
          clearSize="sm"
          value={organization[field]}
          onChange={(e) =>
            onChange((prev) => ({
              ...prev,
              [field]: e.target.value,
            }))
          }
          onClear={() =>
            onChange((prev) => ({
              ...prev,
              [field]: '',
            }))
          }
          className="w-full rounded-lg border border-stone-800 bg-stone-950 px-3 py-2 font-mono text-xs text-stone-100 outline-none focus:border-amber-500/60"
        />

        {pickerOpen && (
          <div className="rounded-lg border border-stone-800/90 bg-stone-950/90 p-2.5">
            <div className="mb-1.5 flex items-center justify-between text-[10px] text-stone-500">
              <span>Click a variable to append it</span>
              <span>
                Wrap optional text in <code className="text-stone-300">[...]</code>
              </span>
            </div>
            <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
              {tokens.map((tok) => (
                <button
                  key={tok}
                  type="button"
                  onClick={() => insertToken(field, tok)}
                  className="flex items-center justify-between gap-2 rounded-md border border-stone-800/80 bg-stone-900/50 px-2 py-1 text-left transition hover:border-amber-500/40 hover:bg-stone-900"
                >
                  <code className="shrink-0 font-mono text-[10px] font-medium text-amber-300/90">
                    {tok}
                  </code>
                  <span className="truncate text-[10px] text-stone-400">
                    {TOKEN_DESCRIPTIONS[tok] ?? ''}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="overflow-hidden rounded-xl border border-stone-800 bg-stone-900/40">
      {/* Accordion Header */}
      <button
        type="button"
        onClick={onToggleExpanded}
        className="flex w-full items-center justify-between gap-3 px-3.5 py-3 text-left transition hover:bg-stone-900/70"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <FolderSync className="h-4 w-4 shrink-0 text-amber-400" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-stone-200">File Organization Schema</span>
              <span className="rounded-full bg-stone-800 px-2 py-0.5 text-[10px] font-medium text-stone-300">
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
        {expanded ? (
          <ChevronDown className="h-4 w-4 shrink-0 text-stone-400" />
        ) : (
          <ChevronRight className="h-4 w-4 shrink-0 text-stone-400" />
        )}
      </button>

      {expanded && (
        <div className="space-y-5 border-t border-stone-800/80 p-4">
          {/* 1. Naming Style Presets */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold text-stone-200">Folder Style</h3>
                <p className="text-[11px] text-stone-500">
                  Choose how books are organized when importing or running Organize Files.
                </p>
              </div>
              {isCustomOrganizationConfig(organization) && (
                <button
                  type="button"
                  onClick={() => {
                    onChange({ ...DEFAULT_ORGANIZATION_CONFIG });
                    setOpenTokenField(null);
                  }}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-stone-800 bg-stone-950/70 px-2.5 py-1 text-[11px] font-medium text-stone-400 transition hover:border-amber-500/40 hover:text-amber-300"
                >
                  <RotateCcw className="h-3 w-3" />
                  Reset defaults
                </button>
              )}
            </div>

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
                      <code className="font-mono text-amber-200">{'{distinct_title}'}</code>) works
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
                  automatically strips out redundant parts of a book&apos;s title—such as the series
                  name, book number, and common genre tags (like &ldquo;Book 1&rdquo; or &ldquo;A
                  LitRPG Adventure&rdquo;). If nothing unique remains, the{' '}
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
                    <div className="font-medium text-stone-200">3. Distinct title &rarr; kept</div>
                    <div className="text-[10px] text-stone-400">
                      Series: <span className="text-stone-300">Harry Potter</span>, Book 1, Title:{' '}
                      <span className="text-stone-300">The Sorcerer&apos;s Stone</span>
                    </div>
                    <code className="mt-0.5 block break-words font-mono text-[10px] text-amber-300/90">
                      Author / Harry Potter / Harry Potter 01 - The Sorcerer&apos;s Stone
                    </code>
                  </div>
                </div>

                <p className="text-[10px] text-stone-500">
                  Tip: You can customize ignored phrases and genre keywords under{' '}
                  <span className="text-stone-300">
                    Customize Templates &amp; Filters &rarr; Smart Title Filters
                  </span>{' '}
                  below.
                </p>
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
                            active ? 'text-amber-200' : 'text-stone-200 group-hover:text-stone-100'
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

          {/* 2. Upfront Live Preview */}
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
                  className="space-y-1 rounded-lg border border-stone-800/70 bg-stone-900/40 px-2.5 py-2"
                >
                  <div className="text-[10px] font-medium text-stone-400">{ex.label}</div>
                  <div className="break-all font-mono text-[11px] text-amber-300/90">
                    {ex.folderPath}
                  </div>
                  {ex.sampleFiles.length > 0 && (
                    <div className="space-y-0.5 border-l border-stone-800 pl-2">
                      {ex.sampleFiles.map((file) => (
                        <div key={file} className="break-all font-mono text-[10px] text-stone-400">
                          {file}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* 3. Quick Options */}
          <div className="space-y-3">
            {/* Book Number Leading Zeros */}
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

            {/* Behavior Toggles */}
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

          {/* Validation error (visible even before opening advanced if triggered) */}
          {validationError && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-300">
              {validationError}
            </div>
          )}

          {/* 4. Collapsible Advanced: Customize Templates & Smart Title Filters */}
          <div className="overflow-hidden rounded-xl border border-stone-800/90 bg-stone-950/50">
            <button
              type="button"
              onClick={() => setAdvancedExpanded((v) => !v)}
              className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left transition hover:bg-stone-900/50"
            >
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                <span className="text-xs font-semibold text-stone-200">
                  Customize Templates &amp; Filters
                </span>
                {activePresetId === 'custom' && (
                  <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                    Custom
                  </span>
                )}
                {activeFilterCount > 0 && (
                  <span className="rounded-full bg-stone-800 px-2 py-0.5 text-[10px] font-medium text-stone-300">
                    {activeFilterCount} {activeFilterCount === 1 ? 'filter' : 'filters'}
                  </span>
                )}
              </div>
              {isAdvancedOpen ? (
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-stone-400" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-stone-400" />
              )}
            </button>

            {isAdvancedOpen && (
              <div className="space-y-4 border-t border-stone-800/80 p-3.5">
                <p className="text-[11px] text-stone-500">
                  Fine-tune path patterns with variables like{' '}
                  <code className="text-stone-300">{'{author}'}</code>. Wrap optional segments in{' '}
                  <code className="text-stone-300">[...]</code> so separators disappear when a field
                  is empty.
                </p>

                {/* Folder Templates */}
                <div className="space-y-3">
                  {renderTemplateField({
                    field: 'seriesFolderTemplate',
                    id: 'library-form-series-folder-template',
                    name: 'seriesFolderTemplate',
                    label: 'Series Books Folder Path',
                    hint: 'relative to library folder',
                    tokens: SERIES_FOLDER_TOKENS,
                  })}

                  {renderTemplateField({
                    field: 'standaloneFolderTemplate',
                    id: 'library-form-standalone-folder-template',
                    name: 'standaloneFolderTemplate',
                    label: 'Standalone Books Folder Path',
                    tokens: STANDALONE_FOLDER_TOKENS,
                  })}
                </div>

                {/* Audio File Templates */}
                {organization.renameAudioFiles && (
                  <div className="space-y-3 border-t border-stone-800/70 pt-3">
                    {renderTemplateField({
                      field: 'singleFileTemplate',
                      id: 'library-form-single-file-template',
                      name: 'singleFileTemplate',
                      label: 'Single-File Audio Name',
                      tokens: SINGLE_FILE_TOKENS,
                    })}

                    {renderTemplateField({
                      field: 'multiFileTemplate',
                      id: 'library-form-multi-file-template',
                      name: 'multiFileTemplate',
                      label: 'Multi-File Audio Track Name',
                      hint: 'must include {track_number}',
                      tokens: MULTI_FILE_TOKENS,
                    })}
                  </div>
                )}

                {/* Per-Library Smart Title Filters */}
                <div className="overflow-hidden rounded-xl border border-stone-800/80 bg-stone-900/40">
                  <button
                    type="button"
                    onClick={() => setTitleFiltersExpanded((v) => !v)}
                    className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition hover:bg-stone-900/70"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <Filter className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                      <span className="text-[11px] font-semibold text-stone-200">
                        Smart Title Filters
                      </span>
                      <span className="rounded-full bg-stone-800 px-2 py-0.5 text-[10px] font-medium text-stone-400">
                        {activeFilterCount} active
                      </span>
                    </div>
                    {titleFiltersExpanded ? (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-stone-400" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-stone-400" />
                    )}
                  </button>
                  {titleFiltersExpanded && (
                    <div className="border-t border-stone-800/80 p-3">
                      <DistinctTitleFiltersEditor
                        compact
                        value={libTitleFilters}
                        onChange={(nextFilters) =>
                          onChange((prev) => ({
                            ...prev,
                            distinctTitleFilters: nextFilters,
                          }))
                        }
                      />
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
