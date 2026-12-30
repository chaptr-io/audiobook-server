import { ChevronDown, ChevronRight, FolderSync, Hash, RotateCcw } from 'lucide-react';
import { useMemo } from 'react';
import {
  buildOrganizationExamples,
  DEFAULT_ORGANIZATION_CONFIG,
  detectMatchingPresetId,
  isCustomOrganizationConfig,
  ORGANIZATION_PRESETS,
} from '../../lib/organizer-preview';
import type { BookNumberPadding, LibraryOrganizationConfig } from '../../types/api';
import { ClearableInput } from '../ui/ClearableInput';
import { InfoPopover } from '../ui/InfoPopover';
import {
  CollapsibleOrganizationGroup,
  OrganizationTemplateEditor,
} from './LibraryOrganizationTemplatesPanel';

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
  bare?: boolean;
}

export function LibraryOrganizationSchemaSection({
  organization,
  onChange,
  expanded,
  onToggleExpanded,
  libraryNamePreview,
  validationError,
  bare = false,
}: LibraryOrganizationSchemaSectionProps) {
  const activePresetId = useMemo(() => detectMatchingPresetId(organization), [organization]);
  const orgExamples = useMemo(
    () => buildOrganizationExamples(organization, libraryNamePreview),
    [organization, libraryNamePreview]
  );

  const isOpen = expanded || Boolean(validationError);
  const summarySubtitle = getSchemaSummarySubtitle(
    organization,
    activePresetId,
    orgExamples[0]?.folderPath
  );

  const activePaddingLabel =
    PADDING_OPTIONS.find((opt) => opt.value === organization.bookNumberPadding)?.label ?? 'Auto';

  const innerContent = (
    <div className={bare ? 'space-y-4' : 'space-y-4 border-t border-stone-800/80 p-4'}>
      {!bare && isCustomOrganizationConfig(organization) && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => onChange({ ...DEFAULT_ORGANIZATION_CONFIG })}
            className="inline-flex items-center gap-1.5 rounded-lg border border-stone-800 bg-stone-950/70 px-2.5 py-1 text-[11px] font-medium text-stone-300 transition hover:border-stone-700 hover:text-stone-100"
          >
            <RotateCcw className="h-3 w-3" />
            Reset to default
          </button>
        </div>
      )}

      {validationError && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
          {validationError}
        </div>
      )}

      <OrganizationTemplateEditor
        organization={organization}
        onChange={onChange}
        libraryNamePreview={libraryNamePreview}
      />

      {/* Shared Options (Padding + Behavior) */}
      <div className="space-y-4">
        <CollapsibleOrganizationGroup
          icon={<Hash className="h-3.5 w-3.5 shrink-0 text-amber-400" />}
          title="Book Number Leading Zeros"
          badge={activePaddingLabel}
        >
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
            {PADDING_OPTIONS.map((opt) => {
              const active = organization.bookNumberPadding === opt.value;
              const isAuto = opt.value === 'auto';
              return (
                <div key={opt.value} className="relative">
                  <button
                    type="button"
                    onClick={() => onChange((prev) => ({ ...prev, bookNumberPadding: opt.value }))}
                    className={`h-full w-full rounded-lg border px-2.5 py-1.5 text-left transition ${
                      isAuto ? 'pr-7' : ''
                    } ${
                      active
                        ? 'border-amber-500/60 bg-amber-500/10 text-stone-100'
                        : 'border-stone-800 bg-stone-950/60 text-stone-400 hover:border-stone-700 hover:text-stone-200'
                    }`}
                  >
                    <div className="text-[11px] font-semibold">{opt.label}</div>
                    <div className="font-mono text-[10px] text-stone-500">{opt.hint}</div>
                  </button>
                  {isAuto && (
                    <div className="absolute right-2 top-1.5">
                      <InfoPopover
                        label="How Auto book number leading zeros work"
                        title="Auto Leading Zeros"
                      >
                        <p>
                          Automatically chooses the padding width{' '}
                          <strong className="font-medium text-stone-100">per series</strong> based
                          on the highest book number in that series.
                        </p>
                        <ul className="mt-2 list-disc space-y-1 pl-4 text-stone-300">
                          <li>
                            <strong className="font-medium text-stone-100">Under 100 books:</strong>{' '}
                            pads to 2 digits (<code className="font-mono text-stone-200">01</code>,{' '}
                            <code className="font-mono text-stone-200">01.5</code>,{' '}
                            <code className="font-mono text-stone-200">10</code>).
                          </li>
                          <li>
                            <strong className="font-medium text-stone-100">100+ books:</strong>{' '}
                            expands to 3 digits (
                            <code className="font-mono text-stone-200">001</code>,{' '}
                            <code className="font-mono text-stone-200">010</code>,{' '}
                            <code className="font-mono text-stone-200">100</code>), and 4 digits for
                            1,000+ (up to 6 digits).
                          </li>
                          <li>
                            <strong className="font-medium text-stone-100">
                              Decimals &amp; ranges:
                            </strong>{' '}
                            pads each whole number while keeping decimals intact (e.g.{' '}
                            <code className="font-mono text-stone-200">01-03</code> or{' '}
                            <code className="font-mono text-stone-200">001.5</code>).
                          </li>
                        </ul>
                        <p className="mt-2 text-stone-400">
                          Keeps folders and audio files sorted naturally without adding extra
                          leading zeros to shorter series.
                        </p>
                      </InfoPopover>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </CollapsibleOrganizationGroup>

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
                Renames audio files using the Audio Files templates above while preserving file
                extensions.
              </span>
            </span>
          </label>

          <label className="flex cursor-pointer items-start gap-2.5 px-3 py-2.5 text-xs">
            <input
              id="library-form-rename-ebook-files"
              name="renameEbookFiles"
              type="checkbox"
              checked={organization.renameEbookFiles ?? true}
              onChange={(e) =>
                onChange((prev) => ({
                  ...prev,
                  renameEbookFiles: e.target.checked,
                }))
              }
              className="mt-0.5 h-4 w-4 rounded border-stone-700 bg-stone-900 accent-amber-500"
            />
            <span>
              <strong className="block text-xs font-medium text-stone-200">
                Rename ebook (.epub) files inside book folders
              </strong>
              <span className="text-[11px] text-stone-500">
                Renames .epub files using the single-file template (or custom ebook template below)
                while keeping the .epub extension.
              </span>
            </span>
          </label>

          <div className="px-3 py-2.5 text-xs">
            <label className="flex cursor-pointer items-start gap-2.5">
              <input
                id="library-form-custom-ebook-schema"
                name="useCustomEbookSchema"
                type="checkbox"
                checked={Boolean(organization.useCustomEbookSchema)}
                onChange={(e) =>
                  onChange((prev) => ({
                    ...prev,
                    useCustomEbookSchema: e.target.checked,
                    ebookSeriesFolderTemplate:
                      prev.ebookSeriesFolderTemplate || prev.seriesFolderTemplate,
                    ebookStandaloneFolderTemplate:
                      prev.ebookStandaloneFolderTemplate || prev.standaloneFolderTemplate,
                    ebookFileTemplate: prev.ebookFileTemplate || prev.singleFileTemplate,
                  }))
                }
                className="mt-0.5 h-4 w-4 rounded border-stone-700 bg-stone-900 accent-amber-500"
              />
              <span>
                <strong className="block text-xs font-medium text-stone-200">
                  Customize organization schema for ebook-only books
                </strong>
                <span className="text-[11px] text-stone-500">
                  By default, ebook-only books share the exact same folder &amp; filename templates
                  as audiobooks so formats naturally stay in one folder. Enable to override.
                </span>
              </span>
            </label>

            {organization.useCustomEbookSchema && (
              <div className="mt-3 space-y-2.5 border-t border-stone-800/70 pt-3">
                <div>
                  <label
                    htmlFor="library-form-ebook-series-template"
                    className="mb-1 block text-[11px] font-medium text-stone-300"
                  >
                    Ebook Series Folder Template
                  </label>
                  <ClearableInput
                    id="library-form-ebook-series-template"
                    name="ebookSeriesFolderTemplate"
                    value={
                      organization.ebookSeriesFolderTemplate ?? organization.seriesFolderTemplate
                    }
                    onChange={(e) =>
                      onChange((prev) => ({
                        ...prev,
                        ebookSeriesFolderTemplate: e.target.value,
                      }))
                    }
                    onClear={() =>
                      onChange((prev) => ({
                        ...prev,
                        ebookSeriesFolderTemplate: '',
                      }))
                    }
                    className="w-full rounded-lg border border-stone-700 bg-stone-900/90 px-2.5 py-1.5 font-mono text-xs text-stone-100 focus:border-amber-500 focus:outline-none"
                    placeholder="{author}/{series}/{series} {book_number} - {distinct_title}"
                  />
                </div>
                <div>
                  <label
                    htmlFor="library-form-ebook-standalone-template"
                    className="mb-1 block text-[11px] font-medium text-stone-300"
                  >
                    Ebook Standalone Folder Template
                  </label>
                  <ClearableInput
                    id="library-form-ebook-standalone-template"
                    name="ebookStandaloneFolderTemplate"
                    value={
                      organization.ebookStandaloneFolderTemplate ??
                      organization.standaloneFolderTemplate
                    }
                    onChange={(e) =>
                      onChange((prev) => ({
                        ...prev,
                        ebookStandaloneFolderTemplate: e.target.value,
                      }))
                    }
                    onClear={() =>
                      onChange((prev) => ({
                        ...prev,
                        ebookStandaloneFolderTemplate: '',
                      }))
                    }
                    className="w-full rounded-lg border border-stone-700 bg-stone-900/90 px-2.5 py-1.5 font-mono text-xs text-stone-100 focus:border-amber-500 focus:outline-none"
                    placeholder="{author}/{title}"
                  />
                </div>
                <div>
                  <label
                    htmlFor="library-form-ebook-file-template"
                    className="mb-1 block text-[11px] font-medium text-stone-300"
                  >
                    Ebook File Name Template (.epub)
                  </label>
                  <ClearableInput
                    id="library-form-ebook-file-template"
                    name="ebookFileTemplate"
                    value={organization.ebookFileTemplate ?? organization.singleFileTemplate}
                    onChange={(e) =>
                      onChange((prev) => ({
                        ...prev,
                        ebookFileTemplate: e.target.value,
                      }))
                    }
                    onClear={() =>
                      onChange((prev) => ({
                        ...prev,
                        ebookFileTemplate: '',
                      }))
                    }
                    className="w-full rounded-lg border border-stone-700 bg-stone-900/90 px-2.5 py-1.5 font-mono text-xs text-stone-100 focus:border-amber-500 focus:outline-none"
                    placeholder="[{series} {book_number}][ - {distinct_title}]"
                  />
                </div>
              </div>
            )}
          </div>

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
                Keeps books in a shared series together under the series&apos;s most common primary
                author.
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
  );

  if (bare) {
    return innerContent;
  }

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
              <span className="text-xs font-semibold text-stone-200">Naming Template</span>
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

      {isOpen && innerContent}
    </div>
  );
}
