import { describe, expect, it } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
  repairWhisperMidWordBreaks,
  resetVulkanWhisperCacheForTests,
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
    expect(parsed.title).toBe('The Way of Kings');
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

  it('strips series clauses from title, normalizes lowercase fields to title case, and stops narrator before unpunctuated headings or prose', () => {
    const parsed = parseAudiobookCreditsTranscript(
      'podium audio presents the city that would eat the world book one of more gods than stars written by John Beers performed by Robin Miles act one the map devours the territory chapter one the murdered god Thea was chiseling a particularly bitey mimic off the side of a bakery'
    );
    expect(parsed.publisher).toBe('Podium Audio');
    expect(parsed.title).toBe('The City That Would Eat the World');
    expect(parsed.authors).toEqual(['John Beers']);
    expect(parsed.narrators).toEqual(['Robin Miles']);
    expect(parsed.series).toBe('More Gods Than Stars');
    expect(parsed.seriesIndex).toBe('1');
  });

  it('normalizes all-caps titles while preserving mixed-case branding and short acronyms', () => {
    const allCaps = parseAudiobookCreditsTranscript(
      'PODIUM AUDIO presents THE WAY OF KINGS: A TALE OF TWO CITIES, written by Brandon Sanderson.'
    );
    expect(allCaps.publisher).toBe('Podium Audio');
    expect(allCaps.title).toBe('The Way of Kings');
    expect(allCaps.subtitle).toBe('A Tale of Two Cities');

    const mixedCase = parseAudiobookCreditsTranscript(
      'GraphicAudio presents iRobot, written by Isaac Asimov.'
    );
    expect(mixedCase.publisher).toBe('GraphicAudio');
    expect(mixedCase.title).toBe('iRobot');
  });

  it('stops narrator before capitalized unpunctuated headings, prose, and preserves nobiliary particles', () => {
    const capitalizedHeading = parseAudiobookCreditsTranscript(
      'Podium Audio presents The City That Would Eat the World Book One of More Gods Than Stars written by John Bierce performed by Robin Miles Act One The Map Devours The Territory Chapter One'
    );
    expect(capitalizedHeading.title).toBe('The City That Would Eat the World');
    expect(capitalizedHeading.narrators).toEqual(['Robin Miles']);
    expect(capitalizedHeading.series).toBe('More Gods Than Stars');
    expect(capitalizedHeading.seriesIndex).toBe('1');

    const proseAfterNarrator = parseAudiobookCreditsTranscript(
      'Tantor Audio presents Mistborn written by Brandon Sanderson narrated by Michael Kramer and Kate Reading she walked quietly across the courtyard'
    );
    expect(proseAfterNarrator.narrators).toEqual(['Michael Kramer', 'Kate Reading']);

    const particleName = parseAudiobookCreditsTranscript(
      'Audible presents The Experiment written by Willem van der Waals read by Jean-Luc de la Croix Part One The Beginning'
    );
    expect(particleName.authors).toEqual(['Willem van der Waals']);
    expect(particleName.narrators).toEqual(['Jean-Luc de la Croix']);
  });

  it('strips outro lead-in phrases from title and extracts sign-off narrator and production copyright publisher', () => {
    const parsed = parseAudiobookCreditsTranscript(
      "Lies of the Beholder. A Stephen Leed story. CHAPTER I So, JC said, hands on hips. This is Oliver Wyman. We hope you've enjoyed Legion, the many lives of Stephen Leeds by Brandon Sanderson, a Macmillan audio production from Tor Books, post-production by John Marshall Media, text copyright 2018 by Dragonsteel Entertainment LLC, production copyright 2018 by Macmillan Audio. All rights reserved. Audible hopes you've enjoyed this program."
    );
    expect(parsed.title).toBe('Legion, the many lives of Stephen Leeds');
    expect(parsed.authors).toEqual(['Brandon Sanderson']);
    expect(parsed.narrators).toEqual(['Oliver Wyman']);
    expect(parsed.publisher).toBe('Macmillan Audio');
    expect(parsed.publishedYear).toBe(2018);

    const thankYouOutro = parseAudiobookCreditsTranscript(
      'Thank you for listening to the unabridged audiobook of Warbreaker by Brandon Sanderson, a Recorded Books production.'
    );
    expect(thankYouOutro.title).toBe('Warbreaker');
    expect(thankYouOutro.authors).toEqual(['Brandon Sanderson']);
    expect(thankYouOutro.publisher).toBe('Recorded Books');
    expect(thankYouOutro.abridged).toBe(false);

    const audibleSignoff = parseAudiobookCreditsTranscript(
      "This is Audible. We hope you've enjoyed Mistborn by Brandon Sanderson."
    );
    expect(audibleSignoff.title).toBe('Mistborn');
    expect(audibleSignoff.authors).toEqual(['Brandon Sanderson']);
    expect(audibleSignoff.narrators).toEqual([]);
    expect(audibleSignoff.publisher).toBe('Audible');
  });

  it('rejoins whisper.cpp mid-word line breaks without corrupting ordinary newline-separated transcripts', () => {
    const whisperCppTranscript =
      'Podium Audio presents Unique, Book 12 of Welcome to the\n' +
      ' Multiverse, written by Sean Oswald, performed by Travis B\n' +
      'ouldry.\n' +
      ' The story so far. A man-sized squirrel attacked and Silas prev\n' +
      'ailed.';
    const parsed = parseAudiobookCreditsTranscript(whisperCppTranscript);
    expect(parsed.publisher).toBe('Podium Audio');
    expect(parsed.title).toBe('Unique');
    expect(parsed.series).toBe('Welcome to the Multiverse');
    expect(parsed.seriesIndex).toBe('12');
    expect(parsed.authors).toEqual(['Sean Oswald']);
    expect(parsed.narrators).toEqual(['Travis Bouldry']);

    expect(repairWhisperMidWordBreaks('With Anjali Kunapan\neni,\n Yinka Ladende.')).toBe(
      'With Anjali Kunapaneni,\n Yinka Ladende.'
    );

    // Ordinary newline-separated transcript without whisper.cpp leading-space breaks must NOT concatenate words
    const plainLines =
      'Podium Audio presents Unique\nwritten by Sean Oswald\nnarrated by Travis Baldree.';
    expect(repairWhisperMidWordBreaks(plainLines)).toBe(plainLines);
    const parsedPlain = parseAudiobookCreditsTranscript(plainLines);
    expect(parsedPlain.authors).toEqual(['Sean Oswald']);
    expect(parsedPlain.narrators).toEqual(['Travis Baldree']);
  });

  it('preserves author/narrator initials and does not bleed "This is Audible." into "<Publisher> presents"', () => {
    const steelWorld = parseAudiobookCreditsTranscript(
      'This is Audible.\n Audible Frontiers presents Steel World. Written by B.V.\nLarson.\n Narrated by Mark Boyett.\n Only the dead have seen the end of war. Plato. Chapter\nOne.'
    );
    expect(steelWorld.title).toBe('Steel World');
    expect(steelWorld.authors).toEqual(['B.V. Larson']);
    expect(steelWorld.narrators).toEqual(['Mark Boyett']);
    expect(steelWorld.publisher).toBe('Audible Frontiers');

    const spacedInitials = parseAudiobookCreditsTranscript(
      'This is Audible. W.F. Howes presents The Hobbit. Written by J. R. R. Tolkien. Narrated by R.C. Bray. Chapter One.'
    );
    expect(spacedInitials.publisher).toBe('W.F. Howes');
    expect(spacedInitials.title).toBe('The Hobbit');
    expect(spacedInitials.authors).toEqual(['J. R. R. Tolkien']);
    expect(spacedInitials.narrators).toEqual(['R.C. Bray']);
  });
});

