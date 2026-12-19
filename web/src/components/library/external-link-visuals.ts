import { Book, BookMarked, BookOpen, Headphones, Search, ShoppingBag } from 'lucide-react';
import type { ComponentType } from 'react';
import type { ExternalLinkSiteId } from '../../lib/external-links';

export const EXTERNAL_LINK_SITE_VISUALS: Record<
  ExternalLinkSiteId,
  { icon: ComponentType<{ className?: string }>; badgeClass: string }
> = {
  audible: {
    icon: Headphones,
    badgeClass: 'bg-orange-500/15 text-orange-400 ring-orange-500/25',
  },
  goodreads: {
    icon: BookOpen,
    badgeClass: 'bg-amber-500/15 text-amber-300 ring-amber-500/25',
  },
  storygraph: {
    icon: BookMarked,
    badgeClass: 'bg-teal-500/15 text-teal-300 ring-teal-500/25',
  },
  hardcover: {
    icon: Book,
    badgeClass: 'bg-indigo-500/15 text-indigo-300 ring-indigo-500/25',
  },
  amazon: {
    icon: ShoppingBag,
    badgeClass: 'bg-sky-500/15 text-sky-300 ring-sky-500/25',
  },
  custom: {
    icon: Search,
    badgeClass: 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/25',
  },
};
