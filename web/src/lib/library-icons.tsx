import {
  Book,
  BookOpen,
  Brain,
  Compass,
  Crown,
  Flame,
  Folder,
  Ghost,
  Globe,
  Headphones,
  Heart,
  Library,
  Mic,
  Music,
  Radio,
  Rocket,
  Scroll,
  Shield,
  Skull,
  Sparkles,
  Star,
  Sword,
  Wand2,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import type { LibraryIconName } from '../types/api';

export const LIBRARY_ICON_OPTIONS: Array<{
  name: LibraryIconName;
  label: string;
  Icon: LucideIcon;
}> = [
  { name: 'headphones', label: 'Headphones', Icon: Headphones },
  { name: 'book', label: 'Book', Icon: Book },
  { name: 'book-open', label: 'Open Book', Icon: BookOpen },
  { name: 'library', label: 'Library', Icon: Library },
  { name: 'rocket', label: 'Sci-Fi / Rocket', Icon: Rocket },
  { name: 'zap', label: 'Action / Bolt', Icon: Zap },
  { name: 'radio', label: 'Podcast / Radio', Icon: Radio },
  { name: 'sparkles', label: 'Fantasy / Magic', Icon: Sparkles },
  { name: 'sword', label: 'LitRPG / Adventure', Icon: Sword },
  { name: 'ghost', label: 'Horror / Ghost', Icon: Ghost },
  { name: 'globe', label: 'World / History', Icon: Globe },
  { name: 'compass', label: 'Exploration', Icon: Compass },
  { name: 'flame', label: 'Flame', Icon: Flame },
  { name: 'heart', label: 'Romance', Icon: Heart },
  { name: 'skull', label: 'Thriller / Dark', Icon: Skull },
  { name: 'crown', label: 'Royalty / Epic', Icon: Crown },
  { name: 'music', label: 'Audio / Music', Icon: Music },
  { name: 'mic', label: 'Spoken Word', Icon: Mic },
  { name: 'folder', label: 'Folder', Icon: Folder },
  { name: 'star', label: 'Favorites', Icon: Star },
  { name: 'wand', label: 'Magic Wand', Icon: Wand2 },
  { name: 'brain', label: 'Non-Fiction', Icon: Brain },
  { name: 'shield', label: 'Defense / Epic', Icon: Shield },
  { name: 'scroll', label: 'Chronicles', Icon: Scroll },
];

const ICON_MAP = new Map<string, LucideIcon>(
  LIBRARY_ICON_OPTIONS.map((opt) => [opt.name, opt.Icon])
);

export function isLibraryIconName(val: string): val is LibraryIconName {
  return ICON_MAP.has(val);
}

export function LibraryIcon({
  name,
  className = 'h-4 w-4',
}: {
  name: string;
  className?: string;
}) {
  const Icon = ICON_MAP.get(name) ?? Headphones;
  return <Icon className={className} />;
}
