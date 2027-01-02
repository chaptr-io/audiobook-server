import { Check } from 'lucide-react';
import type { RefObject } from 'react';
import { buildRemoteCoverThumbUrl } from '../../lib/cover-url';
import { MatchFieldDiffTable } from '../shared/MatchFieldDiffTable';
import { AutoExpandInput } from '../ui/AutoExpandInput';
import type {
  InboxManualMatchFieldKey,
  ManualMatchFieldPreview,
  StagedInboxMatch,
  StagedMatchDraft,
} from './inbox-manual-match-helpers';

export interface InboxManualMatchDiffPaneProps {
  panelRef: RefObject<HTMLDivElement | null>;
  selectedMatch: StagedInboxMatch;
  stagedDraft: StagedMatchDraft;
  hasLocalCover?: boolean;
  fieldPreviews: ManualMatchFieldPreview[];
  selectedFields: Set<InboxManualMatchFieldKey>;
  activeSelectedCount: number;
  changedFieldCount: number;
  onToggleField: (key: InboxManualMatchFieldKey) => void;
  onToggleAllFields: () => void;
  onUpdateDraftField: <K extends keyof StagedMatchDraft>(
    draftKey: K,
    fieldKey: InboxManualMatchFieldKey,
    value: StagedMatchDraft[K]
  ) => void;
  onCancel: () => void;
  onSave: () => void;
}

