import type { ReactNode } from 'react';
import { getSuggestionBadgeClass } from '../../lib/inbox-helpers';
import type { InboxSuggestionMatchType } from '../../types/api';

interface LibrarySuggestionBadgeProps {
  matchType: InboxSuggestionMatchType;
  reason: string;
  icon?: ReactNode;
  className?: string;
}

export function LibrarySuggestionBadge({
  matchType,
  reason,
  icon,
  className = '',
}: LibrarySuggestionBadgeProps) {
  const trimmedReason = reason.trim();
  if (!trimmedReason) return null;

  return (
    <span
      className={`inline-flex max-w-[18rem] items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] font-medium leading-snug whitespace-normal break-words ${getSuggestionBadgeClass(
        matchType
      )} ${className}`.trim()}
      title={trimmedReason}
    >
      {icon}
      <span>{trimmedReason}</span>
    </span>
  );
}
