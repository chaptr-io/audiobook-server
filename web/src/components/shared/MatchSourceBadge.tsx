import { ExternalLink } from 'lucide-react';
import { buildMatchProviderLink } from '../../lib/external-links';
import type { AudibleBookMatch } from '../../types/api';

export interface MatchSourceBadgeProps {
  match: Pick<AudibleBookMatch, 'source' | 'sourceUrl' | 'asin' | 'region'>;
  sourceLabel: string;
  stopPropagation?: boolean;
}

export function MatchSourceBadge({
  match,
  sourceLabel,
  stopPropagation = false,
}: MatchSourceBadgeProps) {
  const providerLink = buildMatchProviderLink(match);
  const rawSource = (match.source ?? '').trim().toLowerCase();
  const baseSource = rawSource.startsWith('audible:') ? 'audible' : rawSource;
  const isAudibleSource = !baseSource || baseSource === 'audible' || baseSource === 'audnexus';

  const linkStopProps = stopPropagation
    ? {
        onClick: (e: React.MouseEvent) => e.stopPropagation(),
        onKeyDown: (e: React.KeyboardEvent) => e.stopPropagation(),
      }
    : undefined;

  if (!providerLink) {
    return (
      <span className="rounded bg-stone-800/90 px-1.5 py-0.5 text-[10px] font-medium text-stone-200 ring-1 ring-stone-700/80">
        {sourceLabel}
      </span>
    );
  }

  const isFallbackAudibleLink = !isAudibleSource && providerLink.label === 'Audible';

  if (isFallbackAudibleLink) {
    return (
      <>
        <span className="rounded bg-stone-800/90 px-1.5 py-0.5 text-[10px] font-medium text-stone-200 ring-1 ring-stone-700/80">
          {sourceLabel}
        </span>
        <a
          href={providerLink.href}
          target="_blank"
          rel="noopener noreferrer"
          title={providerLink.title}
          {...linkStopProps}
          className="inline-flex items-center gap-1 whitespace-nowrap rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-300 transition hover:bg-amber-500/20"
        >
          {providerLink.label}
          <ExternalLink className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
        </a>
      </>
    );
  }

  const displayLabel =
    isAudibleSource && sourceLabel.startsWith('Audible (') ? sourceLabel : providerLink.label;

  return (
    <a
      href={providerLink.href}
      target="_blank"
      rel="noopener noreferrer"
      title={providerLink.title}
      {...linkStopProps}
      className="inline-flex items-center gap-1 whitespace-nowrap rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-300 transition hover:bg-amber-500/20"
    >
      {displayLabel}
      <ExternalLink className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
    </a>
  );
}
