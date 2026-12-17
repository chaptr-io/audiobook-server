import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import {
  buildExternalAiPrompt,
  buildExternalAiUrl,
  EXTERNAL_AI_PROVIDERS,
  getSavedExternalAiProvider,
  saveExternalAiProvider,
} from '../src/lib/external-ai-links';

function installMockLocalStorage(): Storage {
  const data = new Map<string, string>();
  const storage: Storage = {
    get length() {
      return data.size;
    },
    clear() {
      data.clear();
    },
    getItem(key: string) {
      return data.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(data.keys())[index] ?? null;
    },
    removeItem(key: string) {
      data.delete(key);
    },
    setItem(key: string, value: string) {
      data.set(key, value);
    },
  };
  Object.defineProperty(globalThis, 'localStorage', {
    value: storage,
    configurable: true,
    writable: true,
  });
  return storage;
}

const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

describe('external-ai-links', () => {
  beforeEach(() => {
    installMockLocalStorage();
  });

  afterEach(() => {
    if (originalLocalStorage) {
      Object.defineProperty(globalThis, 'localStorage', originalLocalStorage);
    } else {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    }
  });

  it('defaults to chatgpt and persists valid provider selections', () => {
    expect(getSavedExternalAiProvider()).toBe('chatgpt');

    saveExternalAiProvider('perplexity');
    expect(getSavedExternalAiProvider()).toBe('perplexity');

    localStorage.setItem('audiobook_external_ai_provider', 'invalid-provider');
    expect(getSavedExternalAiProvider()).toBe('chatgpt');
  });

  it('builds spoiler-free prompts for characters, summary, and series_recap', () => {
    const book = {
      title: 'Words of Radiance',
      author: 'Brandon Sanderson',
      series: 'The Stormlight Archive',
      seriesIndex: '2',
    };

    const chars = buildExternalAiPrompt('characters', book);
    expect(chars).toContain('spoiler-free');
    expect(chars).toContain('"Words of Radiance" by Brandon Sanderson (The Stormlight Archive #2)');

    const summary = buildExternalAiPrompt('summary', book);
    expect(summary).toContain('spoiler-free summary');
    expect(summary).toContain('"Words of Radiance"');

    const recap = buildExternalAiPrompt('series_recap', book);
    expect(recap).toContain('The Stormlight Archive');
    expect(recap).toContain('(The Stormlight Archive #2)');
    expect(recap).toContain('zero spoilers');
  });

  it('handles missing author and series metadata gracefully', () => {
    const prompt = buildExternalAiPrompt('summary', { title: 'Dune' });
    expect(prompt).toContain('"Dune"');
    expect(prompt).not.toContain('by ');
    expect(prompt).not.toContain('(');
  });

  it('encodes prompts into valid provider URLs for every configured provider', () => {
    const book = { title: 'A & B: Test?', author: 'Jane Doe' };
    for (const provider of EXTERNAL_AI_PROVIDERS) {
      const url = buildExternalAiUrl(provider.id, 'summary', book);
      const parsed = new URL(url);
      expect(parsed.protocol).toBe('https:');
      expect(parsed.searchParams.get('q')).toContain('"A & B: Test?" by Jane Doe');
    }
  });
});
