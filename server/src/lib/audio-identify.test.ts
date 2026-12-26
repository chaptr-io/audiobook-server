import { describe, expect, it } from 'bun:test';
import { createConfig } from '../config';
import { createDatabase, runMigrations } from '../db';
import {
  getAudioIdentifyResolvedConfig,
  getAudioIdentifySettings,
  setAudioIdentifySettings,
} from './app-settings';
import type { FetchLike } from './audible';
import {
  type AudioIdentifySample,
  identifyWithGemini,
  identifyWithOpenAICompatible,
  parseAudiobookCreditsTranscript,
  testAudioIdentifyConnection,
} from './audio-identify';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const SAMPLE_CLIP: AudioIdentifySample = {
  role: 'intro',
  mimeType: 'audio/mpeg',
  bytes: new Uint8Array([0x49, 0x44, 0x33, 0x03]),
};

describe('parseAudiobookCreditsTranscript', () => {
  it('parses Recorded Books standard unabridged intro credits', () => {
    const parsed = parseAudiobookCreditsTranscript(
      'Recorded Books presents Warbreaker, written by Brandon Sanderson, narrated by James Yaegashi. Unabridged. Copyright 2009 by Brandon Sanderson.'
    );
    expect(parsed.title).toBe('Warbreaker');
    expect(parsed.authors).toEqual(['Brandon Sanderson']);
    expect(parsed.narrators).toEqual(['James Yaegashi']);
    expect(parsed.publisher).toBe('Recorded Books');
    expect(parsed.publishedYear).toBe(2009);
    expect(parsed.abridged).toBe(false);
    expect(parsed.dramatized).toBeNull();
  });

  it('detects GraphicAudio / dramatized productions and series numbers', () => {
    const parsed = parseAudiobookCreditsTranscript(
      'GraphicAudio, a movie in your mind. The Way of Kings, Book One of the Stormlight Archive, written by Brandon Sanderson, performed by Dylan Lynch and a full cast.'
    );
    expect(parsed.dramatized).toBe(true);
    expect(parsed.authors).toEqual(['Brandon Sanderson']);
    expect(parsed.narrators).toEqual(['Dylan Lynch', 'Full Cast']);
    expect(parsed.series).toBe('Stormlight Archive');
    expect(parsed.seriesIndex).toBe('1');
  });

  it('detects abridged editions', () => {
    const parsed = parseAudiobookCreditsTranscript(
      'This is Dune, by Frank Herbert, read by Scott Brick. Abridged edition.'
    );
    expect(parsed.title).toBe('Dune');
    expect(parsed.authors).toEqual(['Frank Herbert']);
    expect(parsed.narrators).toEqual(['Scott Brick']);
    expect(parsed.abridged).toBe(true);
  });
});

