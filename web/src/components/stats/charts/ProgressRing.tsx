interface ProgressRingProps {
  percent: number;
  size?: number;
  strokeWidth?: number;
  colorClassName?: string;
  trackClassName?: string;
  centerLabel?: string;
  centerSublabel?: string;
  ariaLabel: string;
}

export function ProgressRing({
  percent,
  size = 84,
  strokeWidth = 7,
  colorClassName = 'theme-accent-2-text',
  trackClassName = 'text-stone-800',
  centerLabel,
  centerSublabel,
  ariaLabel,
}: ProgressRingProps) {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(percent) ? percent : 0));
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - clamped / 100);

  return (
    <div
      className="relative inline-flex shrink-0 items-center justify-center"
      style={{ width: size, height: size }}
      role="progressbar"
      aria-valuenow={Math.round(clamped)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={ariaLabel}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          className={trackClassName}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          className={`${colorClassName} transition-all duration-500`}
        />
      </svg>
      {(centerLabel || centerSublabel) && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          {centerLabel && (
            <span className="text-base font-extrabold leading-none tracking-tight text-stone-100">
              {centerLabel}
            </span>
          )}
          {centerSublabel && (
            <span className="mt-0.5 text-[10px] font-medium text-stone-400">{centerSublabel}</span>
          )}
        </div>
      )}
    </div>
  );
}
