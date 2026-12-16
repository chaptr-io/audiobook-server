import { beforeEach, describe, expect, it } from 'bun:test';
import {
  buildExternalAiPrompt,
  buildExternalAiUrl,
  EXTERNAL_AI_PROVIDERS,
  getSavedExternalAiProvider,
  saveExternalAiProvider,
} from '../src/lib/external-ai-links';

describe('external-ai-links', () => {
  beforeEach(() => {
    localStorage.clear();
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
    expect(recap).toContain('book #2');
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
