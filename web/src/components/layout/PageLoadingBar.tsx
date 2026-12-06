import { useDelayedLoading } from '../../lib/useDelayedLoading';

export function TopLoadingBar({
  active,
  delayMs = 500,
}: {
  active: boolean;
  delayMs?: number;
}) {
  const visible = useDelayedLoading(active, delayMs);

  if (!visible) return null;

  return (
    <div
      className="pointer-events-none fixed inset-x-0 z-[70] h-0.5 overflow-hidden bg-transparent"
      style={{ top: 'var(--safe-inset-top)' }}
      role="progressbar"
      aria-label="Loading"
    >
      <div className="indeterminate-bar h-full rounded-full bg-amber-400/80" />
    </div>
  );
}

export function PageLoadingPlaceholder({
  active,
  delayMs = 500,
  minHeightClass = 'min-h-[60vh]',
}: {
  active: boolean;
  delayMs?: number;
  minHeightClass?: string;
}) {
  return (
    <>
      <TopLoadingBar active={active} delayMs={delayMs} />
      <div className={minHeightClass} aria-busy={active || undefined} />
    </>
  );
}
