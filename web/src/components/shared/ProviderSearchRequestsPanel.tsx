import { ChevronDown, ChevronRight, Globe } from 'lucide-react';
import { useState } from 'react';
import { formatMatchSourceLabel } from '../../lib/match-sources';
import type { ProviderSearchRequest } from '../../types/api';

interface ProviderSearchRequestsPanelProps {
  requests?: ProviderSearchRequest[] | null;
}

function formatProviderRequestLabel(req: ProviderSearchRequest): string {
  if (req.provider === 'audible' && req.region) {
    return formatMatchSourceLabel(`audible:${req.region}`);
  }
  const base = formatMatchSourceLabel(req.provider);
  if (req.provider === 'itunes' && req.region) {
    return `${base} (${req.region.toUpperCase()})`;
  }
  return base;
}

export function ProviderSearchRequestsPanel({ requests }: ProviderSearchRequestsPanelProps) {
  const [expanded, setExpanded] = useState(false);

  if (!requests || requests.length === 0) {
    return null;
  }

  return (
    <div
      className="overflow-hidden rounded-xl border border-stone-800/90 bg-stone-950/70"
      data-testid="provider-search-requests"
    >
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full cursor-pointer items-center gap-1.5 px-3 py-2 text-left text-xs text-stone-300 transition hover:bg-stone-900/70"
      >
        {expanded ? (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-stone-400" aria-hidden="true" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-stone-400" aria-hidden="true" />
        )}
        <Globe className="h-3.5 w-3.5 shrink-0 text-amber-400/80" aria-hidden="true" />
        <span className="font-medium text-stone-200">Provider queries sent</span>
      </button>

      {expanded && (
        <div
          className="divide-y divide-stone-800/70 border-t border-stone-800/80"
          data-testid="provider-search-requests-body"
        >
          {requests.map((req, idx) => {
            const paramEntries = Object.entries(req.params);
            const statusClass =
              req.status === 'error'
                ? 'bg-rose-500/15 text-rose-300 ring-1 ring-rose-500/30'
                : req.status === 'rate_limited'
                  ? 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30'
                  : req.resultCount > 0
                    ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
                    : 'bg-stone-800/90 text-stone-400 ring-1 ring-stone-700/80';

            const statusLabel =
              req.status === 'rate_limited'
                ? req.error
                  ? `Rate limited (${req.error})`
                  : 'Rate limited'
                : req.status === 'error'
                  ? req.error
                    ? `Error (${req.error})`
                    : 'Error'
                  : `${req.resultCount} ${req.resultCount === 1 ? 'result' : 'results'}`;

            return (
              <div
                key={`${req.provider}-${req.region ?? ''}-${idx}`}
                className="space-y-1.5 px-3 py-2.5 text-[11px]"
              >
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-[10px] text-stone-500">#{idx + 1}</span>
                    <span className="font-semibold text-stone-200">
                      {formatProviderRequestLabel(req)}
                    </span>
                    {req.mode && (
                      <span className="rounded bg-stone-800/90 px-1.5 py-0.5 font-mono text-[10px] text-stone-400">
                        {req.mode}
                      </span>
                    )}
                  </div>
                  <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${statusClass}`}>
                    {statusLabel}
                  </span>
                </div>

                {paramEntries.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {paramEntries.map(([key, value]) => (
                      <span
                        key={key}
                        className="inline-flex max-w-full flex-wrap items-baseline gap-1 rounded bg-stone-900 px-2 py-0.5 font-mono text-[11px] ring-1 ring-stone-800"
                      >
                        <span className="text-stone-400">{key}:</span>
                        <span className="break-all text-stone-100">{value}</span>
                      </span>
                    ))}
                  </div>
                )}

                {req.url && (
                  <code className="block break-all font-mono text-[10px] leading-relaxed text-stone-500">
                    {req.url}
                  </code>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
