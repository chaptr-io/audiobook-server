import { CheckSquare } from 'lucide-react';

interface SelectModeButtonProps {
  active: boolean;
  onClick: () => void;
  className?: string;
}

export function SelectModeButton({ active, onClick, className = '' }: SelectModeButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      title={active ? 'Exit selection mode' : 'Select items'}
      className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
        active
          ? 'border-amber-500/40 bg-amber-500/12 text-amber-300 hover:bg-amber-500/18'
          : 'border-stone-800 bg-stone-900 text-stone-300 hover:border-stone-700 hover:bg-stone-800/80 hover:text-stone-100'
      } ${className}`}
    >
      <CheckSquare className={`h-3.5 w-3.5 ${active ? 'text-amber-400' : 'text-stone-400'}`} />
      <span>Select</span>
    </button>
  );
}
