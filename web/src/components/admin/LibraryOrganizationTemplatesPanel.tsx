import { ChevronDown, ChevronRight, FileAudio, Folder, Plus } from 'lucide-react';
import { type ReactNode, useMemo, useState } from 'react';
import {
  buildOrganizationExamples,
  MULTI_FILE_TOKENS,
  SERIES_FOLDER_TOKENS,
  SINGLE_FILE_TOKENS,
  STANDALONE_FOLDER_TOKENS,
} from '../../lib/organizer-preview';
import type { LibraryOrganizationConfig } from '../../types/api';
import { ClearableInput } from '../ui/ClearableInput';
import { InfoPopover } from '../ui/InfoPopover';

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
  '{edition}': 'Edition label (e.g. Dramatized)',
  '{asin}': 'Audible ASIN',
  '{parent_folder}': "Matches the book's folder name",
  '{track_number}': 'Padded track number (required)',
  '{disc_number}': 'Disc number (multi-disc)',
  '{track_title}': 'Embedded track title',
};

export function CollapsibleOrganizationGroup({
  icon,
  title,
  badge,
  defaultOpen = false,
  children,
}: {
  icon: ReactNode;
  title: string;
  badge?: string;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <div className="overflow-hidden rounded-xl border border-stone-800/80 bg-stone-950/40">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 px-3.5 py-3 text-left transition hover:bg-stone-900/50"
      >
        <div className="flex min-w-0 items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-stone-400">
          {icon}
          <span className="truncate">{title}</span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {badge && (
            <span className="rounded-md border border-stone-800 bg-stone-900/70 px-1.5 py-0.5 text-[10px] font-medium text-stone-400">
              {badge}
            </span>
          )}
          {open ? (
            <ChevronDown className="h-4 w-4 text-stone-400" />
          ) : (
            <ChevronRight className="h-4 w-4 text-stone-400" />
          )}
        </div>
      </button>

      {open && <div className="space-y-3 border-t border-stone-800/70 p-3.5">{children}</div>}
    </div>
  );
}

interface OrganizationTemplateEditorProps {
  organization: LibraryOrganizationConfig;
  onChange: (
    updater:
      | LibraryOrganizationConfig
      | ((prev: LibraryOrganizationConfig) => LibraryOrganizationConfig)
  ) => void;
  libraryNamePreview?: string;
}

