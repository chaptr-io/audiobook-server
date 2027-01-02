import { afterEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDockerProxyHandler } from '../src/docker-proxy';
import { validateAudioIdentifyBaseUrlSyntax } from '../src/lib/audio-identify/http';
import { setBlockedInternalOrigins, validateOutboundUrlWithAddresses } from '../src/lib/url-safety';

describe('Allowlisted Whisper docker-proxy & SSRF hardening (F-02)', () => {
  let tmpDir: string | null = null;
  let mockDockerServer: ReturnType<typeof Bun.serve> | null = null;

  afterEach(() => {
    setBlockedInternalOrigins([]);
    void mockDockerServer?.stop(true);
    mockDockerServer = null;
    if (tmpDir) {
      rmSync(tmpDir, { recursive: true, force: true });
      tmpDir = null;
    }
  });

  it('proxies only allowlisted Whisper container operations over a real Unix socket', async () => {
    tmpDir = mkdtempSync(join(tmpdir(), 'audiobook-docker-proxy-test-'));
    const sockPath = join(tmpDir, 'docker.sock');

    const startedIds: string[] = [];
    const stoppedIds: string[] = [];
    const mockContainers = [
      {
        Id: 'whisper-1',
        Names: ['/proj-whisper-1'],
        State: 'exited',
        Status: 'Exited (0)',
        Labels: {
          'com.docker.compose.project': 'myproj',
          'com.docker.compose.service': 'whisper',
          secret: 'must-be-stripped',
        },
        Command: 'secret-cmd',
      },
      {
        Id: 'other-service-1',
        Names: ['/proj-db-1'],
        State: 'running',
        Status: 'Up',
        Labels: {
          'com.docker.compose.project': 'myproj',
          'com.docker.compose.service': 'postgres',
        },
      },
      {
        Id: 'other-project-whisper',
        Names: ['/other-whisper-1'],
        State: 'running',
        Status: 'Up',
        Labels: {
          'com.docker.compose.project': 'otherproj',
          'com.docker.compose.service': 'whisper',
        },
      },
    ];

    mockDockerServer = Bun.serve({
      unix: sockPath,
      fetch(req) {
        const url = new URL(req.url);
        if (req.method === 'GET' && url.pathname === '/containers/json') {
          return Response.json(mockContainers);
        }
        const inspect = url.pathname.match(/^\/containers\/([^/]+)\/json$/);
        if (req.method === 'GET' && inspect) {
          const found = mockContainers.find((c) => c.Id === inspect[1]);
          if (!found) return new Response('not found', { status: 404 });
          return Response.json({
            Id: found.Id,
            Config: {
              Labels: found.Labels,
              Env: ['TOP_SECRET=do-not-expose'],
            },
            Mounts: [{ Source: '/etc', Destination: '/host-etc' }],
          });
        }
        const act = url.pathname.match(/^\/containers\/([^/]+)\/(start|stop)$/);
        if (req.method === 'POST' && act) {
          if (act[2] === 'start') startedIds.push(act[1]!);
          else stoppedIds.push(`${act[1]}:${url.searchParams.get('t')}`);
          return new Response(null, { status: 204 });
        }
        return Response.json({ unexpected: `${req.method} ${url.pathname}` }, { status: 200 });
      },
    });

    const handler = createDockerProxyHandler({
      socketPath: sockPath,
      configuredProject: 'myproj',
      selfHostname: 'api-self',
    });

    // 1. List filters strictly to own project + Whisper services and strips unrelated fields
    const listRes = await handler(new Request('http://docker-proxy:2375/containers/json?all=1'));
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as Array<Record<string, unknown>>;
    expect(listJson.length).toBe(1);
    expect(listJson[0]?.Id).toBe('whisper-1');
    expect(listJson[0]?.Command).toBeUndefined();
    expect((listJson[0]?.Labels as Record<string, string> | undefined)?.secret).toBeUndefined();

    // 2. Inspect strips Env and Mounts, exposing only com.docker.compose.project
    const inspectRes = await handler(
      new Request('http://docker-proxy:2375/containers/whisper-1/json')
    );
    expect(inspectRes.status).toBe(200);
    const inspectJson = (await inspectRes.json()) as {
      Config?: { Labels?: Record<string, string>; Env?: string[] };
      Mounts?: unknown;
    };
    expect(inspectJson.Config?.Labels).toEqual({ 'com.docker.compose.project': 'myproj' });
    expect(inspectJson.Config?.Env).toBeUndefined();
    expect(inspectJson.Mounts).toBeUndefined();

    // 3. Start/stop allowed for own Whisper container
    const startRes = await handler(
      new Request('http://docker-proxy:2375/containers/whisper-1/start', { method: 'POST' })
    );
    expect(startRes.status).toBe(204);
    const stopRes = await handler(
      new Request('http://docker-proxy:2375/containers/whisper-1/stop?t=999', { method: 'POST' })
    );
    expect(stopRes.status).toBe(204);
    expect(startedIds).toEqual(['whisper-1']);
    expect(stoppedIds).toEqual(['whisper-1:30']); // clamped

    // 4. Start/stop denied for non-Whisper or cross-project containers
    expect(
      (
        await handler(
          new Request('http://docker-proxy:2375/containers/other-service-1/stop', {
            method: 'POST',
          })
        )
      ).status
    ).toBe(403);
    expect(
      (
        await handler(
          new Request('http://docker-proxy:2375/containers/other-project-whisper/start', {
            method: 'POST',
          })
        )
      ).status
    ).toBe(403);

    // 5. All dangerous endpoints and traversal escapes return 403 / 400
    const blocked: Array<[string, string, number]> = [
      ['POST', 'http://docker-proxy:2375/containers/create', 403],
      ['DELETE', 'http://docker-proxy:2375/containers/whisper-1', 403],
      ['POST', 'http://docker-proxy:2375/containers/whisper-1/exec', 403],
      ['GET', 'http://docker-proxy:2375/images/json', 403],
      ['GET', 'http://docker-proxy:2375/containers/..%2fjson', 403],
      ['GET', 'http://docker-proxy:2375/containers/%ZZ/json', 400],
    ];
    for (const [method, url, expectedStatus] of blocked) {
      const res = await handler(new Request(url, { method }));
      expect(res.status).toBe(expectedStatus);
    }
  });

  it('blocks query/fragment pivots in openaiBaseUrl and denies DOCKER_PROXY_URL in outbound URL validation', async () => {
    expect(() =>
      validateAudioIdentifyBaseUrlSyntax('http://docker-proxy:2375/containers/json?all=1#')
    ).toThrow(/URL fragments/i);
    expect(() => validateAudioIdentifyBaseUrlSyntax('http://whisper:8000/v1?foo=bar')).toThrow(
      /query parameters or URL fragments/i
    );
    expect(() => validateAudioIdentifyBaseUrlSyntax('http://whisper:8000/v1#frag')).toThrow(
      /URL fragments/i
    );

    setBlockedInternalOrigins(['http://docker-proxy:2375']);
    await expect(
      validateOutboundUrlWithAddresses('http://docker-proxy:2375/containers/json', {
        allowPrivate: true,
        skipDnsLookup: true,
      })
    ).rejects.toThrow(/internal control endpoint/i);

    await expect(
      validateOutboundUrlWithAddresses('http://DOCKER-PROXY.:2375/v1/models', {
        allowPrivate: true,
        skipDnsLookup: true,
      })
    ).rejects.toThrow(/internal control endpoint/i);

    await expect(
      validateOutboundUrlWithAddresses('http://custom-proxy:9999/status', {
        allowPrivate: true,
        skipDnsLookup: true,
        blockedOrigins: ['http://custom-proxy:9999'],
      })
    ).rejects.toThrow(/internal control endpoint/i);

    const allowed = await validateOutboundUrlWithAddresses('http://whisper:8000/v1', {
      allowPrivate: true,
      skipDnsLookup: true,
    });
    expect(allowed.url.hostname).toBe('whisper');
  });
});
