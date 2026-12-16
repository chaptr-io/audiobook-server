export type ExternalAiProviderId = 'chatgpt' | 'perplexity' | 'claude' | 'google' | 'duck';

export type ExternalAiPromptKind = 'characters' | 'summary' | 'series_recap';

export interface ExternalAiProvider {
  id: ExternalAiProviderId;
  label: string;
  buildUrl: (prompt: string) => string;
}

export interface ExternalAiBookContext {
  title: string;
  author?: string | null;
  series?: string | null;
  seriesIndex?: string | null;
}

export const EXTERNAL_AI_PROVIDERS: readonly ExternalAiProvider[] = [
  {
    id: 'chatgpt',
    label: 'ChatGPT',
    buildUrl: (prompt) => `https://chatgpt.com/?q=${encodeURIComponent(prompt)}`,
  },
  {
    id: 'perplexity',
    label: 'Perplexity',
    buildUrl: (prompt) => `https://www.perplexity.ai/search?q=${encodeURIComponent(prompt)}`,
  },
  {
    id: 'claude',
    label: 'Claude',
    buildUrl: (prompt) => `https://claude.ai/new?q=${encodeURIComponent(prompt)}`,
  },
  {
    id: 'google',
    label: 'Google AI',
    buildUrl: (prompt) => `https://www.google.com/search?udm=50&q=${encodeURIComponent(prompt)}`,
  },
  {
    id: 'duck',
    label: 'Duck.ai',
    buildUrl: (prompt) => `https://duckduckgo.com/?q=${encodeURIComponent(prompt)}&ia=chat`,
  },
] as const;

const PROVIDER_PREF_KEY = 'audiobook_external_ai_provider';
const DEFAULT_PROVIDER: ExternalAiProviderId = 'chatgpt';

const VALID_PROVIDER_IDS = new Set<string>(EXTERNAL_AI_PROVIDERS.map((p) => p.id));

export function getSavedExternalAiProvider(): ExternalAiProviderId {
  try {
    const val = localStorage.getItem(PROVIDER_PREF_KEY);
    if (val && VALID_PROVIDER_IDS.has(val)) {
      return val as ExternalAiProviderId;
    }
  } catch {
    // Ignore storage errors
  }
  return DEFAULT_PROVIDER;
}

export function saveExternalAiProvider(provider: ExternalAiProviderId): void {
  try {
    localStorage.setItem(PROVIDER_PREF_KEY, provider);
  } catch {
    // Ignore storage errors
  }
}

export function getExternalAiProvider(id: ExternalAiProviderId): ExternalAiProvider {
  const found = EXTERNAL_AI_PROVIDERS.find((p) => p.id === id);
  if (found) return found;
  return {
    id: 'chatgpt',
    label: 'ChatGPT',
    buildUrl: (prompt) => `https://chatgpt.com/?q=${encodeURIComponent(prompt)}`,
  };
}

function formatBookReference(book: ExternalAiBookContext): string {
  const title = book.title.trim();
  const author = book.author?.trim();
  const series = book.series?.trim();
  const seriesIndex = book.seriesIndex?.trim();

  let ref = `"${title}"`;
  if (author) {
    ref += ` by ${author}`;
  }
  if (series) {
    ref += seriesIndex ? ` (${series} #${seriesIndex})` : ` (${series} series)`;
  }
  return ref;
}

export function buildExternalAiPrompt(
  kind: ExternalAiPromptKind,
  book: ExternalAiBookContext
): string {
  const bookRef = formatBookReference(book);

  if (kind === 'characters') {
    return `I'm about to read ${bookRef}. Can you give me a spoiler-free guide to the main characters—and, where relevant, key terms, world-building, and factions or races—just enough to orient me as I start, without revealing any plot twists or spoilers?`;
  }

  if (kind === 'summary') {
    return `I'm about to read ${bookRef}. Can you give me a clean, spoiler-free summary of the premise and setup, without revealing any plot twists or later developments?`;
  }

  const series = book.series?.trim();
  if (series) {
    return `I'm about to read ${bookRef}. Can you give me a refresher on the "${series}" series so far to prepare me—just what I need to remember going in, with zero spoilers for ${bookRef} or any later books?`;
  }
  return `I'm about to read ${bookRef}. Can you give me a refresher on any earlier books in the series so far to prepare me—just what I need to remember going in, with zero spoilers for ${bookRef} or any later books?`;
}

export function buildExternalAiUrl(
  providerId: ExternalAiProviderId,
  kind: ExternalAiPromptKind,
  book: ExternalAiBookContext
): string {
  const provider = getExternalAiProvider(providerId);
  const prompt = buildExternalAiPrompt(kind, book);
  return provider.buildUrl(prompt);
}