export function OrganizationTemplateEditor({
  organization,
  onChange,
  libraryNamePreview,
}: OrganizationTemplateEditorProps) {
  const fieldExamples = useMemo<
    Record<TemplateFieldKey, { standard: string; dramatized: string }>
  >(() => {
    const examples = buildOrganizationExamples(organization, libraryNamePreview);
    const seriesExample = examples.find((ex) => ex.label.startsWith('Series Book #1'));
    const standaloneExample = examples.find((ex) => ex.label === 'Standalone Book');
    const dramatizedSeries = examples.find((ex) => ex.label === 'Dramatized Edition (Series #1)');
    const dramatizedStandalone = examples.find(
      (ex) => ex.label === 'Dramatized Edition (Standalone)'
    );
    return {
      seriesFolderTemplate: {
        standard: seriesExample?.folderPath ?? '',
        dramatized: dramatizedSeries?.folderPath ?? '',
      },
      standaloneFolderTemplate: {
        standard: standaloneExample?.folderPath ?? '',
        dramatized: dramatizedStandalone?.folderPath ?? '',
      },
      singleFileTemplate: {
        standard: seriesExample?.sampleFiles[0] ?? '',
        dramatized: dramatizedSeries?.sampleFiles[0] ?? '',
      },
      multiFileTemplate: {
        standard: seriesExample?.sampleFiles[1] ?? '',
        dramatized: dramatizedSeries?.sampleFiles[1] ?? '',
      },
    };
  }, [organization, libraryNamePreview]);

  const [openTokenField, setOpenTokenField] = useState<TemplateFieldKey | null>(null);

  const insertToken = (field: TemplateFieldKey, token: string) => {
    onChange((prev) => ({
      ...prev,
      [field]: `${prev[field]}${token}`,
    }));
  };

  const renderTemplateField = (opts: {
    field: TemplateFieldKey;
    id: string;
    name: string;
    label: string;
    hint?: string;
    tokens: readonly string[];
  }) => {
    const { field, id, name, label, hint, tokens } = opts;
    const pickerOpen = openTokenField === field;
    return (
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={id} className="min-w-0 text-[11px] font-medium text-stone-300">
            {label}
            {hint && <span className="ml-1.5 font-normal text-stone-500">({hint})</span>}
          </label>
          <button
            type="button"
            onClick={() => setOpenTokenField(pickerOpen ? null : field)}
            className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border px-2 py-0.5 text-[10px] font-medium transition ${
              pickerOpen
                ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                : 'border-stone-800 bg-stone-900 text-stone-400 hover:border-stone-700 hover:text-stone-200'
            }`}
          >
            <Plus className="h-3 w-3 shrink-0" />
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

        {fieldExamples[field].standard && (
          <div className="space-y-0.5 text-[11px] text-stone-500">
            <p>
              Result:{' '}
              <code className="break-all font-mono text-stone-300">
                {fieldExamples[field].standard}
              </code>
            </p>
            {fieldExamples[field].dramatized &&
              fieldExamples[field].dramatized !== fieldExamples[field].standard && (
                <p>
                  Dramatized:{' '}
                  <code className="break-all font-mono text-violet-300/90">
                    {fieldExamples[field].dramatized}
                  </code>
                </p>
              )}
          </div>
        )}

        {pickerOpen && (
          <div className="rounded-lg border border-stone-800/90 bg-stone-950/90 p-2.5">
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1 text-[10px] text-stone-500">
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
    <div className="space-y-4">
      <div className="space-y-1 text-[11px] leading-relaxed text-stone-400">
        <p>
          Fine-tune folder and audio filename patterns with variables like{' '}
          <code className="font-mono text-stone-200">{'{author}'}</code>. Wrap optional segments in{' '}
          <code className="font-mono text-stone-200">[...]</code> so separators disappear when a
          field is empty.
        </p>
        <p>
          <code className="font-mono text-stone-200">{'{distinct_title}'}</code> omits redundant
          series names and book numbers from the title.{' '}
          <InfoPopover
            label="How {distinct_title} works"
            title="What {distinct_title} Does"
            className="ml-0.5 align-middle"
          >
            <p>
              Returns only the unique part of a book&apos;s title so templates that already include{' '}
              <code className="font-mono text-stone-200">{'{series}'}</code> and{' '}
              <code className="font-mono text-stone-200">{'{book_number}'}</code> don&apos;t repeat
              them (avoiding names like{' '}
              <code className="font-mono text-stone-200">
                Mistborn 01 - Mistborn 1: The Final Empire
              </code>
              ).
            </p>
            <ul className="mt-2.5 list-disc space-y-1.5 pl-4 text-stone-300">
              <li>
                <strong className="font-medium text-stone-100">
                  Title repeats series or book number:
                </strong>{' '}
                strips the redundant prefix or suffix and keeps the unique subtitle — e.g.{' '}
                <code className="font-mono text-stone-200">Mistborn, Book 1: The Final Empire</code>{' '}
                or <code className="font-mono text-stone-200">The Final Empire (Mistborn #1)</code>{' '}
                → <code className="font-mono text-stone-200">The Final Empire</code>.
              </li>
              <li>
                <strong className="font-medium text-stone-100">Title is already unique:</strong>{' '}
                kept as-is — e.g. <code className="font-mono text-stone-200">The Final Empire</code>{' '}
                → <code className="font-mono text-stone-200">The Final Empire</code>.
              </li>
              <li>
                <strong className="font-medium text-stone-100">
                  Title is only series + number:
                </strong>{' '}
                resolves to empty (e.g.{' '}
                <code className="font-mono text-stone-200">Rogue World 23</code> → empty). When
                wrapped in{' '}
                <code className="font-mono text-stone-200">[ - {'{distinct_title}'}]</code>, the
                dash and space disappear cleanly, producing{' '}
                <code className="font-mono text-stone-200">Rogue World 23</code> instead of{' '}
                <code className="font-mono text-stone-200">Rogue World 23 - Rogue World 23</code>.
              </li>
              <li>
                <strong className="font-medium text-stone-100">Generic taglines:</strong> filler
                phrases like <code className="font-mono text-stone-200">A Novel</code> are ignored
                when checking whether a title adds anything beyond the series and book number.
              </li>
              <li>
                <strong className="font-medium text-stone-100">Standalone books:</strong> when a
                book has no series, returns the full{' '}
                <code className="font-mono text-stone-200">{'{title}'}</code> unchanged.
              </li>
            </ul>
            <p className="mt-2.5 text-stone-400">
              Use <code className="font-mono text-stone-200">{'{distinct_title}'}</code> in series
              templates; use <code className="font-mono text-stone-200">{'{title}'}</code> if you
              always want the exact original title verbatim.
            </p>
          </InfoPopover>
        </p>
      </div>

      {/* Folder Templates */}
      <CollapsibleOrganizationGroup
        icon={<Folder className="h-3.5 w-3.5 shrink-0 text-amber-400" />}
        title="Folders"
      >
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
      </CollapsibleOrganizationGroup>

      {/* Audio File Templates */}
      <CollapsibleOrganizationGroup
        icon={<FileAudio className="h-3.5 w-3.5 shrink-0 text-amber-400" />}
        title="Audio Files"
        badge={organization.renameAudioFiles ? undefined : 'Off'}
      >
        {organization.renameAudioFiles ? (
          <>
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
          </>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] text-stone-500">
              Audio file renaming is currently turned off. Existing audio filenames inside book
              folders will be kept as-is.
            </p>
            <button
              type="button"
              onClick={() => onChange((prev) => ({ ...prev, renameAudioFiles: true }))}
              className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-300 transition hover:bg-amber-500/20"
            >
              Enable audio renaming
            </button>
          </div>
        )}
      </CollapsibleOrganizationGroup>
    </div>
  );
}
