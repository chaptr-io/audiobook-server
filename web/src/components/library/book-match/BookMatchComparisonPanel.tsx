import { AlertCircle, ArrowRight } from 'lucide-react';
import { buildCoverUrl } from '../../../lib/cover-url';
import {
  type MatchFieldDiffRow,
  type MatchFieldKey,
  isRectangularDimensions,
} from '../../../lib/match-field-diff';
import type { AudibleBookMatch } from '../../../types/api';
import { MatchFieldDiffTable } from '../../shared/MatchFieldDiffTable';
import { RichText } from '../../ui/RichText';

export interface CoverDimensions {
  w: number;
  h: number;
}

export interface BookMatchComparisonPanelProps {
  selectedMatch: AudibleBookMatch;
  providerLabel: string;
  currentCoverUrl: string | null;
  coverVersion: number;
  trackCount: number;
  hasAnyEpub: boolean;
  embedAudio: boolean;
  onEmbedAudioChange: (checked: boolean) => void;
  excludeTranslators: boolean;
  onExcludeTranslatorsChange: (checked: boolean) => void;
  excludedTranslatorCount: number;
  applyError: string | null;
  selectedFields: Record<MatchFieldKey, boolean>;
  onToggleField: (key: MatchFieldKey) => void;
  previewRows: MatchFieldDiffRow<MatchFieldKey>[];
  currentCoverDims: CoverDimensions | null;
  audibleCoverDims: CoverDimensions | null;
  onCurrentCoverLoad: (dims: CoverDimensions) => void;
  onAudibleCoverLoad: (dims: CoverDimensions) => void;
}

function resolveCoverResolutionBadge(
  currentCoverSrc: string | null,
  currentCoverDims: CoverDimensions | null,
  audibleCoverDims: CoverDimensions | null
): { label: string; className: string } | null {
  const currentPixels = currentCoverDims ? currentCoverDims.w * currentCoverDims.h : null;
  const audiblePixels = audibleCoverDims ? audibleCoverDims.w * audibleCoverDims.h : null;

  if (!currentCoverSrc && audibleCoverDims) {
    return {
      label: 'New cover',
      className: 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40',
    };
  }
  if (currentPixels === null || audiblePixels === null) {
    return null;
  }
  if (audiblePixels > currentPixels) {
    return {
      label: 'Higher resolution',
      className: 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40',
    };
  }
  if (audiblePixels === currentPixels) {
    return {
      label: 'Same resolution',
      className: 'bg-stone-800 text-stone-300 ring-1 ring-stone-700',
    };
  }
  return {
    label: 'Lower resolution',
    className: 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40',
  };
}

