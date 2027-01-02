import { afterEach, describe, expect, it } from 'bun:test';
import type { FetchLike } from './audible';
import {
  controlWhisperContainer,
  listWhisperContainers,
  resetWhisperDockerCacheForTests,
  WhisperDockerError,
} from './whisper-docker';

afterEach(() => {
  resetWhisperDockerCacheForTests();
});

describe('whisper-docker', () => {
  it('returns available=false when DOCKER_PROXY_URL is not configured', async () => {
    const res = await listWhisperContainers({
      DOCKER_PROXY_URL: undefined,
      DOCKER_COMPOSE_PROJECT: undefined,
    });
    expect(res.available).toBe(false);
    expect(res.reason).toContain('DOCKER_PROXY_URL');
    expect(res.containers).toHaveLength(3);
    expect(
      res.containers.every((c) => c.state === 'not_created' && !c.canStart && !c.canStop)
    ).toBe(true);
  });

  it('scopes containers to the running compose project and ignores non-whisper services', async () => {
    const mockFetch: FetchLike = async (input) => {
      const url = String(input);
      if (url.endsWith('/containers/api-host-123/json')) {
        return new Response(
          JSON.stringify({
            Config: {
              Labels: {
                'com.docker.compose.project': 'audiobook-server',
                'com.docker.compose.service': 'api',
              },
            },
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/containers/json?all=1')) {
        return new Response(
          JSON.stringify([
            {
              Id: 'cpu-1',
              Names: ['/audiobook-server-whisper-1'],
              State: 'running',
              Status: 'Up 3 hours',
              Labels: {
                'com.docker.compose.project': 'audiobook-server',
                'com.docker.compose.service': 'whisper',
              },
            },
            {
              Id: 'vulkan-1',
              Names: ['/audiobook-server-whisper-vulkan-1'],
              State: 'exited',
              Status: 'Exited (0) 4 minutes ago',
              Labels: {
                'com.docker.compose.project': 'audiobook-server',
                'com.docker.compose.service': 'whisper-vulkan',
              },
            },
            {
              // Different compose project — must be ignored
              Id: 'other-nvidia-1',
              Names: ['/other-project-whisper-nvidia-1'],
              State: 'running',
              Status: 'Up 9 hours',
              Labels: {
                'com.docker.compose.project': 'other-project',
                'com.docker.compose.service': 'whisper-nvidia',
              },
            },
            {
              // Non-whisper service in same project — must be ignored
              Id: 'api-1',
              Names: ['/audiobook-server-api-1'],
              State: 'running',
              Status: 'Up 1 hour',
              Labels: {
                'com.docker.compose.project': 'audiobook-server',
                'com.docker.compose.service': 'api',
              },
            },
          ]),
          { status: 200 }
        );
      }
      return new Response('Not found', { status: 404 });
    };

    const res = await listWhisperContainers(
      { DOCKER_PROXY_URL: 'http://docker-proxy:2375', DOCKER_COMPOSE_PROJECT: undefined },
      { fetchFn: mockFetch, selfHostname: 'api-host-123' }
    );

    expect(res.available).toBe(true);
    expect(res.composeProject).toBe('audiobook-server');
    const cpu = res.containers.find((c) => c.id === 'cpu')!;
    const nvidia = res.containers.find((c) => c.id === 'nvidia')!;
    const vulkan = res.containers.find((c) => c.id === 'vulkan')!;

    expect(cpu.state).toBe('running');
    expect(cpu.canStop).toBe(true);
    expect(cpu.canStart).toBe(false);
    expect(cpu.containerName).toBe('audiobook-server-whisper-1');

    expect(nvidia.state).toBe('not_created');
    expect(nvidia.canStart).toBe(false);
    expect(nvidia.canStop).toBe(false);

    expect(vulkan.state).toBe('stopped');
    expect(vulkan.canStart).toBe(true);
    expect(vulkan.canStop).toBe(false);
    expect(vulkan.statusText).toBe('Exited (0) 4 minutes ago');
  });

  it('starts and stops an existing Whisper container and handles 204/304 responses', async () => {
    let vulkanState = 'exited';
    const calls: string[] = [];

    const mockFetch: FetchLike = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push(`${method} ${url}`);

      if (url.endsWith('/containers/json?all=1')) {
        return new Response(
          JSON.stringify([
            {
              Id: 'vulkan-container-id',
              Names: ['/audiobook-server-whisper-vulkan-1'],
              State: vulkanState,
              Status: vulkanState === 'running' ? 'Up 1 second' : 'Exited (0) 1 minute ago',
              Labels: {
                'com.docker.compose.project': 'audiobook-server',
                'com.docker.compose.service': 'whisper-vulkan',
              },
            },
          ]),
          { status: 200 }
        );
      }
      if (method === 'POST' && url.endsWith('/containers/vulkan-container-id/start')) {
        if (vulkanState === 'running') {
          return new Response(null, { status: 304 });
        }
        vulkanState = 'running';
        return new Response(null, { status: 204 });
      }
      if (method === 'POST' && url.endsWith('/containers/vulkan-container-id/stop?t=10')) {
        vulkanState = 'exited';
        return new Response(null, { status: 204 });
      }
      return new Response('Not found', { status: 404 });
    };

    const cfg = {
      DOCKER_PROXY_URL: 'http://docker-proxy:2375',
      DOCKER_COMPOSE_PROJECT: 'audiobook-server',
    };

    const started = await controlWhisperContainer(cfg, 'vulkan', 'start', { fetchFn: mockFetch });
    expect(started.changed).toBe(true);
    expect(started.container.state).toBe('running');
    expect(started.container.canStop).toBe(true);

    const alreadyStarted = await controlWhisperContainer(cfg, 'vulkan', 'start', {
      fetchFn: mockFetch,
    });
    expect(alreadyStarted.changed).toBe(false);
    expect(alreadyStarted.container.state).toBe('running');

    const stopped = await controlWhisperContainer(cfg, 'vulkan', 'stop', { fetchFn: mockFetch });
    expect(stopped.changed).toBe(true);
    expect(stopped.container.state).toBe('stopped');
    expect(stopped.container.canStart).toBe(true);

    expect(calls).toContain('POST http://docker-proxy:2375/containers/vulkan-container-id/start');
    expect(calls).toContain(
      'POST http://docker-proxy:2375/containers/vulkan-container-id/stop?t=10'
    );
  });

  it('throws 404 WhisperDockerError when trying to start a container that was never created', async () => {
    const mockFetch: FetchLike = async () => new Response(JSON.stringify([]), { status: 200 });

    let caught: unknown;
    try {
      await controlWhisperContainer(
        {
          DOCKER_PROXY_URL: 'http://docker-proxy:2375',
          DOCKER_COMPOSE_PROJECT: 'audiobook-server',
        },
        'nvidia',
        'start',
        { fetchFn: mockFetch }
      );
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(WhisperDockerError);
    expect((caught as WhisperDockerError).statusCode).toBe(404);
    expect((caught as WhisperDockerError).message).toContain('--profile whisper-nvidia');
  });

  it('throws 502 with helpful hint when docker-proxy denies permission (403)', async () => {
    const mockFetch: FetchLike = async (input, init) => {
      const url = String(input);
      if (url.endsWith('/containers/json?all=1')) {
        return new Response(
          JSON.stringify([
            {
              Id: 'cpu-1',
              Names: ['/audiobook-server-whisper-1'],
              State: 'running',
              Status: 'Up 1 hour',
              Labels: {
                'com.docker.compose.project': 'audiobook-server',
                'com.docker.compose.service': 'whisper',
              },
            },
          ]),
          { status: 200 }
        );
      }
      if (init?.method === 'POST') {
        return new Response('Forbidden', { status: 403 });
      }
      return new Response('Not found', { status: 404 });
    };

    let caught: unknown;
    try {
      await controlWhisperContainer(
        {
          DOCKER_PROXY_URL: 'http://docker-proxy:2375',
          DOCKER_COMPOSE_PROJECT: 'audiobook-server',
        },
        'cpu',
        'stop',
        { fetchFn: mockFetch }
      );
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(WhisperDockerError);
    expect((caught as WhisperDockerError).statusCode).toBe(502);
    expect((caught as WhisperDockerError).message).toContain('allowlisted docker-proxy sidecar');
  });
});
