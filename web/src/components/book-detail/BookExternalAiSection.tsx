import {
  BookOpen,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileText,
  Sparkles,
  Users,
} from 'lucide-react';
import { useState } from 'react';
import {
  buildExternalAiUrl,
  EXTERNAL_AI_PROVIDERS,
  type ExternalAiPromptKind,
  type ExternalAiProviderId,
  getExternalAiProvider,
  getSavedExternalAiProvider,
  saveExternalAiProvider,
} from '../../lib/external-ai-links';
import { Select } from '../ui/Select';

interface BookExternalAiSectionProps {
  bookId: string;
  bookTitle: string;
  bookAuthor?: string | null;
  seriesName?: string | null;
  seriesIndex?: string | null;
  hasSeries: boolean;
  defaultOpen?: boolean;
}

export function BookExternalAiSection({
  bookId,
  bookTitle,
  bookAuthor,
  seriesName,
  seriesIndex,
  hasSeries,
  defaultOpen = false,
}: BookExternalAiSectionProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [providerId, setProviderId] = useState<ExternalAiProviderId>(() =>
    getSavedExternalAiProvider()
  );

  const provider = getExternalAiProvider(providerId);
  const bookContext = {
    title: bookTitle,
    author: bookAuthor,
    series: seriesName,
    seriesIndex,
  };

  const links: Array<{
    kind: ExternalAiPromptKind;
    label: string;
    description: string;
    icon: typeof Users;
  }> = [
    {
      kind: 'characters',
      label: 'Characters & World',
      description: 'Spoiler-free guide to characters, terms, world info, and races',
      icon: Users,
    },
    {
      kind: 'summary',
      label: 'Summary',
      description: 'Clean, spoiler-free synopsis',
      icon: FileText,
    },
    ...(hasSeries
      ? [
          {
            kind: 'series_recap' as const,
            label: 'Series Recap',
            description: 'Previously on earlier books',
            icon: BookOpen,
          },
        ]
      : []),
  ];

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
          <Sparkles className="h-4 w-4 shrink-0 text-amber-400" />
          <span className="text-sm font-semibold text-stone-100">Spoiler-Free AI Info</span>
          <span className="rounded-full bg-stone-800 px-2.5 py-0.5 text-xs font-medium text-stone-300">
            {provider.label}
          </span>
        </div>
        {open ? (
          <ChevronUp className="h-4 w-4 text-stone-400" />
        ) : (
          <ChevronDown className="h-4 w-4 text-stone-400" />
        )}
      </button>

      {open && (
        <div className="border-t border-stone-800/80 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-stone-400">
              Open a spoiler-free prompt in your preferred AI assistant
            </span>
            <div className="flex items-center gap-2">
              <label
                htmlFor={`external-ai-provider-${bookId}`}
                className="text-[11px] text-stone-400"
              >
                Provider:
              </label>
              <Select
                id={`external-ai-provider-${bookId}`}
                value={providerId}
                onChange={(v) => {
                  const next = v as ExternalAiProviderId;
                  setProviderId(next);
                  saveExternalAiProvider(next);
                }}
                align="right"
                triggerClassName="rounded-md border-stone-700/80 bg-stone-950/70 px-2 py-1"
                options={EXTERNAL_AI_PROVIDERS.map((item) => ({
                  value: item.id,
                  label: item.label,
                }))}
              />
            </div>
          </div>

          <div
            className={
              hasSeries
                ? 'mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3'
                : 'mt-3 grid grid-cols-1 gap-2 min-[440px]:grid-cols-2'
            }
          >
            {links.map((item, index) => {
              const Icon = item.icon;
              const href = buildExternalAiUrl(providerId, item.kind, bookContext);
              const spanFullOnMobile = hasSeries && index === 0;
              return (
                <a
                  key={item.kind}
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={`${item.description} (${provider.label})`}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-lg border border-stone-700/80 bg-stone-950/70 px-3 py-2 text-xs font-medium text-stone-200 transition hover:border-amber-500/50 hover:text-amber-300 ${
                    spanFullOnMobile ? 'col-span-2 sm:col-span-1' : ''
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0 text-amber-400/90" />
                  <span className="truncate">{item.label}</span>
                  <ExternalLink className="h-3 w-3 shrink-0 text-stone-500" />
                </a>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
