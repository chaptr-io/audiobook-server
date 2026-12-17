import { FileAudio, Folder, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  buildOrganizationExamples,
  MULTI_FILE_TOKENS,
  SERIES_FOLDER_TOKENS,
  SINGLE_FILE_TOKENS,
  STANDALONE_FOLDER_TOKENS,
} from '../../lib/organizer-preview';
import type { LibraryOrganizationConfig } from '../../types/api';
import { ClearableInput } from '../ui/ClearableInput';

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
  const fieldExamples = useMemo<Record<TemplateFieldKey, string>>(() => {
    const examples = buildOrganizationExamples(organization, libraryNamePreview);
    const seriesExample = examples.find((ex) => ex.label.startsWith('Series Book #1'));
    const standaloneExample = examples.find((ex) => ex.label === 'Standalone Book');
    return {
      seriesFolderTemplate: seriesExample?.folderPath ?? '',
      standaloneFolderTemplate: standaloneExample?.folderPath ?? '',
      singleFileTemplate: seriesExample?.sampleFiles[0] ?? '',
      multiFileTemplate: seriesExample?.sampleFiles[1] ?? '',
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

        {fieldExamples[field] && (
          <p className="text-[11px] text-stone-500">
            Result:{' '}
            <code className="break-all font-mono text-stone-300">{fieldExamples[field]}</code>
          </p>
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
      <p className="text-[11px] leading-relaxed text-stone-400">
        Fine-tune folder and audio filename patterns with variables like{' '}
        <code className="font-mono text-stone-200">{'{author}'}</code>. Wrap optional segments in{' '}
        <code className="font-mono text-stone-200">[...]</code> so separators disappear when a field
        is empty.
      </p>

      {/* Folder Templates */}
      <div className="space-y-3 rounded-xl border border-stone-800/80 bg-stone-950/40 p-3.5">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-stone-400">
          <Folder className="h-3.5 w-3.5 text-amber-400" />
          <span>Folders</span>
        </div>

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
      <div className="space-y-3 rounded-xl border border-stone-800/80 bg-stone-950/40 p-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-stone-400">
            <FileAudio className="h-3.5 w-3.5 text-amber-400" />
            <span>Audio Files</span>
          </div>
          {!organization.renameAudioFiles && (
            <button
              type="button"
              onClick={() => onChange((prev) => ({ ...prev, renameAudioFiles: true }))}
              className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-300 transition hover:bg-amber-500/20"
            >
              Enable audio renaming
            </button>
          )}
        </div>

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
          <p className="text-[11px] text-stone-500">
            Audio file renaming is currently turned off. Existing audio filenames inside book
            folders will be kept as-is.
          </p>
        )}
      </div>
    </div>
  );
}