describe('identifyWithGemini & identifyWithOpenAICompatible', () => {
  it('sends inline audio to Gemini via x-goog-api-key header and parses structured JSON response', async () => {
    let seenUrl = '';
    let seenApiKeyHeader = '';
    let seenGenerationConfig: Record<string, unknown> | undefined;
    const fetchFn: FetchLike = async (url, init) => {
      seenUrl = String(url);
      const headers = init?.headers as Record<string, string> | undefined;
      seenApiKeyHeader = headers?.['x-goog-api-key'] ?? '';
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      seenGenerationConfig = body?.generationConfig;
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
        usageMetadata: {
          promptTokenCount: 1200,
          candidatesTokenCount: 85,
          thoughtsTokenCount: 40,
          totalTokenCount: 1325,
        },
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
    expect(seenGenerationConfig?.responseMimeType).toBe('application/json');
    expect(seenGenerationConfig?.responseSchema).toBeDefined();
    expect(result.provider).toBe('gemini');
    expect(result.title).toBe('Warbreaker');
    expect(result.authors).toEqual(['Brandon Sanderson']);
    expect(result.narrators).toEqual(['James Yaegashi']);
    expect(result.publishedYear).toBe(2009);
    expect(result.abridged).toBe(false);
    expect(result.dramatized).toBe(false);
    expect(result.usage).toEqual({
      promptTokens: 1200,
      candidatesTokens: 85,
      thoughtsTokens: 40,
      totalTokens: 1325,
    });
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

  it('forwards Whisper prompt hints and canonicalizes phonetic narrator/author spellings', async () => {
    let seenPrompt = '';
    const fetchFn: FetchLike = async (_url, init) => {
      if (init?.body instanceof FormData) {
        const value = init.body.get('prompt');
        if (typeof value === 'string') {
          seenPrompt = value;
        }
      }
      return jsonResponse({
        text: 'Podium Audio presents Unique, written by Sean Oswold, performed by Travis B\nouldry.\n The story so far.',
      });
    };

    const result = await identifyWithOpenAICompatible({
      samples: [SAMPLE_CLIP],
      baseUrl: 'http://whisper:8000/v1',
      apiKey: null,
      model: 'small',
      prompt: 'Audiobook credits. Narrators: Travis Baldree.',
      knownNarrators: ['Travis Baldree', 'Jeff Hays'],
      knownAuthors: ['Sean Oswald'],
      fetchFn,
    });

    expect(seenPrompt).toBe('Audiobook credits. Narrators: Travis Baldree.');
    expect(result.authors).toEqual(['Sean Oswald']);
    expect(result.narrators).toEqual(['Travis Baldree']);
    expect(result.transcript).toContain('Travis Bouldry.');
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

  it('auto-downloads missing Vulkan GGML model, hot-swaps via POST /load, caches loaded model, and rejects invalid model names', async () => {
    resetVulkanWhisperCacheForTests();
    const modelsDir = mkdtempSync(join(tmpdir(), 'whisper-vulkan-models-test-'));
    try {
      let hfDownloads = 0;
      let loadCalls = 0;
      let onDownloadedCalls = 0;
      const vulkanFetch = async (input: string | URL | Request, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input.toString();
        const method = init?.method ?? 'GET';
        if (
          method === 'GET' &&
          url.includes('huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-medium.bin')
        ) {
          hfDownloads += 1;
          return new Response(new Uint8Array([0x67, 0x67, 0x6d, 0x6c]), {
            status: 200,
            headers: { 'content-length': '4' },
          });
        }
        if (method === 'POST' && url === 'http://whisper-vulkan:8000/load') {
          loadCalls += 1;
          return new Response('Load was successful!', { status: 200 });
        }
        if (method === 'POST' && url === 'http://whisper-vulkan:8000/v1/audio/transcriptions') {
          return jsonResponse({
            text: 'Audible Studios presents Project Hail Mary, written by Andy Weir, narrated by Ray Porter.',
          });
        }
        return jsonResponse({}, 404);
      };

      const first = await identifyWithOpenAICompatible({
        samples: [{ role: 'intro', mimeType: 'audio/mpeg', bytes: new Uint8Array([1, 2, 3]) }],
        baseUrl: 'http://whisper-vulkan:8000/v1',
        model: 'medium',
        fetchFn: vulkanFetch,
        vulkanModelsDir: modelsDir,
        onModelDownloaded: () => {
          onDownloadedCalls += 1;
        },
      });

      expect(first.title).toBe('Project Hail Mary');
      expect(hfDownloads).toBe(1);
      expect(loadCalls).toBe(1);
      expect(onDownloadedCalls).toBe(1);
      expect(existsSync(join(modelsDir, 'ggml-medium.bin'))).toBe(true);
      expect(readFileSync(join(modelsDir, 'ggml-medium.bin'))).toEqual(
        Buffer.from([0x67, 0x67, 0x6d, 0x6c])
      );

      // Second request for same model skips both download and /load
      await identifyWithOpenAICompatible({
        samples: [{ role: 'intro', mimeType: 'audio/mpeg', bytes: new Uint8Array([1, 2, 3]) }],
        baseUrl: 'http://whisper-vulkan:8000/v1',
        model: 'medium',
        fetchFn: vulkanFetch,
        vulkanModelsDir: modelsDir,
      });
      expect(hfDownloads).toBe(1);
      expect(loadCalls).toBe(1);

      // Invalid / path-traversal model name is rejected before any fetch
      await expect(
        identifyWithOpenAICompatible({
          samples: [{ role: 'intro', mimeType: 'audio/mpeg', bytes: new Uint8Array([1, 2, 3]) }],
          baseUrl: 'http://whisper-vulkan:8000/v1',
          model: '../etc/passwd',
          fetchFn: vulkanFetch,
          vulkanModelsDir: modelsDir,
        })
      ).rejects.toThrow(/Unsupported Vulkan Whisper model/);
    } finally {
      resetVulkanWhisperCacheForTests();
      rmSync(modelsDir, { recursive: true, force: true });
    }
  });

  it('streams SSE verbose_json segments from Speaches with incremental progress and falls back on 400', async () => {
    const encoder = new TextEncoder();
    const sseChunks = [
      `data: ${JSON.stringify({
        duration: 60,
        text: 'Podium Audio presents The City That Would Eat the World',
        segments: [
          { start: 0, end: 15, text: 'Podium Audio presents The City That Would Eat the World' },
        ],
      })}\n\n`,
      `data: ${JSON.stringify({
        duration: 60,
        text: 'written by John Bierce',
        segments: [{ start: 15, end: 32, text: 'written by John Bierce' }],
      })}\n\n`,
      `data: ${JSON.stringify({
        duration: 60,
        text: 'narrated by Robin Miles.',
        segments: [{ start: 32, end: 52, text: 'narrated by Robin Miles.' }],
      })}\n\n`,
    ];

    const sseFetch: FetchLike = async (_url, init) => {
      const form = init?.body as FormData;
      expect(form.get('stream')).toBe('true');
      expect(form.get('response_format')).toBe('verbose_json');
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          for (const chunk of sseChunks) {
            controller.enqueue(encoder.encode(chunk));
          }
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    };

    const progressUpdates: Array<{
      percent: number;
      stage: string;
      transferredBytes?: number | null;
    }> = [];
    const result = await identifyWithOpenAICompatible({
      samples: [{ ...SAMPLE_CLIP, durationSec: 60 }],
      baseUrl: 'http://whisper:8000/v1',
      model: 'Systran/faster-whisper-small',
      fetchFn: sseFetch,
      onProgress: (u) => progressUpdates.push(u),
    });

    expect(result.title).toBe('The City That Would Eat the World');
    expect(result.authors).toEqual(['John Bierce']);
    expect(result.narrators).toEqual(['Robin Miles']);
    expect(progressUpdates.some((u) => u.stage.includes('15s / 60s'))).toBe(true);
    expect(progressUpdates.some((u) => u.stage.includes('32s / 60s'))).toBe(true);
    expect(progressUpdates.some((u) => u.stage.includes('52s / 60s'))).toBe(true);
    const percents = progressUpdates.map((u) => u.percent);
    expect(percents[percents.length - 1]).toBeGreaterThan(percents[0]!);

    // Fallback when an endpoint rejects stream=true with HTTP 400
    let attempts = 0;
    const fallbackFetch: FetchLike = async (_url, init) => {
      attempts += 1;
      const form = init?.body as FormData;
      if (form.get('stream') === 'true') {
        return jsonResponse({ error: 'stream not supported' }, 400);
      }
      expect(form.get('response_format')).toBe('json');
      return jsonResponse({ text: 'This is Dune, by Frank Herbert, read by Scott Brick.' });
    };

    const fallbackRes = await identifyWithOpenAICompatible({
      samples: [{ ...SAMPLE_CLIP, durationSec: 60 }],
      baseUrl: 'http://whisper:8000/v1',
      model: 'whisper-1',
      fetchFn: fallbackFetch,
      onProgress: () => {},
    });
    expect(attempts).toBe(2);
    expect(fallbackRes.title).toBe('Dune');
    expect(fallbackRes.authors).toEqual(['Frank Herbert']);
    expect(fallbackRes.narrators).toEqual(['Scott Brick']);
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
