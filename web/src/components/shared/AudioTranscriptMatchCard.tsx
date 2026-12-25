import { BookOpen, Ear, Loader2, Maximize2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatDuration } from '../../lib/format';
import type { AudioIdentifyResult } from '../../types/api';
import { ExpandableRichText } from '../ui/RichText';

export function hasDetectedAudioDetails(result: AudioIdentifyResult | null): boolean {
  return Boolean(
    result &&
    (result.title ||
      result.authors.length > 0 ||
      result.narrators.length > 0 ||
      result.series ||
      result.publisher ||
      result.dramatized !== null ||
      result.abridged !== null)
  );
}

export interface AudioTranscriptMatchCardProps {
  detected: AudioIdentifyResult;
  fallbackTitle?: string | null;
  fallbackAuthors?: string[];
  fallbackSeriesList?: Array<{ name: string; sequence?: string | null }>;
  coverUrl?: string | null;
  durationSec?: number | null;
  language?: string | null;
  genres?: string[];
  tags?: string[];
  description?: string | null;
  applying?: boolean;
  actionLabel?: string;
  selected?: boolean;
  onApply: () => void | Promise<void>;
  onPreviewCover?: (cover: { src: string; title: string; subtitle?: string | null }) => void;
}

export function AudioTranscriptMatchCard({
  detected,
  fallbackTitle,
  fallbackAuthors = [],
  fallbackSeriesList = [],
  coverUrl,
  durationSec,
  language,
  genres = [],
  tags = [],
  description,
  applying = false,
  actionLabel = 'Apply',
  selected = false,
  onApply,
  onPreviewCover,
}: AudioTranscriptMatchCardProps) {
  const [coverFailed, setCoverFailed] = useState(false);

  useEffect(() => {
    setCoverFailed(false);
  }, [coverUrl]);

  const displayTitle = detected.title?.trim() || fallbackTitle?.trim() || 'Untitled';
  const displayAuthors = detected.authors.length > 0 ? detected.authors : fallbackAuthors;
  const displaySeriesList = detected.series
    ? [{ name: detected.series, sequence: detected.seriesIndex ?? null }]
    : fallbackSeriesList.filter((s) => s.name.trim().length > 0);
  const effectiveCoverUrl = coverUrl && !coverFailed ? coverUrl : null;
  const genreSet = new Set(genres.map((g) => g.trim().toLowerCase()));
  const uniqueTags = tags.filter((t) => !genreSet.has(t.trim().toLowerCase()));

  return (
    <div
      data-testid="audio-transcript-match-card"
      className={`flex items-start gap-3 rounded-xl border p-3 ${
        selected
          ? 'border-emerald-400/70 bg-emerald-500/[0.09] ring-1 ring-emerald-400/30'
          : 'border-emerald-500/35 bg-emerald-500/[0.04]'
      }`}
    >
      <div className="h-16 w-16 shrink-0 overflow-hidden rounded-lg border border-stone-800 bg-stone-900">
        {effectiveCoverUrl ? (
          onPreviewCover ? (
            <button
              type="button"
              onClick={() =>
                onPreviewCover({
                  src: effectiveCoverUrl,
                  title: displayTitle,
                  subtitle: displayAuthors.join(', ') || null,
                })
              }
              aria-label={`View larger cover for ${displayTitle}`}
              title="Click to view larger cover"
              className="group/cover relative block h-full w-full cursor-zoom-in overflow-hidden rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-amber-400"
            >
              <img
                src={effectiveCoverUrl}
                alt={displayTitle}
                onError={() => setCoverFailed(true)}
                className="h-full w-full object-cover transition-transform duration-200 group-hover/cover:scale-[1.03]"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-stone-950/75 text-stone-100 opacity-0 shadow-lg ring-1 ring-stone-700/60 backdrop-blur-sm transition-opacity duration-150 group-hover/cover:opacity-100 group-focus-visible/cover:opacity-100"
              >
                <Maximize2 className="h-3 w-3" />
              </span>
            </button>
          ) : (
            <img
              src={effectiveCoverUrl}
              alt={displayTitle}
              onError={() => setCoverFailed(true)}
              className="h-full w-full object-cover"
            />
          )
        ) : (
          <div className="flex h-full w-full items-center justify-center text-stone-600">
            <BookOpen className="h-5 w-5" />
          </div>
        )}
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h4 className="text-sm font-semibold text-stone-100">{displayTitle}</h4>
            {detected.subtitle && <p className="text-xs text-stone-400">{detected.subtitle}</p>}
          </div>
          <button
            type="button"
            disabled={applying}
            onClick={() => void onApply()}
            className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-3 py-1 text-xs font-semibold transition disabled:opacity-50 ${
              selected
                ? 'bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-400/50 hover:bg-emerald-500/30'
                : 'bg-emerald-500 text-stone-950 hover:bg-emerald-400'
            }`}
          >
            {applying && <Loader2 className="h-3 w-3 animate-spin" />}
            {actionLabel}
          </button>
        </div>

        <p className="mt-1 text-xs text-stone-300">
          {displayAuthors.join(', ') || 'Unknown Author'}
          {detected.narrators.length > 0 && ` • Narrated by ${detected.narrators.join(', ')}`}
        </p>

        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-stone-400">
          <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300 ring-1 ring-emerald-500/30">
            <Ear className="h-3 w-3" aria-hidden="true" />
            Audio Transcript
          </span>
          {displaySeriesList.map((series, idx) => (
            <span
              key={`${series.name}-${series.sequence ?? idx}`}
              className="rounded bg-stone-800 px-1.5 py-0.5 text-amber-300/90"
            >
              {series.name}
              {series.sequence ? ` #${series.sequence}` : ''}
            </span>
          ))}
          {durationSec != null && durationSec > 0 && <span>• {formatDuration(durationSec)}</span>}
          {detected.publishedYear && <span>• {detected.publishedYear}</span>}
          {detected.publisher && <span>• {detected.publisher}</span>}
          {language && <span>• {language}</span>}
          {detected.dramatized && (
            <span className="rounded bg-purple-500/20 px-1.5 py-0.5 text-[10px] font-medium text-purple-200">
              Dramatized / GraphicAudio
            </span>
          )}
          {detected.abridged === true && (
            <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
              Abridged
            </span>
          )}
        </div>

        {(genres.length > 0 || uniqueTags.length > 0) && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {genres.map((genre) => (
              <span
                key={`genre-${genre}`}
                className="rounded-full bg-teal-500/15 px-2 py-0.5 text-[11px] font-medium text-teal-300 ring-1 ring-teal-500/25"
              >
                {genre}
              </span>
            ))}
            {uniqueTags.map((tag) => (
              <span
                key={`tag-${tag}`}
                className="rounded-full bg-stone-800/90 px-2 py-0.5 text-[11px] text-stone-300 ring-1 ring-stone-700/80"
              >
                {tag}
              </span>
            ))}
          </div>
        )}

        {description && (
          <ExpandableRichText
            content={description}
            collapsedLines={4}
            resetKey={displayTitle}
            wrapperClassName="mt-2 border-t border-stone-800/70 pt-2"
            className="text-xs leading-relaxed text-stone-400 [&_strong]:text-stone-200"
          />
        )}
      </div>
    </div>
  );
}
