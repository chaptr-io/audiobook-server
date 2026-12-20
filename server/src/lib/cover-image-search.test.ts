import { describe, expect, test } from 'bun:test';
import { searchCoverImages } from './cover-image-search';

function mockFetchSequence(responses: Array<() => Response | Promise<Response>>): typeof fetch {
  let index = 0;
  return (async () => {
    const factory = responses[index++];
    if (!factory) {
      throw new Error(`Unexpected fetch call #${index}`);
    }
    return factory();
  }) as unknown as typeof fetch;
}

describe('searchCoverImages', () => {
  test('parses Bing Images results and filters invalid URLs', async () => {
    const bingHtml = `
      <a class="iusc" m="{&quot;murl&quot;:&quot;https://example.com/cover1.jpg?v=1&amp;w=1080&quot;,&quot;turl&quot;:&quot;https://tse1.mm.bing.net/th?id=1&quot;,&quot;purl&quot;:&quot;https://example.com/book&quot;,&quot;t&quot;:&quot;Summoner 17 Audiobook&quot;}"></a>
      <a class="iusc" m="{&quot;murl&quot;:&quot;javascript:alert(1)&quot;,&quot;turl&quot;:&quot;https://example.com/bad.jpg&quot;}"></a>
    `;
    const fetchImpl = mockFetchSequence([() => new Response(bingHtml, { status: 200 })]);

    const res = await searchCoverImages('Summoner 17 Eric Vall', { fetchImpl });
    expect(res.results).toHaveLength(1);
    expect(res.results[0]).toEqual({
      title: 'Summoner 17 Audiobook',
      imageUrl: 'https://example.com/cover1.jpg?v=1&w=1080',
      thumbnailUrl: 'https://tse1.mm.bing.net/th?id=1',
      width: null,
      height: null,
      sourceUrl: 'https://example.com/book',
    });
  });

  test('returns empty results for blank query', async () => {
    const res = await searchCoverImages('   ');
    expect(res.results).toEqual([]);
  });

  test('filters out http:// URLs, decodes &amp; last, and honors AbortSignal', async () => {
    const html = `
      <a class="iusc" m="{&quot;murl&quot;:&quot;http://insecure.example.com/a.jpg&quot;,&quot;t&quot;:&quot;HTTP&quot;}"></a>
      <a class="iusc" m="{&quot;murl&quot;:&quot;https://cdn.example.com/b.jpg&quot;,&quot;t&quot;:&quot;Title &amp;lt;tag&amp;gt;&quot;}"></a>
    `;
    const fetchImpl = mockFetchSequence([() => new Response(html, { status: 200 })]);
    const res = await searchCoverImages('dune', { fetchImpl });
    expect(res.results).toHaveLength(1);
    expect(res.results[0]?.imageUrl).toBe('https://cdn.example.com/b.jpg');
    expect(res.results[0]?.title).toBe('Title &lt;tag&gt;');

    const controller = new AbortController();
    controller.abort();
    const abortedFetch = (async (_url: string, init?: RequestInit) => {
      if (init?.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      return new Response('', { status: 200 });
    }) as unknown as typeof fetch;
    await expect(
      searchCoverImages('dune', { fetchImpl: abortedFetch, signal: controller.signal })
    ).rejects.toThrow();
  });
});
