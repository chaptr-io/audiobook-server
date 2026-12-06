import { ArrowLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

export interface PageHeaderProps {
  title: string;
  titleBadge?: ReactNode;
  subtitle?: ReactNode;
  icon: ReactNode;
  backTo?: string;
  backLabel?: string;
  bordered?: boolean;
  actions?: ReactNode;
}

export function PageHeader({
  title,
  titleBadge,
  subtitle,
  icon,
  backTo,
  backLabel = 'Back',
  bordered = false,
  actions,
}: PageHeaderProps) {
  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-3 ${
        bordered ? 'border-b border-stone-800/80 pb-5' : ''
      }`}
    >
      <div className="flex min-w-0 items-center gap-3">
        {backTo && (
          <Link
            to={backTo}
            aria-label={backLabel}
            title={backLabel}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-stone-800 bg-stone-900 text-stone-300 transition hover:border-amber-500/40 hover:text-amber-300"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
        )}
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-400">
          {icon}
        </div>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="truncate text-xl font-bold tracking-tight text-stone-100 sm:text-2xl">
              {title}
            </h1>
            {titleBadge}
          </div>
          {subtitle && (
            <p className="mt-0.5 text-xs text-stone-400 sm:text-sm">{subtitle}</p>
          )}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
