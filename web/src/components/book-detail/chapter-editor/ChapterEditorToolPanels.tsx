import { AudioLines, Loader2 } from 'lucide-react';
import { Select } from '../../ui/Select';

export type ChapterEditorTool = 'none' | 'silence' | 'import' | 'shift';

interface ChapterEditorToolPanelsProps {
  activeTool: ChapterEditorTool;
  noiseDb: string;
  minSilenceSec: string;
  minChapterSec: string;
  detecting: boolean;
  shiftSecInput: string;
  importFormat: 'text' | 'cue';
  importText: string;
  parsingImport: boolean;
  onChangeNoiseDb: (value: string) => void;
  onChangeMinSilenceSec: (value: string) => void;
  onChangeMinChapterSec: (value: string) => void;
  onDetectSilence: () => void;
  onChangeShiftSecInput: (value: string) => void;
  onApplyShift: () => void;
  onChangeImportFormat: (value: 'text' | 'cue') => void;
  onChangeImportText: (value: string) => void;
  onCancelTool: () => void;
  onImportParse: () => void;
}

export function ChapterEditorToolPanels({
  activeTool,
  noiseDb,
  minSilenceSec,
  minChapterSec,
  detecting,
  shiftSecInput,
  importFormat,
  importText,
  parsingImport,
  onChangeNoiseDb,
  onChangeMinSilenceSec,
  onChangeMinChapterSec,
  onDetectSilence,
  onChangeShiftSecInput,
  onApplyShift,
  onChangeImportFormat,
  onChangeImportText,
  onCancelTool,
  onImportParse,
}: ChapterEditorToolPanelsProps) {
  if (activeTool === 'silence') {
    return (
      <div className="border-b border-stone-800 bg-stone-900/90 px-4 py-3 sm:px-5">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-4 sm:items-end">
          <div>
            <label
              htmlFor="silence-noise-db"
              className="mb-1 block text-[11px] font-medium text-stone-400"
            >
              Noise Threshold (dB)
            </label>
            <input
              id="silence-noise-db"
              name="noiseDb"
              type="number"
              min={-80}
              max={-5}
              step={1}
              value={noiseDb}
              onChange={(e) => onChangeNoiseDb(e.target.value)}
              className="w-full rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-xs text-stone-100"
            />
          </div>
          <div>
            <label
              htmlFor="silence-min-dur"
              className="mb-1 block text-[11px] font-medium text-stone-400"
            >
              Min Silence (sec)
            </label>
            <input
              id="silence-min-dur"
              name="minSilenceSec"
              type="number"
              min={0.2}
              max={30}
              step={0.1}
              value={minSilenceSec}
              onChange={(e) => onChangeMinSilenceSec(e.target.value)}
              className="w-full rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-xs text-stone-100"
            />
          </div>
          <div>
            <label
              htmlFor="silence-min-chapter"
              className="mb-1 block text-[11px] font-medium text-stone-400"
            >
              Min Chapter Length (sec)
            </label>
            <input
              id="silence-min-chapter"
              name="minChapterSec"
              type="number"
              min={1}
              max={7200}
              step={10}
              value={minChapterSec}
              onChange={(e) => onChangeMinChapterSec(e.target.value)}
              className="w-full rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-xs text-stone-100"
            />
          </div>
          <button
            type="button"
            disabled={detecting}
            onClick={onDetectSilence}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-50"
          >
            {detecting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <AudioLines className="h-3.5 w-3.5" />
            )}
            <span>{detecting ? 'Analyzing…' : 'Run Detection'}</span>
          </button>
        </div>
      </div>
    );
  }

  if (activeTool === 'shift') {
    return (
      <div className="flex flex-wrap items-end gap-3 border-b border-stone-800 bg-stone-900/90 px-4 py-3 sm:px-5">
        <div>
          <label
            htmlFor="chapter-shift-sec"
            className="mb-1 block text-[11px] font-medium text-stone-400"
          >
            Offset in seconds (negative shifts earlier, positive shifts later)
          </label>
          <input
            id="chapter-shift-sec"
            name="shiftSec"
            type="number"
            step={0.5}
            value={shiftSecInput}
            onChange={(e) => onChangeShiftSecInput(e.target.value)}
            className="w-40 rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-xs text-stone-100"
          />
        </div>
        <button
          type="button"
          onClick={onApplyShift}
          className="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400"
        >
          Apply Shift
        </button>
      </div>
    );
  }

  if (activeTool === 'import') {
    return (
      <div className="space-y-2.5 border-b border-stone-800 bg-stone-900/90 px-4 py-3 sm:px-5">
        <div className="flex flex-wrap items-center gap-3">
          <label htmlFor="chapter-import-format" className="text-xs font-medium text-stone-300">
            Format:
          </label>
          <Select
            id="chapter-import-format"
            value={importFormat}
            onChange={(v) => onChangeImportFormat(v as 'text' | 'cue')}
            triggerClassName="py-1"
            options={[
              { value: 'text', label: 'Plain Text (HH:MM:SS Title)' },
              { value: 'cue', label: 'CUE Sheet (.cue)' },
            ]}
          />
        </div>
        <textarea
          id="chapter-import-text"
          name="importText"
          aria-label="Chapter import text"
          rows={4}
          value={importText}
          onChange={(e) => onChangeImportText(e.target.value)}
          placeholder={
            importFormat === 'text'
              ? '00:00:00 Prologue\n00:14:22 Chapter 1\n00:48:10 Chapter 2'
              : 'Paste .cue sheet contents here…'
          }
          className="w-full rounded-lg border border-stone-700 bg-stone-950 p-2.5 font-mono text-xs text-stone-100"
        />
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancelTool}
            className="rounded-lg border border-stone-700 px-3 py-1.5 text-xs text-stone-300 hover:bg-stone-800"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={parsingImport || !importText.trim()}
            onClick={onImportParse}
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-50"
          >
            {parsingImport && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            <span>Parse & Load</span>
          </button>
        </div>
      </div>
    );
  }

  return null;
}
