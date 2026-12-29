import type { ReactNode } from 'react';
import { syncStickyHeaderScrollProgress } from '../../lib/sticky-header-scroll';

export interface PageHeaderProps {
  /** Whether the bar sticks below the app header (default true). */
  sticky?: boolean;
  /** Pull up to sit flush against the page container's top padding (default true). */
  flushTop?: boolean;
  /** Left side content (e.g. back button, page title, item count). */
  left?: ReactNode;
  /** Right side controls (view toggle, size stepper, manage, filter, sort). */
  controls?: ReactNode;
  /** Optional class override for the controls container. */
  controlsClassName?: string;
  /** Keep left and controls on a single non-wrapping row (default false). */
  singleRow?: boolean;
  /** Optional extra content rendered below the main toolbar row inside the sticky bar. */
  children?: ReactNode;
  /** Optional class applied to the inner content rows (e.g. `mx-auto max-w-6xl`) to align with a centered page body while keeping the sticky bar full-bleed. */
  innerClassName?: string;
  className?: string;
}

export function PageHeader({
  sticky = true,
  flushTop = true,
  left,
  controls,
  controlsClassName,
  singleRow = false,
  children,
  innerClassName = '',
  className = '',
}: PageHeaderProps) {
  const stickyClasses = sticky
    ? `sticky z-[25] -mx-4 ${flushTop ? '-mt-6 ' : ''}bg-transparent px-4 py-2 shadow-none sm:-mx-6 sm:px-6 sm:py-2.5 lg:-mx-8 lg:px-8`
    : '';

  const defaultControlsClass = singleRow
    ? 'flex shrink-0 flex-nowrap items-center gap-1 sm:gap-2'
    : left
      ? 'flex w-full flex-nowrap items-center gap-1.5 sm:w-auto sm:flex-wrap sm:gap-2'
      : 'flex flex-wrap items-center justify-end gap-1.5 sm:gap-2';

  return (
    <div
      ref={sticky ? syncStickyHeaderScrollProgress : undefined}
      data-ambient-chrome={sticky ? 'true' : undefined}
      data-sticky-page-header={sticky ? 'true' : undefined}
      className={`${stickyClasses} ${children ? 'space-y-2.5 sm:space-y-3' : ''} ${className}`.trim()}
      style={sticky ? { top: 'var(--app-sticky-top, 65px)' } : undefined}
    >
      {(left || controls) && (
        <div
          className={`flex ${singleRow ? 'items-center gap-2 sm:gap-3' : 'flex-wrap items-center gap-2.5 sm:gap-3'} ${
            left ? 'justify-between' : 'justify-end'
          } ${innerClassName}`.trim()}
        >
          {left && (
            <div
              data-sticky-header-left={sticky ? 'true' : undefined}
              className={
                singleRow
                  ? 'flex min-w-0 flex-1 items-center gap-2'
                  : 'flex flex-wrap items-center gap-x-2.5 gap-y-0.5'
              }
            >
              {left}
            </div>
          )}
          {controls && (
            <div
              data-sticky-header-controls={sticky ? 'true' : undefined}
              className={controlsClassName ?? defaultControlsClass}
            >
              {controls}
            </div>
          )}
        </div>
      )}
      {children &&
        (sticky || innerClassName ? (
          <div
            data-sticky-header-children={sticky ? 'true' : undefined}
            className={innerClassName || undefined}
          >
            {children}
          </div>
        ) : (
          children
        ))}
    </div>
  );
}