export function InboxManualMatchDiffPane({
  panelRef,
  selectedMatch,
  stagedDraft,
  hasLocalCover,
  fieldPreviews,
  selectedFields,
  activeSelectedCount,
  changedFieldCount,
  onToggleField,
  onToggleAllFields,
  onUpdateDraftField,
  onCancel,
  onSave,
}: InboxManualMatchDiffPaneProps) {
  return (
    <div
      ref={panelRef}
      data-testid="inbox-selected-match-panel"
      className="min-w-0 space-y-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2.5 sm:col-span-12"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          {selectedMatch.match.coverUrl && (
            <img
              src={
                buildRemoteCoverThumbUrl(selectedMatch.match.coverUrl, 120) ??
                selectedMatch.match.coverUrl
              }
              alt=""
              loading="lazy"
              decoding="async"
              className="h-8 w-8 shrink-0 rounded object-cover ring-1 ring-stone-700"
            />
          )}
          <div className="min-w-0">
            <p className="truncate text-xs font-medium text-amber-200">
              Selected from {selectedMatch.sourceLabel}
            </p>
            <p className="text-[11px] text-stone-400">
              Review or edit any New Staged values below, then save.
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-900 px-3 py-1.5 text-xs font-medium text-stone-300 transition hover:border-stone-600 hover:bg-stone-800 hover:text-stone-100"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={changedFieldCount > 0 && activeSelectedCount === 0}
            onClick={onSave}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-stone-950 hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
            Save
          </button>
        </div>
      </div>

      {fieldPreviews.length > 0 && (
        <div className="border-t border-amber-500/20 pt-2">
          <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px]">
            <span className="font-medium text-stone-300">
              Fields to apply ({activeSelectedCount}/{fieldPreviews.length})
              <span className="ml-1.5 text-[10px] font-normal text-stone-400">
                {changedFieldCount > 0 ? `• ${changedFieldCount} changed` : '• No changes'}
              </span>
            </span>
            <button
              type="button"
              onClick={onToggleAllFields}
              className="text-amber-300 underline-offset-2 hover:text-amber-200 hover:underline"
            >
              {activeSelectedCount === fieldPreviews.length ? 'Uncheck all' : 'Check all'}
            </button>
          </div>
          <MatchFieldDiffTable
            rows={fieldPreviews}
            isSelected={(key) => selectedFields.has(key)}
            onToggle={onToggleField}
            currentHeader="Current Staged"
            incomingHeader="New Staged"
            idPrefix="inbox-match-field"
            inputNamePrefix="inboxMatchField"
            variant="stacked"
            testId="inbox-match-diff-list"
            renderCurrentCell={(field) => {
              if (field.key === 'cover') {
                const beforeCoverSrc =
                  buildRemoteCoverThumbUrl(field.current, 160) ?? (field.current || null);
                return beforeCoverSrc ? (
                  <img
                    src={beforeCoverSrc}
                    alt="Before cover"
                    loading="lazy"
                    decoding="async"
                    className="h-12 w-12 rounded border border-stone-700/80 bg-stone-900 object-cover"
                  />
                ) : (
                  <div className="flex h-12 w-12 items-center justify-center rounded border border-stone-800 bg-stone-900/80 px-1 text-center text-[9px] leading-tight text-stone-500">
                    {hasLocalCover ? 'Local cover' : 'No cover'}
                  </div>
                );
              }
              if (!field.current) {
                return <span className="text-stone-600">—</span>;
              }
              return (
                <span
                  className={`block break-words ${
                    field.multiline ? 'whitespace-pre-wrap leading-relaxed' : ''
                  }`}
                  title={field.current}
                >
                  {field.current}
                </span>
              );
            }}
            renderIncomingCell={(field, checked) => {
              if (field.key === 'cover') {
                const afterCoverSrc =
                  buildRemoteCoverThumbUrl(field.incoming, 160) ?? (field.incoming || null);
                return afterCoverSrc ? (
                  <img
                    src={afterCoverSrc}
                    alt="After cover"
                    loading="lazy"
                    decoding="async"
                    className={`h-12 w-12 rounded border object-cover ${
                      checked
                        ? 'border-amber-500/40 bg-stone-900'
                        : 'border-stone-800 bg-stone-900 opacity-50'
                    }`}
                  />
                ) : (
                  <span className="text-stone-600">—</span>
                );
              }
              if (!checked) {
                return field.incoming ? (
                  <span
                    className={`block break-words text-stone-500 ${
                      field.multiline ? 'whitespace-pre-wrap leading-relaxed' : ''
                    }`}
                    title={field.incoming}
                  >
                    {field.incoming}
                  </span>
                ) : (
                  <span className="text-stone-600">—</span>
                );
              }
              if (field.key === 'series') {
                return (
                  <div className="flex items-center gap-1">
                    <input
                      id="inbox-match-draft-series"
                      name="matchDraftSeries"
                      type="text"
                      aria-label="New Series"
                      value={stagedDraft.series}
                      onChange={(e) => onUpdateDraftField('series', 'series', e.target.value)}
                      placeholder="Series"
                      className="min-w-0 flex-1 rounded border border-stone-800 bg-stone-900/80 px-1.5 py-0.5 text-[11px] text-stone-100 focus:border-amber-500 focus:outline-none"
                    />
                    <input
                      id="inbox-match-draft-series-index"
                      name="matchDraftSeriesIndex"
                      type="text"
                      aria-label="New Series number"
                      value={stagedDraft.seriesIndex}
                      onChange={(e) => onUpdateDraftField('seriesIndex', 'series', e.target.value)}
                      placeholder="#"
                      className="w-12 shrink-0 rounded border border-stone-800 bg-stone-900/80 px-1.5 py-0.5 text-[11px] text-stone-100 focus:border-amber-500 focus:outline-none"
                    />
                  </div>
                );
              }
              if (
                field.key === 'explicit' ||
                field.key === 'abridged' ||
                field.key === 'dramatized'
              ) {
                const flagKey = field.key;
                return (
                  <button
                    type="button"
                    aria-label={`New ${field.label}`}
                    onClick={() => onUpdateDraftField(flagKey, flagKey, !stagedDraft[flagKey])}
                    className="w-fit rounded border border-stone-700 bg-stone-900 px-2 py-0.5 text-[11px] font-medium text-stone-100 transition hover:border-amber-500/60"
                  >
                    {stagedDraft[flagKey] ? 'Yes' : 'No'}
                  </button>
                );
              }
              if (field.key === 'description') {
                return (
                  <AutoExpandInput
                    id="inbox-match-draft-description"
                    name="matchDraftDescription"
                    aria-label="New Description"
                    value={stagedDraft.description}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                      }
                    }}
                    onChange={(e) =>
                      onUpdateDraftField('description', 'description', e.target.value)
                    }
                    placeholder="Description"
                    className="min-h-[4rem] w-full flex-1 rounded border border-stone-800 bg-stone-900/80 px-1.5 py-1 text-[11px] leading-relaxed text-stone-100 focus:border-amber-500 focus:outline-none"
                  />
                );
              }
              const draftKey = field.key as Exclude<
                keyof StagedMatchDraft,
                'seriesIndex' | 'explicit' | 'abridged' | 'dramatized'
              >;
              return (
                <input
                  id={`inbox-match-draft-${field.key}`}
                  name={`matchDraft-${field.key}`}
                  type="text"
                  aria-label={`New ${field.label}`}
                  value={stagedDraft[draftKey]}
                  onChange={(e) => onUpdateDraftField(draftKey, field.key, e.target.value)}
                  placeholder={field.label}
                  className={`w-full rounded border border-stone-800 bg-stone-900/80 px-1.5 py-0.5 text-[11px] text-stone-100 focus:border-amber-500 focus:outline-none ${
                    field.mono ? 'font-mono text-[10px]' : ''
                  }`}
                />
              );
            }}
          />
        </div>
      )}
    </div>
  );
}
