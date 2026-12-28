import { AlignLeft, ChevronDown, ChevronUp } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RichText } from '../ui/RichText';

interface BookDescriptionAccordionProps {
  description?: string | null;
  hasDescription?: boolean;
  hasFullDetail: boolean;
  defaultOpen?: boolean;
}

export function BookDescriptionAccordion({
  description,
  hasDescription,
  hasFullDetail,
  defaultOpen = false,
}: BookDescriptionAccordionProps) {
  const { t } = useTranslation('book');
  const [open, setOpen] = useState(defaultOpen);

  if (!description && (hasFullDetail || !hasDescription)) {
    return null;
  }

  return (
    <div className="rounded-xl border border-stone-800/90 bg-stone-900/70">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-stone-800/40 ${
          open ? 'rounded-t-xl' : 'rounded-xl'
        }`}
      >
        <div className="flex items-center gap-2.5">
          <AlignLeft className="h-4 w-4 shrink-0 text-amber-400" />
          <span className="text-sm font-semibold text-stone-100">{t('sections.description')}</span>
        </div>
        {open ? (
          <ChevronUp className="h-4 w-4 text-stone-400" />
        ) : (
          <ChevronDown className="h-4 w-4 text-stone-400" />
        )}
      </button>

      {open && (
        <div className="border-t border-stone-800/80 p-4">
          {description ? (
            <div className="max-w-4xl">
              <RichText
                content={description}
                className="text-sm leading-relaxed text-stone-300 [&_strong]:text-stone-100"
              />
            </div>
          ) : (
            <div aria-hidden="true" className="max-w-4xl space-y-2.5">
              <div className="h-4 w-full animate-pulse rounded bg-stone-800/60" />
              <div className="h-4 w-[96%] animate-pulse rounded bg-stone-800/60" />
              <div className="h-4 w-[92%] animate-pulse rounded bg-stone-800/60" />
              <div className="h-4 w-[88%] animate-pulse rounded bg-stone-800/60" />
              <div className="h-4 w-2/3 animate-pulse rounded bg-stone-800/60" />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