export function BookMatchComparisonPanel({
  selectedMatch,
  providerLabel,
  currentCoverUrl,
  coverVersion,
  trackCount,
  hasAnyEpub,
  embedAudio,
  onEmbedAudioChange,
  excludeTranslators,
  onExcludeTranslatorsChange,
  excludedTranslatorCount,
  applyError,
  selectedFields,
  onToggleField,
  previewRows,
  currentCoverDims,
  audibleCoverDims,
  onCurrentCoverLoad,
  onAudibleCoverLoad,
}: BookMatchComparisonPanelProps) {
  const currentCoverSrc = buildCoverUrl(currentCoverUrl, {
    version: coverVersion,
    size: 'full',
  });
  const resolutionBadge = resolveCoverResolutionBadge(
    currentCoverSrc,
    currentCoverDims,
    audibleCoverDims
  );
  const candidateIsRectangular = isRectangularDimensions(audibleCoverDims);
  const currentIsSquare = Boolean(currentCoverDims && !isRectangularDimensions(currentCoverDims));

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-stone-800 bg-stone-950/60 px-3 py-2.5 sm:px-3.5">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
          {(trackCount > 0 || hasAnyEpub) && (
            <label className="flex cursor-pointer items-center gap-2 text-xs text-stone-200">
              <input
                id="audible-match-embed-audio"
                name="embedAudio"
                type="checkbox"
                checked={embedAudio}
                onChange={(e) => onEmbedAudioChange(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-stone-700 bg-stone-950 accent-amber-500"
              />
              {trackCount > 0 && hasAnyEpub ? (
                <>Also embed into audio {trackCount === 1 ? 'file' : 'files'} &amp; EPUB</>
              ) : trackCount === 0 && hasAnyEpub ? (
                <>Also embed into EPUB file</>
              ) : (
                <>
                  Also embed into audio {trackCount === 1 ? 'file' : 'files'} with{' '}
                  <code className="text-amber-300">mutagen</code>
                </>
              )}
            </label>
          )}
          <label className="flex cursor-pointer items-center gap-2 text-xs text-stone-200">
            <input
              id="audible-match-exclude-translators"
              name="excludeTranslators"
              type="checkbox"
              checked={excludeTranslators}
              onChange={(e) => onExcludeTranslatorsChange(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-stone-700 bg-stone-950 accent-amber-500"
            />
            Exclude translators from authors
          </label>
        </div>
      </div>

      {applyError && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {applyError}
        </div>
      )}

      {selectedMatch.coverUrl && (
        <div
          onClick={() => onToggleField('cover')}
          className={`cursor-pointer rounded-xl border p-3.5 transition ${
            selectedFields.cover
              ? 'border-amber-500/35 bg-amber-500/[0.06]'
              : 'border-stone-800 bg-stone-950/60 opacity-70 hover:opacity-100'
          }`}
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <label
              onClick={(e) => e.stopPropagation()}
              className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-stone-100"
            >
              <input
                id="audible-match-field-cover"
                name="selectedFields.cover"
                type="checkbox"
                checked={selectedFields.cover}
                onChange={() => onToggleField('cover')}
                className="h-4 w-4 rounded border-stone-700 bg-stone-950 accent-amber-500"
              />
              Update Cover Art from {providerLabel}
            </label>
            <div className="flex flex-wrap items-center gap-1.5">
              {candidateIsRectangular && (
                <span
                  className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-300 ring-1 ring-amber-500/35"
                  title={
                    currentIsSquare
                      ? 'Candidate cover is rectangular while your current cover is square'
                      : 'Candidate cover is rectangular'
                  }
                >
                  Rectangular
                </span>
              )}
              {resolutionBadge && (
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${resolutionBadge.className}`}
                >
                  {resolutionBadge.label}
                </span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 items-center gap-3 sm:grid-cols-[1fr_auto_1fr]">
            <div className="flex items-center gap-3 rounded-lg border border-stone-800/80 bg-stone-950/70 p-2.5">
              {currentCoverSrc ? (
                <a
                  href={currentCoverSrc}
                  target="_blank"
                  rel="noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  title="Open current cover full size"
                  className="h-24 w-24 shrink-0 overflow-hidden rounded-lg border border-stone-700 bg-stone-900 transition hover:border-amber-400"
                >
                  <img
                    src={currentCoverSrc}
                    alt="Current cover"
                    loading="lazy"
                    decoding="async"
                    onLoad={(e) =>
                      onCurrentCoverLoad({
                        w: e.currentTarget.naturalWidth,
                        h: e.currentTarget.naturalHeight,
                      })
                    }
                    className="h-full w-full object-cover"
                  />
                </a>
              ) : (
                <div className="flex h-24 w-24 shrink-0 items-center justify-center rounded-lg border border-stone-800 bg-stone-900 text-[10px] text-stone-500">
                  None
                </div>
              )}
              <div className="min-w-0 space-y-0.5">
                <div className="text-[11px] font-medium uppercase tracking-wider text-stone-400">
                  Current
                </div>
                <div className="font-mono text-xs text-stone-200">
                  {currentCoverSrc
                    ? currentCoverDims
                      ? `${currentCoverDims.w} × ${currentCoverDims.h} px`
                      : 'Loading…'
                    : 'No cover'}
                </div>
              </div>
            </div>

            <div className="hidden justify-center text-stone-500 sm:flex">
              <ArrowRight className="h-4 w-4" />
            </div>

            <div className="flex items-center gap-3 rounded-lg border border-amber-500/25 bg-stone-950/70 p-2.5">
              <a
                href={selectedMatch.coverUrl}
                target="_blank"
                rel="noreferrer"
                onClick={(e) => e.stopPropagation()}
                title={`Open ${providerLabel} cover full size`}
                className="h-24 w-24 shrink-0 overflow-hidden rounded-lg border border-stone-700 bg-stone-900 transition hover:border-amber-400"
              >
                <img
                  src={selectedMatch.coverUrl}
                  alt={selectedMatch.title}
                  loading="lazy"
                  decoding="async"
                  onLoad={(e) =>
                    onAudibleCoverLoad({
                      w: e.currentTarget.naturalWidth,
                      h: e.currentTarget.naturalHeight,
                    })
                  }
                  className="h-full w-full object-cover"
                />
              </a>
              <div className="min-w-0 space-y-0.5">
                <div className="text-[11px] font-medium uppercase tracking-wider text-amber-300">
                  {providerLabel}
                </div>
                <div className="font-mono text-xs font-semibold text-stone-100">
                  {audibleCoverDims
                    ? `${audibleCoverDims.w} × ${audibleCoverDims.h} px`
                    : 'Loading…'}
                </div>
                <div className="text-[10px] text-stone-400">Preserves up to 2400 × 2400 px</div>
              </div>
            </div>
          </div>
        </div>
      )}

      <MatchFieldDiffTable
        rows={previewRows}
        isSelected={(key) => selectedFields[key]}
        onToggle={onToggleField}
        currentHeader="Current"
        incomingHeader={providerLabel}
        idPrefix="audible-match-field"
        inputNamePrefix="selectedFields"
        variant="table"
        renderCurrentCell={(row) =>
          row.current ? (
            row.key === 'description' ? (
              <RichText
                content={row.current}
                allowLinks={false}
                className="[&_p]:text-inherit [&_strong]:text-inherit"
              />
            ) : (
              row.current
            )
          ) : (
            <span className="text-stone-600">—</span>
          )
        }
        renderIncomingCell={(row, checked) =>
          row.incoming ? (
            row.key === 'description' ? (
              <RichText
                content={row.incoming}
                allowLinks={false}
                className="[&_strong]:text-stone-50"
              />
            ) : (
              <>
                <span>{row.incoming}</span>
                {row.key === 'authors' && excludedTranslatorCount > 0 && (
                  <span className="mt-0.5 block text-[11px] text-amber-300/80">
                    ({excludedTranslatorCount}{' '}
                    {excludedTranslatorCount === 1 ? 'translator' : 'translators'} excluded)
                  </span>
                )}
              </>
            )
          ) : checked && row.current ? (
            <span className="text-amber-400/90">— (clears field)</span>
          ) : (
            <span className="text-stone-600">—</span>
          )
        }
      />
    </div>
  );
}