describe('identifyWithGemini & identifyWithOpenAICompatible', () => {
  it('sends inline audio to Gemini via x-goog-api-key header and parses structured JSON response', async () => {
    let seenUrl = '';
    let seenApiKeyHeader = '';
    const fetchFn: FetchLike = async (url, init) => {
      seenUrl = String(url);
      const headers = init?.headers as Record<string, string> | undefined;
      seenApiKeyHeader = headers?.['x-goog-api-key'] ?? '';
      return jsonResponse({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    title: 'Warbreaker',
                    subtitle: null,
                    authors: ['Brandon Sanderson'],
                    narrators: ['James Yaegashi'],
                    series: 'Warbreaker',
                    seriesIndex: '1',
                    publisher: 'Recorded Books',
                    publishedYear: 2009,
                    abridged: false,
                    dramatized: false,
                    transcript:
                      'Recorded Books presents Warbreaker, by Brandon Sanderson, narrated by James Yaegashi.',
                  }),
                },
              ],
            },
          },
        ],
      });
    };

    const result = await identifyWithGemini({
      samples: [SAMPLE_CLIP],
      apiKey: 'test-gemini-key',
      model: 'gemini-2.5-flash',
      fetchFn,
    });

    expect(seenUrl).toContain('generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash');
    expect(seenUrl).not.toContain('test-gemini-key');
    expect(seenApiKeyHeader).toBe('test-gemini-key');
    expect(result.provider).toBe('gemini');
    expect(result.title).toBe('Warbreaker');
    expect(result.authors).toEqual(['Brandon Sanderson']);
    expect(result.narrators).toEqual(['James Yaegashi']);
    expect(result.publishedYear).toBe(2009);
    expect(result.abridged).toBe(false);
    expect(result.dramatized).toBe(false);
  });

  it('posts multipart audio to an OpenAI-compatible local Whisper endpoint without requiring an API key', async () => {
    let seenUrl = '';
    let seenAuth: string | null = null;
    const fetchFn: FetchLike = async (url, init) => {
      seenUrl = String(url);
      const headers = init?.headers as Record<string, string> | undefined;
      seenAuth = headers?.Authorization ?? null;
      return jsonResponse({
        text: 'Recorded Books presents Warbreaker, written by Brandon Sanderson, narrated by James Yaegashi. Unabridged.',
      });
    };

    const result = await identifyWithOpenAICompatible({
      samples: [SAMPLE_CLIP],
      baseUrl: 'http://whisper:8000/v1',
      apiKey: null,
      model: 'Systran/faster-whisper-small',
      fetchFn,
    });

    expect(seenUrl).toBe('http://whisper:8000/v1/audio/transcriptions');
    expect(seenAuth).toBeNull();
    expect(result.provider).toBe('openai_compatible');
    expect(result.title).toBe('Warbreaker');
    expect(result.authors).toEqual(['Brandon Sanderson']);
    expect(result.narrators).toEqual(['James Yaegashi']);
    expect(result.abridged).toBe(false);
  });

  it('tests Gemini and OpenAI-compatible connections cleanly', async () => {
    const okFetch: FetchLike = async () => jsonResponse({ id: 'ok' }, 200);
    const geminiRes = await testAudioIdentifyConnection({
      provider: 'gemini',
      geminiModel: 'gemini-2.5-flash',
      openaiBaseUrl: '',
      openaiModel: 'whisper-1',
      apiKey: 'AIzaTest',
      fetchFn: okFetch,
    });
    expect(geminiRes.ok).toBe(true);

    const localRes = await testAudioIdentifyConnection({
      provider: 'openai_compatible',
      geminiModel: 'gemini-2.5-flash',
      openaiBaseUrl: 'http://whisper:8000/v1',
      openaiModel: 'whisper-1',
      apiKey: null,
      fetchFn: async () => jsonResponse({}, 404),
    });
    expect(localRes.ok).toBe(true);
  });

  it('auto-downloads missing Speaches models on 404 transcription and checks /registry', async () => {
    const calls: Array<{ url: string; method: string }> = [];
    let transcribeAttempts = 0;

    const speachesFetch = async (url: string | URL | Request, init?: RequestInit) => {
      const urlStr = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
      const method = (init?.method ?? 'GET').toUpperCase();
      calls.push({ url: urlStr, method });

      if (urlStr.endsWith('/v1/models') && method === 'GET') {
        return jsonResponse({ data: [], object: 'list' });
      }
      if (urlStr.includes('/v1/registry')) {
        return jsonResponse({
          data: [{ id: 'Systran/faster-whisper-small' }],
          object: 'list',
        });
      }
      if (urlStr.endsWith('/v1/models/Systran/faster-whisper-small') && method === 'POST') {
        return new Response('Model downloaded', { status: 200 });
      }
      if (urlStr.endsWith('/v1/audio/transcriptions') && method === 'POST') {
        transcribeAttempts += 1;
        if (transcribeAttempts === 1) {
          return jsonResponse(
            {
              detail:
                "Model 'Systran/faster-whisper-small' is not installed locally. You can download the model using POST /v1/models",
            },
            404
          );
        }
        return jsonResponse({ text: 'Dune by Frank Herbert, narrated by Scott Brick.' });
      }
      return jsonResponse({}, 404);
    };

    const connAvailable = await testAudioIdentifyConnection({
      provider: 'openai_compatible',
      geminiModel: 'gemini-2.5-flash',
      openaiBaseUrl: 'http://whisper:8000/v1',
      openaiModel: 'Systran/faster-whisper-small',
      apiKey: null,
      fetchFn: speachesFetch,
    });
    expect(connAvailable.ok).toBe(true);
    expect(connAvailable.message).toContain('will download automatically on first use');

    const connMissing = await testAudioIdentifyConnection({
      provider: 'openai_compatible',
      geminiModel: 'gemini-2.5-flash',
      openaiBaseUrl: 'http://whisper:8000/v1',
      openaiModel: 'Systran/nonexistent-model',
      apiKey: null,
      fetchFn: speachesFetch,
    });
    expect(connMissing.ok).toBe(false);
    expect(connMissing.message).toContain('not available in the server registry');

    const result = await identifyWithOpenAICompatible({
      samples: [{ role: 'intro', mimeType: 'audio/mpeg', bytes: new Uint8Array([1, 2, 3]) }],
      baseUrl: 'http://whisper:8000/v1',
      model: 'Systran/faster-whisper-small',
      fetchFn: speachesFetch,
    });
    expect(result.title).toBe('Dune');
    expect(transcribeAttempts).toBe(2);
    expect(
      calls.some(
        (c) => c.method === 'POST' && c.url.endsWith('/v1/models/Systran/faster-whisper-small')
      )
    ).toBe(true);
  });

  it('does not leak an unhandled rejection when Speaches auto-download fails and skips launch if signal is already aborted', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);
    try {
      let downloadAttempts = 0;
      const failingFetch = async (input: string | URL | Request, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input.toString();
        const method = init?.method ?? 'GET';
        if (method === 'POST' && url.includes('/audio/transcriptions')) {
          return jsonResponse(
            {
              detail:
                "Model 'Systran/faster-whisper-broken' is not installed locally. You can download the model using POST /v1/models",
            },
            404
          );
        }
        if (method === 'POST' && url.includes('/models/')) {
          downloadAttempts += 1;
          return jsonResponse({ detail: 'upstream error' }, 502);
        }
        return jsonResponse({}, 404);
      };

      await expect(
        identifyWithOpenAICompatible({
          samples: [{ role: 'intro', mimeType: 'audio/mpeg', bytes: new Uint8Array([1, 2, 3]) }],
          baseUrl: 'http://whisper:8000/v1',
          model: 'Systran/faster-whisper-broken',
          fetchFn: failingFetch,
        })
      ).rejects.toThrow(/Failed to download Whisper model/);

      await new Promise((r) => setTimeout(r, 20));
      expect(downloadAttempts).toBe(1);
      expect(unhandled).toHaveLength(0);

      // Already-aborted signal must fail without firing a model download request
      const ac = new AbortController();
      ac.abort();
      await expect(
        identifyWithOpenAICompatible({
          samples: [{ role: 'intro', mimeType: 'audio/mpeg', bytes: new Uint8Array([1, 2, 3]) }],
          baseUrl: 'http://whisper:8000/v1',
          model: 'Systran/faster-whisper-broken',
          fetchFn: failingFetch,
          signal: ac.signal,
        })
      ).rejects.toThrow();
      expect(downloadAttempts).toBe(1);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});

