export interface DistributionSegment {
  key: string;
  label: string;
  sublabel?: string;
  value: number;
  valueLabel: string;
  colorClassName: string;
  dotClassName: string;
}

interface StackedDistributionBarProps {
  segments: DistributionSegment[];
  emptyLabel?: string;
}

export function StackedDistributionBar({
  segments,
  emptyLabel = 'No data available',
}: StackedDistributionBarProps) {
  const total = segments.reduce((sum, s) => sum + Math.max(0, s.value), 0);

  if (total <= 0) {
    return <p className="text-xs text-stone-500">{emptyLabel}</p>;
  }

  return (
    <div className="space-y-3">
      <div className="flex h-3 w-full overflow-hidden rounded-full bg-stone-800/80">
        {segments.map((seg) => {
          if (seg.value <= 0) return null;
          const pct = (seg.value / total) * 100;
          return (
            <div
              key={seg.key}
              className={`${seg.colorClassName} h-full transition-all duration-300 first:rounded-l-full last:rounded-r-full`}
              style={{ width: `${Math.max(pct, 1.5)}%` }}
              title={`${seg.label}: ${seg.valueLabel} (${Math.round(pct)}%)`}
            />
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
        {segments.map((seg) => {
          const pct = total > 0 ? Math.round((seg.value / total) * 100) : 0;
          return (
            <div key={seg.key} className="inline-flex items-center gap-1.5 text-stone-300">
              <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${seg.dotClassName}`} />
              <span className="font-medium text-stone-200">{seg.label}</span>
              {seg.sublabel && <span className="text-stone-500">{seg.sublabel}</span>}
              <span className="text-stone-400">
                {seg.valueLabel} ({pct}%)
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