describe('AudioIdentifySettings persistence & encryption', () => {
  it('encrypts API keys at rest, redacts them from summaries, and supports clearing', () => {
    const config = createConfig({
      NODE_ENV: 'test',
      JWT_SECRET: 'test-secret-0123456789abcdef0123456789abcdef',
      DATABASE_PATH: ':memory:',
    });
    const { db, close } = createDatabase(':memory:');
    try {
      runMigrations(db);

      const initial = getAudioIdentifySettings(db, config);
      expect(initial.enabled).toBe(false);
      expect(initial.hasApiKey).toBe(false);

      const saved = setAudioIdentifySettings(db, config, {
        enabled: true,
        provider: 'gemini',
        apiKey: 'AIza-super-secret-key',
        introSeconds: 75,
        outroSeconds: 30,
        autoFallbackInInbox: true,
      });
      expect(saved.enabled).toBe(true);
      expect(saved.hasApiKey).toBe(true);
      expect(saved.configured).toBe(true);
      expect(saved.introSeconds).toBe(75);
      expect(saved.outroSeconds).toBe(30);
      expect(saved.autoFallbackInInbox).toBe(true);
      expect('apiKey' in saved).toBe(false);

      const resolved = getAudioIdentifyResolvedConfig(db, config);
      expect(resolved.apiKey).toBe('AIza-super-secret-key');

      const cleared = setAudioIdentifySettings(db, config, { clearApiKey: true });
      expect(cleared.hasApiKey).toBe(false);
      expect(cleared.configured).toBe(false);
    } finally {
      close();
    }
  });
});
